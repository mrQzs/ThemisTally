"""3.0 桌面端 D1-A：内核命令行的补充（docs/themis-tally-3.0-桌面端.md 的 D4、D7、D13；测试计划 10.1）。

覆盖：
- 公开的结构脱敏 `pd.redact_json` 与路由白名单（r4-B1、r5-B1、r6-S1；U22 的白名单部分）；
- 证据的安全读取与 `logs cat`（r2-B1、r3-B1、r3-S3、r3-S4、r4-S1；U14、U14b、U14d）；
- `logs search` 只在脱敏之后的文本里搜，并有 `--json`（r3-B1；U14c）；
- `status --json` 给运行中的 attempt 补 `live`，不改 `events_ok`（D7；U9 的命令行一半）；
- `status --json` 每行的 `effort_requested` 与 `effort_effective`，以及 collect 记下的 `assistant_thinking_levels`（D11，第 224 轮）；
- `status --json --assess` 把运行健康判断收进运行中那一行的 `assessment`，不另打文字（D4 第 3 项的内核一半，第 238 轮）；
- `smoke --json` 交 smoke.v1、`smoke --dry-run --json` 只交将要跑什么（D4 第 2 项的内核一半，第 238 轮；pi 是 tests/stub_pi.py）；
- `config validate --json`。

夹具都在 pytest 的 tmp_path 里现场生成；凭据一律是虚构的测试值。命令在进程内调用；只有测耗时的那一条在子进程里跑，
超时就失败。
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import kit_config  # noqa: E402
import kit_logs  # noqa: E402
import pi_dispatch as pd  # noqa: E402

FAKE = "examplevalue"  # 虚构的凭据值：任何输出里都不许出现
TOKEN_KEY = "sk-" + "abcdefghijklmnopqrstuv"  # 键名本身像令牌


# ---------------------------------------------------------------------------
# 夹具
# ---------------------------------------------------------------------------

def make_repo(tmp_path):
    repo = tmp_path / "repo"
    (repo / ".agent" / "runs").mkdir(parents=True)
    subprocess.run(["git", "init", "-q"], cwd=str(repo), check=True)
    return repo


def attempt_dir(repo, task="task-a", number=1, state="NEEDS_REVIEW"):
    directory = repo / ".agent" / "runs" / task / ("attempt-%03d" % number)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "state.json").write_text(json.dumps({"state": state, "at": "2026-10-19T01:00:00Z"}),
                                          encoding="utf-8")
    return directory


def run(main, argv, repo):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = main(list(argv), repo=str(repo))
        except SystemExit as exc:  # argparse
            code = exc.code
    return code, out.getvalue(), err.getvalue()


def cat(repo, target, rel, *extra):
    return run(kit_logs.main, ["cat", target, rel, "--json"] + list(extra), repo)


def all_pages(repo, target, rel, limit):
    """按页读完，返回每一页的 JSON。"""
    pages, cursor = [], None
    for _ in range(10000):
        argv = ["--limit", str(limit)] + (["--cursor", cursor] if cursor else [])
        code, out, err = cat(repo, target, rel, *argv)
        assert code == 0, err
        page = json.loads(out)
        pages.append(page)
        if page["done"]:
            return pages
        cursor = page["next_cursor"]
    raise AssertionError("没有读完")


# ---------------------------------------------------------------------------
# redact_json 与白名单（r4-B1、r5-B1、r6-S1）
# ---------------------------------------------------------------------------

def test_redact_json_masks_by_key_and_token_shaped_keys():
    assert pd.redact_json({"api_key": FAKE}) == {"api_key": "<redacted>"}
    masked = pd.redact_json({TOKEN_KEY: "ordinary"})
    assert TOKEN_KEY not in json.dumps(masked)
    # 不看键名的 redact_obj 会漏：这正是改用 redact_json 的原因
    assert FAKE in json.dumps(pd.redact_obj({"api_key": FAKE}))


def test_redact_json_allowlist_keeps_validated_metadata_only():
    allow = {
        ("profiles", "*", "credential_env", "*"): pd.allow_env_name,
        ("decisions", "secret", "source"): pd.allow_enum("env", "credential_store", "file", "none"),
    }
    data = {"profiles": [{"id": "step-high", "credential_env": ["STEP_API_KEY"]}],
            "decisions": {"secret": {"source": "credential_store", "store_mode": "system"}}}
    out = pd.redact_json(data, allow=allow)
    assert out["profiles"][0]["credential_env"] == ["STEP_API_KEY"]
    assert out["decisions"]["secret"]["source"] == "credential_store"
    assert out["decisions"]["secret"]["store_mode"] == "<redacted>"  # 没登记的照样遮
    # 没有白名单时，credential_env 会被整组遮掉（第 5 轮 B1 的误伤）
    assert pd.redact_json(data)["profiles"][0]["credential_env"] == ["<redacted>"]
    # 白名单字段的值不合规：照样遮
    bad = {"profiles": [{"credential_env": ["sk-" + "q" * 24, "not a name"]}],
           "decisions": {"secret": {"source": "bogus"}}}
    out = pd.redact_json(bad, allow=allow)
    assert out["profiles"][0]["credential_env"] == ["<redacted>", "<redacted>"]
    assert out["decisions"]["secret"]["source"] == "<redacted>"


def test_redact_json_allowlist_row_condition_and_used_by():
    allow = {
        ("keys", "[key=env_remove]", "value", "*"): pd.allow_env_name,
        ("secrets", "*", "name"): pd.allow_env_name,
        ("secrets", "*", "source"): pd.allow_enum("env", "credential_store", "file", "none"),
        ("secrets", "*", "used_by", "*", "kind"): pd.allow_enum("profile", "decisions"),
        ("secrets", "*", "used_by", "*", "id"): pd.allow_id,
    }
    data = {"keys": [{"key": "env_remove", "value": ["FOO_KEY", "not a name!"]},
                     {"key": "other", "value": ["not a name!"]}],
            "secrets": [{"name": "STEP_API_KEY", "source": "credential_store", "note": "free text",
                         "used_by": [{"kind": "profile", "id": "step-high"}, {"kind": "decisions"},
                                     {"kind": "profile", "id": "sk-" + "w" * 24},
                                     {"kind": "free text"}]}]}
    out = pd.redact_json(data, allow=allow)
    assert out["keys"][0]["value"] == ["FOO_KEY", "<redacted>"]
    assert out["keys"][1]["value"] == ["not a name!"]  # 行条件不符，不受这条规则约束，按缺省处理
    row = out["secrets"][0]
    assert (row["name"], row["source"]) == ("STEP_API_KEY", "credential_store")
    assert row["note"] == "<redacted>"  # 敏感祖先键下的任意文本：不豁免
    assert row["used_by"][0] == {"kind": "profile", "id": "step-high"}
    assert row["used_by"][1] == {"kind": "decisions"}
    assert row["used_by"][2]["id"] == "<redacted>"
    assert row["used_by"][3]["kind"] == "<redacted>"


# ---------------------------------------------------------------------------
# 安全读取与 logs cat（U14、U14b、U14d）
# ---------------------------------------------------------------------------

def test_cat_jsonl_redacts_valid_lines_and_hides_bad_and_long_lines(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    lines = [
        '{"type":"agent_start"}',
        json.dumps({"api_key": FAKE}),
        json.dumps({TOKEN_KEY: "ordinary"}),
        "api_key=",
        FAKE,
        "",
        json.dumps({"big": "x" * 200}),
    ]
    (directory / "events.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")
    with mock.patch.object(kit_logs, "SAFE_MAX_LINE_BYTES", 100):
        code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl")
    assert code == 0, err
    page = json.loads(out)
    assert page["mode"] == "jsonl" and page["done"] is True
    got = {line["n"]: line for line in page["lines"]}
    assert got[1]["text"] == '{"type": "agent_start"}'  # json.dumps 的缺省格式
    assert "<redacted>" in got[2]["text"]
    assert got[4] == {"n": 4, "hidden": "not_json"}
    assert got[5] == {"n": 5, "hidden": "not_json"}
    assert got[6] == {"n": 6, "text": ""}
    assert got[7] == {"n": 7, "hidden": "too_long"}
    assert FAKE not in out and TOKEN_KEY not in out


def test_cat_text_redacts_the_whole_file_before_paging(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    pem = "-----BEGIN PRIVATE KEY-----\nMIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4wggE6AgEAAkEA\n-----END PRIVATE KEY-----\n"
    body = "first line\napi_key=\n" + FAKE + "\n" + pem + "tail\n"
    (directory / "stderr.log").write_bytes(body.encode("utf-8"))  # 按字节写：Windows 的文本模式会改换行
    for limit in (5, 8, 13, 64, 4096):
        pages = all_pages(repo, "task-a/attempt-001", "stderr.log", limit)
        joined = "".join(page["text"] for page in pages)
        assert FAKE not in joined and "MIIBVAIBADAN" not in joined, limit
        assert joined == pd.redact_secrets(body), limit  # 分页首尾相接、不重复不遗漏
        assert all(page["mode"] == "text" for page in pages)


def test_cat_json_is_pretty_printed_and_redacted_by_key(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    (directory / "meta.json").write_text(json.dumps({"task_id": "task-a", "auth": {"token": FAKE}}, indent=2),
                                         encoding="utf-8")
    code, out, err = cat(repo, "task-a/attempt-001", "meta.json")
    assert code == 0, err
    page = json.loads(out)
    assert FAKE not in page["text"]
    assert page["text"].count("\n") >= 4  # 仍是多行，没有被压成一行
    assert json.loads(page["text"])["task_id"] == "task-a"


def test_cat_long_lines_are_split_into_parts_without_gaps(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    long_text = "".join(chr(ord("a") + i % 26) for i in range(1000))
    (directory / "log.txt").write_bytes(("short\n" + long_text + "\nend\n").encode("utf-8"))
    pages = all_pages(repo, "task-a/attempt-001", "log.txt", 100)
    assert "".join(page["text"] for page in pages) == "short\n" + long_text + "\nend\n"
    parts = [page for page in pages if "part" in page]
    assert parts and all(page["parts"] >= page["part"] >= 1 for page in parts)
    assert all(len(page["text"]) <= 100 for page in pages)
    # JSONL：一条合法的长记录也分片，片与片首尾相接
    record = {"type": "tool_result", "output": long_text}
    (directory / "events.jsonl").write_text('{"type":"a"}\n' + json.dumps(record) + "\n" + '{"type":"b"}\n',
                                            encoding="utf-8")
    pages = all_pages(repo, "task-a/attempt-001", "events.jsonl", 100)
    pieces = [line for page in pages for line in page["lines"] if line["n"] == 2]
    assert len(pieces) > 1 and [piece["part"] for piece in pieces] == list(range(1, len(pieces) + 1))
    assert "".join(piece["text"] for piece in pieces) == json.dumps(record, ensure_ascii=False)
    numbers = [line["n"] for page in pages for line in page["lines"]]
    assert numbers[0] == 1 and numbers[-1] == 3


def test_cat_cursor_is_bound_to_the_file_identity(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    path = directory / "log.txt"
    path.write_text("".join("line %d\n" % i for i in range(50)), encoding="utf-8")
    code, out, err = cat(repo, "task-a/attempt-001", "log.txt", "--limit", "40")
    first = json.loads(out)
    assert not first["done"]
    replacement = directory / "log.txt.new"
    replacement.write_text("".join("other %d\n" % i for i in range(50)), encoding="utf-8")
    os.replace(str(replacement), str(path))  # 文件被替换：文件号变了
    code, out, err = cat(repo, "task-a/attempt-001", "log.txt", "--limit", "40", "--cursor", first["next_cursor"])
    assert code == 2 and "文件已变化" in err, (code, err)
    # JSONL 只增长时，旧游标继续有效
    events = directory / "events.jsonl"
    events.write_text("".join('{"n": %d}\n' % i for i in range(20)), encoding="utf-8")
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "30")
    first = json.loads(out)
    with open(str(events), "a", encoding="utf-8") as handle:
        handle.write('{"n": 20}\n')
    pages = [first]
    cursor = first["next_cursor"]
    while cursor:
        code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "30", "--cursor", cursor)
        assert code == 0, err
        page = json.loads(out)
        pages.append(page)
        cursor = None if page["done"] else page["next_cursor"]
    assert [line["n"] for page in pages for line in page["lines"]] == list(range(1, 22))


def test_cat_complete_lines_leaves_the_unfinished_last_line_for_later(tmp_path):
    # 第 87 轮（D7 的跟随）：JSONL 最后一行没有换行时可能还在写；--complete-lines 不给它，游标停在它的行首
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    events = directory / "events.jsonl"
    events.write_bytes(b'{"n": 1}\n{"n": 2}\n{"n": 3')
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl")
    assert code == 0 and [line["n"] for line in json.loads(out)["lines"]] == [1, 2, 3]  # 不带开关照旧给
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--complete-lines")
    page = json.loads(out)
    assert code == 0 and [line["n"] for line in page["lines"]] == [1, 2] and page["done"] is False, page
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--complete-lines", "--cursor", page["next_cursor"])
    idle = json.loads(out)  # 还没写完：什么也不给，游标不动
    assert code == 0 and idle["lines"] == [] and idle["next_cursor"] == page["next_cursor"] and not idle["done"]
    with open(str(events), "ab") as handle:
        handle.write(b'}\n{"n": 4}\n')
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--complete-lines", "--cursor", page["next_cursor"])
    last = json.loads(out)
    assert code == 0 and [(line["n"], line["text"]) for line in last["lines"]] == [(3, '{"n": 3}'), (4, '{"n": 4}')]
    assert last["done"] is True
    # 文本与 json 文件不受影响：带不带开关输出一样
    (directory / "log.txt").write_text("a\nb", encoding="utf-8")
    (directory / "report.json").write_text('{"a": 1}', encoding="utf-8")
    for rel in ("log.txt", "report.json"):
        assert cat(repo, "task-a/attempt-001", rel, "--complete-lines") == cat(repo, "task-a/attempt-001", rel)


def test_cat_refuses_paths_outside_the_evidence_and_large_text(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    (directory / "log.txt").write_text("hello\n", encoding="utf-8")
    (repo / ".agent" / "runs" / "task-a" / "outside.txt").write_text("x\n", encoding="utf-8")
    for rel in ("../outside.txt", "missing.txt", "/etc/passwd", "sub/../../outside.txt"):
        code, out, err = cat(repo, "task-a/attempt-001", rel)
        assert code == 2 and out == "", (rel, code, out)
    with mock.patch.object(kit_logs, "SAFE_MAX_TEXT_BYTES", 3):
        code, out, err = cat(repo, "task-a/attempt-001", "log.txt")
    assert code == 2 and out == "" and "超过" in err, (code, err)


# ---------------------------------------------------------------------------
# logs search（U14c）
# ---------------------------------------------------------------------------

def test_search_never_returns_masked_values(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    (directory / "stderr.log").write_text("api_key=\n" + FAKE + "\n", encoding="utf-8")
    (directory / "events.jsonl").write_text(json.dumps({"api_key": FAKE}) + "\n" + "api_key=\n" + FAKE + "\n",
                                            encoding="utf-8")
    code, out, err = run(kit_logs.main, ["search", FAKE[:6]], repo)
    assert code == 0, err
    assert FAKE not in out and FAKE[:6] not in out
    code, out, err = run(kit_logs.main, ["search", FAKE[:6], "--json"], repo)
    assert code == 0, err
    data = json.loads(out)
    assert data["matches"] == [] and FAKE not in out
    # 正常的匹配照常有：字段齐全
    (directory / "summary.md").write_text("alpha one\nbeta\n", encoding="utf-8")
    code, out, err = run(kit_logs.main, ["search", "alpha", "--json"], repo)
    data = json.loads(out)
    assert data["matches"] == [{"task": "task-a", "attempt": "attempt-001", "path": "summary.md", "line": 1,
                                "text": "alpha one"}]
    assert (data["truncated"], data["skipped_links"], data["skipped_large"]) == (False, 0, 0)


# 闸二 D1-A 第 1 轮 B1：返回与否只取决于脱敏之后的文本；在原文上预筛会变成猜值的通道
def test_search_result_does_not_depend_on_masked_values(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    (directory / "events.jsonl").write_text(json.dumps({"api_key": FAKE}) + "\n", encoding="utf-8")
    results = []
    for guess in (FAKE, "wrongvalue"):
        for argv in (["search", "%s|<redacted>" % guess, "--json"], ["search", "%s|<redacted>" % guess]):
            code, out, err = run(kit_logs.main, argv, repo)
            assert code == 0, err
            assert FAKE not in out
            results.append(json.loads(out)["matches"] if "--json" in argv else out)
    assert results[0] == results[2] and results[1] == results[3] and results[0], results


# ---------------------------------------------------------------------------
# 闸二 D1-A 第 1 轮：游标与读取的边界（B2、B3、S1、N1）
# ---------------------------------------------------------------------------

def test_cat_rejects_cursors_that_do_not_start_a_line(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    events = directory / "events.jsonl"
    events.write_bytes(('api_key={"value":"%s"}\n' % FAKE).encode("utf-8"))
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl")
    page = json.loads(out)
    assert page["lines"] == [{"n": 1, "hidden": "not_json"}]
    fields = page["next_cursor"].split(":")
    forged = ":".join(fields[:1] + ["8"] + fields[2:])  # 偏移改到行中间：从这里起的后半截是合法的 JSON
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--cursor", forged)
    assert code == 2 and FAKE not in out + err, (code, out, err)
    # 没有换行的尾行按写完读过之后，文件又在同一行接着写：旧游标落在了行中间，同样拒绝
    events.write_bytes(b'{"x": 1}\napi_key=')
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl")
    page = json.loads(out)
    # 文件没变时，停在没有换行的末尾的游标仍然有效：什么也不再给
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--cursor", page["next_cursor"])
    assert code == 0 and json.loads(out)["lines"] == [] and json.loads(out)["done"], (code, out, err)
    with open(str(events), "ab") as handle:
        handle.write(('{"value":"%s"}\n' % FAKE).encode("utf-8"))
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--cursor", page["next_cursor"])
    assert code == 2 and FAKE not in out + err, (code, out, err)


def test_cat_jsonl_rewrites_invalidate_the_cursor(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    events = directory / "events.jsonl"
    events.write_bytes(('{"output": "%s"}\n' % ("a" * 500)).encode("utf-8"))
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "100")
    first = json.loads(out)
    assert not first["done"] and first["lines"][0]["part"] == 1
    info = os.stat(str(events))
    events.write_bytes(('{"output": "%s"}\n' % ("b" * 500)).encode("utf-8"))  # 原地改写，长度不变
    os.utime(str(events), ns=(info.st_atime_ns, info.st_mtime_ns + 10 ** 9))
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "100", "--cursor", first["next_cursor"])
    assert code == 2 and "文件已变化" in err, (code, out, err)
    # 改写这一行之后又在末尾追加：文件变长了，但这一行已经变了，旧游标同样失效
    events.write_bytes(('{"output": "%s"}\n' % ("a" * 500)).encode("utf-8"))
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "100")
    first = json.loads(out)
    events.write_bytes(('{"output": "%s"}\n{"more": 1}\n' % ("c" * 500)).encode("utf-8"))
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "100", "--cursor", first["next_cursor"])
    assert code == 2 and "文件已变化" in err, (code, out, err)
    # 改写已经读过、又在核对窗口之外的那一段（长度不变）：只有修改时间能发现
    lines = ['{"line": "%s"}' % ("x" * 90)] * 80
    events.write_bytes(("\n".join(lines) + "\n").encode("utf-8"))
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "6000")
    first = json.loads(out)
    assert not first["done"] and int(first["next_cursor"].split(":")[1]) > kit_logs.CURSOR_WINDOW + 200
    info = os.stat(str(events))
    lines[0] = '{"line": "%s"}' % ("y" * 90)
    events.write_bytes(("\n".join(lines) + "\n").encode("utf-8"))
    os.utime(str(events), ns=(info.st_atime_ns, info.st_mtime_ns + 10 ** 9))
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "6000", "--cursor", first["next_cursor"])
    assert code == 2 and "文件已变化" in err, (code, out, err)


def test_cat_reads_are_bounded(tmp_path):
    import tracemalloc
    import types
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    (directory / "log.txt").write_bytes((b"x" * 1023 + b"\n") * 8192)  # 8 MiB，短行：脱敏本身很快
    real_lstat = os.lstat

    def stale_lstat(path, *args, **kwargs):  # 检查大小时文件还小，读的时候已经变大
        info = real_lstat(path, *args, **kwargs)
        if str(path).endswith("log.txt"):
            # Python 3.12 在 Windows 上的 os.path.isjunction 是纯 Python 实现，要读 lstat 的 st_reparse_tag
            return types.SimpleNamespace(st_mode=info.st_mode, st_size=10, st_mtime_ns=info.st_mtime_ns,
                                         st_ino=info.st_ino,
                                         st_reparse_tag=getattr(info, "st_reparse_tag", 0),
                                         st_file_attributes=getattr(info, "st_file_attributes", 0))
        return info

    with mock.patch.object(kit_logs, "SAFE_MAX_TEXT_BYTES", 1024 * 1024), \
            mock.patch.object(kit_logs.os, "lstat", stale_lstat):
        tracemalloc.start()
        try:
            code, out, err = cat(repo, "task-a/attempt-001", "log.txt")
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
    assert code == 2 and out == "" and "超过" in err, (code, out[:100], err)
    assert peak < 4 * 1024 * 1024, peak  # 只读了上限加 1 字节，没有把整份读进内存
    # 空行也计分页成本：一页不能塞进无数个空行
    (directory / "events.jsonl").write_bytes(b"\n" * 1000)
    code, out, err = cat(repo, "task-a/attempt-001", "events.jsonl", "--limit", "100")
    page = json.loads(out)
    assert 1 <= len(page["lines"]) <= 100 // 16 + 1 and not page["done"], len(page["lines"])


# 一长串 [\w.-]（十六进制、base64url）原来让键值规则在每个位置都回溯一遍：20 万个字符要几十分钟。
# 在子进程里跑、超时就失败，免得回归时把整个测试挂住。
def test_cat_redaction_time_is_linear_in_long_runs(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    dump = "deadbeef" * 25000
    record = {"output": "Ab9-_" * 40000}
    (directory / "dump.txt").write_bytes((dump + "\n").encode("utf-8"))
    (directory / "events.jsonl").write_bytes((json.dumps(record) + "\n").encode("utf-8"))
    for rel, expected in (("dump.txt", dump + "\n"), ("events.jsonl", json.dumps(record))):
        result = subprocess.run([sys.executable, str(ROOT / "scripts" / "kit_logs.py"), "--repo", str(repo), "cat",
                                 "task-a/attempt-001", rel, "--json"], capture_output=True, timeout=60)
        assert result.returncode == 0, result.stderr.decode("utf-8", "replace")
        page = json.loads(result.stdout.decode("utf-8"))
        assert (page["text"] if rel == "dump.txt" else page["lines"][0]["text"]) == expected  # 没有误遮


def test_cat_text_parts_are_stable_for_one_line(tmp_path):
    repo = make_repo(tmp_path)
    directory = attempt_dir(repo)
    (directory / "log.txt").write_bytes(("short\n" + "a" * 1000 + "\nend\n").encode("utf-8"))
    pages = all_pages(repo, "task-a/attempt-001", "log.txt", 100)
    fragments = [page for page in pages if "part" in page]
    assert [page["part"] for page in fragments] == list(range(1, 11))
    assert {page["parts"] for page in fragments} == {10}
    assert pages[-1]["text"].startswith("\n") and "part" not in pages[-1]


# ---------------------------------------------------------------------------
# status --json 的 live（U9 的命令行一半）
# ---------------------------------------------------------------------------

def test_status_json_adds_live_for_running_attempts_only(tmp_path):
    repo = make_repo(tmp_path)
    running = attempt_dir(repo, "task-a", 1, state="RUNNING")
    (running / "events.jsonl").write_bytes(b'{"type":"tool_execution_end"}\n' * 3 + b'{"type":"message_update"}\n')
    attempt_dir(repo, "task-b", 1, state="NEEDS_REVIEW")
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = pd.main(["--repo", str(repo), "status", "--json"])
    assert code == 0
    rows = {row["attempt"].split("/")[0]: row for row in json.loads(out.getvalue())}
    live = rows["task-a"]["live"]
    assert (live["tool_calls"], live["deltas_since_last_tool"], live["long_idle"]) == (3, 1, False)
    assert rows["task-a"]["events_ok"] == "live:3t"  # 现有字段不变
    assert "live" not in rows["task-b"]


# ---------------------------------------------------------------------------
# status --json 的思考档位（D11，第 224 轮）
# ---------------------------------------------------------------------------

def write_json(directory, name, data):
    (directory / name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def status_out(repo, *extra):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = pd.main(["--repo", str(repo), "status", *extra])
    assert code == 0
    return out.getvalue()


def assistant_end(**fields):
    message = {"role": "assistant", "content": [{"type": "text", "text": "ok"}], "provider": "step", "model": "m",
               "stopReason": "stop"}
    message.update(fields)
    return {"type": "message_end", "message": message}


def effort_attempts(repo):
    """status 的思考档位用的 attempt，任务名就是情形：a 取摘要、b 取 prepare 的记录、c 都没有、d 类型不对、e 运行中、f Quizs、
    g 第 224 轮之前收集的 pi 摘要（只有提供方回报的档位）。r224_old_sample.py 用同一份夹具在改动之前的内核上取文字输出的旧样例。"""
    role = {"role": "execution", "tools": ["read"]}
    written = {"provider": "step", "model": "m"}

    def attempt(task, state="NEEDS_REVIEW", meta=None, contract=None, summary=None):
        directory = attempt_dir(repo, task, 1, state=state)
        write_json(directory, "meta.json", dict({"task_id": task, "plan_version": 1, "attempt_no": 1}, **(meta or {})))
        if contract is not None:
            write_json(directory, "contract.json", {"executor": contract})
        if summary is not None:
            write_json(directory, "events-summary.json", summary)
        return directory

    full = attempt("a-summary", contract=dict(written, thinking="high"),
                   summary={"ok": True, "requested_model": {"thinking": "max"}, "assistant_thinking_levels": ["xhigh", "high"],
                            "usage": {"totalTokens": 100}, "cost": {"total": 0.5, "status": "estimated"}})
    (full / "claim").mkdir()  # 文字输出的每一列都有值：退出码、违规数、检查、结论、用时、费用
    (full / "checks" / "01").mkdir(parents=True)
    (full / "verdicts").mkdir()
    write_json(full, "run.json", {"exit_code": 0, "wall_seconds": 12.5})
    write_json(full, "scope.json", {"violations": ["x"]})
    write_json(full, "checks/01/checks.json", {"mode": "fresh", "results": [{"passed": True}, {"passed": False}]})
    write_json(full, "verdicts/1.json", {"verdict": "PASS"})
    attempt("b-role", "PREPARED", meta={"executor_binding": {"adapter": "pi", "thinking": "xhigh"}}, contract=role)
    attempt("b-written", "PREPARED", meta={"executor_binding": {"thinking": "max"}}, contract=dict(written, thinking="medium"))
    attempt("c-none", "PREPARED")
    attempt("d-empty", contract=dict(written, thinking="low"),
            summary={"requested_model": {"thinking": ""}, "assistant_thinking_levels": ["", 5, "high", None]})
    attempt("d-types", meta={"executor_binding": {"thinking": ["x"]}}, contract=role,
            summary={"requested_model": {"thinking": 3}, "assistant_thinking_levels": "high"})
    attempt("e-running", "RUNNING", summary={"requested_model": {"thinking": "high"}, "assistant_thinking_levels": ["high"]})
    attempt("f-quizs", meta={"executor_binding": {"adapter": "quizs", "thinking": "xhigh"}}, contract=role,
            summary={"requested_model": {"thinking": "xhigh"}, "assistant_thinking_levels": [], "carrier": "quizs",
                     "quizs": {"thinking": {"requested": "xhigh", "mapped": "high", "effective": None}}})
    attempt("f-quizs-reported", meta={"executor_binding": {"adapter": "quizs", "thinking": "high"}}, contract=role,
            summary={"requested_model": {"thinking": "high"}, "assistant_thinking_levels": ["high"], "carrier": "quizs",
                     "quizs": {"thinking": {"mapped": None, "effective": "high"}}})
    attempt("g-old-pi", summary={"ok": True, "requested_model": {"thinking": "high"}, "provider_thinking_levels": ["high"]})


def test_summarize_events_keeps_assistant_thinking_levels_in_first_seen_order(tmp_path):
    events = [assistant_end(thinkingLevel="xhigh", providerThinkingLevel="low"), assistant_end(thinkingLevel="high"),
              assistant_end(thinkingLevel="xhigh"), assistant_end(thinkingLevel=""), assistant_end(),
              assistant_end(providerThinkingLevel="max"), assistant_end(thinkingLevel=3),
              {"type": "message_end", "message": {"role": "toolResult", "thinkingLevel": "minimal"}},
              assistant_end(thinkingLevel="high")]
    path = tmp_path / "events.jsonl"
    path.write_text("".join(json.dumps(event) + chr(10) for event in events), encoding="utf-8")
    summary, _text = pd.summarize_events(path, tmp_path, {"provider": "step", "model": "m", "thinking": "high"})
    assert summary["assistant_thinking_levels"] == ["xhigh", "high", "3"]
    assert summary["provider_thinking_levels"] == ["low", "max"]  # 提供方回报的照旧另记，不混进生效档位
    keys = list(summary)
    assert keys[keys.index("provider_thinking_levels") + 1] == "assistant_thinking_levels"


def test_summarize_quizs_events_has_the_key_with_no_levels(tmp_path):
    result = {"type": "result", "exit_code": 0, "final_text": "done", "actual_model": "m",
              "thinking": {"requested": "xhigh", "mapped": "high", "effective": None}}
    path = tmp_path / "events.jsonl"
    path.write_text(json.dumps(result) + chr(10), encoding="utf-8")
    summary, _text = pd.summarize_quizs_events(path, {"provider": "step", "model": "m", "thinking": "xhigh"})
    assert summary["assistant_thinking_levels"] == []  # 键序同 pi；实际发出的档位在 quizs.thinking.mapped
    assert summary["quizs"]["thinking"]["mapped"] == "high"
    keys = list(summary)
    assert keys[keys.index("provider_thinking_levels") + 1] == "assistant_thinking_levels"


def test_status_json_effort_requested_and_effective(tmp_path):
    repo = make_repo(tmp_path)
    effort_attempts(repo)
    rows = json.loads(status_out(repo, "--json"))
    pairs = {row["task_id"]: (row["effort_requested"], row["effort_effective"]) for row in rows}
    assert pairs == {
        "a-summary": ("max", "xhigh,high"),  # 摘要的要求档位先于合同；生效档位按记下的次序用逗号连起来
        "b-role": ("xhigh", None),  # 没有摘要：按角色写的合同取 meta 里版本记录副本的 thinking
        "b-written": ("medium", None),  # 写死的合同取 contract.json 的 executor.thinking，不看 meta 里的副本
        "c-none": (None, None),
        "d-empty": ("low", "high"),  # 摘要里是空串就看合同；生效档位只留非空字符串
        "d-types": (None, None),  # 不是字符串的、不是列表的都当没有
        "e-running": ("high", None),  # 运行中的不读生效档位
        "f-quizs": ("xhigh", "high"),  # Quizs 取 quizs.thinking.mapped
        "f-quizs-reported": ("high", None),  # 不拿提供方回报的 effective 顶替，Quizs 也不读 assistant_thinking_levels
        "g-old-pi": ("high", None),  # 旧摘要没有 assistant_thinking_levels：不拿 provider_thinking_levels 顶替
    }
    for row in rows:  # 两个键每行都有，紧跟在 cost_status 后面（live、carrier 照旧在最后）
        keys = list(row)
        assert keys[keys.index("cost_status") + 1:keys.index("cost_status") + 3] == ["effort_requested", "effort_effective"]


#: 同一份夹具在第 224 轮之前的内核（themis-3.0 的 98aec63e）上的文字输出，逐行抄下（行尾的空格也是输出的一部分）
STATUS_TEXT_SAMPLE = "".join(line + chr(10) for line in (
    'ATTEMPT                       STATE         EXIT  EVENTS   VIOL  CHECKS  VERDICT  WALL(s)  COST          ',
    'a-summary/attempt-001         NEEDS_REVIEW  0     True     1     1/2     PASS     12.5     0.5(estimated)',
    'b-role/attempt-001            PREPARED      None  None     None  -       -        -        -             ',
    'b-written/attempt-001         PREPARED      None  None     None  -       -        -        -             ',
    'c-none/attempt-001            PREPARED      None  None     None  -       -        -        -             ',
    'd-empty/attempt-001           NEEDS_REVIEW  None  None     None  -       -        -        -             ',
    'd-types/attempt-001           NEEDS_REVIEW  None  None     None  -       -        -        -             ',
    'e-running/attempt-001         RUNNING       None  live:0t  None  -       -        -        -             ',
    'f-quizs/attempt-001           NEEDS_REVIEW  None  None     None  -       -        -        -             ',
    'f-quizs-reported/attempt-001  NEEDS_REVIEW  None  None     None  -       -        -        -             ',
    'g-old-pi/attempt-001          NEEDS_REVIEW  None  True     None  -       -        -        -             ',
))


def test_status_text_output_is_unchanged(tmp_path):
    repo = make_repo(tmp_path)
    effort_attempts(repo)
    assert status_out(repo) == STATUS_TEXT_SAMPLE


# ---------------------------------------------------------------------------
# config validate --json
# ---------------------------------------------------------------------------

def test_config_validate_json(tmp_path):
    repo = make_repo(tmp_path)
    config = repo / ".agent" / "dispatch.config.json"
    config.write_text(json.dumps({"kill_grace_seconds": 10}), encoding="utf-8")
    code, out, err = run(kit_config.main, ["validate", "--json"], repo)
    assert code == 0, err
    data = json.loads(out)
    assert (data["valid"], data["errors"]) == (True, [])
    config.write_text(json.dumps({"kill_grace_seconds": "x", "_note": "sk-" + "n" * 24}), encoding="utf-8")
    code, out, err = run(kit_config.main, ["validate", "--json"], repo)
    assert code == 1
    data = json.loads(out)
    assert data["valid"] is False and data["errors"] and "n" * 24 not in out


# ---------------------------------------------------------------------------
# status --json --assess（D4 第 3 项，第 238 轮）
# ---------------------------------------------------------------------------

class HealthSession:
    """决策会话的替身：status --assess 只用 mode、batteries 的阈值与 ask；ask 照给定的结果交回（真的端点由 ts 的 decisions-commands
    契约四边跑）。"""

    def __init__(self, mode, result):
        self.mode = mode
        self.batteries = {"run-health": {"thresholds": {"stall_seconds": 180, "action": 0.7, "alert_after": 2}}}
        self.result = result
        self.asked = 0

    def ask(self, battery, state, context=None):
        self.asked += 1
        return dict(self.result)


def health_answer(choice, confidence):
    readings = {"progressing": 0.8, "blocked": 0.125, "looping": 0.05, "done": 0.2}
    answers = {name: {"type": "noul", "noul": value} for name, value in readings.items()}
    answers["action"] = {"type": "choice", "choice": choice, "confidence": confidence}
    return {"status": "answered", "reason": "", "answers": answers}


def health_attempts(repo, quiet=False):
    """task-a 在跑（事件里有一段 assistant 文本与一次工具调用；quiet 时事件文件 5000 秒没改过），task-b 已结束。"""
    running = attempt_dir(repo, "task-a", 1, state="RUNNING")
    events = [{"type": "message_end", "message": {"role": "assistant", "content": [{"type": "text", "text": "正在跑测试。"}]}},
              {"type": "tool_execution_end", "toolName": "bash", "isError": False}]
    (running / "events.jsonl").write_text("".join(json.dumps(event, ensure_ascii=False) + chr(10) for event in events), encoding="utf-8")
    when = time.time() + (-5000 if quiet else 3600)
    os.utime(running / "events.jsonl", (when, when))
    attempt_dir(repo, "task-b", 1, state="NEEDS_REVIEW")


def assessed(repo, monkeypatch, session, *extra):
    monkeypatch.setattr(pd, "decisions_session", lambda config, agent_dir, record, point: session)
    return status_out(repo, "--assess", *extra)


def test_status_json_assess_puts_the_judgement_into_the_running_row(tmp_path, monkeypatch):
    """--json 时整份输出就是 status-v1 的数组（以前在 JSON 后面另打判断的文字，按 JSON 读会失败）：运行中的那一行多一个 assessment，
    已结束的行没有这个键；不带 --json 时表格与判断的文字照旧，两边出自同一次判断。"""
    repo = make_repo(tmp_path)
    health_attempts(repo)
    session = HealthSession("on", health_answer("collect", 0.9))
    rows = {row["attempt"].split("/")[0]: row for row in json.loads(assessed(repo, monkeypatch, session, "--json"))}
    assert rows["task-a"]["assessment"] == {
        "mode": "on", "seconds_since_new_event": 0, "output_is_repeating": False, "status": "answered", "reason": None,
        "readings": {"progressing": 0.8, "blocked": 0.125, "looping": 0.05, "done": 0.2}, "action": "collect", "confidence": 0.9,
        "overridden": False, "alert": True}  # 置信度 0.9 达到 action 阈值 0.7，on 模式提示
    assert list(rows["task-a"])[-2:] == ["live", "assessment"] and "assessment" not in rows["task-b"]
    text = assessed(repo, monkeypatch, session)
    assert text.splitlines()[-2:] == [
        "task-a/attempt-001：决策（run-health, on）：推进 0.80 · 被挡 0.12 · 打转 0.05 · 完成 0.20 · 建议 collect（置信度 0.90）",
        "决策模型提示：建议 collect（连续 1 次）。运行不会被停止；可以开始准备下一步，结论仍以证据为准"]
    assert session.asked == 2
    assert "assessment" not in json.loads(status_out(repo, "--json"))[0]  # 不带 --assess 不问、没有这个键


def test_status_json_assess_without_an_opinion_and_with_facts_over_the_model(tmp_path, monkeypatch):
    """端点没意见：status 是 no_opinion、reason 照原文，没有读数与置信度，只按活动信号建议；静默超过 stall_seconds 时模型说
    keep_waiting 也改成 prepare_next_contract（overridden），shadow 模式不提示；决策没开（会话是 None）时 assessment 是 null、不问。"""
    repo = make_repo(tmp_path)
    health_attempts(repo)
    row = json.loads(assessed(repo, monkeypatch, HealthSession("shadow", {"status": "no_opinion", "reason": "http_500"}), "--json"))[0]
    assert row["assessment"] == {
        "mode": "shadow", "seconds_since_new_event": 0, "output_is_repeating": False, "status": "no_opinion", "reason": "http_500",
        "readings": None, "action": "keep_waiting", "confidence": None, "overridden": False, "alert": False}
    quiet = make_repo(tmp_path / "quiet")
    health_attempts(quiet, quiet=True)
    found = json.loads(assessed(quiet, monkeypatch, HealthSession("shadow", health_answer("keep_waiting", 0.66)), "--json"))[0]["assessment"]
    assert found["seconds_since_new_event"] >= 4999
    assert {key: found[key] for key in ("status", "action", "confidence", "overridden", "alert")} == {
        "status": "answered", "action": "prepare_next_contract", "confidence": 0.66, "overridden": True, "alert": False}
    assert json.loads(assessed(repo, monkeypatch, None, "--json"))[0]["assessment"] is None
    assert "决策" not in assessed(repo, monkeypatch, None)


# ---------------------------------------------------------------------------
# smoke --json 与 smoke --dry-run --json（D4 第 2 项，第 238 轮）
# ---------------------------------------------------------------------------

STUB_PI = ROOT / "tests" / "stub_pi.py"


def smoke(repo, monkeypatch, tmp_path, *extra, scenario="ok", pi=None):
    """进程内跑 smoke：pi 缺省是 tests/stub_pi.py（不调用模型），临时目录放进 tmp_path/tmp。"""
    (tmp_path / "tmp").mkdir(exist_ok=True)
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "tmp"))
    monkeypatch.setenv("PI_DISPATCH_PI_CMD", json.dumps(pi or [sys.executable, str(STUB_PI)]))
    monkeypatch.setenv("STUB_SCENARIO", scenario)
    return run(lambda argv, repo: pd.main(["--repo", repo] + argv), ["smoke", "--provider", "step", "--model", "step-5-preview"] + list(extra), repo)


def test_smoke_json_reports_each_step_and_the_totals(tmp_path, monkeypatch):
    """smoke.v1：每一步的通过与否、用时、退出码、原因（过了是空的）、花费与三项 token，合计只加回报了的步；都过了临时目录删掉、
    workspace 是 null。不带 --json 的报告照旧。"""
    repo = make_repo(tmp_path)
    code, out, err = smoke(repo, monkeypatch, tmp_path, "--json")
    assert (code, err) == (0, ""), out
    data = json.loads(out)
    steps = data.pop("steps")
    assert data.pop("wall_seconds") == round(sum(step["wall_seconds"] for step in steps), 3)
    assert data == {"schema_version": "smoke.v1", "dry_run": False, "provider": "step", "model": "step-5-preview", "thinking": "high",
                    "timeout": 300, "pi_version": "0.87.0", "ok": True, "exit_code": 0, "cost_usd": 2e-05, "prompt_tokens": 20,
                    "cache_read_tokens": 0, "output_tokens": 4, "workspace": None}
    for step in steps:
        assert step.pop("wall_seconds") >= 0
    assert steps == [dict(name=name, ok=True, exit_code=0, timed_out=False, reasons=[], cost_usd=1e-05, prompt_tokens=10,
                          cache_read_tokens=0, output_tokens=2) for name in ("no_tools", "tools")]
    assert list((tmp_path / "tmp").iterdir()) == []
    code, out, _err = smoke(repo, monkeypatch, tmp_path)
    assert code == 0 and list(json.loads(out)) == ["at", "executor", "pi_version", "workspace", "steps", "ok"]


def test_smoke_json_names_why_a_step_failed(tmp_path, monkeypatch):
    """pi 起来就退出（startfail）：退出码 1，只有第一步、原因先是退出码、再是事件流的问题原文、最后是这一步自己的判定；没有回报的
    花费与 token 都是 null；临时目录留着，workspace 指着它。"""
    repo = make_repo(tmp_path)
    code, out, _err = smoke(repo, monkeypatch, tmp_path, "--json", scenario="startfail")
    data = json.loads(out)
    assert (code, data["ok"], data["exit_code"]) == (1, False, 1)
    [step] = data["steps"]
    assert step["reasons"][0] == "pi 退出码 1" and step["reasons"][-1] == "回复里没有 PI_SMOKE_OK"
    assert "没有观察到完整的结束事件（agent_settled / agent_end）" in step["reasons"]
    assert [data[key] for key in ("cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens")] == [None] * 4
    assert [step[key] for key in ("cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens")] == [None] * 4
    assert Path(data["workspace"]).parent == tmp_path / "tmp" and Path(data["workspace"]).is_dir()
    # 起不来：进程那一条照 spawn_error 原文；超过 --timeout：写超时，不写退出码
    code, out, _err = smoke(repo, monkeypatch, tmp_path, "--json", pi=[str(tmp_path / "no-such-pi.exe")])
    [step] = json.loads(out)["steps"]
    assert code == 1 and step["exit_code"] is None and step["reasons"][0].startswith("FileNotFoundError: ")
    sleeper = tmp_path / "sleeper.py"
    sleeper.write_text(chr(10).join(["import sys", "import time", "if '--version' in sys.argv:", "    sys.exit(print('0.87.0'))", "time.sleep(60)", ""]),
                       encoding="utf-8")
    code, out, _err = smoke(repo, monkeypatch, tmp_path, "--json", "--timeout", "1", pi=[sys.executable, str(sleeper)])
    [step] = json.loads(out)["steps"]
    assert (code, step["timed_out"], step["reasons"][0]) == (1, True, "超时（--timeout 1 秒）")


def test_smoke_json_names_each_failed_check_of_the_tools_step(tmp_path, monkeypatch):
    """tools 那一步写错了内容、写工具报错、没有读回（这里的 pi 现写，tests/stub_pi.py 钉了哈希、只会都对）：第一步照常过，第二步的原因
    照判定的次序各一条。"""
    repo = make_repo(tmp_path)
    pi = tmp_path / "bad_tools_pi.py"
    pi.write_text(chr(10).join([
        "import json", "import sys", "from pathlib import Path", "args = sys.argv[1:]",
        "if '--version' in args:", "    sys.exit(print('0.87.0'))",
        "def emit(obj):", "    print(json.dumps(obj), flush=True)",
        "tools = 'smoke.txt' in args[-1]", "emit({'type': 'agent_start'})",
        "if tools:", "    Path('smoke.txt').write_text('PI_TOOL_NO', encoding='utf-8')",
        "    emit({'type': 'tool_execution_start', 'toolCallId': 'w', 'toolName': 'write', 'args': {'path': 'smoke.txt'}})",
        "    emit({'type': 'tool_execution_end', 'toolCallId': 'w', 'toolName': 'write', 'result': {}, 'isError': True})",
        "message = {'role': 'assistant', 'content': [{'type': 'text', 'text': 'DONE' if tools else 'PI_SMOKE_OK'}], 'stopReason': 'stop',",
        "           'provider': args[args.index('--provider') + 1], 'model': args[args.index('--model') + 1],",
        "           'usage': {'input': 1, 'output': 1, 'cacheRead': 0, 'cacheWrite': 0, 'totalTokens': 2}}",
        "emit({'type': 'message_end', 'message': message})", "emit({'type': 'agent_end', 'messages': [], 'willRetry': False})",
        "emit({'type': 'agent_settled'})", ""]), encoding="utf-8")
    code, out, _err = smoke(repo, monkeypatch, tmp_path, "--json", pi=[sys.executable, str(pi)])
    data = json.loads(out)
    assert code == 1 and [step["ok"] for step in data["steps"]] == [True, False]
    assert [step["reasons"] for step in data["steps"]] == [[], ["smoke.txt 的内容不是 PI_TOOL_OK", "工具调用出错 1 次", "没有调用 read 工具"]]


def test_smoke_dry_run_json_names_the_plan_without_running_pi(tmp_path, monkeypatch):
    """--dry-run --json 不起 pi（这里的 pi 一起来就留个记号）、不建临时目录：交模型、档位、时限、两步的名字、配置里这个模型的 pi
    档案写明的凭据变量名（去重、只交名字；quizs 档案与别的模型的不算）与“会联网、会花钱，最长 N 秒”。"""
    repo = make_repo(tmp_path)
    marker = tmp_path / "pi-started"
    pi = tmp_path / "pi.py"
    pi.write_text("from pathlib import Path" + chr(10) + "Path(%r).write_text('x')" % str(marker) + chr(10), encoding="utf-8")
    profile = {"runtime": "pi", "model": {"provider": "step", "id": "step-5-preview"}, "credential_env": ["STEP_API_KEY", "STEP_API_KEY", "OTHER"]}
    config = {"runtimes": {"pi": {"adapter": "pi"}, "qz": {"adapter": "quizs"}},
              "profiles": {"a": profile, "b": dict(profile, runtime="qz", credential_env=["QZ_KEY"]),
                           "c": dict(profile, model={"provider": "step", "id": "step-5"}, credential_env=["NOPE"]),
                           "d": dict(profile, credential_env=["THIRD", "OTHER"])}}
    (repo / ".agent" / "dispatch.config.json").write_text(json.dumps(config), encoding="utf-8")
    code, out, err = smoke(repo, monkeypatch, tmp_path, "--dry-run", "--json", "--timeout", "90", pi=[sys.executable, str(pi)])
    assert (code, err) == (0, ""), out
    assert json.loads(out) == {"schema_version": "smoke.v1", "dry_run": True, "provider": "step", "model": "step-5-preview",
                               "thinking": "high", "timeout": 90, "steps": ["no_tools", "tools"],
                               "credential_env": ["STEP_API_KEY", "OTHER", "THIRD"], "max_seconds": 180, "notice": "会联网、会花钱，最长 180 秒"}
    assert not marker.exists() and list((tmp_path / "tmp").iterdir()) == []
    for timeout, shown, notice in (("0", None, "会联网、会花钱，不限时"), ("-5", 0, "会联网、会花钱，最长 0 秒")):
        data = json.loads(smoke(repo, monkeypatch, tmp_path, "--dry-run", "--json", "--timeout", timeout)[1])
        assert (data["max_seconds"], data["notice"]) == (shown, notice)
    plain = tmp_path / "plain"  # 不在 Git 仓库里：真跑不要仓库，dry-run 照样答，凭据变量名是空的
    plain.mkdir()
    code, out, _err = smoke(plain, monkeypatch, tmp_path, "--dry-run", "--json")
    assert code == 0 and json.loads(out)["credential_env"] == []


def test_smoke_dry_run_usage_errors_come_first(tmp_path, monkeypatch):
    """--dry-run 只输出 JSON、不写文件，两条都在 --out 的位置、pi 命令与模型名的校验之前报；其余校验同真跑。"""
    repo = make_repo(tmp_path)
    cases = [(["--dry-run"], "--dry-run 只输出 JSON：加 --json"),
             (["--dry-run", "--out", ".agent/plans/x.json"], "--dry-run 只输出 JSON：加 --json"),
             (["--dry-run", "--json", "--out", ".agent/runs/_env/smoke.json"], "--dry-run 与 --out 不能一起用"),
             (["--dry-run", "--json", "--thinking", "ultra"], "无效的思考级别：ultra")]
    for extra, message in cases:
        assert smoke(repo, monkeypatch, tmp_path, *extra) == (2, "", "ERROR: %s" % message + chr(10)), extra
    assert not (repo / ".agent" / "runs" / "_env").exists()
