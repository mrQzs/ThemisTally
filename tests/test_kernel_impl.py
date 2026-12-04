"""两套实现并存：选择文件与转交给 TS 的启动器（迁移计划第 ② 步、第 5 节；r3 §10 第 64 轮）。

启动器的行为（字节透传、退出码、连带结束、环境）用假入口（Python 脚本）测，不依赖 TS 装没装；Bun 读当前目录、
全局配置与注入变量的几条要真的 Bun，找不到就跳过。启动器一律在独立进程里跑（引导脚本改模块常量再调函数），
句柄继承、Job 与退出码才是真的测到了；生产代码里没有改选择文件路径的环境变量开关。
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import argparse  # noqa: E402

import kit_hub as kh  # noqa: E402
import kit_config  # noqa: E402
import kit_logs  # noqa: E402
import kit_plugins  # noqa: E402
import pi_dispatch as pd  # noqa: E402

ALL_PYTHON = {name: "python" for name in pd.KERNEL_IMPL_COMPONENTS}
READONLY_TS = dict(ALL_PYTHON, readonly="ts")


def program(code: str) -> str:
    return "import sys; sys.path.insert(0, %r); import pi_dispatch as pd\n%s" % (str(SCRIPTS), code)


def launcher(code: str, **kwargs) -> "subprocess.CompletedProcess[bytes]":
    """在独立的 Python 进程里跑一段用到 pd 的代码（stdout、stderr 默认收下来）。"""
    kwargs.setdefault("stdout", subprocess.PIPE)
    kwargs.setdefault("stderr", subprocess.PIPE)
    kwargs.setdefault("stdin", subprocess.DEVNULL)
    return subprocess.run([sys.executable, "-c", program(code)], timeout=120, **kwargs)


def main_with(selector: Path, ts_root: Path, argv, cwd: Path, **kwargs) -> "subprocess.CompletedProcess[bytes]":
    """pd.main(argv)，选择文件与 TS 目录指向测试给的位置。"""
    return launcher("pd.KERNEL_IMPL_PATH = pd.Path(%r); pd.KERNEL_TS_ROOT = pd.Path(%r); sys.exit(pd.main(%r))"
                    % (str(selector), str(ts_root), list(argv)), cwd=str(cwd), **kwargs)


def git_repo(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    for args in (["init", "-q"], ["config", "user.email", "t@example.invalid"], ["config", "user.name", "t"],
                 ["commit", "-q", "--allow-empty", "-m", "init"]):
        subprocess.run(["git"] + args, cwd=str(path), check=True, stdout=subprocess.DEVNULL)
    return path


def write_selector(path: Path, **values: str) -> Path:
    data = dict({"schema_version": 1}, **dict(ALL_PYTHON, **values))
    path.write_text(json.dumps(data) + "\n", encoding="utf-8")
    return path


def fake_bun(tmp: Path) -> Path:
    bindir = tmp / "bin"
    bindir.mkdir()
    exe = bindir / ("bun.exe" if pd.IS_WINDOWS else "bun")
    exe.write_bytes(b"")
    exe.chmod(0o755)
    return exe


def fake_ts(tmp: Path, bun: Path, entry_text: str = "// 假入口\n") -> Path:
    root = tmp / "ts"
    (root / "packages" / "cli" / "src").mkdir(parents=True)
    (root / pd.TS_ENTRY).write_text(entry_text, encoding="utf-8")
    (root / "packages" / "cli" / "package.json").write_text('{"name": "@themis/cli"}\n', encoding="utf-8")
    (root / "package.json").write_text('{"name": "themis-ts"}\n', encoding="utf-8")
    (root / "bun.lock").write_text("{}\n", encoding="utf-8")
    (root / pd.TS_BUNFIG).write_text("# 空配置\n", encoding="utf-8")
    stamp(root, bun)
    return root


def stamp(root: Path, bun: Path, digest=None) -> None:
    (root / "node_modules").mkdir(exist_ok=True)
    (root / pd.TS_STAMP).write_text(json.dumps({
        "schema_version": 1, "deps_sha256": digest or pd.ts_deps_digest(root), "bun_version": "1.4.2",
        "bun_path": str(bun)}), encoding="utf-8")


# ---------------------------------------------------------------------------
# 选择文件
# ---------------------------------------------------------------------------

def test_a_missing_selector_means_all_python(tmp_path):
    assert pd.read_kernel_impl(tmp_path / "kernel-impl.json") == ALL_PYTHON


def test_a_valid_selector_is_read_as_is(tmp_path):
    assert pd.read_kernel_impl(write_selector(tmp_path / "k.json", readonly="ts")) == READONLY_TS


def test_the_committed_selector_is_valid_and_sits_next_to_the_dispatcher():
    assert pd.KERNEL_IMPL_PATH == SCRIPTS / "kernel-impl.json"
    assert pd.read_kernel_impl()["readonly"] in pd.KERNEL_IMPLS


@pytest.mark.parametrize("text", [
    "", "not json", "﻿" + json.dumps(dict({"schema_version": 1}, **ALL_PYTHON)),
    "[]", json.dumps(ALL_PYTHON),
    json.dumps(dict({"schema_version": 1, "extra": "python"}, **ALL_PYTHON)),
    json.dumps({"schema_version": 1, "readonly": "python", "config": "python", "dispatcher": "python"}),
    json.dumps(dict({"schema_version": 2}, **ALL_PYTHON)),
    json.dumps(dict({"schema_version": True}, **ALL_PYTHON)),
    json.dumps(dict({"schema_version": 1.0}, **ALL_PYTHON)),
    json.dumps(dict({"schema_version": "1"}, **ALL_PYTHON)),
    json.dumps(dict({"schema_version": 1}, **dict(ALL_PYTHON, readonly="TS"))),
    json.dumps(dict({"schema_version": 1}, **dict(ALL_PYTHON, hub=None))),
    json.dumps(dict({"schema_version": 1}, **dict(ALL_PYTHON, config=["ts"]))),
    '{"schema_version": 1, "readonly": "python", "readonly": "ts", "config": "python", "dispatcher": "python", '
    '"hub": "python"}',
])
def test_a_broken_selector_refuses_to_run(tmp_path, text):
    path = tmp_path / "kernel-impl.json"
    path.write_bytes(text.encode("utf-8"))
    with pytest.raises(pd.DispatchError) as caught:
        pd.read_kernel_impl(path)
    assert "拒绝运行" in str(caught.value) and caught.value.code == pd.EXIT_USAGE


def test_an_unreadable_selector_refuses_to_run(tmp_path):
    (tmp_path / "kernel-impl.json").mkdir()
    with pytest.raises(pd.DispatchError, match="拒绝运行"):
        pd.read_kernel_impl(tmp_path / "kernel-impl.json")


def test_main_refuses_every_command_on_a_broken_selector_even_help(tmp_path):
    selector = tmp_path / "kernel-impl.json"
    selector.write_text("{", encoding="utf-8")
    for argv in (["-h"], ["status"], ["doctor"]):
        done = main_with(selector, tmp_path / "no-ts", argv, tmp_path)
        assert done.returncode == pd.EXIT_USAGE and done.stdout == b""
        assert "选择文件不是合法的 JSON" in done.stderr.decode("utf-8")


# ---------------------------------------------------------------------------
# 转交名单与检查顺序
# ---------------------------------------------------------------------------

def test_the_handoff_list_is_exactly_the_six_readonly_commands():
    assert sorted(pd.TS_READONLY_COMMANDS) == sorted([
        ("status",), ("logs", "list"), ("logs", "show"), ("logs", "cat"), ("logs", "search"), ("logs", "usage")])


@pytest.mark.parametrize("argv", [["status"], ["logs", "list"], ["logs", "show", "x"], ["logs", "cat", "x", "p"],
                                  ["logs", "search", "p"], ["logs", "usage"]])
def test_the_handoff_keys_match_argparse(argv):
    # argparse 多了选项而名单没跟上，这里就红：不会悄悄丢掉一个参数
    if argv[0] == "status":
        namespace = vars(pd.build_parser().parse_args(argv))
        skipped = {"command", "func", "assess"}
    else:
        namespace = vars(kit_logs.build_parser().parse_args(argv[1:]))
        skipped = {"command", "func"}
    assert set(pd.TS_READONLY_COMMANDS[tuple(argv[:2] if argv[0] == "logs" else argv[:1])]) == set(namespace) - skipped


def args_of(argv):
    forwarded = pd.forwarded_command(argv)
    return forwarded if forwarded is not None else pd.build_parser().parse_args(argv)


def test_commands_outside_the_list_stay_in_python(tmp_path):
    repo = git_repo(tmp_path / "repo")
    for argv in (["status", "--assess"], ["doctor"], ["config", "show"], ["plugins", "list"], ["logs"],
                 ["metrics"], ["validate", "x.v1"]):
        assert pd.readonly_handoff(args_of(["--repo", str(repo)] + argv)) is None, argv


def test_listed_commands_hand_off_the_parsed_arguments(tmp_path):
    repo = git_repo(tmp_path / "repo")
    assert pd.readonly_handoff(args_of(["--repo", str(repo), "status", "--json"])) == {
        "command": ["status"], "repo": str(repo), "task_id": None, "json": True}
    assert pd.readonly_handoff(args_of(["--repo", str(repo), "logs", "cat", "t.v1", "a.log", "--limit", "7"])) == {
        "command": ["logs", "cat"], "repo": str(repo), "target": "t.v1", "path": "a.log", "cursor": None,
        "limit": 7, "complete_lines": False, "json": False}
    # 第 87 轮：--complete-lines 照传（跟随用）
    assert pd.readonly_handoff(args_of(["--repo", str(repo), "logs", "cat", "t.v1", "a.log", "--complete-lines"]))[
        "complete_lines"] is True
    # logs 自己的 --repo 优先，与 kit_logs.main 一样
    other = git_repo(tmp_path / "other")
    assert pd.readonly_handoff(args_of(["--repo", str(repo), "logs", "--repo", str(other), "list"]))["repo"] \
        == str(other)


def test_discovery_errors_are_answered_by_python(tmp_path):
    repo = git_repo(tmp_path / "repo")
    subprocess.run(["git", "worktree", "add", "-q", str(tmp_path / "wt")], cwd=str(repo), check=True)
    plain = tmp_path / "plain"
    plain.mkdir()
    for target in (tmp_path / "wt", plain, tmp_path / "missing"):
        assert pd.readonly_handoff(args_of(["--repo", str(target), "status"])) is None
        assert pd.readonly_handoff(args_of(["--repo", str(target), "logs", "list"])) is None


def test_python_answers_listed_commands_when_discovery_fails_even_without_ts(tmp_path):
    # 选择文件指向 ts、TS 目录根本不存在：worktree 的报错照样是 Python 的原文，碰不到 TS 的检查
    repo = git_repo(tmp_path / "repo")
    subprocess.run(["git", "worktree", "add", "-q", str(tmp_path / "wt")], cwd=str(repo), check=True)
    selector = write_selector(tmp_path / "k.json", readonly="ts")
    done = main_with(selector, tmp_path / "no-ts", ["status"], tmp_path / "wt")
    assert done.returncode == pd.EXIT_USAGE and "请在主工作区运行本工具" in done.stderr.decode("utf-8")


def test_argv_impl_uses_the_same_list():
    assert pd.argv_impl(["status", "--json"], ALL_PYTHON) == "python"
    for argv in (["status"], ["status", "--json", "t"], ["--repo", "x", "status"], ["--repo=x", "logs", "search", "p"],
                 ["logs", "usage", "--task", "t"]):
        assert pd.argv_impl(argv, READONLY_TS) == "ts", argv
    for argv in (["status", "--assess"], ["status", "-h"], ["logs", "--help"], ["logs"], ["prepare", "t.v1"],
                 ["run", "x"], ["config", "show"]):
        assert pd.argv_impl(argv, READONLY_TS) == "python", argv


# ---------------------------------------------------------------------------
# 转交之前的检查
# ---------------------------------------------------------------------------

def test_the_launch_command_carries_the_pyargs_and_shuts_out_the_working_directory(tmp_path):
    bun = fake_bun(tmp_path)
    root = fake_ts(tmp_path, bun)
    pyargs = {"command": ["logs", "search"], "repo": None, "pattern": "\udcff 中", "task": None, "max": 2 ** 70,
              "json": True}
    cmd = pd.ts_launch_command(pyargs, root, {"PATH": str(bun.parent)})
    assert cmd[:4] == [str(bun), "--no-env-file", "--config=%s" % (root / "bunfig.toml"), str(root / pd.TS_ENTRY)]
    assert cmd[4] == "--pyargs-b64" and json.loads(base64.b64decode(cmd[5])) == pyargs


def test_a_selector_pointing_at_ts_without_a_ts_entry_is_an_error(tmp_path):
    with pytest.raises(pd.DispatchError, match="选择文件指向 ts，但找不到 TS 入口"):
        pd.ts_launch_command({"command": ["status"]}, tmp_path / "ts", {"PATH": ""})


def test_a_missing_stamp_says_how_to_install(tmp_path):
    bun = fake_bun(tmp_path)
    root = fake_ts(tmp_path, bun)
    (root / pd.TS_STAMP).unlink()
    with pytest.raises(pd.DispatchError) as caught:
        pd.ts_launch_command({"command": ["status"]}, root, {"PATH": str(bun.parent)})
    assert str(caught.value) == "TS 实现没装好：在 ts/ 下运行 bun install --frozen-lockfile"


@pytest.mark.parametrize("change", ["bun.lock", "package.json", "packages/cli/package.json", "packages/new/package.json"])
def test_a_stale_stamp_says_the_dependencies_do_not_match(tmp_path, change):
    bun = fake_bun(tmp_path)
    root = fake_ts(tmp_path, bun)
    (root / change).parent.mkdir(parents=True, exist_ok=True)
    (root / change).write_text('{"changed": true}\n', encoding="utf-8")
    with pytest.raises(pd.DispatchError) as caught:
        pd.ts_launch_command({"command": ["status"]}, root, {"PATH": str(bun.parent)})
    assert str(caught.value) == "TS 依赖与 bun.lock 不一致：在 ts/ 下运行 bun install --frozen-lockfile"


def test_no_bun_on_path_is_an_error_not_a_fallback(tmp_path):
    bun = fake_bun(tmp_path)
    root = fake_ts(tmp_path, bun)
    with pytest.raises(pd.DispatchError, match="找不到 Bun"):
        pd.ts_launch_command({"command": ["status"]}, root, {"PATH": str(tmp_path / "empty")})


def test_a_different_bun_than_the_one_that_installed_is_an_error(tmp_path):
    bun = fake_bun(tmp_path)
    root = fake_ts(tmp_path, bun)
    other = tmp_path / "other"
    other.mkdir()
    (other / bun.name).write_bytes(b"")
    (other / bun.name).chmod(0o755)
    with pytest.raises(pd.DispatchError, match="当前找到的 bun.exe 与安装依赖时用的不是同一个"):
        pd.ts_launch_command({"command": ["status"]}, root, {"PATH": os.pathsep.join([str(other), str(bun.parent)])})


def test_find_bun_reads_only_absolute_path_entries(tmp_path, monkeypatch):
    bun = fake_bun(tmp_path)
    assert pd.find_bun({"PATH": str(bun.parent)}) == bun
    assert pd.find_bun({"PATH": ""}) is None
    monkeypatch.chdir(tmp_path)  # 当前目录里的 bin/bun 不能经相对路径顶替
    assert pd.find_bun({"PATH": "bin"}) is None
    assert pd.find_bun({"PATH": os.pathsep.join(["", "bin", str(bun.parent)])}) == bun


@pytest.mark.skipif(not pd.IS_WINDOWS, reason="npm 的 bun.cmd 垫片只在 Windows 上")
def test_find_bun_follows_the_npm_shim_to_bun_exe(tmp_path):
    npm = tmp_path / "npm"
    exe = npm / "node_modules" / "bun" / "bin" / "bun.exe"
    exe.parent.mkdir(parents=True)
    exe.write_bytes(b"")
    (npm / "bun.cmd").write_text("@echo off\n", encoding="utf-8")
    assert pd.find_bun({"Path": str(npm)}) == exe  # Windows 的变量名不分大小写
    exe.unlink()
    assert pd.find_bun({"PATH": str(npm)}) is None


def test_the_hub_filtered_environment_still_finds_bun():
    found = pd.find_bun()
    if found is None:
        pytest.skip("本机 PATH 上没有 Bun")
    assert pd.find_bun(kh.kernel_env()) == found


def test_python_and_js_agree_on_the_dependency_digest(tmp_path):
    node = shutil.which("node")
    if node is None:
        pytest.skip("没有 node")
    script = SCRIPTS.parent / "ts" / "tools" / "stamp-install.mjs"
    root = tmp_path / "ts"
    for name in ("b", "a", "Z", "a-b", "a.b"):
        (root / "packages" / name).mkdir(parents=True)
        (root / "packages" / name / "package.json").write_text('{"name": "%s"}\n' % name, encoding="utf-8")
    (root / "packages" / "no-manifest").mkdir()
    (root / "packages" / "loose.json").write_text("{}", encoding="utf-8")
    (root / "package.json").write_bytes(b'{"name": "x"}\r\n')
    for with_lock in (False, True):
        if with_lock:
            (root / "bun.lock").write_text("{\n  \"lockfileVersion\": 1\n}\n", encoding="utf-8")
        done = subprocess.run([node, str(script), "--digest", str(root)], stdout=subprocess.PIPE, check=True)
        assert done.stdout.decode("ascii").strip() == pd.ts_deps_digest(root)


def test_the_committed_ts_workspace_has_the_pieces_the_launcher_needs():
    root = SCRIPTS.parent / "ts"
    assert (root / pd.TS_ENTRY).is_file() and (root / pd.TS_BUNFIG).is_file()
    assert json.loads((root / "package.json").read_text(encoding="utf-8"))["scripts"]["postinstall"] \
        == "bun tools/stamp-install.mjs"
    assert pd.KERNEL_TS_ROOT == root


# ---------------------------------------------------------------------------
# 启动器（假入口）
# ---------------------------------------------------------------------------

CHILD_ECHO = r"""
import sys
data = sys.stdin.buffer.read()
sys.stdout.buffer.write(b"out\r\nline\n\xff\xfe" + data)
sys.stderr.buffer.write(b"err\x00\n")
sys.exit(7)
"""


def test_bytes_and_exit_code_pass_through_untouched(tmp_path):
    child = tmp_path / "child.py"
    child.write_text(CHILD_ECHO, encoding="utf-8")
    done = launcher("sys.exit(pd.run_handoff([sys.executable, %r]))" % str(child), input=b"in\x00\xe4\r\n",
                    stdin=None)
    assert done.returncode == 7
    assert done.stdout == b"out\r\nline\n\xff\xfe" + b"in\x00\xe4\r\n"
    assert done.stderr == b"err\x00\n"


@pytest.mark.skipif(not pd.IS_WINDOWS, reason="NTSTATUS 退出码只在 Windows 上")
def test_large_windows_exit_codes_pass_through(tmp_path):
    child = tmp_path / "child.py"
    child.write_text("import os\nos._exit(-1073741819)\n", encoding="utf-8")  # 0xC0000005
    done = launcher("sys.exit(pd.run_handoff([sys.executable, %r]))" % str(child))
    assert done.returncode == 0xC0000005 and done.stdout == b"" and done.stderr == b""


@pytest.mark.skipif(not (pd.IS_WINDOWS or sys.platform.startswith("linux")),
                    reason="macOS 没有父进程死、子进程跟着死的机制（未实机验证）")
def test_killing_the_launcher_ends_the_ts_child(tmp_path):
    child = tmp_path / "child.py"
    child.write_text("import os, time\nprint(os.getpid(), flush=True)\ntime.sleep(120)\n", encoding="utf-8")
    proc = subprocess.Popen([sys.executable, "-c", program("sys.exit(pd.run_handoff([sys.executable, %r]))"
                                                           % str(child))],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
    try:
        pid = int(proc.stdout.readline())
        assert pd.pid_alive(pid) is True
        proc.kill()  # run_pd 超时也是这样只杀直接子进程
        proc.wait(timeout=30)
        deadline = time.monotonic() + 30
        while pd.pid_alive(pid) and time.monotonic() < deadline:
            time.sleep(0.2)
        assert pd.pid_alive(pid) is False
    finally:
        proc.kill()
        proc.stdout.close()


CHILD_ENV = "import json, os, sys\nsys.stdout.write(json.dumps(dict(os.environ)))\n"


def child_env(tmp_path: Path, env) -> dict:
    child = tmp_path / "env.py"
    child.write_text(CHILD_ENV, encoding="utf-8")
    done = launcher("sys.exit(pd.run_handoff([sys.executable, %r]))" % str(child), env=env)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def norm_env(env) -> dict:
    return {(name.upper() if pd.IS_WINDOWS else name): value for name, value in env.items()}


def bare_environ() -> dict:
    """os.environ 去掉键名像凭据的变量：子进程把整份环境打印回来，比较失败时 pytest 会把它写进输出。"""
    return {name: value for name, value in os.environ.items() if not pd._SECRET_KEY_RE.match(name)}


def test_the_environment_is_what_python_sees(tmp_path):
    env = dict(bare_environ(), THEMIS_HANDOFF_MARK="中 x")
    seen = norm_env(child_env(tmp_path, env))
    assert seen == norm_env(pd.handoff_env(env)) and seen["THEMIS_HANDOFF_MARK"] == "中 x"


@pytest.mark.parametrize("name", pd.TS_RUNTIME_ENV_DROP)
def test_runtime_injection_variables_are_renamed(tmp_path, name):
    # 迁移计划 D3：不以原名进 TS 进程，换名交过去，由 TS 的入口还原给它起的子进程
    drop = {item.upper() for item in pd.TS_RUNTIME_ENV_DROP}
    env = {key: value for key, value in bare_environ().items() if key.upper() not in drop}
    env.update(THEMIS_HANDOFF_MARK="kept", **{name: "--inject"})
    seen = norm_env(child_env(tmp_path, env))
    key = name.upper() if pd.IS_WINDOWS else name
    assert key not in seen and seen["THEMIS_HANDOFF_MARK"] == "kept"
    assert seen[pd.TS_PARENT_ENV_PREFIX + key] == "--inject" and seen[pd.TS_PARENT_NAMES_ENV] == key


def test_handoff_env_lists_the_renamed_variables():
    env = pd.handoff_env({"KEEP": "1", "node_options": "--x", "BUN_OPTIONS": "--y"})
    env.pop(pd.EXE_SEARCH_GUARD, None)
    assert env == {"KEEP": "1", "THEMIS_PARENT_node_options": "--x", "THEMIS_PARENT_BUN_OPTIONS": "--y",
                   "THEMIS_PARENT_NAMES": "node_options,BUN_OPTIONS"}
    # 没有要换名的就不加名单：环境与以前逐字相同
    plain = pd.handoff_env({"KEEP": "1"})
    plain.pop(pd.EXE_SEARCH_GUARD, None)
    assert plain == {"KEEP": "1"}


# ---------------------------------------------------------------------------
# 真的 Bun：当前目录、全局配置与注入变量都进不了 TS 进程
# ---------------------------------------------------------------------------

PROBE = """let mod = "no";
try { mod = (await import("zzinjected")).default; } catch {}
console.log(JSON.stringify({ foo: process.env.FOO ?? null, inj: globalThis["__inj"] ?? null, mod }));
"""
CLEAN = {"foo": None, "inj": None, "mod": "no"}


def injection_case(tmp_path: Path, case: str):
    """返回（当前目录, 启动器的环境）：按 case 布下一种注入。"""
    cwd = tmp_path / "cwd"
    inj = tmp_path / "inj"
    cwd.mkdir()
    inj.mkdir()
    (inj / "pre.mjs").write_text('globalThis["__inj"] = "%s";\n' % case, encoding="utf-8")
    (inj / "pre.cjs").write_text('globalThis["__inj"] = "%s";\n' % case, encoding="utf-8")
    (inj / "zzinjected.js").write_text('module.exports = "injected";\n', encoding="utf-8")
    preload = 'preload = ["%s"]\n' % (inj / "pre.mjs").as_posix()
    env = dict(os.environ)
    if case == "dotenv":
        (cwd / ".env").write_text("FOO=from-dotenv\n", encoding="utf-8")
    elif case == "bunfig":
        (cwd / "bunfig.toml").write_text(preload, encoding="utf-8")
    elif case == "global":
        home = tmp_path / "home"
        (home / ".config").mkdir(parents=True)
        for path in (home / ".bunfig.toml", home / ".config" / ".bunfig.toml"):
            path.write_text(preload, encoding="utf-8")
        env.update(HOME=str(home), USERPROFILE=str(home), XDG_CONFIG_HOME=str(home / ".config"))
    elif case == "BUN_OPTIONS":
        env["BUN_OPTIONS"] = "--preload %s" % (inj / "pre.mjs").as_posix()  # Bun 按反斜杠转义解析这个变量
    elif case == "NODE_PATH":
        env["NODE_PATH"] = str(inj)
    elif case == "NODE_OPTIONS":
        env["NODE_OPTIONS"] = "--require %s" % (inj / "pre.cjs").as_posix()
    return cwd, env


@pytest.mark.parametrize("case", ["dotenv", "bunfig", "global", "BUN_OPTIONS", "NODE_PATH", "NODE_OPTIONS"])
def test_bun_reads_nothing_from_the_working_directory_or_injection_variables(tmp_path, case):
    bun = pd.find_bun()
    if bun is None:
        pytest.skip("本机 PATH 上没有 Bun")
    root = fake_ts(tmp_path, bun, PROBE)
    cwd, env = injection_case(tmp_path, case)
    done = launcher("sys.exit(pd.run_handoff(pd.ts_launch_command({'command': ['status']}, pd.Path(%r))))"
                    % str(root), cwd=str(cwd), env=env)
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout) == CLEAN
    if case in ("dotenv", "bunfig", "BUN_OPTIONS", "NODE_PATH"):
        # 对照：不带这些防护时注入确实生效，上面的断言才有意义
        plain = subprocess.run([str(bun), str(root / pd.TS_ENTRY)], cwd=str(cwd), env=env, stdout=subprocess.PIPE,
                               stdin=subprocess.DEVNULL, timeout=60)
        assert json.loads(plain.stdout) != CLEAN


ECHO_PYARGS = """const at = process.argv.indexOf("--pyargs-b64");
process.stdout.write("FROM-TS " + Buffer.from(process.argv[at + 1], "base64").toString("utf8"));
process.exitCode = 3;
"""


def test_main_really_hands_listed_commands_to_ts(tmp_path):
    # 契约测试比的是“输出与 Python 相同”，这里直接看到是 TS 答的、拿到的是启动器从 argparse 生成的参数
    bun = pd.find_bun()
    if bun is None:
        pytest.skip("本机 PATH 上没有 Bun")
    root = fake_ts(tmp_path, bun, ECHO_PYARGS)
    repo = git_repo(tmp_path / "repo")
    selector = write_selector(tmp_path / "ts.json", readonly="ts")
    done = main_with(selector, root, ["logs", "search", "fail(?:ed)?", "--max", "3"], repo)
    assert done.returncode == 3 and done.stderr == b""
    assert done.stdout.startswith(b"FROM-TS ")
    assert json.loads(done.stdout[len(b"FROM-TS "):]) == {
        "command": ["logs", "search"], "repo": None, "pattern": "fail(?:ed)?", "task": None, "max": 3, "json": False}


# ---------------------------------------------------------------------------
# 回退与名单外的命令：没有 TS 也照样由 Python 回答，输出逐字节相同
# ---------------------------------------------------------------------------

def test_rolling_back_to_python_is_byte_identical(tmp_path):
    repo = git_repo(tmp_path / "repo")
    missing = tmp_path / "no-selector.json"
    python = write_selector(tmp_path / "python.json")
    for argv in (["status"], ["status", "--json"], ["logs", "list", "--json"], ["logs", "show", "nope"]):
        before = main_with(missing, tmp_path / "no-ts", argv, repo)
        after = main_with(python, tmp_path / "no-ts", argv, repo)
        assert (after.returncode, after.stdout, after.stderr) == (before.returncode, before.stdout, before.stderr)
        # 两边都得是 Python 正常答出来的：都去转交 TS 的话，两边会同样报“找不到 TS 入口”，比较照样相等
        assert "TS" not in after.stderr.decode("utf-8")
        if argv != ["logs", "show", "nope"]:
            assert after.returncode == 0, after.stderr


def test_commands_outside_the_list_never_touch_ts(tmp_path):
    # TS 目录不存在：要是转交了就会报“找不到 TS 入口”，输出与没有选择文件时逐字节相同才说明是 Python 答的
    repo = git_repo(tmp_path / "repo")
    missing = tmp_path / "no-selector.json"
    ts = write_selector(tmp_path / "ts.json", readonly="ts")
    for argv in (["status", "--assess"], ["logs"], ["logs", "--help"], ["status", "-h"], ["plugins", "list"]):
        before = main_with(missing, tmp_path / "no-ts", argv, repo)
        after = main_with(ts, tmp_path / "no-ts", argv, repo)
        assert (after.returncode, after.stdout, after.stderr) == (before.returncode, before.stdout, before.stderr), argv


def test_a_listed_command_without_ts_reports_the_missing_entry(tmp_path):
    repo = git_repo(tmp_path / "repo")
    done = main_with(write_selector(tmp_path / "ts.json", readonly="ts"), tmp_path / "no-ts", ["status"], repo)
    assert done.returncode == pd.EXIT_USAGE and done.stdout == b""
    assert "选择文件指向 ts，但找不到 TS 入口" in done.stderr.decode("utf-8")


# ---------------------------------------------------------------------------
# 执行器的禁区
# ---------------------------------------------------------------------------

def test_scripts_kernel_impl_is_always_protected():
    protected = pd.compile_patterns(list(pd.PROTECTED_PATTERNS), ignore_case=True)
    assert pd.matches(protected, "scripts/kernel-impl.json") and pd.matches(protected, "Scripts/Kernel-Impl.JSON")
    assert "scripts/kernel-impl.json" not in pd.KIT_LOADED_FILES  # 不随 kit 安装


def test_ts_is_protected_only_in_the_kernel_repo_while_something_runs_on_ts(tmp_path):
    kernel = pd.KERNEL_TS_ROOT.parent
    assert pd.kernel_protected_paths(kernel, READONLY_TS) == list(pd.KERNEL_TS_PROTECTED)
    assert pd.kernel_protected_paths(kernel, ALL_PYTHON) == []  # 回退之后 TS 不在生产路径上
    assert pd.kernel_protected_paths(tmp_path, READONLY_TS) == []  # 目标仓库自己的 ts/ 不受影响
    if pd.IS_WINDOWS:
        assert pd.kernel_protected_paths(Path(str(kernel).upper()), READONLY_TS) == list(pd.KERNEL_TS_PROTECTED)


# 第 69 轮：内核的 TS 禁区从整个 ts/ 收窄到内核实际用到的部分，桌面端本机服务的新包能派给执行器
KERNEL_TS_FILES = ("ts/package.json", "ts/bun.lock", "ts/bunfig.toml", "ts/tsconfig.json", "ts/vitest.config.ts",
                   "ts/tools/stamp-install.mjs", "ts/mutations/readonly-c1.json", "ts/packages/base/src/secrets.ts",
                   "ts/packages/cli/src/main.ts", "ts/packages/config/package.json",
                   "ts/packages/contracts/test/harness.ts", "ts/packages/dispatcher/src/status.ts",
                   "ts/packages/hub/package.json", "TS/Packages/Base/src/x.ts")
OPEN_TS_FILES = ("ts/packages/ui/src/server.ts", "ts/packages/ui/test/server.test.ts", "ts/packages/uix/a.ts",
                 "ts/README.md", "desktop/web/src/api.ts")


def test_the_kernel_ts_protection_covers_the_kernel_and_leaves_new_packages_open():
    protected = pd.compile_patterns(list(pd.PROTECTED_PATTERNS) + list(pd.KERNEL_TS_PROTECTED), ignore_case=True)
    assert [path for path in KERNEL_TS_FILES if not pd.matches(protected, path)] == []
    assert [path for path in OPEN_TS_FILES if pd.matches(protected, path)] == []
    # 现有的内核包都在名单里：新加一个内核包而忘了列进来，这里就红
    on_disk = sorted(d.name for d in (pd.KERNEL_TS_ROOT / "packages").iterdir() if (d / "package.json").is_file())
    assert set(on_disk) - {"ui"} <= {p.split("/")[2] for p in pd.KERNEL_TS_PROTECTED if p.startswith("ts/packages/")}


def contract_for(allowed):
    import test_dispatch as td  # 合同的样板与 Markdown 生成在端到端测试里

    data = td.contract("0" * 40, 1, scope={"allowed_modified_files": list(allowed), "allowed_new_files": [],
                                            "allowed_deleted_files": [], "forbidden_paths": [],
                                            "dependency_changes": "forbidden"})
    return td.build_md(data), data


def test_contracts_may_allow_new_ts_packages_but_not_kernel_ones():
    extra = pd.kernel_protected_paths(pd.KERNEL_TS_ROOT.parent, READONLY_TS)
    for allowed, ok in ((["ts/packages/ui/**"], True), (["ts/packages/ui/src/server.ts"], True),
                        (["ts/packages/base/**"], False), (["ts/packages/dispatcher/src/status.ts"], False),
                        (["ts/bun.lock"], False), (["ts/tsconfig.json"], False), (["ts/mutations/a.json"], False)):
        md, data = contract_for(allowed)
        _contract, errors, _warnings = pd.validate_contract(md, data, "normalize-query.v1", extra)
        assert (not any("受保护路径" in e for e in errors)) is ok, (allowed, errors)
        change = {"path": allowed[0].replace("**", "src/a.ts"), "status": "M", "old_mode": "100644",
                  "new_mode": "100644"}
        scope = pd.evaluate_scope([change], pd.normalize_contract(data), "0" * 40, "0" * 40, extra)
        kinds = [v["kind"] for v in scope["violations"]]
        assert ("protected_path" not in kinds) is ok, (allowed, scope["violations"])


@pytest.mark.skipif(not pd.IS_WINDOWS, reason="8.3 短名与 junction 只在 Windows 上")
def test_same_dir_sees_through_short_names_and_junctions(tmp_path):
    import ctypes
    import _winapi

    target = tmp_path / "a-long-directory-name"
    target.mkdir()
    buffer = ctypes.create_unicode_buffer(1024)
    if ctypes.windll.kernel32.GetShortPathNameW(str(target), buffer, 1024) and buffer.value != str(target):
        assert pd.same_dir(Path(buffer.value), target)
    link = tmp_path / "junction"
    _winapi.CreateJunction(str(target), str(link))
    try:
        assert pd.same_dir(link, target) and not pd.same_dir(link, tmp_path)
    finally:
        os.rmdir(str(link))  # 只删 junction 本身


def test_an_attempt_keeps_the_protected_set_it_was_prepared_with():
    assert pd.attempt_protected_paths({}, {"kernel_protected": ["ts/**"]}) == ["ts/**"]
    assert pd.attempt_protected_paths({"extra_protected_paths": ["spec.md"]}, {}) == ["spec.md"]  # 更早的 attempt


# ---------------------------------------------------------------------------
# 只有 TS 实现的命令（第 73 轮）：ui
# ---------------------------------------------------------------------------

def test_ts_only_keys_match_argparse():
    # argparse 多了选项而名单没跟上，这里就红：不会悄悄丢掉一个参数（repo 由 cmd_ui 换成仓库根目录另交）
    namespace = vars(pd.build_parser().parse_args(["ui"]))
    assert set(pd.TS_ONLY_COMMANDS[("ui",)]) == set(namespace) - {"command", "func", "repo"}
    assert not set(pd.TS_ONLY_COMMANDS) & set(pd.TS_READONLY_COMMANDS)


def test_argv_impl_counts_ui_as_ts_whatever_the_selector():
    for impl in (ALL_PYTHON, READONLY_TS):
        for argv in (["ui"], ["ui", "--desktop", "--assets", "w"], ["--repo", "x", "ui"], ["--repo=x", "ui"]):
            assert pd.argv_impl(argv, impl) == "ts", (argv, impl)
        assert pd.argv_impl(["ui", "-h"], impl) == "python"
        assert pd.argv_impl(["status"], impl) == ("ts" if impl is READONLY_TS else "python")


def test_ui_is_handed_to_ts_whatever_the_selector(tmp_path):
    bun = pd.find_bun()
    if bun is None:
        pytest.skip("本机 PATH 上没有 Bun")
    root = fake_ts(tmp_path, bun, ECHO_PYARGS)
    repo = git_repo(tmp_path / "repo")
    expected = {"command": ["ui"], "repo": str(pd.Repo.discover(str(repo)).root), "desktop": True, "assets": "web",
                "transcript": ["t1", "t2"], "idle_timeout": 9, "python": sys.executable,
                "kernel": str((SCRIPTS / "pi_dispatch.py").resolve())}
    argv = ["ui", "--desktop", "--assets", "web", "--transcript", "t1", "--transcript", "t2", "--idle-timeout", "9"]
    for selector in (tmp_path / "absent.json", write_selector(tmp_path / "python.json"),
                     write_selector(tmp_path / "ts.json", readonly="ts")):
        done = main_with(selector, root, argv, repo)
        assert done.returncode == 3 and done.stderr == b"", (selector, done.stderr)
        assert done.stdout.startswith(b"FROM-TS ")
        assert json.loads(done.stdout[len(b"FROM-TS "):]) == expected
    bare = main_with(tmp_path / "absent.json", root, ["ui"], repo)
    assert json.loads(bare.stdout[len(b"FROM-TS "):]) == dict(expected, desktop=False, assets=None, transcript=[],
                                                             idle_timeout=None)


def test_ui_without_ts_reports_the_missing_entry_and_discovery_errors_stay_in_python(tmp_path):
    repo = git_repo(tmp_path / "repo")
    done = main_with(tmp_path / "absent.json", tmp_path / "no-ts", ["ui", "--desktop"], repo)
    assert done.returncode == pd.EXIT_USAGE and done.stdout == b""
    assert "ui 只有 TS 实现，但找不到 TS 入口" in done.stderr.decode("utf-8")
    plain = tmp_path / "plain"
    plain.mkdir()
    done = main_with(tmp_path / "absent.json", tmp_path / "no-ts", ["--repo", str(plain), "ui", "--desktop"], plain)
    assert done.returncode != 0 and "TS" not in done.stderr.decode("utf-8")
    assert done.stderr.decode("utf-8").startswith("ERROR: ")


# ---------------------------------------------------------------------------
# 第 ③ 步的切换：config 选 ts 时，config、plugins 命令转交给 TS
# ---------------------------------------------------------------------------

CONFIG_TS = dict(READONLY_TS, config="ts")

#: 每条转交的命令各一条 argv（与 ts/packages/contracts/test/schemas.test.ts 的样例相同）
CONFIG_SAMPLES = [
    ["config", "show"], ["config", "validate", "--json"], ["config", "set", "k", "v"], ["config", "unset", "k", "--yes"],
    ["config", "history", "show", "3", "--json"], ["config", "rollback", "2", "--dry-run", "--json"], ["config", "init"],
    ["config", "decisions", "marker", "on"], ["config", "secret", "check", "SOME_NAME"], ["config", "runtime", "list"],
    ["config", "runtime", "scan", "--add"], ["config", "runtime", "add", "pi", "--adapter", "pi", "--command", '["C:/pi.exe"]'],
    ["config", "runtime", "remove", "pi", "--yes"], ["config", "runtime", "probe", "pi", "--json"], ["config", "models", "pi"],
    ["config", "profile", "show"],
    ["config", "profile", "add", "p", "--runtime", "pi", "--model", "a/b", "--thinking", "high", "--credential-env", "K"],
    ["config", "profile", "edit", "p", "--model", "a/c"], ["config", "profile", "remove", "p"], ["config", "role", "show", "--json"],
    ["config", "role", "set", "scheduler_agent", "p", "--cadence-seconds", "60"], ["config", "preset", "list"],
    ["config", "hub", "show", "--json"], ["config", "hub", "set", "coordinator", "p", "--fallback", "q"],
    ["config", "hub", "unset", "coordinator"], ["config", "hub", "status", "--json"], ["config", "quizs", "providers", "--json"],
    ["config", "quizs", "live"], ["config", "hub", "letters", "--task", "T072", "--to", "站主", "--unread", "--last", "5", "--json"],
    ["config", "hub", "metrics", "--json"], ["config", "hub", "turns", "--task", "T072-3-gate-pre", "--last", "5", "--json"],
    ["config", "hub", "reports", "--task", "T072", "--stage", "T072-6-gate-post", "--json"],
    ["config", "hub", "reply", "--task", "T072", "--reply-to", "m", "--decision", "--rework", "2-contract", "--carry", "attempt-001",
     "--facts-checked", "--body-b64", "QQ==", "--dry-run", "--json"],
    ["config", "hub", "stop", "--task", "T072", "--body-b64", "QQ==", "--expect-state", "v1;task=absent", "--json"],
    ["config", "hub", "budget", "--task", "T072", "--attempts", "5", "--reason-b64", "QQ==", "--dry-run", "--json"],
    ["config", "hub", "recheck", "--task", "T072", "--attempt", "attempt-002", "--dry-run", "--json"],
    ["config", "hub", "sweep", "--expect-state", "v1;sweep=" + "0" * 64, "--json"],
    ["config", "preset", "show", "day"], ["config", "preset", "save", "day", "--description", "d", "--roles", "execution"],
    ["config", "preset", "use", "day", "--expect-state=v1;config=x"], ["config", "preset", "diff", "a", "b"],
    ["config", "preset", "remove", "day", "--dry-run", "--json"], ["config", "doctor", "--record", "t.v1"],
    ["plugins", "list", "--json"], ["plugins", "show", "x"], ["plugins", "verify"],
    ["plugins", "enable", "x", "--allow-permission", "a"], ["plugins", "disable", "x"],
]
#: Namespace 里不交给 TS 的键：func 与子命令的 dest（runtime add 的 command 是 --command 的值，交成 command_option）
NOT_HANDED = {"func", "command", "runtime_action", "profile_action", "role_action", "preset_action", "hub_action", "quizs_action"}


def leaf_paths(parser, prefix):
    subs = [action for action in parser._actions if isinstance(action, argparse._SubParsersAction)]
    if not subs:
        return [prefix]
    return [path for action in subs for name, child in action.choices.items() for path in leaf_paths(child, prefix + (name,))]


def test_every_config_and_plugins_leaf_is_on_the_list():
    # argparse 多了子命令而名单没跟上，这里就红
    leaves = leaf_paths(kit_config.build_parser(), ("config",)) + leaf_paths(kit_plugins.build_parser(), ("plugins",))
    assert sorted(leaves) == sorted(pd.TS_CONFIG_COMMANDS)
    assert sorted(tuple(pd.config_handoff(args_of(argv))["command"]) for argv in CONFIG_SAMPLES) == sorted(pd.TS_CONFIG_COMMANDS)
    assert not set(pd.TS_CONFIG_COMMANDS) & (set(pd.TS_READONLY_COMMANDS) | set(pd.TS_ONLY_COMMANDS))


@pytest.mark.parametrize("argv", CONFIG_SAMPLES, ids=lambda argv: " ".join(argv[:3]))
def test_the_config_handoff_keys_match_argparse(argv):
    # argparse 多了选项而名单没跟上，这里就红：不会悄悄丢掉一个参数
    parser = kit_config.build_parser() if argv[0] == "config" else kit_plugins.build_parser()
    expected = set(vars(parser.parse_args(argv[1:]))) - NOT_HANDED
    pyargs = pd.config_handoff(args_of(argv))
    path = tuple(pyargs["command"])
    if path == ("config", "runtime", "add"):
        expected |= {"command_option"}
    assert set(pd.TS_CONFIG_COMMANDS[path]) == expected
    assert set(pyargs) == expected | {"command", "context"}


def test_config_handoff_passes_the_parsed_arguments_and_the_context():
    argv = ["--repo", "C:/r", "config", "runtime", "add", "pi", "--adapter", "pi", "--command", '["C:/pi.exe"]']
    assert pd.config_handoff(args_of(argv)) == {
        "command": ["config", "runtime", "add"], "repo": "C:/r", "runtime_id": "pi", "adapter": "pi",
        "command_option": '["C:/pi.exe"]', "force": False, "yes": False, "dry_run": False, "json": False,
        "expect_state": None, "context": {"kit_root": str(pd.KIT_ROOT), "lock_wait_seconds": kit_config.LOCK_WAIT_SECONDS}}
    # 没给 --command 时是 None，不是子命令的名字
    assert pd.config_handoff(args_of(["config", "runtime", "add", "pi", "--adapter", "pi"]))["command_option"] is None
    assert pd.config_handoff(args_of(["config", "role", "set", "scheduler_agent", "p", "--cadence-seconds", "60"]))[
        "cadence_seconds"] == 60
    # plugins 自己的 --repo 优先，与 kit_plugins.main 一样
    assert pd.config_handoff(args_of(["--repo", "C:/a", "plugins", "--repo", "C:/b", "list"]))["repo"] == "C:/b"
    # r3 第 234 轮：config hub budget 追加时 TS 要跑调度器，context 另带 executable（同 hub 的转交）；hub stop 不带
    budget = pd.config_handoff(args_of(["config", "hub", "budget", "--task", "T001", "--attempts", "5", "--reason-b64", "QQ=="]))
    assert budget["context"] == {"kit_root": str(pd.KIT_ROOT), "lock_wait_seconds": kit_config.LOCK_WAIT_SECONDS, "executable": sys.executable}
    assert "executable" not in pd.config_handoff(args_of(["config", "hub", "stop", "--task", "T001", "--body-b64", "QQ=="]))["context"]
    # r3 第 239 轮：config hub recheck 重新核验时 TS 要跑调度器的 check --fresh，同样另带 executable；hub sweep 只改标记，不带
    recheck = pd.config_handoff(args_of(["config", "hub", "recheck", "--task", "T001"]))
    assert recheck["context"]["executable"] == sys.executable and recheck["attempt"] is None
    assert "executable" not in pd.config_handoff(args_of(["config", "hub", "sweep", "--dry-run", "--json"]))["context"]
    assert pd.config_handoff(args_of(["--repo", "C:/a", "plugins", "list"]))["repo"] == "C:/a"


@pytest.mark.parametrize("value", ["decisions", "history", "show"])
def test_a_command_option_named_like_a_subcommand_is_just_a_bad_command(tmp_path, capsys, value):
    # 以前按 args.command 认 decisions、history：runtime add 的 --command 压掉它之后撞上 AttributeError、打堆栈
    # （themistally-15 复核 ③-切换时查出）。现在按处理函数认，与转交给 TS 时一样报 --command 的写法不对
    repo = git_repo(tmp_path / "repo")
    assert kit_config.main(["runtime", "add", "r1", "--adapter", "pi", "--command", value], repo=str(repo)) == pd.EXIT_USAGE
    assert "--command 必须是非空的 JSON 字符串数组" in capsys.readouterr().err
    argv = ["--repo", str(repo), "config", "runtime", "add", "r1", "--adapter", "pi", "--command", value]
    assert pd.config_handoff(args_of(argv))["command_option"] == value

def test_other_commands_do_not_load_the_config_modules(monkeypatch):
    # 先看命令再 import（themistally-15 复核切换时实测：以脚本方式运行时，每条非配置中心的命令白白多约 31 ms）。
    # 本模块开头已经 import 了这两个模块，先从 sys.modules 里拿掉，收尾时 monkeypatch 放回
    monkeypatch.delitem(sys.modules, "kit_config")
    monkeypatch.delitem(sys.modules, "kit_plugins")
    for argv in (["status"], ["validate", "x.v1"], ["metrics"]):
        assert pd.config_handoff(args_of(argv)) is None
    assert "kit_config" not in sys.modules and "kit_plugins" not in sys.modules


def test_secret_set_help_and_usage_errors_stay_in_python():
    assert pd.config_handoff(args_of(["config", "secret", "set", "SOME_NAME"])) is None
    assert pd.config_handoff(args_of(["config"])) is None  # 没给子命令：交回 Python 打帮助
    assert pd.config_handoff(args_of(["plugins"])) is None
    assert pd.config_handoff(args_of(["status"])) is None
    for argv in (["config", "decisions", "marker"], ["config", "history", "show"], ["config", "show", "--nope"],
                 ["config", "-h"], ["plugins", "enable"]):
        with pytest.raises(SystemExit):  # argparse 当场答（打用法或帮助后退出），不转交
            pd.config_handoff(args_of(argv))


def test_argv_impl_follows_the_config_switch():
    for impl in (ALL_PYTHON, READONLY_TS):
        for argv in (["config", "show"], ["plugins", "list"], ["--repo", "x", "config", "doctor"]):
            assert pd.argv_impl(argv, impl) == "python", (argv, impl)
    for argv in (["config", "show"], ["config", "runtime", "add", "pi"], ["config", "secret", "check", "X"],
                 ["plugins", "enable", "x"], ["--repo", "x", "config", "doctor", "--json"], ["--repo=x", "plugins", "list"]):
        assert pd.argv_impl(argv, CONFIG_TS) == "ts", argv
    for argv in (["config", "secret", "set", "X"], ["config", "-h"], ["plugins", "--help"], ["config"], ["config", "nope"],
                 ["plugins"], ["config", "runtime"]):
        assert pd.argv_impl(argv, CONFIG_TS) == "python", argv
    assert pd.argv_impl(["status"], CONFIG_TS) == "ts"


def test_main_really_hands_config_and_plugins_commands_to_ts(tmp_path):
    bun = pd.find_bun()
    if bun is None:
        pytest.skip("本机 PATH 上没有 Bun")
    root = fake_ts(tmp_path, bun, ECHO_PYARGS)
    repo = git_repo(tmp_path / "repo")
    selector = write_selector(tmp_path / "ts.json", readonly="ts", config="ts")
    done = main_with(selector, root, ["config", "doctor", "--json"], repo)
    assert done.returncode == 3 and done.stderr == b""
    assert done.stdout.startswith(b"FROM-TS ")
    assert json.loads(done.stdout[len(b"FROM-TS "):]) == {
        "command": ["config", "doctor"], "repo": None, "record": None, "json": True,
        "context": {"kit_root": str(pd.KIT_ROOT), "lock_wait_seconds": kit_config.LOCK_WAIT_SECONDS}}
    done = main_with(selector, root, ["plugins", "verify", "code-change"], repo)
    assert done.returncode == 3
    assert json.loads(done.stdout[len(b"FROM-TS "):])["command"] == ["plugins", "verify"]


def test_config_stays_in_python_until_the_selector_says_ts(tmp_path):
    # TS 目录不存在：要是转交了就会报“找不到 TS 入口”，输出与没有选择文件时逐字节相同才说明是 Python 答的
    repo = git_repo(tmp_path / "repo")
    missing = tmp_path / "no-selector.json"
    readonly_only = write_selector(tmp_path / "readonly.json", readonly="ts")
    for argv in (["config", "show"], ["config", "validate", "--json"], ["plugins", "list"], ["config", "role", "show"]):
        before = main_with(missing, tmp_path / "no-ts", argv, repo)
        after = main_with(readonly_only, tmp_path / "no-ts", argv, repo)
        assert (after.returncode, after.stdout, after.stderr) == (before.returncode, before.stdout, before.stderr), argv
        assert "TS" not in after.stderr.decode("utf-8")


def test_config_commands_off_the_list_never_touch_ts(tmp_path):
    repo = git_repo(tmp_path / "repo")
    missing = tmp_path / "no-selector.json"
    config_ts = write_selector(tmp_path / "config.json", readonly="ts", config="ts")
    for argv in (["config"], ["config", "-h"], ["config", "decisions", "marker"], ["config", "history", "show"],
                 ["plugins"], ["plugins", "--help"], ["plugins", "enable"]):
        before = main_with(missing, tmp_path / "no-ts", argv, repo)
        after = main_with(config_ts, tmp_path / "no-ts", argv, repo)
        assert (after.returncode, after.stdout, after.stderr) == (before.returncode, before.stdout, before.stderr), argv


def test_a_listed_config_command_without_ts_reports_the_missing_entry(tmp_path):
    repo = git_repo(tmp_path / "repo")
    selector = write_selector(tmp_path / "config.json", readonly="ts", config="ts")
    for argv in (["config", "show"], ["plugins", "list"]):
        done = main_with(selector, tmp_path / "no-ts", argv, repo)
        assert done.returncode == pd.EXIT_USAGE and done.stdout == b""
        assert "选择文件指向 ts，但找不到 TS 入口" in done.stderr.decode("utf-8")


# ---------------------------------------------------------------------------
# 调度器命令（第 ④ 步的切换）
# ---------------------------------------------------------------------------

DISPATCHER_TS = dict(CONFIG_TS, dispatcher="ts")
#: 每条调度器命令一个能过 argparse 的样例（名单里的全部路径）
DISPATCHER_SAMPLES = [
    ["doctor"], ["smoke", "--provider", "p", "--model", "m"], ["validate", "t.v1"], ["derive-json", "t.v1"], ["baseline", "t.v1"],
    ["prepare", "t.v1"], ["run", "t"], ["collect", "t"], ["check", "t"], ["mutate", "--spec", "s.json"], ["wait", "t"],
    ["sync-adapters"], ["verdict", "t", "--verdict", "PASS", "--review", "r.md"], ["status", "--assess"], ["decisions"],
    ["decisions", "replay"], ["release-check"], ["metrics"], ["branch", "t"], ["review-draft", "t"], ["integrate", "t"],
    ["mark", "t", "ABANDONED"], ["cleanup", "t"],
]


def test_every_dispatcher_subcommand_is_on_the_list():
    # argparse 多了子命令而名单没跟上，这里就红；config、logs、plugins、ui 各有各的名单，decisions 不带子命令也是一条
    leaves = [path for path in leaf_paths(pd.build_parser(), ()) if path[0] not in ("config", "logs", "plugins", "ui")]
    assert sorted(leaves + [("decisions",)]) == sorted(pd.TS_DISPATCHER_COMMANDS)
    handed = [tuple(pd.dispatcher_handoff(args_of(argv), DISPATCHER_TS)["command"]) for argv in DISPATCHER_SAMPLES]
    assert sorted(handed) == sorted(pd.TS_DISPATCHER_COMMANDS)
    assert not set(pd.TS_DISPATCHER_COMMANDS) & (set(pd.TS_CONFIG_COMMANDS) | set(pd.TS_ONLY_COMMANDS))


@pytest.mark.parametrize("argv", DISPATCHER_SAMPLES, ids=lambda argv: " ".join(argv[:2]))
def test_the_dispatcher_handoff_keys_match_argparse(argv):
    # argparse 多了选项而名单没跟上，这里就红：不会悄悄丢掉一个参数
    namespace = set(vars(pd.build_parser().parse_args(argv)))
    pyargs = pd.dispatcher_handoff(args_of(argv), DISPATCHER_TS)
    assert set(pd.TS_DISPATCHER_COMMANDS[tuple(pyargs["command"])]) == namespace - {"command", "func"}
    assert set(pyargs) == namespace - {"func"} | {"context"}


def test_dispatcher_handoff_passes_the_context_and_leaves_plain_status_alone():
    pyargs = pd.dispatcher_handoff(args_of(["--repo", "R", "prepare", "t.v1"]), DISPATCHER_TS)
    assert (pyargs["repo"], pyargs["plan_key"]) == ("R", "t.v1")
    context = pyargs["context"]
    assert context["kit_root"] == str(pd.KIT_ROOT) and context["kernel_impl"] == DISPATCHER_TS
    assert (context["platform"], context["python"], context["machine"]) == (
        pd.platform.platform(), pd.platform.python_version(), pd.platform.machine())
    # 不带 --assess 的 status 照 readonly 的名单走；config 走自己的名单
    assert pd.dispatcher_handoff(args_of(["status"]), DISPATCHER_TS) is None
    assert pd.dispatcher_handoff(args_of(["config", "show"]), DISPATCHER_TS) is None


def test_argv_impl_follows_the_dispatcher_switch():
    for argv in (["prepare", "t.v1"], ["--repo", "R", "run", "t"], ["status", "--assess"], ["decisions", "replay"], ["integrate", "t"]):
        assert pd.argv_impl(argv, CONFIG_TS) == "python", argv
        assert pd.argv_impl(argv, DISPATCHER_TS) == "ts", argv
    assert pd.argv_impl(["status"], dict(DISPATCHER_TS, readonly="python")) == "python"
    assert pd.argv_impl(["run", "-h"], DISPATCHER_TS) == "python"


def test_dispatcher_commands_stay_in_python_until_the_selector_says_ts(tmp_path):
    # TS 目录不存在：要是转交了就会报“找不到 TS 入口”，输出与没有选择文件时逐字节相同才说明是 Python 答的
    # 挑输出里没有当前时间的命令：metrics 带精确到秒的生成时间，前后两次跨秒就不同
    repo = git_repo(tmp_path / "repo")
    missing = tmp_path / "no-selector.json"
    config_ts = write_selector(tmp_path / "config.json", readonly="ts", config="ts")
    for argv in (["validate", "nope.v1"], ["decisions"], ["status", "--assess"], ["sync-adapters", "--check"]):
        before = main_with(missing, tmp_path / "no-ts", argv, repo)
        after = main_with(config_ts, tmp_path / "no-ts", argv, repo)
        assert (after.returncode, after.stdout, after.stderr) == (before.returncode, before.stdout, before.stderr), argv


def test_a_listed_dispatcher_command_without_ts_reports_the_missing_entry(tmp_path):
    # 不回退：选择文件指向 ts 而 TS 不在，明确报错，不悄悄改由 Python 回答
    repo = git_repo(tmp_path / "repo")
    selector = write_selector(tmp_path / "dispatcher.json", readonly="ts", config="ts", dispatcher="ts")
    for argv in (["validate", "nope.v1"], ["metrics"], ["status", "--assess"], ["decisions", "replay"]):
        done = main_with(selector, tmp_path / "no-ts", argv, repo)
        assert done.returncode == pd.EXIT_USAGE and done.stdout == b"", argv
        assert "选择文件指向 ts，但找不到 TS 入口" in done.stderr.decode("utf-8"), argv


# ---------------------------------------------------------------------------
# 切换 b：真的 Bun 里还原换过名的变量（D3）
# ---------------------------------------------------------------------------

RESTORE_PROBE = """import %(restore)s;
import "./reader.mjs";
import { spawnSync } from "node:child_process";
let mod = "no";
try { mod = (await import("zzinjected")).default; } catch {}
const kid = spawnSync(%(kid)s[0], %(kid)s.slice(1), { encoding: "utf8" });
console.log(JSON.stringify({ atLoad: globalThis["__atLoad"] ?? null, inj: globalThis["__inj"] ?? null, mod,
  kid: (kid.stdout ?? "").trim(), parent: Object.keys(process.env).filter((name) => name.toUpperCase().startsWith("THEMIS_PARENT_")) }));
"""
KID_CODE = {
    "BUN_OPTIONS": 'console.log(globalThis["__inj"] ?? "none")',
    "NODE_PATH": 'import("zzinjected").then((m) => console.log(m.default), () => console.log("none"))',
    "NODE_OPTIONS": 'console.log(globalThis["__inj"] ?? "none")',
}


@pytest.mark.parametrize("case", ["BUN_OPTIONS", "NODE_PATH", "NODE_OPTIONS"])
def test_restored_variables_reach_children_but_not_the_ts_process(tmp_path, case):
    # themistally-15 复核切换 b 的设计时要求：入口还原之后，后加载的模块读到的已经是原名；TS 进程自己没被注入（BUN_OPTIONS
    # 的预加载没跑，NODE_PATH 里的模块解析不到：Bun 只在启动时读它，哪个版本改成运行时读，这里就红）；它起的子进程拿到原值
    bun = pd.find_bun()
    if bun is None:
        pytest.skip("本机 PATH 上没有 Bun")
    kid_exe = str(bun) if case != "NODE_OPTIONS" else shutil.which("node.exe" if pd.IS_WINDOWS else "node")
    if kid_exe is None:
        pytest.skip("本机 PATH 上没有 Node")
    restore = json.dumps((pd.KERNEL_TS_ROOT / "packages" / "base" / "src" / "parent-env.ts").as_uri())
    kid = json.dumps([Path(kid_exe).as_posix(), "-e", KID_CODE[case]])
    root = fake_ts(tmp_path, bun, RESTORE_PROBE % {"restore": restore, "kid": kid})
    (root / "packages" / "cli" / "src" / "reader.mjs").write_text(
        'globalThis["__atLoad"] = process.env[%s] ?? null;' % json.dumps(case), encoding="utf-8")
    cwd, env = injection_case(tmp_path, case)
    done = launcher("sys.exit(pd.run_handoff(pd.ts_launch_command({'command': ['status']}, pd.Path(%r))))"
                    % str(root), cwd=str(cwd), env=env)
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout) == {"atLoad": env[case], "inj": None, "mod": "no",
                                       "kid": "injected" if case == "NODE_PATH" else case, "parent": []}


# ---------------------------------------------------------------------------
# 切换 b：启动器转发 Ctrl+C 与 CTRL_BREAK（D2）
# ---------------------------------------------------------------------------

SIGNAL_CHILD = """import os, signal, subprocess, sys, time
ready, mode = sys.argv[1], sys.argv[2]
base = os.path.dirname(ready)


def on_break(*_):
    open(os.path.join(base, "got-break"), "w").close()
    if mode == "default":
        os._exit(-1073741510)  # 0xC000013A：与按缺省处理结束相同
    if mode == "handled":
        # 写 UTF-8 字节：子进程不在 UTF-8 模式时，管道上的 print 用 cp1252 之类的代码页，中文会抛 UnicodeEncodeError
        sys.stdout.buffer.write(("收尾" + chr(10)).encode("utf-8"))
        sys.stdout.buffer.flush()
        os._exit(5)


signal.signal(signal.SIGBREAK, on_break)
if mode == "stubborn":
    grand = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"])
    open(os.path.join(base, "pids"), "w").write(str(os.getpid()) + " " + str(grand.pid))
open(ready, "w").close()
for _ in range(1200):  # 小步睡：SIGBREAK 打断不了 time.sleep，处理函数要等这一步睡完
    time.sleep(0.1)
"""
SIGNAL_LAUNCHER = """import os, signal, threading, time
CHILD, READY, MODE, SIGNALS, SELECTOR = %r, %r, %r, %r, %r


def slow(args):  # Python 一边的对照：metrics 换成一直等的命令
    open(READY, "w").close()
    time.sleep(60)
    return 0


def fire():
    deadline = time.monotonic() + 60
    while not os.path.exists(READY):
        if time.monotonic() > deadline:
            return
        time.sleep(0.05)
    time.sleep(0.5)
    for name in SIGNALS:
        signal.raise_signal(getattr(signal, name))
        time.sleep(1.5)


pd.cmd_metrics = slow
pd.ts_launch_command = lambda pyargs, *rest, **kwargs: [sys.executable, CHILD, READY, MODE]
pd.KERNEL_IMPL_PATH = pd.Path(SELECTOR)
threading.Thread(target=fire, daemon=True).start()
sys.exit(pd.main(["metrics"]))
"""
CREATE_NO_WINDOW = 0x08000000
DETACHED_PROCESS = 0x00000008
WINDOWS_ONLY = pytest.mark.skipif(not pd.IS_WINDOWS, reason="CTRL_BREAK 与 Job Object 只在 Windows 上")


def signalled(where: Path, impl: str, mode: str, signals, flags: int = CREATE_NO_WINDOW):
    """pd.main(["metrics"])：impl 为 ts 时转交给假 TS（SIGNAL_CHILD 的 mode），为 python 时 metrics 一直等。假 TS 就绪之后
    在启动器进程里依次发 signals（signal.raise_signal，相隔 1.5 秒）。CREATE_NO_WINDOW 给启动器一个自己的隐藏控制台，
    转发的 CTRL_BREAK 才发得出去；DETACHED_PROCESS 起的启动器没有控制台。"""
    where.mkdir()
    child = where / "child.py"
    child.write_text(SIGNAL_CHILD, encoding="utf-8")
    selector = write_selector(where / "selector.json", **(DISPATCHER_TS if impl == "ts" else {}))
    code = SIGNAL_LAUNCHER % (str(child), str(where / "ready"), mode, list(signals), str(selector))
    return launcher(code, cwd=str(where), creationflags=flags)


def assert_gone(where: Path) -> None:
    pids = [int(pid) for pid in (where / "pids").read_text(encoding="utf-8").split()]
    deadline = time.monotonic() + 30
    while any(pd.pid_alive(pid) for pid in pids) and time.monotonic() < deadline:
        time.sleep(0.2)
    assert [pd.pid_alive(pid) for pid in pids] == [False, False]


@WINDOWS_ONLY
def test_ctrl_c_reaches_ts_as_ctrl_break_and_a_default_exit_reads_as_cancelled(tmp_path):
    # TS 没处理、按缺省结束：与 Python 收到 Ctrl+C 逐字节相同（“已取消。”、退出 130，themistally-15 第 5 条）
    reference = signalled(tmp_path / "py", "python", "default", ["SIGINT"])
    done = signalled(tmp_path / "ts", "ts", "default", ["SIGINT"])
    assert (done.returncode, done.stdout, done.stderr) == (reference.returncode, reference.stdout, reference.stderr)
    assert done.returncode == 130 and "已取消。" in done.stderr.decode("utf-8")
    assert (tmp_path / "ts" / "got-break").exists()  # TS 收到了转发的 CTRL_BREAK，不是被 Job 结束的


@WINDOWS_ONLY
def test_ts_that_handles_the_break_keeps_its_exit_code(tmp_path):
    done = signalled(tmp_path / "ts", "ts", "handled", ["SIGINT"])
    assert done.returncode == 5 and done.stderr == b""
    assert done.stdout.decode("utf-8").strip() == "收尾"


@WINDOWS_ONLY
def test_ctrl_break_to_the_launcher_is_forwarded(tmp_path):
    done = signalled(tmp_path / "ts", "ts", "default", ["SIGBREAK"])
    assert (done.returncode, done.stdout, done.stderr) == (pd.STATUS_CONTROL_C_EXIT, b"", b"")
    assert (tmp_path / "ts" / "got-break").exists()


@WINDOWS_ONLY
def test_a_second_ctrl_c_ends_the_job(tmp_path):
    # TS 不理会 CTRL_BREAK：再按一次 Ctrl+C 才结束 Job，TS 与它起的子进程都不在了（themistally-15 第 6 条）
    reference = signalled(tmp_path / "py", "python", "stubborn", ["SIGINT"])
    done = signalled(tmp_path / "ts", "ts", "stubborn", ["SIGINT", "SIGINT"])
    assert (done.returncode, done.stdout, done.stderr) == (reference.returncode, reference.stdout, reference.stderr)
    assert (tmp_path / "ts" / "got-break").exists()
    assert_gone(tmp_path / "ts")


@WINDOWS_ONLY
@pytest.mark.parametrize("name", ["SIGINT", "SIGBREAK"])
def test_without_a_console_the_launcher_ends_the_job_as_before(tmp_path, name):
    # 发不出 CTRL_BREAK（错误码 6）：照转发之前的做法结束 Job；Ctrl+C 写“已取消。”，CTRL_BREAK 交回 0xC000013A
    done = signalled(tmp_path / "ts", "ts", "stubborn", [name], flags=DETACHED_PROCESS)
    assert done.returncode == (130 if name == "SIGINT" else pd.STATUS_CONTROL_C_EXIT) and done.stdout == b""
    assert ("已取消。" in done.stderr.decode("utf-8")) == (name == "SIGINT")
    assert not (tmp_path / "ts" / "got-break").exists()
    assert_gone(tmp_path / "ts")


# ---------------------------------------------------------------------------
# 第 ⑤ 步的转交：hub 选 ts 时，kit_hub.py 的命令转交给 TS（迁移第 ⑤j3 片）
# ---------------------------------------------------------------------------

HUB_TS = dict(DISPATCHER_TS, hub="ts")
#: 每条 hub 命令一个能过 argparse 的样例（名单里的全部路径）
HUB_SAMPLES = [
    ["init"], ["task", "new", "T001", "--slug", "s", "--title", "t", "--brief", "b.md"],
    ["task", "close", "T001", "--ref", "r", "--file", "f.md"], ["task", "rebase", "T001", "--reason", "r"],
    ["task", "after", "T001", "--on", "T002", "--reason", "r"], ["task", "unstick", "T001", "5-exec", "--reason", "r"],
    ["task", "budget", "T001", "--attempts", "3", "--reason", "r"], ["task", "cleanup", "T001"],
    ["task", "cap", "T001", "--usd", "10", "--tokens", "2000000", "--reason", "r"],
    ["send", "T001", "--type", "回复"], ["exec-recheck", "T001"], ["take"], ["metrics"], ["status"], ["run"],
    ["exclusive", "--", "git", "status"], ["owner-sweep"],
]


def test_every_hub_subcommand_is_on_the_list():
    # argparse 多了子命令而名单没跟上，这里就红；路径前面加 "hub"，与调度器的 status、run、metrics 分开
    paths = sorted(path for path, _keys in kh.HUB_COMMANDS.values())
    assert sorted(leaf_paths(kh.build_parser(), ())) == paths
    handed = [tuple(kh.hub_handoff(kh.build_parser().parse_args(argv), HUB_TS)["command"]) for argv in HUB_SAMPLES]
    assert sorted(handed) == [("hub",) + path for path in paths]


@pytest.mark.parametrize("argv", HUB_SAMPLES, ids=lambda argv: " ".join(argv[:2]))
def test_the_hub_handoff_keys_match_argparse(argv):
    # argparse 多了选项而名单没跟上，这里就红：不会悄悄丢掉一个参数；取值原样
    args = kh.build_parser().parse_args(argv)
    namespace = {key: value for key, value in vars(args).items() if key != "func"}
    assert sorted(kh.HUB_COMMANDS[args.func][1]) == sorted(namespace)
    assert kh.hub_handoff(args, HUB_TS)["namespace"] == namespace


def test_hub_handoff_passes_the_launcher_context():
    # exclusive 的 command 是要跑的命令，不是子命令名；executable 与 kit_hub 照 Python 起子进程时的写法原样
    pyargs = kh.hub_handoff(kh.build_parser().parse_args(["--repo", "R", "exclusive", "--", "git", "status"]), HUB_TS)
    assert pyargs["command"] == ["hub", "exclusive"]
    assert pyargs["namespace"] == {"repo": "R", "command": ["--", "git", "status"], "wait": 7200.0}
    assert pyargs["context"] == {
        "kit_root": str(pd.KIT_ROOT), "kernel_impl": HUB_TS, "platform": pd.platform.platform(),
        "python": pd.platform.python_version(), "executable": sys.executable, "kit_hub": str(Path(kh.__file__))}


JOB_FLAGS = """
import ctypes
import sys
from ctypes import wintypes


class Basic(ctypes.Structure):
    _fields_ = [("user", ctypes.c_longlong), ("job_user", ctypes.c_longlong), ("flags", wintypes.DWORD),
                ("low", ctypes.c_size_t), ("high", ctypes.c_size_t), ("active", wintypes.DWORD),
                ("affinity", ctypes.c_size_t), ("priority", wintypes.DWORD), ("scheduling", wintypes.DWORD)]


info = Basic()
ok = ctypes.windll.kernel32.QueryInformationJobObject(None, 2, ctypes.byref(info), ctypes.sizeof(info), None)
open(sys.argv[1], "w").write(str(info.flags if ok else -1))
"""

FAKE_HANDOFF = """
import json
import kit_hub
pd.KERNEL_IMPL_PATH = pd.Path(%(selector)r)


def fake(pyargs):
    pd.Path(%(pyargs)r).write_text(json.dumps(pyargs), encoding="utf-8")
    return [sys.executable, %(child)r, %(flags)r]


pd.ts_launch_command = fake
sys.exit(%(main)s.main(%(argv)r))
"""


def fake_handoff(tmp_path: Path, selector: Path, main: str, argv, cwd: Path) -> "subprocess.CompletedProcess[bytes]":
    """kit_hub.main 或 pd.main(argv)，选择文件是 selector；ts_launch_command 换成假入口：交来的参数写进 pyargs.json，
    假入口把自己直接所在的 Job 的 LimitFlags 写进 flags.txt。没转交就两个文件都不写。"""
    child = tmp_path / "job-flags.py"
    child.write_text(JOB_FLAGS, encoding="utf-8")
    for name in ("pyargs.json", "flags.txt"):
        if (tmp_path / name).exists():
            (tmp_path / name).unlink()
    return launcher(FAKE_HANDOFF % {"selector": str(selector), "pyargs": str(tmp_path / "pyargs.json"), "child": str(child),
                                    "flags": str(tmp_path / "flags.txt"), "main": main, "argv": list(argv)}, cwd=str(cwd))


@WINDOWS_ONLY
def test_only_the_hub_handoff_lets_children_break_away(tmp_path):
    # kit_hub 的转交：KILL_ON_JOB_CLOSE | BREAKAWAY_OK，TS 起的换代、主任务 runner、owner-sweep 才能比启动器活得久；
    # pi_dispatch 自己的三处转交照旧只有 KILL_ON_JOB_CLOSE
    repo = git_repo(tmp_path / "repo")
    selector = write_selector(tmp_path / "hub.json", **HUB_TS)
    done = fake_handoff(tmp_path, selector, "kit_hub", ["--repo", str(repo), "status"], repo)
    assert done.returncode == 0, done.stderr
    assert (tmp_path / "flags.txt").read_text(encoding="utf-8") == str(0x2000 | 0x800)
    assert json.loads((tmp_path / "pyargs.json").read_text(encoding="utf-8"))["command"] == ["hub", "status"]
    for argv, command in ((["status"], ["status"]), (["config", "show"], ["config", "show"]), (["validate", "nope.v1"], ["validate"]),
                          (["ui"], ["ui"])):
        done = fake_handoff(tmp_path, selector, "pd", ["--repo", str(repo)] + argv, repo)
        assert done.returncode == 0, (argv, done.stderr)
        assert json.loads((tmp_path / "pyargs.json").read_text(encoding="utf-8"))["command"] == command, argv
        assert (tmp_path / "flags.txt").read_text(encoding="utf-8") == str(0x2000), argv


def test_a_bad_selector_stops_kit_hub_before_argparse(tmp_path):
    # 同 pi_dispatch：选择文件坏了就拒绝运行，-h 也一样，报错与退出码逐字节相同
    selector = tmp_path / "bad.json"
    selector.write_text("{", encoding="utf-8")
    for argv in (["-h"], ["status"]):
        done = fake_handoff(tmp_path, selector, "kit_hub", argv, tmp_path)
        reference = fake_handoff(tmp_path, selector, "pd", argv, tmp_path)
        assert (done.returncode, done.stdout, done.stderr) == (reference.returncode, reference.stdout, reference.stderr)
        assert done.returncode == pd.EXIT_USAGE and done.stdout == b"", argv
        assert done.stderr.decode("utf-8").startswith("ERROR: 选择文件不是合法的 JSON："), argv
    assert not (tmp_path / "pyargs.json").exists()


def test_hub_commands_stay_in_python_until_the_selector_says_ts(tmp_path):
    repo = git_repo(tmp_path / "repo")
    selector = write_selector(tmp_path / "dispatcher.json", **DISPATCHER_TS)
    done = fake_handoff(tmp_path, selector, "kit_hub", ["--repo", str(repo), "init"], repo)
    assert done.returncode == 0 and done.stdout.decode("utf-8").startswith("信箱："), done.stderr
    assert not (tmp_path / "pyargs.json").exists()
