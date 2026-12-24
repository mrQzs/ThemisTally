"""T109 探针库完整测试：覆盖 run_capture 4 元组与 memo 兼容、Bun/Node/Vitest 探针分类与清理。"""

import inspect
import json
import os
import sys
import types
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
TS_DIR = REPO_ROOT / "ts"
WEB_DIR = REPO_ROOT / "desktop" / "web"

import conftest
import gate_probe


def test_conftest_injects_scripts_hub_and_imports_gate_probe():
    """B1/D03：conftest.py 已把当前 worktree 的 scripts/hub 注入 sys.path。"""
    expected_dir = str((REPO_ROOT / "scripts" / "hub").resolve())
    resolved_paths = [str(Path(p).resolve()) for p in sys.path if p]
    assert expected_dir in resolved_paths
    assert Path(gate_probe.__file__).resolve() == (REPO_ROOT / "scripts" / "hub" / "gate_probe.py").resolve()


def test_run_capture_signature_and_memo_gate_runs_compatibility():
    """B1/D01：run_capture 签名精确为 ['argv', 'cwd', 'timeout', 'env']，能被 conftest.memo_gate_runs 包装并返回可下标 4 元组。"""
    sig = inspect.signature(gate_probe.run_capture)
    assert list(sig.parameters.keys()) == ["argv", "cwd", "timeout", "env"]
    assert sig.parameters["env"].default is None

    mod_name = "_synthetic_test_gate_t9999_baseline"
    mod = types.ModuleType(mod_name)
    mod.__file__ = str(REPO_ROOT / "tests" / "test_gate_t9999_baseline.py")
    mod.run_capture = gate_probe.run_capture
    sys.modules[mod_name] = mod
    try:
        wrapped = conftest.memo_gate_runs()
        assert wrapped >= 1
        assert hasattr(mod.run_capture, "__wrapped__")
        result = mod.run_capture(
            [sys.executable, "-c", "import sys; print('memo-ok'); print('memo-err', file=sys.stderr)"],
            str(REPO_ROOT),
            15,
        )
        assert isinstance(result, tuple) and len(result) == 4
        assert result[0] == 0
        assert result[1] is False
        assert "memo-ok" in result[2] and "memo-err" in result[2]
        assert isinstance(result[3], float) and result[3] >= 0.0
    finally:
        sys.modules.pop(mod_name, None)


def test_run_capture_timeout_and_env_override():
    """B1：环境变量覆盖 + 超时杀进程树并保留超时前输出。"""
    env = dict(os.environ)
    env["T109_TEST_VAR"] = "custom_value_99"
    rc, timed_out, out, elapsed = gate_probe.run_capture(
        [sys.executable, "-c", "import os; print(os.environ['T109_TEST_VAR'])"],
        str(REPO_ROOT),
        10,
        env,
    )
    assert rc == 0 and timed_out is False and "custom_value_99" in out and isinstance(elapsed, float)

    rc2, timed_out2, out2, elapsed2 = gate_probe.run_capture(
        [sys.executable, "-c", "import time; print('before-timeout', flush=True); time.sleep(30)"],
        str(REPO_ROOT),
        1,
    )
    assert rc2 is None and timed_out2 is True
    assert "before-timeout" in out2
    assert isinstance(elapsed2, float) and elapsed2 >= 0.8


def test_constants_exceptions_and_worktree_root(tmp_path, monkeypatch):
    """B1：常量、异常继承关系及 _find_worktree_root 解析顺序。"""
    assert gate_probe.PROBE_ENVELOPE_RAN == "__THEMIS_PROBE_RAN__"
    assert gate_probe.TAG_BEHAVIORAL_FAIL == "[THEMIS:BEHAVIORAL_ASSERT_FAIL]"
    assert gate_probe.TAG_SHORT_CIRCUIT == "[THEMIS:SHORT_CIRCUIT]"
    assert gate_probe.TAG_USAGE_ERROR == "[THEMIS:PROBE_" + "USAGE_ERROR]"

    assert issubclass(gate_probe.GateProbeShortCircuitError, RuntimeError)
    assert issubclass(gate_probe.GateProbeUsageError, RuntimeError)
    assert not issubclass(gate_probe.GateProbeShortCircuitError, AssertionError)
    assert not issubclass(gate_probe.GateProbeUsageError, AssertionError)

    monkeypatch.setenv("THEMIS_WORKTREE_ROOT", str(tmp_path))
    assert gate_probe._find_worktree_root(0) == tmp_path

    monkeypatch.delenv("THEMIS_WORKTREE_ROOT", raising=False)
    fake_wt = tmp_path / "wt"
    (fake_wt / "tests").mkdir(parents=True)
    (fake_wt / ".git").write_text("gitdir: /some/where\n", encoding="utf-8")

    def fake_caller():
        return gate_probe._find_worktree_root(0)

    fake_caller.__code__ = fake_caller.__code__.replace(co_filename=str(fake_wt / "tests" / "test_demo.py"))
    assert fake_caller() == fake_wt


def test_bun_probe_usage_short_circuit_behavioral_and_pass():
    """B2：Bun 探针全分类（用法错、缺模块、缺导出、语法错、运行时非断言错、同步/异步断言失败、通过）。"""
    with pytest.raises(gate_probe.GateProbeUsageError) as exc_empty:
        gate_probe.run_bun_probe("   \n", cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_USAGE_ERROR in str(exc_empty.value)

    with pytest.raises(gate_probe.GateProbeUsageError) as exc_bun_test:
        gate_probe.run_bun_probe('import { test } from "bun:test";', cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_USAGE_ERROR in str(exc_bun_test.value)

    with pytest.raises(gate_probe.GateProbeUsageError) as exc_req_bun_test:
        gate_probe.run_bun_probe('const t = require("bun:test");', cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_USAGE_ERROR in str(exc_req_bun_test.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_missing:
        gate_probe.run_bun_probe('import { missing } from "./__themis_t109_missing__.ts";', cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_missing.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_export:
        gate_probe.run_bun_probe('import { definitelyMissingExport } from "node:path";', cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_export.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_syntax:
        gate_probe.run_bun_probe("const broken = (;", cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_syntax.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_ref:
        gate_probe.run_bun_probe('import assert from "node:assert/strict"; console.log(undeclaredSymbolXyz);', cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_ref.value)

    with pytest.raises(AssertionError) as exc_sync_assert:
        gate_probe.run_bun_probe('import assert from "node:assert/strict"; assert.equal(2, 3);', cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_BEHAVIORAL_FAIL in str(exc_sync_assert.value)
    assert gate_probe.PROBE_ENVELOPE_RAN in str(exc_sync_assert.value)

    with pytest.raises(AssertionError) as exc_async_assert:
        gate_probe.run_bun_probe(
            'import assert from "node:assert/strict"; await Promise.resolve(); assert.equal("a", "b");',
            cwd=str(TS_DIR),
            timeout=15,
        )
    assert gate_probe.TAG_BEHAVIORAL_FAIL in str(exc_async_assert.value)
    assert gate_probe.PROBE_ENVELOPE_RAN in str(exc_async_assert.value)

    ok_out = gate_probe.run_bun_probe(
        'import type { PyDict } from "@themis/base/pyjson";\n'
        'import assert from "node:assert/strict";\n'
        'assert.equal(1 + 1, 2);\n'
        'console.log("bun-probe-ok");',
        cwd=str(TS_DIR),
        timeout=15,
    )
    assert isinstance(ok_out, str) and "bun-probe-ok" in ok_out and gate_probe.PROBE_ENVELOPE_RAN in ok_out


def test_node_test_probe_usage_short_circuit_behavioral_and_pass():
    """B2：Node test 探针全分类（空源码、0 子用例、process.exit(1)、语法错、缺模块、断言失败、通过）。"""
    with pytest.raises(gate_probe.GateProbeUsageError) as exc_empty:
        gate_probe.run_node_test_probe("  ", cwd=str(REPO_ROOT), timeout=15)
    assert gate_probe.TAG_USAGE_ERROR in str(exc_empty.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_zero:
        gate_probe.run_node_test_probe('require("node:fs");', cwd=str(REPO_ROOT), timeout=15)
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_zero.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_exit:
        gate_probe.run_node_test_probe("process.exit(1);", cwd=str(REPO_ROOT), timeout=15)
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_exit.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_syntax:
        gate_probe.run_node_test_probe("const a = (;", cwd=str(REPO_ROOT), timeout=15)
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_syntax.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_missing:
        gate_probe.run_node_test_probe(
            'const test = require("node:test"); test("m", () => require("./__missing_cjs_xyz__"));',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_missing.value)

    with pytest.raises(AssertionError) as exc_assert:
        gate_probe.run_node_test_probe(
            'const test = require("node:test"); const assert = require("node:assert/strict");\n'
            'test("bad", () => assert.strictEqual(10, 20));',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_BEHAVIORAL_FAIL in str(exc_assert.value)
    assert gate_probe.PROBE_ENVELOPE_RAN in str(exc_assert.value)

    ok_out = gate_probe.run_node_test_probe(
        'const test = require("node:test"); const assert = require("node:assert/strict");\n'
        'test("ok", () => assert.strictEqual(require("node:fs").existsSync(process.env.THEMIS_REPO_ROOT), true));',
        cwd=str(REPO_ROOT),
        timeout=15,
    )
    assert isinstance(ok_out, str) and gate_probe.PROBE_ENVELOPE_RAN in ok_out


def test_vitest_pipeline_report_classification_matrix():
    """B3：VitestPipelineReport.assert_case 覆盖全部错误、套件崩溃、0/多匹配、通过、失败、跳过分类。"""
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as e_err:
        gate_probe.VitestPipelineReport(error="Vitest 超时", output_tail="tail").assert_case("any")
    assert gate_probe.TAG_SHORT_CIRCUIT in str(e_err.value)

    suite_crash = {
        "numTotalTests": 0,
        "testResults": [{"status": "failed", "message": "Failed to resolve import ./missing", "assertionResults": []}],
    }
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as e_crash:
        gate_probe.VitestPipelineReport(json_data=suite_crash).assert_case("case")
    assert gate_probe.TAG_SHORT_CIRCUIT in str(e_crash.value)
    assert "Failed to resolve import" in str(e_crash.value)

    normal = {
        "numTotalTests": 4,
        "testResults": [
            {
                "status": "failed",
                "message": "",
                "assertionResults": [
                    {"fullName": "suite alpha passes", "status": "passed", "failureMessages": []},
                    {"fullName": "suite alpha fails", "status": "failed", "failureMessages": ["AssertionError: expected 1 to be 2"]},
                    {"fullName": "suite skipped item", "status": "skipped", "failureMessages": []},
                ],
            }
        ],
    }
    report = gate_probe.VitestPipelineReport(json_data=normal)
    assert report.assert_case("alpha passes") is None

    with pytest.raises(AssertionError) as e_fail:
        report.assert_case("alpha fails")
    assert gate_probe.TAG_BEHAVIORAL_FAIL in str(e_fail.value)
    assert gate_probe.PROBE_ENVELOPE_RAN in str(e_fail.value)

    with pytest.raises(gate_probe.GateProbeUsageError) as e_zero:
        report.assert_case("nonexistent case")
    assert gate_probe.TAG_USAGE_ERROR in str(e_zero.value)

    with pytest.raises(gate_probe.GateProbeUsageError) as e_multi:
        report.assert_case("alpha")
    assert gate_probe.TAG_USAGE_ERROR in str(e_multi.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as e_skip:
        report.assert_case("skipped item")
    assert gate_probe.TAG_SHORT_CIRCUIT in str(e_skip.value)


def test_make_vitest_pipeline_fixture_uses_caller_run_capture_and_cleans_up(tmp_path, monkeypatch):
    """B3：make_vitest_pipeline 返回名为 pipeline 的 fixture，接入调用模块 run_capture、清理残留与新建空目录且 setup 不抛错。"""
    web_dir = tmp_path / "desktop" / "web"
    web_dir.mkdir(parents=True)
    stale_root = web_dir / "__themis_gate_probe_old.test.tsx"
    stale_root.write_text("// stale", encoding="utf-8")

    monkeypatch.setenv("THEMIS_WORKTREE_ROOT", str(tmp_path))
    calls = []

    def spy_run_capture(argv, cwd, timeout, env=None):
        calls.append((argv, cwd, timeout))
        out_arg = [a for a in argv if str(a).startswith("--outputFile=")][0]
        json_file = Path(out_arg.split("=", 1)[1])
        json_file.write_text(
            json.dumps(
                {
                    "numTotalTests": 1,
                    "testResults": [
                        {
                            "status": "passed",
                            "message": "",
                            "assertionResults": [{"fullName": "spy case ok", "status": "passed", "failureMessages": []}],
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        return (0, False, "ok", 0.05)

    # 在模块级临时放入 run_capture，确认 pipeline 动态读取调用模块的 run_capture
    monkeypatch.setitem(globals(), "run_capture", spy_run_capture)
    fixture_fn = gate_probe.make_vitest_pipeline('it("spy case ok", () => {});')
    assert fixture_fn.__name__ == "pipeline"
    raw_fn = fixture_fn.__wrapped__ if hasattr(fixture_fn, "__wrapped__") else fixture_fn._get_wrapped_function()
    report = raw_fn()
    assert len(calls) == 1
    assert report.assert_case("spy case ok") is None
    assert not stale_root.exists()
    assert not (web_dir / "gate-probe").exists()


def test_make_vitest_pipeline_real_vitest_smoke(monkeypatch):
    """B3：真实运行 desktop/web 下的 Vitest 2.1.8，验证通过/业务断言失败/清理无残留。"""
    if not (WEB_DIR / "node_modules").is_dir():
        pytest.skip("desktop/web/node_modules 未安装")
    monkeypatch.setenv("THEMIS_WORKTREE_ROOT", str(REPO_ROOT))
    probe_src = (
        'import { describe, it, expect } from "vitest";\n'
        'describe("t109 smoke", () => {\n'
        '  it("passes cleanly", () => { expect(1 + 1).toBe(2); });\n'
        '  it("fails behaviorally", () => { expect(1 + 1).toBe(3); });\n'
        "});\n"
    )
    fixture_fn = gate_probe.make_vitest_pipeline(probe_src, timeout=60)
    raw_fn = fixture_fn.__wrapped__ if hasattr(fixture_fn, "__wrapped__") else fixture_fn._get_wrapped_function()
    report = raw_fn()
    assert report.assert_case("passes cleanly") is None
    with pytest.raises(AssertionError) as exc_fail:
        report.assert_case("fails behaviorally")
    assert gate_probe.TAG_BEHAVIORAL_FAIL in str(exc_fail.value)
    assert gate_probe.PROBE_ENVELOPE_RAN in str(exc_fail.value)
    leftovers = [p.name for p in WEB_DIR.iterdir() if p.name.startswith("__themis_gate_probe_")]
    probe_dir = WEB_DIR / "gate-probe"
    if probe_dir.is_dir():
        leftovers += [p.name for p in probe_dir.iterdir() if p.name.startswith("__themis_gate_probe_")]
    assert leftovers == []
