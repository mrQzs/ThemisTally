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

    # Multi-line unused imports must NOT be elided by Bun 1.4.2
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_ml_missing:
        gate_probe.run_bun_probe(
            'import {\n  missingA,\n  missingB,\n} from "./__themis_multiline_missing__.ts";\n'
            'import assert from "node:assert/strict";\n'
            "assert.equal(1, 2);\n",
            cwd=str(TS_DIR),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_ml_missing.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_ml_export:
        gate_probe.run_bun_probe(
            'import {\n  definitelyMissingMultilineExport\n} from "node:path";\n'
            'import assert from "node:assert/strict";\n'
            "assert.equal(1, 2);\n",
            cwd=str(TS_DIR),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_ml_export.value)

    # Dynamic import("bun:test") must be rejected as usage error
    with pytest.raises(gate_probe.GateProbeUsageError) as exc_dyn_bun_test:
        gate_probe.run_bun_probe('await import("bun:test");', cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_USAGE_ERROR in str(exc_dyn_bun_test.value)

    # Import-like text inside template literals, block comments, and strings must NOT break valid probes
    tricky_ok = gate_probe.run_bun_probe(
        'import assert from "node:assert/strict";\n'
        '/*\nimport { commentedOutMissing } from "./never.ts";\n*/\n'
        'const tpl = `\nimport { fakeInTemplate } from "./never.ts";\n`;\n'
        'const mention = \'import { test } from "bun:test"\';\n'
        'assert.ok(tpl.includes("fakeInTemplate") && mention.includes("bun:test"));\n',
        cwd=str(TS_DIR),
        timeout=15,
    )
    assert gate_probe.PROBE_ENVELOPE_RAN in tricky_ok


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

    # Relative require("./...") resolves against cwd, not %TEMP%
    rel_out = gate_probe.run_node_test_probe(
        'const test = require("node:test"); const assert = require("node:assert/strict");\n'
        'test("rel", () => { const pkg = require("./desktop/web/package.json"); assert.equal(pkg.name, "themistally-desktop-web"); });',
        cwd=str(REPO_ROOT),
        timeout=15,
    )
    assert gate_probe.PROBE_ENVELOPE_RAN in rel_out

    # Subdirectory cwd still injects worktree root as THEMIS_REPO_ROOT
    sub_out = gate_probe.run_node_test_probe(
        'const test = require("node:test"); const assert = require("node:assert/strict");\n'
        'const path = require("node:path");\n'
        'test("subdir", () => {\n'
        '  const pkg = require("./package.json");\n'
        '  assert.ok(pkg.name);\n'
        '  assert.equal(path.resolve(process.env.THEMIS_REPO_ROOT), path.resolve("..", ".."));\n'
        "});",
        cwd=str(REPO_ROOT / "desktop" / "shell"),
        timeout=15,
    )
    assert gate_probe.PROBE_ENVELOPE_RAN in sub_out

    # Nested describe/it behavioral assertion failure must classify as AssertionError, not ShortCircuit
    with pytest.raises(AssertionError) as exc_nested:
        gate_probe.run_node_test_probe(
            'const { describe, it } = require("node:test"); const assert = require("node:assert/strict");\n'
            'describe("suite", () => { it("inner", () => assert.strictEqual(1, 2)); });',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_BEHAVIORAL_FAIL in str(exc_nested.value)
    assert gate_probe.PROBE_ENVELOPE_RAN in str(exc_nested.value)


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
        "numTotalTests": 6,
        "testResults": [
            {
                "status": "failed",
                "message": "",
                "assertionResults": [
                    {"fullName": "suite alpha passes", "status": "passed", "failureMessages": []},
                    {"fullName": "suite alpha fails", "status": "failed", "failureMessages": ["AssertionError: expected 1 to be 2"]},
                    {"fullName": "suite skipped item", "status": "skipped", "failureMessages": []},
                    {"fullName": "suite ref bug", "status": "failed", "failureMessages": ["ReferenceError: badVar is not defined\n  at test.tsx:3:1"]},
                    {"fullName": "suite url bug", "status": "failed", "failureMessages": ["TypeError: The URL must be of scheme file\n  at readFileSync"]},
                    {"fullName": "suite rtl miss", "status": "failed", "failureMessages": ["TestingLibraryElementError: Unable to find an element with the text: Hello"]},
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

    with pytest.raises(AssertionError) as e_rtl:
        report.assert_case("rtl miss")
    assert gate_probe.TAG_BEHAVIORAL_FAIL in str(e_rtl.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as e_ref:
        report.assert_case("ref bug")
    assert gate_probe.TAG_SHORT_CIRCUIT in str(e_ref.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as e_url:
        report.assert_case("url bug")
    assert gate_probe.TAG_SHORT_CIRCUIT in str(e_url.value)

    with pytest.raises(gate_probe.GateProbeUsageError) as e_empty_sel:
        report.assert_case("")
    assert gate_probe.TAG_USAGE_ERROR in str(e_empty_sel.value)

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

    # run_build=True must invoke npm run build BEFORE writing the temp probe file
    build_saw_probe = []

    def spy_build_then_test(argv, cwd, timeout, env=None):
        if len(argv) >= 3 and argv[1:3] == ["run", "build"]:
            probe_dir = Path(cwd) / "gate-probe"
            present = list(probe_dir.glob("__themis_gate_probe_*")) if probe_dir.is_dir() else []
            build_saw_probe.append(len(present))
            return (0, False, "build-ok", 0.02)
        return spy_run_capture(argv, cwd, timeout, env)

    monkeypatch.setitem(globals(), "run_capture", spy_build_then_test)
    fix_build = gate_probe.make_vitest_pipeline('it("spy case ok", () => {});', run_build=True)
    raw_build = fix_build.__wrapped__ if hasattr(fix_build, "__wrapped__") else fix_build._get_wrapped_function()
    rep_build = raw_build()
    assert build_saw_probe == [0]
    assert rep_build.assert_case("spy case ok") is None

    # Empty probe_source must classify as usage error on assert_case without failing fixture setup
    fix_empty = gate_probe.make_vitest_pipeline("   \n")
    raw_empty = fix_empty.__wrapped__ if hasattr(fix_empty, "__wrapped__") else fix_empty._get_wrapped_function()
    rep_empty = raw_empty()
    with pytest.raises(gate_probe.GateProbeUsageError) as exc_empty_src:
        rep_empty.assert_case("anything")
    assert gate_probe.TAG_USAGE_ERROR in str(exc_empty_src.value)


def test_make_vitest_pipeline_resolves_worktree_from_caller_file_when_cwd_differs(tmp_path, monkeypatch):
    """B3：未设 THEMIS_WORKTREE_ROOT 且从仓外 cwd 运行 pytest 时，pipeline 仍按定义文件定位被测 worktree。"""
    monkeypatch.delenv("THEMIS_WORKTREE_ROOT", raising=False)
    fake_wt = tmp_path / "wt"
    (fake_wt / "desktop" / "web").mkdir(parents=True)
    (fake_wt / ".git").write_text("gitdir: /elsewhere\n", encoding="utf-8")
    other_cwd = tmp_path / "other"
    other_cwd.mkdir()

    seen_cwds = []

    def spy_run(argv, cwd, timeout, env=None):
        seen_cwds.append(Path(cwd).resolve())
        out_arg = [a for a in argv if str(a).startswith("--outputFile=")][0]
        Path(out_arg.split("=", 1)[1]).write_text(
            json.dumps({
                "numTotalTests": 1,
                "testResults": [{"status": "passed", "message": "", "assertionResults": [{"fullName": "located ok", "status": "passed", "failureMessages": []}]}],
            }),
            encoding="utf-8",
        )
        return (0, False, "ok", 0.01)

    ns = {"__file__": str(fake_wt / "tests" / "test_gate_t999_baseline.py"), "gp": gate_probe, "run_capture": spy_run}
    exec("pipeline = gp.make_vitest_pipeline('it(\"located ok\", () => {});')", ns)
    fix = ns["pipeline"]
    raw_fn = fix.__wrapped__ if hasattr(fix, "__wrapped__") else fix._get_wrapped_function()
    monkeypatch.chdir(other_cwd)
    report = raw_fn()
    assert report.assert_case("located ok") is None
    assert seen_cwds == [(fake_wt / "desktop" / "web").resolve()]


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


def test_run_capture_cleans_temp_file_on_spawn_error(tmp_path, monkeypatch):
    """B1：Popen 抛 FileNotFoundError 时必须清理已创建的磁盘输出临时文件，不泄漏。"""
    temp_dir = tmp_path / "probe_tmp"
    temp_dir.mkdir()
    orig_mkstemp = gate_probe.tempfile.mkstemp

    def scoped_mkstemp(*args, **kwargs):
        kwargs.setdefault("dir", str(temp_dir))
        return orig_mkstemp(*args, **kwargs)

    monkeypatch.setattr(gate_probe.tempfile, "mkstemp", scoped_mkstemp)
    with pytest.raises(OSError):
        gate_probe.run_capture(["__definitely_missing_binary_xyz_t109__"], str(REPO_ROOT), 5)
    assert list(temp_dir.iterdir()) == []


def test_bun_probe_handles_regex_literals_before_imports():
    """B2：正则字面量含反引号或 /* 时不得吞掉后续 import / bun:test 检测。"""
    with pytest.raises(gate_probe.GateProbeUsageError) as exc_bt:
        gate_probe.run_bun_probe('const re = /`/;\nimport { test } from "bun:test";\n', cwd=str(TS_DIR), timeout=15)
    assert gate_probe.TAG_USAGE_ERROR in str(exc_bt.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_cmt:
        gate_probe.run_bun_probe(
            'const re = /\\/*foo/;\nimport { missing } from "./__themis_regex_missing__.ts";\n',
            cwd=str(TS_DIR),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_cmt.value)

    ok_out = gate_probe.run_bun_probe(
        'import assert from "node:assert/strict";\n'
        'const r1 = /[\'"`/{}]/;\n'
        'const n = 10 / 2;\n'
        'assert.equal(r1.test("`") && n === 5, true);\n',
        cwd=str(TS_DIR),
        timeout=15,
    )
    assert gate_probe.PROBE_ENVELOPE_RAN in ok_out


def test_node_probe_rejects_skip_todo_and_many_failures_hiding_non_assert():
    """B2：Node test 探针拒收 skip/todo 子用例，且 >20 条断言失败后的非断言错误不会被截断掩盖。"""
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_skip:
        gate_probe.run_node_test_probe(
            'const test = require("node:test"); test("s", { skip: true }, () => { throw new Error("never"); });',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_skip.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_tskip:
        gate_probe.run_node_test_probe(
            'const test = require("node:test"); test("s", (t) => { t.skip("nope"); });',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_tskip.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_todo:
        gate_probe.run_node_test_probe(
            'const test = require("node:test"); test("t", { todo: true }, () => {});',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_todo.value)

    # skip: false executes normally and passes
    ok_out = gate_probe.run_node_test_probe(
        'const test = require("node:test"); const assert = require("node:assert/strict");\n'
        'test("runs", { skip: false }, () => assert.strictEqual(1, 1));',
        cwd=str(REPO_ROOT),
        timeout=15,
    )
    assert gate_probe.PROBE_ENVELOPE_RAN in ok_out

    # 22 AssertionErrors followed by 1 non-assertion error must still classify as ShortCircuit
    many_src = (
        'const test = require("node:test"); const assert = require("node:assert/strict");\n'
        'for (let i = 0; i < 22; i++) test("a" + i, () => assert.strictEqual(i, -1));\n'
        'test("late_missing", () => require("./__missing_after_22__"));\n'
    )
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_many:
        gate_probe.run_node_test_probe(many_src, cwd=str(REPO_ROOT), timeout=20)
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_many.value)


def test_vitest_report_rejects_timeout_and_unhandled_suite_failure():
    """B3：Vitest 用例级超时与全绿但 success=false（teardown/未捕获异常）均判短路。"""
    timeout_report = gate_probe.VitestPipelineReport(
        json_data={
            "numTotalTests": 1,
            "testResults": [
                {
                    "status": "failed",
                    "message": "",
                    "assertionResults": [
                        {"fullName": "suite slow case", "status": "failed", "failureMessages": ["Error: Test timed out in 5000ms."]},
                    ],
                }
            ],
        }
    )
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as e_to:
        timeout_report.assert_case("slow case")
    assert gate_probe.TAG_SHORT_CIRCUIT in str(e_to.value)

    teardown_fail_report = gate_probe.VitestPipelineReport(
        json_data={
            "success": False,
            "numTotalTests": 1,
            "testResults": [
                {
                    "status": "passed",
                    "message": "",
                    "assertionResults": [
                        {"fullName": "suite ok case", "status": "passed", "failureMessages": []},
                    ],
                }
            ],
        }
    )
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as e_td:
        teardown_fail_report.assert_case("ok case")
    assert gate_probe.TAG_SHORT_CIRCUIT in str(e_td.value)

    # Secondary failureMessages runtime crash (e.g. afterEach TypeError after AssertionError) must be ShortCircuit
    secondary_crash_report = gate_probe.VitestPipelineReport(
        json_data={
            "numTotalTests": 1,
            "testResults": [
                {
                    "status": "failed",
                    "message": "",
                    "assertionResults": [
                        {
                            "fullName": "suite secondary crash",
                            "status": "failed",
                            "failureMessages": [
                                "AssertionError: expected 1 to be 2",
                                "TypeError: cleanup failed\n  at afterEach",
                            ],
                        },
                    ],
                }
            ],
        }
    )
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as e_sec:
        secondary_crash_report.assert_case("secondary crash")
    assert gate_probe.TAG_SHORT_CIRCUIT in str(e_sec.value)


def test_bun_probe_allows_mixed_type_value_imports_and_handles_ctrl_paren_regex_and_postfix_inc():
    """B2：未写 import type 的混合类型/值导入不得被 __THEMIS_KEEP__ 误伤；控制流括号后正则与后缀 ++ 除法不得吞掉导入。"""
    ok_out = gate_probe.run_bun_probe(
        'import { PyDict, loads } from "@themis/base/pyjson";\n'
        'import assert from "node:assert/strict";\n'
        'const d: PyDict = loads(\'{"a":1}\') as PyDict;\n'
        'assert.equal(d.get("a"), 1n);\n',
        cwd=str(TS_DIR),
        timeout=15,
    )
    assert gate_probe.PROBE_ENVELOPE_RAN in ok_out

    # Unreferenced missing import whose name appears only as property access / object key must still be caught
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_prop:
        gate_probe.run_bun_probe(
            'import { missing } from "./__themis_prop_missing__.ts";\n'
            'const obj = { missing: 1 };\n'
            'console.log(obj.missing);\n',
            cwd=str(TS_DIR),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_prop.value)

    # Regex after `if (cond)` containing `/*` or single backtick must not swallow subsequent imports
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_if_cmt:
        gate_probe.run_bun_probe(
            'if (true) /\\/*foo/.test("/*foo");\n'
            'import { missing } from "./__themis_if_regex_missing__.ts";\n',
            cwd=str(TS_DIR),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_if_cmt.value)

    with pytest.raises(gate_probe.GateProbeUsageError) as exc_if_bt:
        gate_probe.run_bun_probe(
            'if (true) /`/.test("x");\n'
            'import { test } from "bun:test";\n',
            cwd=str(TS_DIR),
            timeout=15,
        )
    assert gate_probe.TAG_USAGE_ERROR in str(exc_if_bt.value)

    # Postfix `++` followed by division `/` must not enter regex mode and swallow comments/imports
    with pytest.raises(gate_probe.GateProbeUsageError) as exc_pp:
        gate_probe.run_bun_probe(
            'let a = 4, b = 6;\n'
            'const x = a++ / 2; /*`*/ const y = b++ / 2;\n'
            'import { test } from "bun:test";\n',
            cwd=str(TS_DIR),
            timeout=15,
        )
    assert gate_probe.TAG_USAGE_ERROR in str(exc_pp.value)


def test_node_probe_rejects_after_hook_async_uncaught_and_premature_exit():
    """B2：Node test 探针拒收文件级 after() 异常、测试结束后异步未捕获异常以及中途 process.exit。"""
    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_after:
        gate_probe.run_node_test_probe(
            'const { test, after } = require("node:test");\n'
            'const assert = require("node:assert/strict");\n'
            'test("t1", () => assert.equal(1, 2));\n'
            'after(() => { throw new TypeError("teardown boom"); });\n',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_after.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_async:
        gate_probe.run_node_test_probe(
            'const { test } = require("node:test");\n'
            'const assert = require("node:assert/strict");\n'
            'test("t1", () => { setTimeout(() => { throw new TypeError("late crash"); }, 10); assert.equal(1, 2); });\n',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_async.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_exit0:
        gate_probe.run_node_test_probe(
            'const { test } = require("node:test");\n'
            'const assert = require("node:assert/strict");\n'
            'test("t1", () => assert.equal(1, 1));\n'
            'test("t2", async () => { await new Promise(r => setTimeout(r, 40)); process.exit(0); });\n',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_exit0.value)

    with pytest.raises(gate_probe.GateProbeShortCircuitError) as exc_exit1:
        gate_probe.run_node_test_probe(
            'const { test } = require("node:test");\n'
            'const assert = require("node:assert/strict");\n'
            'test("t1", () => assert.equal(1, 2));\n'
            'test("t2", async () => { await new Promise(r => setTimeout(r, 40)); process.exit(1); });\n',
            cwd=str(REPO_ROOT),
            timeout=15,
        )
    assert gate_probe.TAG_SHORT_CIRCUIT in str(exc_exit1.value)
