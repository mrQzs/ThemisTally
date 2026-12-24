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
    elapsed = time.monotonic() - start
    try:
        with open(tmp_path, "rb") as fh:
            raw = fh.read()
    finally:
        try:
            os.unlink(tmp_path)
        except Exception:
            pass
    output = raw.decode("utf-8", errors="replace")
    return (returncode, timed_out, output, elapsed)


def _run_split_files(argv, cwd, timeout, env=None):
    """私有分流执行器：stdout 与 stderr 分别落盘，返回 ``(returncode, timed_out, stdout, stderr, elapsed)``。"""
    out_fd, out_path = tempfile.mkstemp(prefix="themis-probe-out-")
    err_fd, err_path = tempfile.mkstemp(prefix="themis-probe-err-")
    start = time.monotonic()
    timed_out = False
    try:
        kwargs: dict[str, Any] = dict(
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            stdout=out_fd,
            stderr=err_fd,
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
        for fd in (out_fd, err_fd):
            try:
                os.close(fd)
            except Exception:
                pass
    elapsed = time.monotonic() - start
    try:
        stdout_text = Path(out_path).read_bytes().decode("utf-8", errors="replace")
        stderr_text = Path(err_path).read_bytes().decode("utf-8", errors="replace")
    finally:
        for path in (out_path, err_path):
            try:
                os.unlink(path)
            except Exception:
                pass
    return (returncode, timed_out, stdout_text, stderr_text, elapsed)


# ---------------------------------------------------------------------------
# _find_worktree_root（严禁从 gate_probe.__file__ 反推被测 worktree）
# ---------------------------------------------------------------------------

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
            filename = caller.f_code.co_filename
            if filename and not filename.startswith("<"):
                try:
                    resolved = Path(filename).resolve()
                except OSError:
                    resolved = None
                if resolved is not None and resolved != _SELF_FILE:
                    directory = resolved.parent
                    while True:
                        if (directory / ".git").exists():
                            return directory
                        parent = directory.parent
                        if parent == directory:
                            break
                        directory = parent
            caller = caller.f_back
    finally:
        del frame
    return Path.cwd()


# ---------------------------------------------------------------------------
# Bun probe
# ---------------------------------------------------------------------------

_BUN_TEST_IMPORT_RE = re.compile(
    r"""(?:import\s+(?:[^'"]*?\s+from\s+)?['"]bun:test['"]|require\s*\(\s*['"]bun:test['"]\s*\))""",
    re.DOTALL,
)
_STATIC_IMPORT_RE = re.compile(
    r"""^[ \t]*import[ \t]+(?!type\b)(.+?)[ \t]+from[ \t]+['"][^'"]+['"][ \t]*;?""",
    re.MULTILINE,
)
_IDENT_RE = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")


def _value_import_identifiers(source: str) -> list[str]:
    """提取源码顶层静态值导入的本地标识符（跳过 ``import type`` 与 ``{ type X }``），防止 Bun 裁剪未用导入。"""
    seen: list[str] = []
    for match in _STATIC_IMPORT_RE.finditer(source):
        clause = match.group(1).strip()
        if not clause:
            continue
        brace_start = clause.find("{")
        brace_end = clause.rfind("}")
        before_brace = clause[:brace_start].strip().rstrip(",").strip() if brace_start >= 0 else clause
        if before_brace:
            ns_match = re.match(r"^\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$", before_brace)
            if ns_match:
                name = ns_match.group(1)
                if name not in seen:
                    seen.append(name)
            elif _IDENT_RE.match(before_brace) and before_brace not in seen:
                seen.append(before_brace)
        if brace_start >= 0 and brace_end > brace_start:
            inside = clause[brace_start + 1:brace_end]
            for raw_item in inside.split(","):
                item = raw_item.strip()
                if not item or item.startswith("type ") or item.startswith("type\t"):
                    continue
                parts = re.split(r"\s+as\s+", item)
                local_name = parts[-1].strip()
                if _IDENT_RE.match(local_name) and local_name not in seen:
                    seen.append(local_name)
    return seen


_BUN_PRELOAD_CODE = (
    'import { writeSync } from "node:fs";\n'
    "globalThis.__THEMIS_PROBE_ENTERED__ = false;\n"
    "globalThis.__THEMIS_MARK_ENTERED__ = () => { globalThis.__THEMIS_PROBE_ENTERED__ = true; };\n"
    "let emitted = false;\n"
    "function writeEnvelope(kind, errName, errCode, errMsg) {\n"
    "  if (emitted) return;\n"
    "  emitted = true;\n"
    "  const payload = {\n"
    '    ran: "__THEMIS_PROBE_RAN__",\n'
    "    entered: Boolean(globalThis.__THEMIS_PROBE_ENTERED__),\n"
    "    kind,\n"
    '    errName: errName || "",\n'
    '    errCode: errCode || "",\n'
    '    msg: String(errMsg || "").slice(0, 500),\n'
    "  };\n"
    '  try { writeSync(2, "\\n__THEMIS_ENVELOPE__" + JSON.stringify(payload) + "\\n"); } catch {}\n'
    "}\n"
    'process.on("uncaughtException", (err) => {\n'
    '  const name = err && err.name ? String(err.name) : "Error";\n'
    '  const code = err && err.code ? String(err.code) : "";\n'
    '  writeEnvelope("uncaught", name, code, err && err.message !== undefined ? err.message : err);\n'
    "  process.exit(1);\n"
    "});\n"
    'process.on("unhandledRejection", (err) => {\n'
    '  const name = err && err.name ? String(err.name) : "Error";\n'
    '  const code = err && err.code ? String(err.code) : "";\n'
    '  writeEnvelope("unhandled", name, code, err && err.message !== undefined ? err.message : err);\n'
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
    if _BUN_TEST_IMPORT_RE.search(source):
        raise GateProbeUsageError(
            f'{TAG_USAGE_ERROR} run_bun_probe: source 含 bun:test 导入，改用 import assert from "node:assert/strict";'
        )
    if cwd is None:
        cwd = str(_find_worktree_root(1) / "ts")

    kept = _value_import_identifiers(source)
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
    "const failures = [];\n"
    "function emit() {\n"
    "  const payload = { realTotal, realPass, realFail, failures: failures.slice(0, 20) };\n"
    '  try { writeSync(1, "__THEMIS_NODE_SUMMARY__" + JSON.stringify(payload) + "\\n"); } catch {}\n'
    "}\n"
    "export default async function* reporter(source) {\n"
    "  for await (const event of source) {\n"
    '    if (event.type === "test:pass" || event.type === "test:fail") {\n'
    "      const data = event.data;\n"
    "      if (data && data.name !== data.file) {\n"
    "        realTotal += 1;\n"
    '        if (event.type === "test:pass") {\n'
    "          realPass += 1;\n"
    "        } else {\n"
    "          realFail += 1;\n"
    "          const err = data.details && data.details.error ? data.details.error : null;\n"
    "          const inner = err && err.cause ? err.cause : null;\n"
    "          failures.push({\n"
    '            name: data.name || "",\n'
    '            causeName: inner && inner.name ? String(inner.name) : "",\n'
    '            causeCode: inner && inner.code ? String(inner.code) : "",\n'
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
    if cwd is None:
        cwd = str(_find_worktree_root(1))
    worktree_root = Path(cwd).resolve()

    reporter_fd, reporter_path = tempfile.mkstemp(prefix="themis-node-reporter-", suffix=".mjs")
    probe_fd, probe_path = tempfile.mkstemp(prefix="themis-node-probe-", suffix=ext)
    try:
        os.close(reporter_fd)
        os.close(probe_fd)
        Path(probe_path).write_text(source, encoding="utf-8")
        Path(reporter_path).write_text(_NODE_REPORTER_CODE, encoding="utf-8")

        reporter_uri = Path(reporter_path).resolve().as_uri()
        probe_abs = str(Path(probe_path).resolve())

        run_env = dict(env) if env is not None else dict(os.environ)
        run_env["THEMIS_REPO_ROOT"] = worktree_root.as_posix()

        node = shutil.which("node") or "node"
        cmd = [node, "--test", f"--test-reporter={reporter_uri}", probe_abs]
        rc, timed_out, output, _elapsed = run_capture(cmd, cwd, timeout, run_env)
    finally:
        for path in (reporter_path, probe_path):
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
    failures = summary.get("failures", [])

    if real_total == 0:
        raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_node_test_probe 0 真实子用例（退出码 {rc}）: {tail}")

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

class VitestPipelineReport:
    """Vitest JSON 报告封装，fixture setup 阶段绝不抛错，由用例调用 ``assert_case`` 分类判定。"""

    def __init__(self, json_data=None, error: Optional[str] = None, output_tail: str = ""):
        self._json = json_data
        self._error = error
        self._tail = output_tail

    def assert_case(self, title_substring: str) -> None:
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
                if title_substring == "" or title_substring in full_name:
                    matched.append(item)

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
            head = "\n".join(str(msgs[0]).splitlines()[:6]) if msgs else ""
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
    try:
        caller_globals = frame.f_back.f_globals if frame is not None and frame.f_back is not None else {}
    finally:
        del frame

    @_pytest.fixture(scope="session")
    def pipeline():
        worktree = _find_worktree_root(1)
        web_dir = worktree / web_subdir
        probe_dir = web_dir / "gate-probe"
        created_probe_dir = not probe_dir.exists()
        unique = f"{time.time_ns()}_{os.getpid()}"
        probe_name = f"__themis_gate_probe_{unique}{probe_ext}"
        probe_file = probe_dir / probe_name
        json_fd, json_path = tempfile.mkstemp(prefix="themis-vitest-json-", suffix=".json")
        os.close(json_fd)

        runner = caller_globals.get("run_capture")
        if not callable(runner):
            runner = run_capture

        def cleanup() -> None:
            for target in (probe_file, Path(json_path)):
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
            for directory in (web_dir, probe_dir):
                if directory.is_dir():
                    for entry in directory.iterdir():
                        if entry.is_file() and entry.name.startswith("__themis_gate_probe_"):
                            try:
                                entry.unlink()
                            except OSError:
                                pass

            probe_dir.mkdir(parents=True, exist_ok=True)
            probe_file.write_text(probe_source, encoding="utf-8")

            npm = shutil.which("npm") or "npm"
            if run_build:
                b_rc, b_to, b_out, _b_el = runner([npm, "run", "build"], str(web_dir), timeout)
                if b_to:
                    return VitestPipelineReport(error=f"npm run build 超时（{timeout}s）", output_tail=_tail(b_out, 10))
                if b_rc != 0:
                    return VitestPipelineReport(error=f"npm run build 失败（退出码 {b_rc}）", output_tail=_tail(b_out, 10))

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
    idx = output.rfind(marker)
    if idx < 0:
        return None
    rest = output[idx + len(marker):]
    line = rest.split("\n", 1)[0].strip()
    try:
        parsed = json.loads(line)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _tail(text: str, lines: int = 10) -> str:
    return "\n".join(text.splitlines()[-lines:])
