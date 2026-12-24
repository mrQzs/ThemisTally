"""T109 黑盒基准：只读探针库、工作区依赖挂载与动态哨兵协议。

模块顶部的导入在 G1 尚未落地时也必须能收集。gate_probe 与 positive-mounts
均在用例内部导入；缺文件由真实导入错误暴露，不把收集错误当基准。
静态协议由 positive.patch 证明；动态用例调用真实接口/子进程，哨兵正例只提供空壳。
"""

import hashlib
import inspect
import json
import os
import re
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
GATE_PROBE = REPO_ROOT / "scripts" / "hub" / "gate_probe.py"
MOUNTS = REPO_ROOT / "ts" / "packages" / "hub" / "src" / "positive-mounts.ts"
SCHEMA = REPO_ROOT / "scripts" / "hub" / "schemas" / "gate.json"
PACKAGE = REPO_ROOT / "ts" / "packages" / "hub" / "package.json"
WORKER = REPO_ROOT / "scripts" / "hub" / "worker.md"
CONSTANTS = REPO_ROOT / "ts" / "packages" / "hub" / "src" / "constants.ts"
PROMPT = REPO_ROOT / "ts" / "packages" / "hub" / "src" / "prompt.ts"
TURN = REPO_ROOT / "ts" / "packages" / "hub" / "src" / "turn.ts"
ADJUDICATOR = REPO_ROOT / "ts" / "packages" / "broker" / "src" / "adjudicator.ts"
RUNPD = REPO_ROOT / "ts" / "packages" / "hub" / "src" / "runpd.ts"
CONFTEST = REPO_ROOT / "tests" / "conftest.py"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def import_gate_probe():
    import sys
    sys.path.insert(0, str(GATE_PROBE.parent))
    import gate_probe
    return gate_probe


def run_bun(source, cwd=TS, timeout=60):
    return subprocess.run(
        ["bun", "--eval", source], cwd=cwd, capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=timeout,
    )


def bun_json(source):
    result = run_bun(source)
    assert result.returncode == 0, result.stdout + result.stderr
    return json.loads(result.stdout)


def test_static_gate_schema_and_mount_export():
    """B5/B4：静态 schema 与包导出由 positive.patch 举证。"""
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    dynamic = schema["properties"].get("dynamic_tests")
    assert dynamic is not None, "gate schema 尚未声明 dynamic_tests"
    assert dynamic["type"] == "array"
    assert dynamic["items"] == {"type": "string", "minLength": 1}
    allowed = {"type", "properties", "required", "additionalProperties", "enum", "const",
               "items", "minLength", "maxLength", "pattern", "description"}

    def walk(node):
        assert isinstance(node, dict) and set(node) <= allowed
        for value in node.get("properties", {}).values():
            walk(value)
        if "items" in node:
            walk(node["items"])

    walk(dynamic)
    package = json.loads(PACKAGE.read_text(encoding="utf-8"))
    assert package["exports"].get("./positive-mounts") == "./src/positive-mounts.ts"


def test_dynamic_runtime_gate_turn_prompt():
    """B8：调用真实 turnPrompt，验证 gate 运行时提示词而非 rolePrompt 模板。"""
    result = run_bun(r'''
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { turnPrompt } from "./packages/hub/src/prompt.ts";
const root = mkdtempSync(join(tmpdir(), "themis-t109-prompt-"));
try {
  mkdirSync(root, { recursive: true });
  const hub = new Hub(root);
  hub.ensure();
  mkdirSync(hub.taskDir("T109"), { recursive: true });
  mkdirSync(hub.taskDir("T109-3-gate-pre"), { recursive: true });
  writeFileSync(join(hub.taskDir("T109"), "brief.md"), "# Brief\n", "utf8");
  writeFileSync(join(hub.taskDir("T109-3-gate-pre"), "brief.md"), "# Gate Brief\n", "utf8");
  const ts = new Map([["task", "T109"], ["title", "Gate Probe"], ["base_head", "HEAD"],
    ["contract_task", "T109"], ["contract", new Map([["version", 0n]])], ["stages", new Map()],
    ["oracle", new Map()], ["gate_pre", new Map()], ["gate_post", new Map()], ["notes", []],
    ["audit_pre", new Map()], ["audit_post", new Map()], ["exec", new Map()],
    ["reworks", new Map()], ["audit_history", []]]);
  const prompt = turnPrompt(hub, ts, "gate-sonnet", "T109-3-gate-pre", [], root);
  console.log(JSON.stringify({prompt}));
} finally { rmSync(root, { recursive: true, force: true }); }
''')
    assert result.returncode == 0, "运行时 gate 提示词导入失败（不是业务断言）: " + result.stdout + result.stderr
    prompt = json.loads(result.stdout)["prompt"]
    for token in ("gate_probe", "run_bun_probe", "run_node_test_probe", "make_vitest_pipeline",
                  "dynamic_tests", "positive.patch", "marker" + "_present", "__STUB__", "-999", "assert_case"):
        assert token in prompt, token


def test_static_sentinel_protocol_surface():
    """B5/B7/B8：静态协议说明由 positive.patch 举证。"""
    source = read_rel("ts/packages/hub/src/positive.ts") + read_rel("ts/packages/hub/src/accept.ts")
    for token in ("dynamic_tests", "mountReadonlyNodeModules", "detachAll", "POSITIVE_TIMEOUT",
                  "GateProbeUsageError", "[THEMIS:SHORT_CIRCUIT]", "dynamic_tests 竟然全部通过", "AssertionError"):
        assert token in source, token


def test_dynamic_run_capture_contract_and_timeout(tmp_path, monkeypatch):
    """B1：签名、四元组、合并输出、环境覆盖与超时杀进程。"""
    gp = import_gate_probe()
    assert list(inspect.signature(gp.run_capture).parameters) == ["argv", "cwd", "timeout", "env"]
    assert gp.run_capture.__defaults__ == (None,)
    env = dict(os.environ)
    env["T109_SENTINEL"] = "disk-output"
    result = gp.run_capture(
        ["python", "-c", "import os,sys; print(os.environ['T109_SENTINEL']); print('bad', file=sys.stderr)"],
        str(REPO_ROOT), 20, env,
    )
    assert isinstance(result, tuple) and len(result) == 4
    code, timed_out, output, elapsed = result
    assert code == 0 and timed_out is False
    assert isinstance(output, str) and isinstance(elapsed, float)
    assert "disk-output" in output and "bad" in output
    timed = gp.run_capture(["python", "-c", "import time; print('before', flush=True); time.sleep(30)"],
                           str(REPO_ROOT), 1)
    assert timed[0] is None and timed[1] is True and isinstance(timed[3], float)
    assert "before" in timed[2]
    assert gp.PROBE_ENVELOPE_RAN == "__THEMIS_PROBE_RAN__"
    assert gp.TAG_BEHAVIORAL_FAIL == "[THEMIS:BEHAVIORAL_ASSERT_FAIL]"
    assert gp.TAG_SHORT_CIRCUIT == "[THEMIS:SHORT_CIRCUIT]"
    assert gp.TAG_USAGE_ERROR == "[THEMIS:PROBE_" + "USAGE_ERROR]"
    assert issubclass(gp.GateProbeShortCircuitError, RuntimeError)
    assert issubclass(gp.GateProbeUsageError, RuntimeError)
    assert not issubclass(gp.GateProbeShortCircuitError, AssertionError)
    assert not issubclass(gp.GateProbeUsageError, AssertionError)


def test_dynamic_gate_probe_finds_test_worktree(tmp_path, monkeypatch):
    """B1：环境变量优先，否则沿测试调用栈找 .git 文件。"""
    gp = import_gate_probe()
    monkeypatch.setenv("THEMIS_WORKTREE_ROOT", str(REPO_ROOT))
    assert gp._find_worktree_root(0) == REPO_ROOT
    monkeypatch.delenv("THEMIS_WORKTREE_ROOT", raising=False)
    nested = tmp_path / "nested" / "tests"
    nested.mkdir(parents=True)
    (tmp_path / ".git").write_text("gitdir: elsewhere", encoding="utf-8")

    def located():
        filename = str(nested / "test_worktree.py")
        def call_stack_probe():
            return gp._find_worktree_root(0)
        call_stack_probe.__code__ = call_stack_probe.__code__.replace(co_filename=filename)
        return call_stack_probe()

    assert located() == tmp_path


def test_dynamic_bun_probe_classifies_assertion_short_circuit_and_usage():
    """B2：真实子进程进入主体后的断言与主体前导入失败必须分类不同。"""
    gp = import_gate_probe()
    output = gp.run_bun_probe(
        'import assert from "node:assert/strict";\nimport { join, resolve } from "node:path";\nconst root=resolve(process.cwd(), "..");\n'
        'assert.equal(process.cwd(), join(root, "ts"));\nassert.equal(1, 1);',
        cwd=str(TS), timeout=30,
    )
    def outcome(source):
        try:
            gp.run_bun_probe(source, cwd=str(TS), timeout=30)
            return "returned", ""
        except AssertionError as error:
            return "assertion", str(error)
        except gp.GateProbeShortCircuitError as error:
            return "short", str(error)
        except gp.GateProbeUsageError as error:
            return "usage", str(error)

    assert isinstance(output, str) and gp.PROBE_ENVELOPE_RAN in output
    kind, message = outcome('import assert from "node:assert/strict";\nassert.equal(2, 3);')
    assert kind == "assertion"
    assert gp.TAG_BEHAVIORAL_FAIL in message and gp.PROBE_ENVELOPE_RAN in message
    kind, message = outcome('import { missing } from "./__themis_t109_missing__.ts";')
    assert kind == "short" and gp.TAG_SHORT_CIRCUIT in message
    kind, message = outcome('import { test } from "bun:test";')
    assert kind == "usage" and gp.TAG_USAGE_ERROR in message
    assert outcome("   \n")[0] == "usage"


def test_dynamic_node_probe_uses_real_subtests_and_classifies_causes():
    """B2：Node reporter 只统计真实子用例，区分断言/缺模块/零用例。"""
    gp = import_gate_probe()
    source = '''const test = require("node:test");
const assert = require("node:assert/strict");
test("T109 passes", () => assert.equal(require("node:fs").existsSync(process.env.THEMIS_REPO_ROOT), true));
'''
    assert isinstance(gp.run_node_test_probe(source, cwd=str(REPO_ROOT), timeout=30), str)
    try:
        gp.run_node_test_probe(source + 'test("T109 fails", () => assert.equal(2, 3));',
                               cwd=str(REPO_ROOT), timeout=30)
    except AssertionError as behavioral:
        assert gp.TAG_BEHAVIORAL_FAIL in str(behavioral)
    else:
        raise AssertionError("Node 真实子用例断言失败必须归类为 AssertionError")
    def node_outcome(probe):
        try:
            gp.run_node_test_probe(probe, cwd=str(REPO_ROOT), timeout=30)
            return "returned", ""
        except AssertionError as error:
            return "assertion", str(error)
        except gp.GateProbeShortCircuitError as error:
            return "short", str(error)

    kind, message = node_outcome(source + 'test("missing", () => require("./__themis_t109_missing__"));')
    assert kind == "short" and gp.TAG_SHORT_CIRCUIT in message
    assert node_outcome('require("node:fs");')[0] == "short"
    assert node_outcome('process.exit(1);')[0] == "short"


def test_dynamic_mounts_rebind_scratch_packages_and_preserve_main(tmp_path):
    """B4：scratch 的 @themis 包与主仓值不同，导入后只能得到 scratch 值。"""
    fixture = tmp_path / "fixture"
    scratch = tmp_path / "scratch"
    for root, value in ((fixture, 1), (scratch, 2)):
        package = root / "ts" / "packages" / "foo"
        (package / "src").mkdir(parents=True)
        (package / "package.json").write_text(json.dumps({"name": "@themis/foo", "exports": {"./src/x.ts": "./src/x.ts"}}), encoding="utf-8")
        (package / "src" / "x.ts").write_text(f"export const v = {value};\n", encoding="utf-8")
    (fixture / "ts" / "node_modules" / "@themis").mkdir(parents=True)
    link_type = "junction" if os.name == "nt" else "dir"
    subprocess.run(["cmd", "/c", "mklink", "/J", str(fixture / "ts" / "node_modules" / "@themis" / "foo"),
                    str(fixture / "ts" / "packages" / "foo")], check=True, capture_output=True)
    assert (fixture / "ts" / "node_modules" / "@themis" / "foo").is_dir()
    (fixture / "ts" / "node_modules" / "thirdparty").mkdir()
    (fixture / "ts" / "node_modules" / "thirdparty" / "package.json").write_text(
        json.dumps({"name": "thirdparty", "main": "index.js"}), encoding="utf-8")
    (fixture / "ts" / "node_modules" / "thirdparty" / "index.js").write_text("module.exports = 7;\n", encoding="utf-8")
    before = hashlib.sha256((fixture / "ts" / "packages" / "foo" / "src" / "x.ts").read_bytes()).hexdigest()
    script = r'''
import { lstatSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const [main, scratch] = process.argv.slice(2);
const { mountReadonlyNodeModules } = await import(pathToFileURL(process.argv[4]).href);
const handle = mountReadonlyNodeModules(main, scratch);
const pkgLink = join(scratch, "ts/node_modules/@themis/foo");
let observed;
try {
const direct = await import(pathToFileURL(join(pkgLink, "src/x.ts")).href);
const third = await import(pathToFileURL(join(scratch, "ts/node_modules/thirdparty/index.js")).href);
const fromScratch = await import(pathToFileURL(join(scratch, "ts/packages/foo/src/x.ts")).href);
const resolved = spawnSync("bun", ["--eval", 'import { v } from "@themis/foo/src/x.ts"; console.log(JSON.stringify({v}));'], { cwd: join(scratch, "ts"), encoding: "utf8" });
const packageValue = resolved.status === 0 ? JSON.parse(resolved.stdout.trim()).v : null;
handle.detachAll();
handle.detachAll();
observed = {v: direct.v, packageValue, same: direct.v === fromScratch.v, third: third.default, clean: !existsSync(join(scratch, "ts/node_modules"))};
} catch (error) { observed = {error: String(error)}; }
console.log(JSON.stringify(observed));
'''
    write = tmp_path / "probe.mjs"
    write.write_text(script, encoding="utf-8")
    result = subprocess.run(["node", str(write), str(fixture), str(scratch), str(MOUNTS)],
                            cwd=REPO_ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
    observed = json.loads(result.stdout.strip().splitlines()[-1])
    assert observed == {"v": 2, "packageValue": 2, "same": True, "third": 7, "clean": True}
    assert hashlib.sha256((fixture / "ts" / "packages" / "foo" / "src" / "x.ts").read_bytes()).hexdigest() == before


def test_dynamic_mounts_refuse_recursive_delete_of_replaced_link(tmp_path):
    """B4：链接被真实目录替换时 detachAll 必须抛错并保内目标。"""
    fixture = tmp_path / "main"
    scratch = tmp_path / "scratch"
    (fixture / "ts" / "node_modules" / "thirdparty").mkdir(parents=True)
    (scratch / "ts").mkdir(parents=True)
    victim = fixture / "ts" / "node_modules" / "thirdparty" / "keep.txt"
    victim.write_text("must-survive", encoding="utf-8")
    script = r'''
import { mkdirSync, writeFileSync, readFileSync, rmSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const [main, scratch, module] = process.argv.slice(2);
const { mountReadonlyNodeModules } = await import(pathToFileURL(module).href);
const handle = mountReadonlyNodeModules(main, scratch);
const link = join(scratch, "ts/node_modules/thirdparty");
let observed;
try {
rmSync(link);
mkdirSync(link);
writeFileSync(join(link, "keep.txt"), "must-survive");
let failed = false;
try { handle.detachAll(); } catch { failed = true; }
observed = {failed, survived: readFileSync(join(main, "ts/node_modules/thirdparty/keep.txt"), "utf8"), stillReal: lstatSync(link).isDirectory() && !lstatSync(link).isSymbolicLink()};
} catch (error) { observed = {error: String(error)}; }
console.log(JSON.stringify(observed));
'''
    write = tmp_path / "refuse.mjs"
    write.write_text(script, encoding="utf-8")
    result = subprocess.run(["node", str(write), str(fixture), str(scratch), str(MOUNTS)],
                            cwd=REPO_ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout.strip().splitlines()[-1]) == {"failed": True, "survived": "must-survive", "stillReal": True}
