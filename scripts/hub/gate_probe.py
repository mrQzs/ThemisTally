"""T109 只读探针库：Bun / Node test / Vitest 三类探针与 run_capture 协议。

conftest.py 在 scripts/hub 存在时把它注入 sys.path，门禁基准直接 ``from gate_probe import run_capture``。
"""

from __future__ import annotations

import inspect
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any, Optional

PROBE_ENVELOPE_RAN = "__THEMIS_PROBE_RAN__"
TAG_BEHAVIORAL_FAIL = "[THEMIS:BEHAVIORAL_ASSERT_FAIL]"
TAG_SHORT_CIRCUIT = "[THEMIS:SHORT_CIRCUIT]"
TAG_USAGE_ERROR = "[THEMIS:PROBE_USAGE_ERROR]"

_SELF_FILE = Path(__file__).resolve()
_ENVELOPE_PREFIX = "__THEMIS_ENVELOPE__"
_NODE_SUMMARY_PREFIX = "__THEMIS_NODE_SUMMARY__"
_EVAL_MAX_CHARS = 16000


class GateProbeShortCircuitError(RuntimeError):
    """主体前短路（缺模块、缺导出、语法错、0 子用例、套件崩溃、超时等）。"""


class GateProbeUsageError(RuntimeError):
    """探针用法错误（空源码、误引 bun:test、选择器 0/多匹配）。"""


# ---------------------------------------------------------------------------
# run_capture（参数签名严格保持 argv, cwd, timeout, env=None 以触发 conftest._memoized）
# ---------------------------------------------------------------------------

def run_capture(argv, cwd, timeout, env=None):
    """跑一条子进程，返回 ``(returncode, timed_out, combined_output, elapsed_seconds)`` 4 元组。

    使用磁盘临时文件接收合并输出（消除 Windows 异步管道丢字与死锁），Windows 超时用 taskkill /T /F 杀进程树。
    """
    tmp_fd, tmp_path = tempfile.mkstemp(prefix="themis-probe-")
    start = time.monotonic()
    timed_out = False
    fd_closed = False
    try:
        try:
            kwargs: dict[str, Any] = dict(
                cwd=cwd,
                stdin=subprocess.DEVNULL,
                stdout=tmp_fd,
                stderr=subprocess.STDOUT,
                env=dict(os.environ) if env is None else dict(env),
            )
            if os.name == "nt":
                kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
            proc = subprocess.Popen(argv, **kwargs)
            try:
                proc.wait(timeout=timeout)
            except subprocess.TimeoutExpired:
                timed_out = True
                if os.name == "nt":
                    subprocess.run(
                        ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                        capture_output=True,
                    )
                else:
                    proc.kill()
                try:
                    proc.wait(timeout=10)
                except Exception:
                    pass
            returncode = None if timed_out else proc.returncode
        finally:
            try:
                os.close(tmp_fd)
            except Exception:
                pass
            fd_closed = True
        elapsed = time.monotonic() - start
        with open(tmp_path, "rb") as fh:
            raw = fh.read()
        output = raw.decode("utf-8", errors="replace")
        return (returncode, timed_out, output, elapsed)
    finally:
        if not fd_closed:
            try:
                os.close(tmp_fd)
            except Exception:
                pass
        try:
            os.unlink(tmp_path)
        except Exception:
            pass


# ---------------------------------------------------------------------------
# _find_worktree_root（严禁从 gate_probe.__file__ 反推被测 worktree）
# ---------------------------------------------------------------------------

def _git_root_from_dir(directory: Path) -> Optional[Path]:
    cur = directory
    while True:
        if (cur / ".git").exists():
            return cur
        parent = cur.parent
        if parent == cur:
            break
        cur = parent
    return None


def _worktree_root_from_file(filename: Optional[str]) -> Optional[Path]:
    if not filename or filename.startswith("<"):
        return None
    try:
        resolved = Path(filename).resolve()
    except OSError:
        return None
    if resolved == _SELF_FILE:
        return None
    return _git_root_from_dir(resolved.parent)


def _find_worktree_root(stack_depth: int = 0) -> Path:
    """优先读 ``THEMIS_WORKTREE_ROOT``，否则沿调用栈测试文件的 ``co_filename`` 向上找 ``.git``。"""
    env_val = os.environ.get("THEMIS_WORKTREE_ROOT")
    if env_val:
        return Path(env_val)
    frame = inspect.currentframe()
    try:
        caller = frame
        for _ in range(stack_depth + 1):
            if caller is None:
                break
            caller = caller.f_back
        while caller is not None:
            found = _worktree_root_from_file(caller.f_code.co_filename)
            if found is not None:
                return found
            caller = caller.f_back
    finally:
        del frame
    return Path.cwd()


# ---------------------------------------------------------------------------
# Bun probe
# ---------------------------------------------------------------------------

_IDENT_RE = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")
_IDENT_START = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$")
_IDENT_CONT = _IDENT_START | set("0123456789")


def _skip_ws_and_comments(source: str, pos: int) -> int:
    n = len(source)
    while pos < n:
        ch = source[pos]
        if ch in " \t\r\n":
            pos += 1
        elif ch == "/" and pos + 1 < n and source[pos + 1] == "/":
            nl = source.find("\n", pos + 2)
            pos = n if nl < 0 else nl + 1
        elif ch == "/" and pos + 1 < n and source[pos + 1] == "*":
            end = source.find("*/", pos + 2)
            pos = n if end < 0 else end + 2
        else:
            break
    return pos


def _read_js_string(source: str, pos: int) -> tuple[Optional[str], int]:
    if pos >= len(source) or source[pos] not in ("'", '"'):
        return None, pos
    quote = source[pos]
    pos += 1
    chars: list[str] = []
    n = len(source)
    while pos < n:
        ch = source[pos]
        if ch == "\\" and pos + 1 < n:
            chars.append(source[pos + 1])
            pos += 2
        elif ch == quote:
            return "".join(chars), pos + 1
        elif ch in ("\r", "\n"):
            return None, pos
        else:
            chars.append(ch)
            pos += 1
    return None, pos


def _read_ident(source: str, pos: int) -> tuple[str, int]:
    n = len(source)
    start = pos
    while pos < n and source[pos] in _IDENT_CONT:
        pos += 1
    return source[start:pos], pos


def _strip_comments_for_clause(clause: str) -> str:
    out: list[str] = []
    i = 0
    n = len(clause)
    while i < n:
        ch = clause[i]
        if ch in ("'", '"'):
            val, nxt = _read_js_string(clause, i)
            out.append(clause[i:nxt])
            i = nxt if nxt > i else i + 1
        elif ch == "/" and i + 1 < n and clause[i + 1] == "/":
            nl = clause.find("\n", i + 2)
            i = n if nl < 0 else nl + 1
            out.append(" ")
        elif ch == "/" and i + 1 < n and clause[i + 1] == "*":
            end = clause.find("*/", i + 2)
            i = n if end < 0 else end + 2
            out.append(" ")
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def _extract_clause_bindings(clause: str) -> list[str]:
    cleaned = _strip_comments_for_clause(clause).strip()
    if not cleaned:
        return []
    seen: list[str] = []
    brace_start = cleaned.find("{")
    brace_end = cleaned.rfind("}")
    before_brace = cleaned[:brace_start].strip().rstrip(",").strip() if brace_start >= 0 else cleaned
    if before_brace:
        # Handles `defaultName`, `* as ns`, and `defaultName, * as ns`
        for part in before_brace.split(","):
            seg = part.strip()
            if not seg:
                continue
            ns_match = re.match(r"^\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$", seg)
            if ns_match:
                name = ns_match.group(1)
                if name not in seen:
                    seen.append(name)
            elif _IDENT_RE.match(seg) and seg not in seen:
                seen.append(seg)
    if brace_start >= 0 and brace_end > brace_start:
        inside = cleaned[brace_start + 1:brace_end]
        for raw_item in inside.split(","):
            item = raw_item.strip()
            if not item:
                continue
            if re.match(r"^type\s+(?!as\b)", item):
                continue
            parts = re.split(r"\s+as\s+", item)
            local_name = parts[-1].strip()
            if _IDENT_RE.match(local_name) and local_name not in seen:
                seen.append(local_name)
    return seen


_REGEX_PREV_TOKENS = frozenset({
    "", "(", "[", "{", "}", ",", ";", ":", "=", "!", "?", "&", "|", "^", "~",
    "+", "-", "*", "%", "<", ">", "/", "${", "=>", "CTRL_PAREN",
    "return", "case", "throw", "typeof", "void", "in", "of", "new",
    "delete", "yield", "await", "else", "do", "default",
})


def _read_js_regex(source: str, pos: int) -> Optional[int]:
    """尝试从 ``pos``（必须是 ``/``）读取单行 JS 正则字面量及标志，返回结束位置；不合法返回 ``None``。"""
    n = len(source)
    if pos >= n or source[pos] != "/":
        return None
    i = pos + 1
    in_class = False
    while i < n:
        ch = source[i]
        if ch in ("\r", "\n"):
            return None
        if ch == "\\" and i + 1 < n and source[i + 1] not in ("\r", "\n"):
            i += 2
            continue
        if ch == "[":
            in_class = True
        elif ch == "]":
            in_class = False
        elif ch == "/" and not in_class:
            i += 1
            while i < n and source[i].isalpha():
                i += 1
            return i
        i += 1
    return None


def _scan_js_imports(source: str) -> tuple[list[str], bool]:
    """词法级扫描 JS/TS 源码：跳过注释/字符串/模板字面量/正则字面量，提取未在正文被引用的顶层值导入本地标识符并检测 bun:test 导入。"""
    seen: list[str] = []
    body_refs: set[str] = set()
    uses_bun_test = False
    n = len(source)
    i = 0
    brace_depth = 0
    template_stack: list[int] = []
    paren_ctrl_stack: list[bool] = []
    prev_token = ""

    def advance_template(pos: int) -> int:
        while pos < n:
            ch = source[pos]
            if ch == "\\" and pos + 1 < n:
                pos += 2
            elif ch == "`":
                template_stack.pop()
                return pos + 1
            elif ch == "$" and pos + 1 < n and source[pos + 1] == "{":
                return pos + 2
            else:
                pos += 1
        return pos

    while i < n:
        ch = source[i]
        if ch in " \t\r\n":
            i += 1
            continue
        if ch == "/" and i + 1 < n and source[i + 1] == "/":
            nl = source.find("\n", i + 2)
            i = n if nl < 0 else nl + 1
            continue
        if ch == "/" and i + 1 < n and source[i + 1] == "*":
            end = source.find("*/", i + 2)
            i = n if end < 0 else end + 2
            continue
        if ch == "/" and prev_token in _REGEX_PREV_TOKENS:
            reg_end = _read_js_regex(source, i)
            if reg_end is not None:
                i = reg_end
                prev_token = "REGEX"
                continue
        if ch in ("'", '"'):
            _val, nxt = _read_js_string(source, i)
            i = nxt if nxt > i else i + 1
            prev_token = "STR"
            continue
        if ch == "`":
            template_stack.append(brace_depth)
            nxt = advance_template(i + 1)
            if nxt <= n and nxt >= 2 and source[nxt - 2:nxt] == "${":
                brace_depth += 1
                prev_token = "${"
            else:
                prev_token = "TPL"
            i = nxt
            continue
        if ch == "(":
            paren_ctrl_stack.append(prev_token in ("if", "while", "for", "with"))
            i += 1
            prev_token = "("
            continue
        if ch == ")":
            is_ctrl = paren_ctrl_stack.pop() if paren_ctrl_stack else False
            i += 1
            prev_token = "CTRL_PAREN" if is_ctrl else ")"
            continue
        if ch == "{":
            brace_depth += 1
            i += 1
            prev_token = "{"
            continue
        if ch == "}":
            if brace_depth > 0:
                brace_depth -= 1
            i += 1
            if template_stack and brace_depth == template_stack[-1]:
                nxt = advance_template(i)
                if nxt <= n and nxt >= 2 and source[nxt - 2:nxt] == "${":
                    brace_depth += 1
                    prev_token = "${"
                else:
                    prev_token = "TPL"
                i = nxt
            else:
                prev_token = "}"
            continue
        if ch == "=" and i + 1 < n and source[i + 1] == ">":
            i += 2
            prev_token = "=>"
            continue
        if ch in ("+", "-") and i + 1 < n and source[i + 1] == ch:
            i += 2
            prev_token = ch + ch
            continue
        if ch in _IDENT_START:
            word, end_pos = _read_ident(source, i)
            if word == "require" and prev_token != ".":
                p = _skip_ws_and_comments(source, end_pos)
                if p < n and source[p] == "(":
                    p2 = _skip_ws_and_comments(source, p + 1)
                    spec, _p3 = _read_js_string(source, p2)
                    if spec == "bun:test":
                        uses_bun_test = True
            elif word == "import" and prev_token != ".":
                p = _skip_ws_and_comments(source, end_pos)
                if p < n and source[p] == "(":
                    p2 = _skip_ws_and_comments(source, p + 1)
                    spec, _p3 = _read_js_string(source, p2)
                    if spec == "bun:test":
                        uses_bun_test = True
                elif brace_depth == 0 and p < n and source[p] in ("'", '"'):
                    spec, p2 = _read_js_string(source, p)
                    if spec == "bun:test":
                        uses_bun_test = True
                    i = p2
                    prev_token = ";"
                    continue
                elif brace_depth == 0 and p < n and source[p] != ".":
                    # Top-level static import statement (possibly multi-line)
                    type_only = False
                    clause_start = p
                    if source[p] in _IDENT_START:
                        first_w, after_first = _read_ident(source, p)
                        if first_w == "type":
                            after_ws = _skip_ws_and_comments(source, after_first)
                            if after_ws < n:
                                if source[after_ws] in ("{", "*"):
                                    type_only = True
                                    clause_start = after_ws
                                elif source[after_ws] in _IDENT_START:
                                    second_w, _ = _read_ident(source, after_ws)
                                    if second_w != "from":
                                        type_only = True
                                        clause_start = after_ws
                    # Scan forward across lines until `from` + string specifier at inner brace depth 0
                    scan = clause_start
                    inner_braces = 0
                    from_pos = -1
                    spec_val: Optional[str] = None
                    stmt_end = end_pos
                    while scan < n:
                        sc = source[scan]
                        if sc in " \t\r\n":
                            scan += 1
                        elif sc == "/" and scan + 1 < n and source[scan + 1] == "/":
                            nl = source.find("\n", scan + 2)
                            scan = n if nl < 0 else nl + 1
                        elif sc == "/" and scan + 1 < n and source[scan + 1] == "*":
                            ce = source.find("*/", scan + 2)
                            scan = n if ce < 0 else ce + 2
                        elif sc in ("'", '"'):
                            _sv, nxt_scan = _read_js_string(source, scan)
                            scan = nxt_scan if nxt_scan > scan else scan + 1
                        elif sc == "{":
                            inner_braces += 1
                            scan += 1
                        elif sc == "}":
                            inner_braces = max(0, inner_braces - 1)
                            scan += 1
                        elif sc == ";" and inner_braces == 0:
                            break
                        elif inner_braces == 0 and sc in _IDENT_START:
                            kw, kw_end = _read_ident(source, scan)
                            if kw == "from":
                                sp = _skip_ws_and_comments(source, kw_end)
                                sv, sv_end = _read_js_string(source, sp)
                                if sv is not None:
                                    from_pos = scan
                                    spec_val = sv
                                    stmt_end = sv_end
                                    break
                            scan = kw_end
                        else:
                            scan += 1
                    if from_pos >= 0 and spec_val is not None:
                        if spec_val == "bun:test":
                            uses_bun_test = True
                        if not type_only:
                            clause = source[clause_start:from_pos]
                            for ident in _extract_clause_bindings(clause):
                                if ident not in seen:
                                    seen.append(ident)
                        i = stmt_end
                        prev_token = ";"
                        continue
            if prev_token != ".":
                nxt_pos = _skip_ws_and_comments(source, end_pos)
                is_obj_key = prev_token in ("{", ",") and nxt_pos < n and source[nxt_pos] == ":"
                if not is_obj_key:
                    body_refs.add(word)
            i = end_pos
            prev_token = word
            continue
        i += 1
        prev_token = ch
    unreferenced = [ident for ident in seen if ident not in body_refs]
    return unreferenced, uses_bun_test


def _value_import_identifiers(source: str) -> list[str]:
    """提取源码顶层静态值导入的本地标识符（支持多行，跳过注释/字符串/模板字面量及 import type）。"""
    seen, _uses_bun_test = _scan_js_imports(source)
    return seen


_BUN_PRELOAD_CODE = (
    'import { writeSync } from "node:fs";\n'
    "globalThis.__THEMIS_PROBE_ENTERED__ = false;\n"
    "globalThis.__THEMIS_MARK_ENTERED__ = () => { globalThis.__THEMIS_PROBE_ENTERED__ = true; };\n"
    "let emitted = false;\n"
    "function formatOne(sub) {\n"
    '  if (!sub || typeof sub !== "object") return String(sub ?? "");\n'
    '  const pos = sub.position && typeof sub.position === "object" && sub.position.file\n'
    '    ? `${sub.position.file}:${sub.position.line ?? 0}:${sub.position.column ?? 0}: `\n'
    '    : (sub.file ? `${sub.file}:${sub.line ?? 0}:${sub.column ?? 0}: `\n'
    '      : (sub.referrer ? `${sub.referrer}: ` : ""));\n'
    '  const subName = sub.name && sub.name !== "Error" ? `${sub.name}: ` : "";\n'
    '  const subMsg = sub.message !== undefined && String(sub.message) !== "" ? String(sub.message) : String(sub);\n'
    "  return `${pos}${subName}${subMsg}`;\n"
    "}\n"
    "function formatErr(err) {\n"
    '  if (!err || typeof err !== "object") return String(err ?? "");\n'
    '  const base = err.message !== undefined ? String(err.message) : "";\n'
    "  if (Array.isArray(err.errors) && err.errors.length > 0) {\n"
    "    const items = err.errors.slice(0, 6).map((sub) =>\n"
    "      sub && typeof sub === \"object\" && Array.isArray(sub.errors) && sub.errors.length > 0\n"
    "        ? formatErr(sub)\n"
    "        : formatOne(sub)\n"
    "    );\n"
    '    const detail = items.join(" | ");\n'
    '    return base ? `${base} [${detail}]` : detail;\n'
    "  }\n"
    "  if (err.position || err.file || err.referrer) return formatOne(err);\n"
    "  return base || String(err);\n"
    "}\n"
    "function writeEnvelope(kind, errName, errCode, errMsg) {\n"
    "  if (emitted) return;\n"
    "  emitted = true;\n"
    "  const payload = {\n"
    '    ran: "__THEMIS_PROBE_RAN__",\n'
    "    entered: Boolean(globalThis.__THEMIS_PROBE_ENTERED__),\n"
    "    kind,\n"
    '    errName: errName || "",\n'
    '    errCode: errCode || "",\n'
    '    msg: String(errMsg || "").slice(0, 1200),\n'
    "  };\n"
    '  try { writeSync(2, "\\n__THEMIS_ENVELOPE__" + JSON.stringify(payload) + "\\n"); } catch {}\n'
    "}\n"
    'process.on("uncaughtException", (err) => {\n'
    '  const name = err && err.name ? String(err.name) : "Error";\n'
    '  const code = err && err.code ? String(err.code) : "";\n'
    '  writeEnvelope("uncaught", name, code, formatErr(err));\n'
    "  process.exit(1);\n"
    "});\n"
    'process.on("unhandledRejection", (err) => {\n'
    '  const name = err && err.name ? String(err.name) : "Error";\n'
    '  const code = err && err.code ? String(err.code) : "";\n'
    '  writeEnvelope("unhandled", name, code, formatErr(err));\n'
    "  process.exit(1);\n"
    "});\n"
    'process.on("beforeExit", (code) => {\n'
    '  writeEnvelope(code === 0 ? "ok" : "beforeExit", "", "", "");\n'
    "});\n"
    'process.on("exit", (code) => {\n'
    '  writeEnvelope(code === 0 ? "ok" : "exit", "", "", "");\n'
    "});\n"
)


def run_bun_probe(source: str, *, cwd: Optional[str] = None, timeout: int = 60, env: Optional[dict] = None) -> str:
    """跑一段 Bun ESM 探针，严格区分主体前短路与主体后业务断言失败。"""
    if not source or not source.strip():
        raise GateProbeUsageError(f"{TAG_USAGE_ERROR} run_bun_probe: source 为空")
    kept, uses_bun_test = _scan_js_imports(source)
    if uses_bun_test:
        raise GateProbeUsageError(
            f'{TAG_USAGE_ERROR} run_bun_probe: source 含 bun:test 导入，改用 import assert from "node:assert/strict";'
        )
    if cwd is None:
        cwd = str(_find_worktree_root(1) / "ts")

    keep_stmt = f"\nglobalThis.__THEMIS_KEEP__ = [{', '.join(kept)}];\n" if kept else "\n"
    wrapped = f"globalThis.__THEMIS_MARK_ENTERED__?.();\n{source}{keep_stmt}"

    preload_fd, preload_path = tempfile.mkstemp(prefix="themis-bun-preload-", suffix=".mjs")
    probe_path: Optional[str] = None
    try:
        os.close(preload_fd)
        Path(preload_path).write_text(_BUN_PRELOAD_CODE, encoding="utf-8")
        bun = shutil.which("bun") or "bun"
        if len(wrapped) <= _EVAL_MAX_CHARS:
            cmd = [bun, "--preload", preload_path, "--eval", wrapped]
        else:
            probe_fd, probe_path = tempfile.mkstemp(prefix="__themis_bun_probe_", suffix=".ts", dir=cwd)
            os.close(probe_fd)
            Path(probe_path).write_text(wrapped, encoding="utf-8")
            cmd = [bun, "--preload", preload_path, probe_path]
        rc, timed_out, output, _elapsed = run_capture(cmd, cwd, timeout, env)
    finally:
        for path in (preload_path, probe_path):
            if path:
                try:
                    os.unlink(path)
                except Exception:
                    pass

    tail = _tail(output, 12)
    if timed_out:
        raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 超时（{timeout}s）: {tail}")

    envelope = _extract_json_after(output, _ENVELOPE_PREFIX)
    if envelope is None:
        raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 未产出执行信封，退出码 {rc}: {tail}")

    entered = bool(envelope.get("entered", False))
    kind = str(envelope.get("kind", ""))
    err_name = str(envelope.get("errName", ""))
    err_code = str(envelope.get("errCode", ""))

    if rc == 0 and entered and kind == "ok" and not err_name and not err_code:
        return output if PROBE_ENVELOPE_RAN in output else f"{output}\n{PROBE_ENVELOPE_RAN}"

    if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
        raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")

    raise GateProbeShortCircuitError(
        f"{TAG_SHORT_CIRCUIT} run_bun_probe 短路（entered={entered}, kind={kind}, err={err_name}/{err_code}, rc={rc}）: {tail}"
    )


# ---------------------------------------------------------------------------
# Node test probe
# ---------------------------------------------------------------------------

_NODE_REPORTER_CODE = (
    'import { writeSync } from "node:fs";\n'
    "let realTotal = 0;\n"
    "let realPass = 0;\n"
    "let realFail = 0;\n"
    "let realSkip = 0;\n"
    "let nonAssertFailCount = 0;\n"
    "let sawFileSummary = false;\n"
    "const failures = [];\n"
    "function emit() {\n"
    "  const payload = { realTotal, realPass, realFail, realSkip, nonAssertFailCount, sawFileSummary, failures: failures.slice(0, 20) };\n"
    '  try { writeSync(1, "\\n__THEMIS_NODE_SUMMARY__" + JSON.stringify(payload) + "\\n"); } catch {}\n'
    "}\n"
    "export default async function* reporter(source) {\n"
    "  for await (const event of source) {\n"
    '    if (event.type === "test:summary") {\n'
    "      if (event.data && event.data.file) {\n"
    "        sawFileSummary = true;\n"
    "        emit();\n"
    "      }\n"
    "      continue;\n"
    "    }\n"
    '    if (event.type === "test:diagnostic") {\n'
    '      const msg = event.data && typeof event.data.message === "string" ? event.data.message : "";\n'
    '      if (msg.includes("generated asynchronous activity after the test ended")) {\n'
    "        nonAssertFailCount += 1;\n"
    '        failures.push({ name: "<async-activity>", causeName: "Error", causeCode: "ERR_TEST_ASYNC_ACTIVITY" });\n'
    "        emit();\n"
    "      }\n"
    "      continue;\n"
    "    }\n"
    '    if (event.type === "test:pass" || event.type === "test:fail") {\n'
    "      const data = event.data;\n"
    "      if (data && data.name === data.file) {\n"
    '        if (event.type === "test:fail") {\n'
    "          const err = data.details && data.details.error ? data.details.error : null;\n"
    '          if (!err || err.failureType !== "subtestsFailed") {\n'
    '            const inner = err && err.cause && typeof err.cause === "object" ? err.cause : err;\n'
    '            const causeName = inner && inner.name ? String(inner.name) : "";\n'
    '            const causeCode = inner && inner.code ? String(inner.code) : "";\n'
    "            nonAssertFailCount += 1;\n"
    '            failures.push({ name: "<file>", causeName, causeCode });\n'
    "            emit();\n"
    "          }\n"
    "        }\n"
    "        continue;\n"
    "      }\n"
    "      if (data && data.name !== data.file) {\n"
    "        if (Boolean(data.skip) || Boolean(data.todo)) {\n"
    "          realSkip += 1;\n"
    "          emit();\n"
    "          continue;\n"
    "        }\n"
    '        if (event.type === "test:pass") {\n'
    "          realTotal += 1;\n"
    "          realPass += 1;\n"
    "        } else {\n"
    "          const err = data.details && data.details.error ? data.details.error : null;\n"
    '          if (err && err.failureType === "subtestsFailed") {\n'
    "            emit();\n"
    "            continue;\n"
    "          }\n"
    "          realTotal += 1;\n"
    "          realFail += 1;\n"
    '          const inner = err && err.cause && typeof err.cause === "object" ? err.cause : err;\n'
    '          const causeName = inner && inner.name ? String(inner.name) : "";\n'
    '          const causeCode = inner && inner.code ? String(inner.code) : "";\n'
    '          if (causeName !== "AssertionError" && causeCode !== "ERR_ASSERTION") {\n'
    "            nonAssertFailCount += 1;\n"
    "          }\n"
    "          failures.push({\n"
    '            name: data.name || "",\n'
    "            causeName,\n"
    "            causeCode,\n"
    "          });\n"
    "        }\n"
    "        emit();\n"
    "      }\n"
    "    }\n"
    "  }\n"
    "  emit();\n"
    "}\n"
)


def run_node_test_probe(
    source: str,
    *,
    cwd: Optional[str] = None,
    timeout: int = 60,
    env: Optional[dict] = None,
    ext: str = ".test.cjs",
) -> str:
    """用 ``node --test`` 跑探针，排除 ``name===file`` 合成事件，只统计真实子用例。"""
    if not source or not source.strip():
        raise GateProbeUsageError(f"{TAG_USAGE_ERROR} run_node_test_probe: source 为空")
    detected_root = _find_worktree_root(1).resolve()
    if cwd is None:
        cwd = str(detected_root)
        repo_root = detected_root
    else:
        cwd_path = Path(cwd).resolve()
        if cwd_path == detected_root or detected_root in cwd_path.parents:
            repo_root = detected_root
        else:
            repo_root = _git_root_from_dir(cwd_path) or cwd_path

    reporter_fd, reporter_path = tempfile.mkstemp(prefix="themis-node-reporter-", suffix=".mjs")
    probe_path: Optional[str] = None
    try:
        os.close(reporter_fd)
        try:
            probe_fd, probe_path = tempfile.mkstemp(prefix="__themis_node_probe_", suffix=ext, dir=str(cwd))
        except OSError:
            probe_fd, probe_path = tempfile.mkstemp(prefix="themis-node-probe-", suffix=ext)
        os.close(probe_fd)
        Path(probe_path).write_text(source, encoding="utf-8")
        Path(reporter_path).write_text(_NODE_REPORTER_CODE, encoding="utf-8")

        reporter_uri = Path(reporter_path).resolve().as_uri()
        probe_abs = str(Path(probe_path).resolve())

        run_env = dict(env) if env is not None else dict(os.environ)
        if env is None or "THEMIS_REPO_ROOT" not in env:
            run_env["THEMIS_REPO_ROOT"] = repo_root.as_posix()

        node = shutil.which("node") or "node"
        cmd = [node, "--test", f"--test-reporter={reporter_uri}", probe_abs]
        rc, timed_out, output, _elapsed = run_capture(cmd, cwd, timeout, run_env)
    finally:
        for path in (reporter_path, probe_path):
            if path:
                try:
                    os.unlink(path)
                except Exception:
                    pass

    tail = _tail(output, 12)
    if timed_out:
        raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_node_test_probe 超时（{timeout}s）: {tail}")

    summary = _extract_json_after(output, _NODE_SUMMARY_PREFIX)
    if summary is None:
        raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_node_test_probe 无摘要行，退出码 {rc}: {tail}")

    real_total = int(summary.get("realTotal", 0))
    real_fail = int(summary.get("realFail", 0))
    real_skip = int(summary.get("realSkip", 0))
    non_assert_fail_count = int(summary.get("nonAssertFailCount", 0))
    saw_file_summary = bool(summary.get("sawFileSummary", False))
    failures = summary.get("failures", [])

    if real_skip > 0:
        raise GateProbeShortCircuitError(
            f"{TAG_SHORT_CIRCUIT} run_node_test_probe 存在 {real_skip} 条 skip/todo 子用例（禁止跳过）: {tail}"
        )

    if real_total == 0:
        raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_node_test_probe 0 真实子用例（退出码 {rc}）: {tail}")

    if not saw_file_summary:
        raise GateProbeShortCircuitError(
            f"{TAG_SHORT_CIRCUIT} run_node_test_probe 测试文件未正常结束（疑似中途 process.exit 或崩溃，退出码 {rc}）: {tail}"
        )

    if non_assert_fail_count > 0:
        raise GateProbeShortCircuitError(
            f"{TAG_SHORT_CIRCUIT} run_node_test_probe 非断言/钩子/异步失败: {json.dumps(failures[:5], ensure_ascii=False)}: {tail}"
        )

    if rc == 0 and real_fail == 0:
        return f"{output}\n{PROBE_ENVELOPE_RAN}"

    if real_fail > 0 and isinstance(failures, list) and len(failures) > 0:
        all_assert = all(
            (f.get("causeName") == "AssertionError" or f.get("causeCode") == "ERR_ASSERTION")
            for f in failures
        )
        if all_assert:
            raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
        raise GateProbeShortCircuitError(
            f"{TAG_SHORT_CIRCUIT} run_node_test_probe 非断言失败: {json.dumps(failures[:5], ensure_ascii=False)}: {tail}"
        )

    raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_node_test_probe 异常退出码 {rc}: {tail}")


# ---------------------------------------------------------------------------
# Vitest pipeline
# ---------------------------------------------------------------------------

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_VITEST_ASSERT_PREFIX_RE = re.compile(r"^(?:AssertionError|TestingLibraryElementError)\b")
_VITEST_RUNTIME_SHORT_CIRCUIT_RE = re.compile(
    r"^(?:ReferenceError|SyntaxError|TypeError|URIError|EvalError)\b"
    r"|(?:Cannot find module|Cannot find package|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND"
    r"|Failed to resolve import|Failed to load url|The URL must be of scheme file|ENOENT:|Test timed out\b)",
)


class VitestPipelineReport:
    """Vitest JSON 报告封装，fixture setup 阶段绝不抛错，由用例调用 ``assert_case`` 分类判定。"""

    def __init__(
        self,
        json_data=None,
        error: Optional[str] = None,
        output_tail: str = "",
        usage_error: Optional[str] = None,
    ):
        self._json = json_data
        self._error = error
        self._tail = output_tail
        self._usage_error = usage_error

    def assert_case(self, title_substring: str) -> None:
        if self._usage_error:
            raise GateProbeUsageError(f"{TAG_USAGE_ERROR} {self._usage_error}")
        if not isinstance(title_substring, str) or not title_substring:
            raise GateProbeUsageError(f"{TAG_USAGE_ERROR} assert_case: title_substring 不能为空")
        if self._error:
            raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} {self._error}\n{self._tail}")
        if self._json is None or not isinstance(self._json, dict):
            raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} 缺失 Vitest JSON 报告\n{self._tail}")

        results = self._json.get("testResults", [])
        num_total = int(self._json.get("numTotalTests", 0))
        if num_total == 0:
            for suite in results:
                if suite.get("status") == "failed" and not suite.get("assertionResults"):
                    msg = str(suite.get("message", ""))[:300]
                    raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} Vitest 套件导入/转换崩溃: {msg}\n{self._tail}")
        for suite in results:
            if suite.get("status") == "failed" and not suite.get("assertionResults"):
                msg = str(suite.get("message", ""))[:300]
                raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} Vitest 套件级失败: {msg}\n{self._tail}")

        all_cases = []
        matched = []
        for suite in results:
            for item in suite.get("assertionResults", []):
                all_cases.append(item)
                full_name = str(item.get("fullName", ""))
                if title_substring in full_name:
                    matched.append(item)

        if self._json.get("success") is False and all_cases and all(str(item.get("status", "")) == "passed" for item in all_cases):
            raise GateProbeShortCircuitError(
                f"{TAG_SHORT_CIRCUIT} Vitest 套件返回 success=false（疑似 teardown 或未捕获异常）\n{self._tail}"
            )

        if len(matched) == 0:
            all_names = [str(item.get("fullName", "")) for item in all_cases]
            raise GateProbeUsageError(
                f"{TAG_USAGE_ERROR} assert_case({title_substring!r}) 匹配 0 条，可用 fullName: {all_names[:10]}"
            )
        if len(matched) > 1:
            names = [str(item.get("fullName", "")) for item in matched]
            raise GateProbeUsageError(
                f"{TAG_USAGE_ERROR} assert_case({title_substring!r}) 匹配 {len(matched)} 条（歧义）: {names[:10]}"
            )

        case = matched[0]
        status = str(case.get("status", ""))
        if status == "passed":
            return None
        if status == "failed":
            msgs = case.get("failureMessages") or []
            head = ""
            for idx, msg in enumerate(msgs):
                cleaned = _ANSI_RE.sub("", str(msg))
                if idx == 0:
                    head = "\n".join(cleaned.splitlines()[:6])
                non_empty = [ln.strip() for ln in cleaned.splitlines() if ln.strip()]
                first_line = non_empty[0] if non_empty else ""
                if first_line and not _VITEST_ASSERT_PREFIX_RE.match(first_line) and _VITEST_RUNTIME_SHORT_CIRCUIT_RE.search(first_line):
                    msg_head = "\n".join(cleaned.splitlines()[:6])
                    raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} Vitest 探针运行时短路:\n{msg_head}\n{self._tail}")
            raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{head}\n{self._tail}")
        raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} Vitest 用例状态异常 {status!r}: {self._tail}")


def make_vitest_pipeline(
    probe_source: str,
    *,
    probe_ext: str = ".test.tsx",
    web_subdir: str = "desktop/web",
    timeout: int = 120,
    run_build: bool = False,
):
    """生成名为 ``pipeline`` 的 session 级 pytest fixture，自动接入调用模块可能已被 memo 包装的 ``run_capture``。"""
    import pytest as _pytest

    frame = inspect.currentframe()
    caller_file: Optional[str] = None
    try:
        if frame is not None and frame.f_back is not None:
            caller_globals = frame.f_back.f_globals
            raw_file = caller_globals.get("__file__") or frame.f_back.f_code.co_filename
            if isinstance(raw_file, str):
                caller_file = raw_file
        else:
            caller_globals = {}
    finally:
        del frame

    @_pytest.fixture(scope="session")
    def pipeline():
        if not probe_source or not probe_source.strip():
            return VitestPipelineReport(usage_error="make_vitest_pipeline: probe_source 为空")

        env_root = os.environ.get("THEMIS_WORKTREE_ROOT")
        if env_root:
            worktree = Path(env_root)
        else:
            worktree = _worktree_root_from_file(caller_file) or _find_worktree_root(1)
        web_dir = worktree / web_subdir
        probe_dir = web_dir / "gate-probe"
        created_probe_dir = not probe_dir.exists()
        unique = f"{time.time_ns()}_{os.getpid()}"
        probe_name = f"__themis_gate_probe_{unique}{probe_ext}"
        probe_file = probe_dir / probe_name
        json_path: Optional[str] = None

        runner = caller_globals.get("run_capture")
        if not callable(runner):
            runner = run_capture

        def cleanup() -> None:
            targets = [probe_file]
            if json_path is not None:
                targets.append(Path(json_path))
            for target in targets:
                try:
                    target.unlink()
                except OSError:
                    pass
            if created_probe_dir:
                try:
                    probe_dir.rmdir()
                except OSError:
                    pass

        try:
            json_fd, json_path = tempfile.mkstemp(prefix="themis-vitest-json-", suffix=".json")
            os.close(json_fd)
            for directory in (web_dir, probe_dir):
                if directory.is_dir():
                    for entry in directory.iterdir():
                        if entry.is_file() and entry.name.startswith("__themis_gate_probe_"):
                            try:
                                entry.unlink()
                            except OSError:
                                pass

            npm = shutil.which("npm") or "npm"
            if run_build:
                b_rc, b_to, b_out, _b_el = runner([npm, "run", "build"], str(web_dir), timeout)
                if b_to:
                    return VitestPipelineReport(error=f"npm run build 超时（{timeout}s）", output_tail=_tail(b_out, 10))
                if b_rc != 0:
                    return VitestPipelineReport(error=f"npm run build 失败（退出码 {b_rc}）", output_tail=_tail(b_out, 10))

            probe_dir.mkdir(parents=True, exist_ok=True)
            probe_file.write_text(probe_source, encoding="utf-8")

            rc, to, out, _el = runner(
                [npm, "test", "--", f"gate-probe/{probe_name}", "--reporter=json", f"--outputFile={json_path}"],
                str(web_dir),
                timeout,
            )
            if to:
                return VitestPipelineReport(error=f"Vitest 超时（{timeout}s）", output_tail=_tail(out, 10))

            json_file = Path(json_path)
            if not json_file.is_file() or json_file.stat().st_size == 0:
                return VitestPipelineReport(error=f"Vitest 未产出 JSON 报告（退出码 {rc}）", output_tail=_tail(out, 10))

            try:
                data = json.loads(json_file.read_text(encoding="utf-8"))
            except Exception as exc:
                return VitestPipelineReport(error=f"Vitest JSON 解析失败: {exc}", output_tail=_tail(out, 10))

            return VitestPipelineReport(json_data=data, output_tail=_tail(out, 10))
        except Exception as exc:
            return VitestPipelineReport(error=f"Vitest pipeline 执行异常: {exc}")
        finally:
            cleanup()

    pipeline.__name__ = "pipeline"
    pipeline.__qualname__ = "pipeline"
    return pipeline


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _extract_json_after(output: str, marker: str) -> Optional[dict]:
    pos = len(output)
    while True:
        idx = output.rfind(marker, 0, pos)
        if idx < 0:
            return None
        rest = output[idx + len(marker):]
        line = rest.split("\n", 1)[0].strip()
        try:
            parsed = json.loads(line)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
        pos = idx


def _tail(text: str, lines: int = 10) -> str:
    return "\n".join(text.splitlines()[-lines:])
