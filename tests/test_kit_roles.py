# -*- coding: utf-8 -*-
"""3.0 第二轮：角色绑定的配置（docs/themis-tally-3.0-r2-角色绑定与配置中心.md D1、D2、D8；测试计划 9.1、9.3 的 M7）。

配置命令在临时 Git 仓库上进程内运行（kit_config.main）；只拷旧文件、没有 kit_roles.py 的布局与 M7b 的交错用子进程。
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import kit_config  # noqa: E402
import kit_roles  # noqa: E402
import pi_dispatch as pd  # noqa: E402
from codekit import secrets as store  # noqa: E402

IGNORE_RULES = ".agent/runs/\n.agent/dispatch.local.json\n.agent/config-history/\n.agent/audit/\n.agent/.config.lock/\n"
RUNTIMES = {"pi": {"adapter": "pi"}, "oc": {"adapter": "opencode"}}
PROFILES = {"exec-step": {"runtime": "pi", "model": {"provider": "bb", "id": "step-5-preview"},
                          "options": {"thinking": "high"}},
            "exec-low": {"runtime": "pi", "model": {"provider": "bb", "id": "step-5-mini"},
                         "options": {"thinking": "low"}},
            "oc-x": {"runtime": "oc", "model": {"provider": "oc", "id": "x-1"}}}


def run_config(argv, repo):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = kit_config.main(list(argv), repo=str(repo))
        except SystemExit as exc:  # argparse
            code = exc.code
    return code, out.getvalue(), err.getvalue()


class RolesRepo(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix="kit-roles-")).resolve()
        self.addCleanup(lambda: subprocess.run(["cmd", "/c", "rmdir", "/s", "/q", str(self.work)], check=False)
                        if os.name == "nt" else subprocess.run(["rm", "-rf", str(self.work)], check=False))
        self.repo = self.work / "repo"
        self.repo.mkdir()
        subprocess.run(["git", "init", "-q"], cwd=str(self.repo), check=True)
        (self.repo / ".agent").mkdir()
        (self.repo / ".gitignore").write_text(IGNORE_RULES, encoding="utf-8")
        for patcher in (mock.patch.dict(os.environ, {store.STORE_ENV: "file", "XDG_CONFIG_HOME": str(self.work / "x")}),
                        mock.patch.object(kit_config, "LOCK_WAIT_SECONDS", 0.5)):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.config_file = self.repo / ".agent" / "dispatch.config.json"

    def write(self, config):
        self.config_file.write_bytes((json.dumps(config, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))

    def base(self, **extra):
        config = {"runtimes": json.loads(json.dumps(RUNTIMES)), "profiles": json.loads(json.dumps(PROFILES))}
        config.update(extra)
        return config

    def errors(self, config):
        return kit_config.validate_config(config, pd.Repo.discover(str(self.repo)))

    def assertRefused(self, key, value, needle):
        before = self.config_file.read_bytes() if self.config_file.exists() else None
        code, _out, err = run_config(["set", key, json.dumps(value, ensure_ascii=False)], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("没有写入", err)
        self.assertIn(needle, err)
        self.assertEqual(self.config_file.read_bytes() if self.config_file.exists() else None, before)


class Validation(RolesRepo):
    # C1
    def test_shapes_unknown_keys_and_ids(self):
        self.assertRefused("runtimes", {"pi": {"adapter": "pi", "label": "x"}}, "只接受 adapter")
        self.assertRefused("runtimes", {"Bad_ID": {"adapter": "pi"}}, "ID 不合法")
        self.assertRefused("runtimes", {"pi": {"adapter": "vim"}}, "adapter 必须是")
        self.assertRefused("profiles", [], "profiles 必须是对象")
        self.write(self.base())
        self.assertRefused("profiles.exec-step", {"runtime": "pi", "model": {"provider": "bb", "id": "m"}, "x": 1},
                           "未知键")
        self.assertRefused("roles", {"executor": {"mode": "headless", "profile": "exec-step"}}, "未知角色")

    # C2
    def test_modes_must_fit_the_role(self):
        self.write(self.base())
        self.assertRefused("roles", {"execution": {"mode": "manual"}}, "roles.execution.mode")
        self.assertRefused("roles", {"contract": {"mode": "interactive_host"}}, "roles.contract.mode")
        self.assertRefused("roles", {"planning_review": {"mode": "interactive_host", "host": "opencode"}}, "host 必须是")
        self.assertRefused("roles", {"scheduler_agent": {"mode": "headless", "profile": "exec-step",
                                                          "cadence_seconds": 5}}, "cadence_seconds")
        self.assertEqual(self.errors(self.base(roles={"planning_review": {"mode": "interactive_host", "host": "codex"},
                                                      "contract": {"mode": "manual"},
                                                      "execution": {"mode": "headless", "profile": "exec-step"},
                                                      "scheduler_agent": {"mode": "disabled"}})), [])

    # C3
    def test_references_must_exist(self):
        self.assertRefused("profiles", {"p": {"runtime": "nope", "model": {"provider": "bb", "id": "m"}}}, "没有登记")
        self.write(self.base())
        self.assertRefused("roles", {"execution": {"mode": "headless", "profile": "ghost"}}, "没有登记")
        self.assertRefused("active_preset", "ghost", "不是已有的方案")
        self.assertRefused("presets", {"eco": {"roles": {}}}, "至少写一个角色")

    # C4
    def test_suspected_secrets_are_refused(self):
        self.write(self.base())
        self.assertRefused("presets", {"eco": {"description": "token ghp_" + "a" * 36,
                                               "roles": {"execution": {"mode": "headless", "profile": "exec-step"}}}},
                           "疑似凭据")
        self.assertRefused("profiles.leak", {"runtime": "pi", "model": {"provider": "bb", "id": "sk-" + "b" * 30}},
                           "疑似凭据")
        ok = self.base()
        ok["profiles"]["exec-step"]["credential_env"] = ["STEP_API_KEY"]  # 变量名的字段豁免键名规则
        self.assertEqual(self.errors(ok), [])

    # 闸二第 2 片 B1：拒绝的时候也不回显疑似凭据
    def test_g2s2_b1_refusals_never_echo_secret_values(self):
        self.write(self.base())
        for key, value in (
                ("profiles.leak", {"runtime": "pi", "model": {"provider": "bb", "id": "Bearer abcdefghijklmnop"}}),
                ("profiles.leak", {"runtime": "sk-" + "q" * 30, "model": {"provider": "bb", "id": "m"}}),
                ("roles", {"execution": {"mode": "headless", "profile": "ghp_" + "w" * 36}}),
                ("active_preset", "xoxb-" + "e" * 20)):
            with self.subTest(key=key):
                code, out, err = run_config(["set", key, json.dumps(value)], self.repo)
                self.assertEqual(code, 1, err)
                for fragment in ("abcdefghijklmnop", "q" * 30, "w" * 36, "e" * 20):
                    self.assertNotIn(fragment, out + err)

    # 闸二第 2 片第 2 轮 B1：已有的坏配置在 show 里、旧键的校验错误里，都不显示疑似凭据
    def test_g2s2r2_b1_show_and_old_keys_never_echo_secret_values(self):
        token = "Bearer abcdefghijklmnop"
        config = self.base()
        config["profiles"]["exec-step"]["model"]["id"] = token
        config["allowed_executors"] = [{"provider": "bb", "model": "Bearer zyxwvutsrqponmlk"}]
        self.write(config)
        for argv in (["show"], ["show", "--json"], ["validate"]):
            with self.subTest(argv=argv):
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 1, err)
                self.assertNotIn("abcdefghijklmnop", out + err)
                self.assertNotIn("zyxwvutsrqponmlk", out + err)
        self.config_file.unlink()
        for key, value in (("plugins", "Bearer qwertyuiopasdfgh"), ("plugins.enabled", "Bearer qwertyuiopasdfgh"),
                           ("allowed_executors", [{"provider": "x", "model": "Bearer qwertyuiopasdfgh"}])):
            with self.subTest(key=key):
                code, out, err = run_config(["set", key, json.dumps(value)], self.repo)
                self.assertEqual(code, 1, err)
                self.assertNotIn("qwertyuiopasdfgh", out + err)

    # 闸二第 2 片第 3 轮 B1：config show 的决策摘要不解析含疑似凭据的 decisions
    def test_g2s2r3_b1_decisions_summary_never_shows_secret_values(self):
        self.write({"decisions": {"model": "sk-abcdefghijklmnop"}})  # 能通过模型 ID 的格式检查
        for argv in (["show"], ["show", "--json"]):
            with self.subTest(argv=argv):
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 1, err)
                self.assertNotIn("abcdefghijklmnop", out + err)
                self.assertIn("decisions.model", out + err)
        facts = json.loads(run_config(["show", "--json"], self.repo)[1])
        self.assertEqual(list(facts["decisions"]), ["error"])
        self.assertIn("疑似凭据", facts["decisions"]["error"])

    # 闸二第 2 片第 3 轮 B1：secret set --verify 不把 decisions 里的取值写进结果，也不探测
    def test_g2s2r3_b1_secret_verify_never_shows_secret_values(self):
        self.write({"decisions": {"api_key_env": "ghp_" + "a" * 36}})  # 符合环境变量名的格式

        def probe(_settings):
            raise AssertionError("不应探测")

        tty = mock.Mock()
        tty.isatty.return_value = True
        with mock.patch.object(kit_config.sys, "stdin", tty), \
                mock.patch.object(kit_config.getpass, "getpass", lambda _prompt: "value-for-test"), \
                mock.patch.object(kit_config._decisions, "probe", probe):
            code, out, err = run_config(["secret", "set", "OTHER_KEY", "--tty", "--verify"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertNotIn("a" * 36, out + err)
        result = json.loads(out)
        self.assertIsNone(result["verified"])
        self.assertIn("疑似凭据", result["verify_note"])

    # 闸二第 2 片第 3 轮：键名本身像令牌时同样拒绝；报出的位置、快照、审计与历史里都没有它
    def test_g2s2r3_token_shaped_keys_are_secrets_too(self):
        token = "sk-" + "k" * 24
        fragment = "k" * 24
        profile = {"runtime": "pi", "model": {"provider": "bb", "id": "m"}}
        self.write(self.base())
        code, out, err = run_config(["set", "profiles", json.dumps({token: profile})], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn(pd.SECRET_KEY_SHOWN, err)
        self.assertNotIn(fragment, out + err)
        self.assertEqual(pd.secret_like_paths({"profiles": {token: {"api_key": "x"}}}),
                         ["profiles.%s" % pd.SECRET_KEY_SHOWN])
        unknown = self.errors({token: 1})  # 顶层的未知键同样不回显
        self.assertEqual(len(unknown), 1)
        self.assertIn(pd.SECRET_KEY_SHOWN, unknown[0])
        self.assertNotIn(fragment, unknown[0])
        self.assertIn("'nope'", self.errors({"nope": 1})[0])
        config = self.base()  # 手改进去的
        config["profiles"][token] = profile
        self.write(config)
        for argv in (["show"], ["show", "--json"], ["validate"]):
            with self.subTest(argv=argv):
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 1, err)
                self.assertNotIn(fragment, out + err)
        code, _out, err = run_config(["unset", "profiles." + token], self.repo)  # 命令行的回显不在 D9 之内
        self.assertEqual(code, 0, err)
        for argv in (["history"], ["history", "--json"], ["history", "show", "1"]):
            with self.subTest(argv=argv):
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 0, err)
                self.assertNotIn(fragment, out + err)
        agent = self.repo / ".agent"
        stored = [path for name in ("audit", "config-history") for path in (agent / name).rglob("*") if path.is_file()]
        self.assertTrue(stored)
        for path in stored:
            self.assertNotIn(fragment.encode("ascii"), path.read_bytes(), path)

    # 闸二第 2 片第 3 轮：doctor 等输出的文本脱敏与共用检查用同一套形状（D9 的“不在此列”一条以此为前提）
    def test_g2s2r3_redaction_covers_every_shape_the_check_flags(self):
        for sample in ("AKIA" + "B" * 16, "AIza" + "c" * 35, "apikey_" + "d" * 30, "xoxs-" + "e" * 12,
                       "sk-" + "f" * 20, "ghp_" + "g" * 36):
            with self.subTest(sample=sample[:6]):
                self.assertTrue(pd.secret_like_paths({"v": sample}))
                self.assertNotIn(sample, pd.redact_secrets("model %s" % sample))
                self.assertNotIn(sample, json.dumps(pd.redact_obj({"model": sample})))

    # 闸二第 2 片第 3 轮之后：内核读 decisions 也先过共用检查；三个命令入口打印的错误都遮令牌形状
    def test_g2s2r3_kernel_decisions_and_error_output_never_show_secret_values(self):
        for section in ({"model": "sk-abcdefghijklmnop"}, {"sk-abcdefghijklmnop": 1}):
            with self.subTest(section=section):
                with self.assertRaises(pd.DispatchError) as caught:
                    pd.decisions_session({"decisions": section}, None, None)
                self.assertIn("疑似凭据", str(caught.exception))
                self.assertNotIn("abcdefghijklmnop", str(caught.exception))
                facts, problems = {}, []
                self.write({"decisions": section})
                pd._doctor_decisions(mock.Mock(repo=str(self.repo), probe_decisions=False), facts, problems, [])
                self.assertEqual(facts["decisions"]["reason"], "config_invalid")
                self.assertNotIn("abcdefghijklmnop", json.dumps([facts, problems], ensure_ascii=False))
        self.assertEqual(pd.redact_tokens("见 AKIA%s 与 sk-%s；task-sk 不动" % ("Q" * 16, "w" * 12)),
                         "见 <redacted> 与 <redacted>；task-sk 不动")
        token = "Bearer zyxwvutsrqponmlk"

        def boom(_args):
            raise pd.DispatchError("替身：%s" % token)

        def boom_config(_args):
            raise kit_config.ConfigError("替身：%s" % token)

        import kit_plugins  # noqa: PLC0415
        for module, name, argv, runner in ((pd, "cmd_status", ["status"], None),
                                           (kit_config, "cmd_validate", ["validate"], run_config),
                                           (kit_plugins, "cmd_list", ["list"], run_plugins)):
            with self.subTest(module=module.__name__):
                with mock.patch.object(module, name, boom if module is not kit_config else boom_config):
                    if runner is None:
                        err = io.StringIO()
                        with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
                            pd.main(["--repo", str(self.repo)] + argv)
                        err = err.getvalue()
                    else:
                        err = runner(argv, self.repo)[2]
                self.assertIn("替身：<redacted>", err)
                self.assertNotIn("zyxwvutsrqponmlk", err)

    # 闸二第 2 片第 4 轮 B1：内核读配置的唯一入口先过整份的疑似凭据检查，下游拿不到这些取值
    def test_g2s2r4_kernel_refuses_a_config_with_secret_like_values(self):
        token = "sk-" + "t" * 20
        for key, value in (("pricing", {"p/m": {"input": 1, "output": 1, "source": token, "as_of": "2026-10-18"}}),
                           ("commit_trailers", ["Reviewed-By: %s" % token]), ("kill_grace_seconds", token),
                           (token, 1)):
            with self.subTest(key=key[:8]):
                self.write({key: value})
                with self.assertRaises(pd.ConfigSecretError) as caught:
                    pd.Repo(self.repo).config()
                self.assertEqual(caught.exception.code, pd.EXIT_USAGE)
                self.assertNotIn("t" * 20, str(caught.exception))
                out, err = io.StringIO(), io.StringIO()
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    code = pd.main(["--repo", str(self.repo), "metrics"])
                self.assertEqual(code, pd.EXIT_USAGE)
                self.assertNotIn("t" * 20, out.getvalue() + err.getvalue())
                self.assertIn("疑似凭据", err.getvalue())

    # 闸二第 2 片第 4 轮 S1：规则变严之前存下的快照，按现在的规则不显示、不回滚，原文件不动
    def test_g2s2r4_snapshots_stored_under_older_rules_are_not_shown(self):
        token = "sk-" + "k" * 24
        self.write(self.base())
        profiles = self.base()["profiles"]
        profiles[token] = {"runtime": "pi", "model": {"provider": "bb", "id": "m"}}
        real = pd.secret_like_paths

        def older(value, path=()):  # 第 3 轮之前：不认令牌形状的键名
            return [found for found in real(value, path) if pd.SECRET_KEY_SHOWN not in found]

        with mock.patch.object(pd, "secret_like_paths", older):
            code, _out, err = run_config(["set", "profiles", json.dumps(profiles)], self.repo)
        self.assertEqual(code, 0, err)
        history = self.repo / ".agent" / "config-history"
        stored = {path.name: path.read_bytes() for path in history.iterdir()}
        self.assertTrue(any(b"k" * 24 in data for data in stored.values()))  # 旧规则下确实存了内容
        for argv in (["history"], ["history", "--json"], ["history", "show", "1"], ["history", "show", "1", "--json"]):
            with self.subTest(argv=argv):
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 0, err)
                self.assertNotIn("k" * 24, out + err)
                self.assertIn("疑似凭据，不显示", out)
        code, out, err = run_config(["rollback", "1"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("疑似凭据，不显示", err)
        self.assertNotIn("k" * 24, out + err)
        self.assertEqual({path.name: path.read_bytes() for path in history.iterdir()}, stored)

    # 闸二第 2 片第 5 轮 S1 的补充：规则变严之前记下的审计 target（例如 set profiles.<令牌形状>）显示时同样不出现
    def test_g2s2r5_audit_targets_recorded_under_older_rules_are_not_shown(self):
        token = "sk-" + "k" * 24
        self.write(self.base())
        code, _out, err = run_config(["set", "profiles.exec-new", json.dumps(
            {"runtime": "pi", "model": {"provider": "bb", "id": "m"}})], self.repo)
        self.assertEqual(code, 0, err)
        audit = kit_config.audit_path(pd.Repo.discover(str(self.repo)))
        original = audit.read_bytes()
        self.assertIn(b'"profiles.exec-new"', original)
        older = original.replace(b'"profiles.exec-new"', ('"profiles.%s"' % token).encode("ascii"))
        audit.write_bytes(older)  # 第 3 轮之前的写法：target 原样记下
        for argv in (["history"], ["history", "--json"], ["history", "show", "1"], ["history", "show", "1", "--json"]):
            with self.subTest(argv=argv):
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 0, err)
                self.assertNotIn("k" * 24, out + err)
        self.assertIn(kit_config.SECRET_SHOWN, run_config(["history"], self.repo)[1])
        self.assertEqual(audit.read_bytes(), older)


    # 闸二总复核 S1：说明键只免形状检查，不免凭据检查——配置中心接受的，内核也读得了
    def test_final_note_keys_are_checked_for_secrets_too(self):
        config = self.base()
        config["_note"] = "sk-" + "n" * 24
        self.write(config)
        code, out, err = run_config(["validate"], self.repo)
        self.assertEqual(code, 1, out + err)
        self.assertIn("疑似凭据", out + err)
        self.assertNotIn("n" * 24, out + err)
        before = self.config_file.read_bytes()
        self.assertEqual(run_config(["set", "kill_grace_seconds", "20"], self.repo)[0], 1)
        self.assertEqual(self.config_file.read_bytes(), before)
        with self.assertRaises(pd.ConfigSecretError):
            pd.Repo(self.repo).config()
        config["_note"] = "普通的说明"
        self.write(config)
        self.assertEqual(run_config(["validate"], self.repo)[0], 0)
        self.assertEqual(pd.Repo(self.repo).config()["_note"], "普通的说明")

    # 闸二总复核 B1：JSON 里像令牌的键名，文本脱敏同样遮掉（与 secret_like_paths 一致）
    def test_final_token_shaped_json_keys_are_redacted(self):
        token = "sk-" + "k" * 24
        self.assertTrue(pd.secret_like_paths({token: "ok"}))
        for text in ('{"%s": "ok"}' % token, 'version {"%s": 1, "%s": 2}' % (token, "ghp_" + "g" * 36)):
            with self.subTest(text=text[:12]):
                shown = pd.redact_secrets(text)
                self.assertNotIn("k" * 24, shown)
                self.assertNotIn("g" * 36, shown)
                self.assertIn("<redacted>", shown)

    # 闸二总复核第 2 轮 B1：说明键的名字本身像令牌时，报错的开头同样不回显它
    def test_final_token_shaped_note_key_is_not_echoed(self):
        key = "_note-sk-" + "n" * 24
        config = self.base()
        config[key] = "普通的说明"
        self.write(config)
        self.assertNotIn("n" * 24, pd.secret_config_error(config, key))
        for argv in (["validate"], ["show"], ["show", "--json"]):
            with self.subTest(argv=argv):
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 1, out + err)
                self.assertIn(pd.SECRET_KEY_SHOWN, out + err)
                self.assertNotIn("n" * 24, out + err)
        with self.assertRaises(pd.ConfigSecretError) as caught:
            pd.Repo(self.repo).config()
        self.assertNotIn("n" * 24, str(caught.exception))

    # 闸二总复核 S2：旧规则下留下的执行模型副本，读回时按现在的规则脱敏
    def test_final_executor_read_back_is_redacted(self):
        run_dir = self.work / "attempt"
        run_dir.mkdir()
        token = "sk-" + "e" * 24
        (run_dir / "contract.json").write_text(json.dumps({"executor": {"role": "execution", "tools": ["read"]}}),
                                               encoding="utf-8")
        meta = {"executor_binding": {"role": "execution", "profile": token, "runtime": "pi", "provider": "bb",
                                     "model": token, "thinking": "high", "record_path": "x"}}
        (run_dir / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
        self.assertNotIn("e" * 24, json.dumps(pd.attempt_executor(run_dir, {})))
        self.assertNotIn("e" * 24, pd.executor_source_text(run_dir, meta))
        (run_dir / "executor.json").write_text(json.dumps({"provider": "bb", "model": token}), encoding="utf-8")
        self.assertNotIn("e" * 24, json.dumps(pd.attempt_executor(run_dir, {})))

    # 闸二第 2 片 S2：引用与枚举字段是 null、数组、对象时，拒绝而不冒堆栈
    def test_g2s2_s2_wrong_types_are_refused_cleanly(self):
        self.write(self.base())
        bad_values = (None, [], {}, 3)
        for value in bad_values:
            with self.subTest(value=value):
                for key, payload in (
                        ("runtimes", {"pi": {"adapter": value}}),
                        ("profiles.p", {"runtime": value, "model": {"provider": "bb", "id": "m"}}),
                        ("roles", {"execution": {"mode": value}}),
                        ("roles", {"planning_review": {"mode": "interactive_host", "host": value}}),
                        ("roles", {"execution": {"mode": "headless", "profile": value}}),
                        ("active_preset", value)):
                    code, _out, err = run_config(["set", key, json.dumps(payload)], self.repo)
                    self.assertEqual(code, 1, (key, payload, err))
                    self.assertNotIn("Traceback", err)
        self.assertEqual(kit_roles.binding_tuple({"roles": {"execution": {"mode": "headless", "profile": []}},
                                                  "profiles": {"p": {"runtime": {}}}}, "execution")[1], None)

    # 闸二第 2 片 S3：说明键与 cadence_seconds
    def test_g2s2_s3_notes_and_explicit_null_cadence(self):
        config = self.base(roles={"scheduler_agent": {"mode": "headless", "profile": "exec-low",
                                                       "cadence_seconds": None}})
        self.assertTrue(any("cadence_seconds" in e for e in self.errors(config)))
        notes = self.base(presets={"_note": "方案说明", "eco": {"roles": {"execution": {
            "mode": "headless", "profile": "exec-step"}}}})
        notes["runtimes"]["_note"] = "本机 CLI 登记"
        notes["profiles"]["_note"] = {"任意": "说明"}
        self.assertEqual(self.errors(notes), [])

    # C5
    def test_runtimes_carry_no_command(self):
        self.assertRefused("runtimes", {"pi": {"adapter": "pi", "command": ["evil.exe"]}}, "dispatch.local.json")

    # C7
    def test_profile_options_by_adapter(self):
        self.write(self.base())
        self.assertRefused("profiles.exec-step", {"runtime": "pi", "model": {"provider": "bb", "id": "m"},
                                                  "options": {"thinking": "turbo"}}, "options.thinking")
        self.assertRefused("profiles.oc-x", {"runtime": "oc", "model": {"provider": "oc", "id": "x"},
                                             "options": {"thinking": "high"}}, "opencode 不接受")
        config = self.base(roles={"execution": {"mode": "headless", "profile": "exec-low"}})
        value, error = kit_roles.resolve_role_executor(config, "execution")
        self.assertIsNone(error)
        self.assertEqual((value["provider"], value["model"], value["thinking"]), ("bb", "step-5-mini", "low"))
        del config["profiles"]["exec-low"]["options"]
        value, _ = kit_roles.resolve_role_executor(config, "execution")
        self.assertEqual(value["thinking"], "high")  # 不写 thinking 时按 high，与合同的缺省相同

    # C8
    def test_credential_env_names(self):
        self.write(self.base())
        self.assertRefused("profiles.exec-step", {"runtime": "pi", "model": {"provider": "bb", "id": "m"},
                                                  "credential_env": ["not a name"]}, "credential_env")

    # C9
    def test_without_v3_keys_show_and_validate_are_unchanged(self):
        code, out, _ = run_config(["show", "--json"], self.repo)
        self.assertEqual(code, 0)
        keys = [row["key"] for row in json.loads(out)["keys"]]
        self.assertEqual(keys[1], "worktree_root")
        self.assertEqual(keys[-6:], list(kit_roles.V3_KEYS))  # 第二轮的五个键，加 r3 第 154 轮的 hub_roles
        self.assertEqual(run_config(["validate"], self.repo)[0], 0)

    def test_resolution_errors_and_codes(self):
        config = self.base()
        _, error = kit_roles.resolve_role_executor(config, "execution")
        self.assertEqual(error["code"], pd.EXIT_USAGE)
        _, error = kit_roles.resolve_role_executor(dict(config, roles={"contract": {"mode": "manual"}}), "contract")
        self.assertIn("manual", error["message"])
        _, error = kit_roles.resolve_role_executor(
            dict(config, roles={"execution": {"mode": "headless", "profile": "oc-x"}}), "execution")
        self.assertEqual(error["code"], pd.EXIT_BLOCKED)  # 未接通的适配器（D6）
        value, error = kit_roles.resolve_role_executor(
            dict(config, roles={"contract": {"mode": "headless", "profile": "exec-step"}},
                 presets={"eco": {"roles": {"contract": {"mode": "headless", "profile": "exec-step"}}}},
                 active_preset="eco"), "contract")
        self.assertIsNone(error)
        self.assertEqual((value["role"], value["runtime"], value["adapter"], value["active_preset"]),
                         ("contract", "pi", "pi", "eco"))

    # 第 214 轮（执行端迁 Quizs 阶段 D6）：quizs 接通了 execution，contract 仍只给 pi
    def test_quizs_takes_the_execution_role_only(self):
        config = self.base()
        config["runtimes"]["qz"] = {"adapter": "quizs"}
        config["profiles"]["qexec"] = {"runtime": "qz", "model": {"provider": "stepfun", "id": "step-5-preview"},
                                       "options": {"thinking": "high"}}
        bound = dict(config, roles={"execution": {"mode": "headless", "profile": "qexec"},
                                    "contract": {"mode": "headless", "profile": "qexec"}})
        value, error = kit_roles.resolve_role_executor(bound, "execution")
        self.assertIsNone(error)
        self.assertEqual((value["runtime"], value["adapter"], value["provider"], value["model"], value["thinking"]),
                         ("qz", "quizs", "stepfun", "step-5-preview", "high"))
        _, error = kit_roles.resolve_role_executor(bound, "contract")
        self.assertEqual(error["code"], pd.EXIT_BLOCKED)
        rows = {row["role"]: row for row in kit_roles._role_rows(bound)}
        self.assertEqual((rows["execution"]["connected"], rows["contract"]["connected"]), (True, False))
        self.assertNotIn("本轮未接通", kit_roles._role_text(rows["execution"]))
        self.assertEqual(kit_roles._binding_warnings(bound, "execution"), [])
        self.assertIn("这个适配器本轮没有接通 contract", kit_roles._binding_warnings(bound, "contract")[0])


def run_plugins(argv, repo):
    import kit_plugins  # noqa: PLC0415
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = kit_plugins.main(list(argv), repo=str(repo))
        except SystemExit as exc:  # argparse
            code = exc.code
    return code, out.getvalue(), err.getvalue()


class PluginEntries(RolesRepo):
    """闸二第 2 片第 3 轮 B1：plugins 的各个命令先过共用的凭据检查，含疑似凭据就拒绝，不回显、不写入。"""

    def setUp(self):
        super().setUp()
        kit = self.work / "kit"
        shutil.copytree(str(ROOT / "plugins"), str(kit / "plugins"))
        for patcher in (mock.patch.object(pd, "KIT_ROOT", kit),
                        mock.patch.object(pd, "DECISIONS_PLUGIN_DIR", kit / "plugins" / "decisions")):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_g2s2r3_b1_plugin_commands_never_echo_secret_values(self):
        commands = (["list"], ["list", "--json"], ["verify"], ["verify", "--json"], ["show", "decisions"],
                    ["show", "decisions", "--json"], ["enable", "decisions"], ["enable", "decisions", "--dry-run"],
                    ["disable", "decisions"], ["disable", "decisions", "--dry-run"])
        for section in ("Bearer abcdefghijklmnop", {"enabled": ["sk-abcdefghijklmnop"]},
                        {"enabled": ["decisions"], "allowed_permissions": ["sk-abcdefghijklmnop"]}):
            self.write({"plugins": section})
            before = self.config_file.read_bytes()
            for argv in commands:
                with self.subTest(section=section, argv=argv):
                    code, out, err = run_plugins(argv, self.repo)
                    self.assertEqual(code, 1, err)
                    self.assertNotIn("abcdefghijklmnop", out + err)
                    self.assertIn("疑似凭据", err)
                    self.assertEqual(self.config_file.read_bytes(), before)
        self.assertFalse((self.repo / ".agent" / "audit").exists())


class LocalFile(RolesRepo):
    """C6：本机文件 .agent/dispatch.local.json 只接受 runtimes.<id>.command；未登记的 ID 打警告；被跟踪、没被忽略、
    经过链接或有疑似凭据时整份不使用（D3、D9）。"""

    def setUp(self):
        super().setUp()
        self.write(self.base())
        self.local = self.repo / ".agent" / "dispatch.local.json"
        self.target = pd.Repo(self.repo)

    def put(self, data):
        self.local.write_text(json.dumps(data), encoding="utf-8")

    def test_only_runtime_commands_are_accepted(self):
        config = self.base()
        self.assertEqual(kit_roles.read_local(self.target, config), ({}, [], []))
        self.put({"runtimes": {"pi": {"command": ["C:/tools/pi.cmd", "--flag"]}, "_note": "说明"}})
        self.assertEqual(kit_roles.read_local(self.target, config), ({"pi": ["C:/tools/pi.cmd", "--flag"]}, [], []))
        self.assertEqual(kit_roles.local_command(self.target, config, "pi"), (["C:/tools/pi.cmd", "--flag"], []))
        self.assertIsNone(kit_roles.local_command(self.target, config, "oc")[0])
        for bad in ({"runtimes": {"pi": {"command": "pi"}}}, {"runtimes": {"pi": {"command": []}}},
                    {"runtimes": {"pi": {"command": ["pi", ""]}}}, {"runtimes": {"pi": {"command": ["pi"], "env": {}}}},
                    {"runtimes": {"pi": {"adapter": "pi"}}}, {"profiles": {}}, [], {"runtimes": []},
                    {"runtimes": {"Bad_ID": {"command": ["pi"]}}}):
            with self.subTest(bad=bad):
                self.put(bad)
                commands, errors, _warnings = kit_roles.read_local(self.target, config)
                self.assertIsNone(commands)
                self.assertTrue(errors)
                command, lines = kit_roles.local_command(self.target, config, "pi")
                self.assertIsNone(command)
                self.assertTrue(lines and all(line.startswith("ERROR") for line in lines))

    def test_unregistered_runtime_ids_warn(self):
        self.put({"runtimes": {"pi": {"command": ["pi"]}, "ghost": {"command": ["ghost"]}}})
        commands, errors, warnings = kit_roles.read_local(self.target, self.base())
        self.assertEqual((errors, sorted(commands)), ([], ["ghost", "pi"]))
        self.assertEqual(len(warnings), 1)
        self.assertIn("'ghost'", warnings[0])
        command, lines = kit_roles.local_command(self.target, self.base(), "pi")
        self.assertEqual(command, ["pi"])
        self.assertTrue(lines and lines[0].startswith("WARN"))

    def test_tracked_unignored_secret_or_linked_files_are_not_used(self):
        self.put({"runtimes": {"pi": {"command": ["pi"]}}})
        subprocess.run(["git", "add", "-f", ".agent/dispatch.local.json"], cwd=str(self.repo), check=True)
        command, lines = kit_roles.local_command(self.target, self.base(), "pi")
        self.assertIsNone(command)
        self.assertTrue(any(line.startswith("ERROR") and "被 Git 跟踪" in line for line in lines), lines)
        subprocess.run(["git", "rm", "-q", "--cached", ".agent/dispatch.local.json"], cwd=str(self.repo), check=True)
        (self.repo / ".gitignore").write_text(".agent/runs/\n", encoding="utf-8")
        command, lines = kit_roles.local_command(self.target, self.base(), "pi")
        self.assertIsNone(command)
        self.assertTrue(any("没有被 .gitignore 忽略" in line for line in lines), lines)
        (self.repo / ".gitignore").write_text(IGNORE_RULES, encoding="utf-8")
        self.put({"runtimes": {"pi": {"command": ["pi", "--key", "sk-" + "p" * 24]}}})
        command, lines = kit_roles.local_command(self.target, self.base(), "pi")
        self.assertIsNone(command)
        self.assertTrue(any("疑似凭据" in line for line in lines), lines)
        self.assertFalse(any("p" * 24 in line for line in lines))
        self.put({"runtimes": {"pi": {"command": ["pi"]}}})
        agent, moved = self.repo / ".agent", self.work / "agent-elsewhere"
        shutil.move(str(agent), str(moved))
        try:
            if os.name == "nt":
                import _winapi
                _winapi.CreateJunction(str(moved), str(agent))
            else:
                os.symlink(str(moved), str(agent), target_is_directory=True)
        except (OSError, ImportError, AttributeError):
            shutil.move(str(moved), str(agent))
            self.skipTest("建不了目录链接")
        try:
            command, lines = kit_roles.local_command(self.target, self.base(), "pi")
        finally:
            os.rmdir(str(agent)) if os.name == "nt" else os.unlink(str(agent))
            shutil.move(str(moved), str(agent))
        self.assertIsNone(command)
        self.assertTrue(any("经过链接" in line for line in lines), lines)

    def test_a_local_file_that_cannot_be_examined_is_not_treated_as_missing(self):
        """闸二第 3 片 S3：lstat 拒绝访问时报 ERROR、不用它，不当作“没有本机文件”。"""
        self.put({"runtimes": {"pi": {"command": ["pi"]}}})
        blocked = os.path.normcase(str(self.local))
        real = os.lstat

        def lstat(path, *args, **kwargs):
            if os.path.normcase(os.fspath(path)) == blocked:
                raise PermissionError(13, "拒绝访问（替身）", os.fspath(path))
            return real(path, *args, **kwargs)

        with mock.patch.object(os, "lstat", lstat):
            command, lines = kit_roles.local_command(self.target, self.base(), "pi")
        self.assertIsNone(command)
        self.assertTrue(any(line.startswith("ERROR") and "看不了" in line for line in lines), lines)


#: PATH 上的替身（M1–M10）：记下每次调用的参数；pi 交给 tests/stub_pi.py，其余只认 --version。
CLI_STUB = """import json, os, runpy, sys
name, args = sys.argv[1], sys.argv[2:]
log = os.environ.get("CLI_STUB_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write(json.dumps([name] + args) + "\\n")
if name == "pi":
    sys.argv = [os.environ["CLI_STUB_PI"]] + args
    try:
        runpy.run_path(os.environ["CLI_STUB_PI"], run_name="__main__")
        code = 0
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else 0
    if "--help" in args and os.environ.get("CLI_STUB_HELP_EXIT"):
        code = int(os.environ["CLI_STUB_HELP_EXIT"])
    sys.stdout.flush()
    sys.exit(code)
elif "--version" in args:
    print(os.environ.get("CLI_STUB_VERSION") or "%s 9.9.9" % name)
else:
    sys.exit(3)
"""
#: 提示类调用的标记：出现任何一个就是调用了模型（M9）
PROMPT_MARKERS = ("--mode", "--no-session", "-p", "--print")


class ConfigCenter(RolesRepo):
    """第 4 步：配置中心的命令（设计 4.1、D3、D8、D10；测试计划 9.3 的 M1–M10）。CLI 用 PATH 上的替身。"""

    def setUp(self):
        super().setUp()
        bin_dir = self.work / "bin"
        bin_dir.mkdir()
        stub = self.work / "cli_stub.py"
        stub.write_text(CLI_STUB, encoding="utf-8")
        for program in ("pi", "claude", "codex", "opencode"):
            if os.name == "nt":
                (bin_dir / (program + ".cmd")).write_text(
                    '@"%s" "%s" %s %%*\r\n' % (sys.executable, stub, program), encoding="utf-8")
            else:
                path = bin_dir / program
                path.write_text('#!/bin/sh\nexec "%s" "%s" %s "$@"\n' % (sys.executable, stub, program), encoding="utf-8")
                path.chmod(0o755)
        self.log = self.work / "cli.log"
        env = {"PATH": str(bin_dir) + os.pathsep + os.environ.get("PATH", ""), "CLI_STUB_LOG": str(self.log),
               "CLI_STUB_PI": str(ROOT / "tests" / "stub_pi.py"),
               "STUB_MODELS": "bb step-5-preview;bb step-5-mini", "PI_CODING_AGENT_DIR": str(self.work / "pi-agent")}
        patcher = mock.patch.dict(os.environ, env)
        patcher.start()
        self.addCleanup(patcher.stop)
        for name in ("PI_DISPATCH_PI_CMD", "STUB_AUTH", "STUB_LIST_FAIL", "STUB_SCENARIO"):
            os.environ.pop(name, None)
        (self.work / "pi-agent").mkdir()

    def calls(self):
        if not self.log.exists():
            return []
        return [json.loads(line) for line in self.log.read_text(encoding="utf-8").splitlines() if line.strip()]

    def config(self):
        return json.loads(self.config_file.read_text(encoding="utf-8"))

    def assertNoPrompts(self):
        for call in self.calls():
            self.assertFalse(set(call[1:]) & set(PROMPT_MARKERS) or any(arg.startswith("@") for arg in call[1:]), call)

    # M1
    def test_scan_only_asks_for_versions_and_add_registers(self):
        code, out, err = run_config(["runtime", "scan", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        found = {row["adapter"]: row for row in json.loads(out)["found"]}
        self.assertTrue(all(found[adapter]["path"] for adapter in ("pi", "claude-code", "codex", "opencode")), found)
        self.assertEqual(found["codex"]["version"], "codex 9.9.9")
        self.assertTrue(self.calls() and all(call[1:] == ["--version"] for call in self.calls()), self.calls())
        self.assertFalse(self.config_file.exists())
        code, out, err = run_config(["runtime", "scan", "--add"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.config()["runtimes"], {name: {"adapter": name}
                                                     for name in ("pi", "claude-code", "codex", "opencode")})
        self.assertNoPrompts()

    # M2
    def test_runtime_commands_go_to_the_local_file_only(self):
        self.write(self.base())
        command = [str(self.work / "bin" / ("pi.cmd" if os.name == "nt" else "pi")), "--flag"]
        code, out, err = run_config(["runtime", "add", "pi2", "--adapter", "pi", "--command", json.dumps(command)],
                                    self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.config()["runtimes"]["pi2"], {"adapter": "pi"})  # 提交的配置里没有命令
        local = json.loads((self.repo / ".agent" / "dispatch.local.json").read_text(encoding="utf-8"))
        self.assertEqual(local, {"runtimes": {"pi2": {"command": command}}})
        rows = {row["id"]: row for row in json.loads(run_config(["runtime", "list", "--json"], self.repo)[1])["runtimes"]}
        self.assertEqual((rows["pi2"]["source"], rows["pi"]["source"], rows["oc"]["source"]), ("local", "path", "path"))
        with mock.patch.dict(os.environ, {"PI_DISPATCH_PI_CMD": json.dumps(command)}):  # 环境变量优先于本机文件
            rows = {row["id"]: row for row in json.loads(run_config(["runtime", "list", "--json"], self.repo)[1])["runtimes"]}
        self.assertEqual(rows["pi2"]["source"], "env")
        self.assertEqual(rows["oc"]["source"], "path")  # 只对 pi 适配器
        target = pd.Repo(self.repo)
        self.assertEqual(kit_roles.runtime_command(target, self.config(), "pi2")[:2], (command, "local"))
        # 有引用时拒绝 remove；没有引用时连同本机文件里的命令一起删
        code, _out, err = run_config(["runtime", "remove", "pi"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("被 profile", err)
        code, out, err = run_config(["runtime", "remove", "pi2"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertNotIn("pi2", self.config()["runtimes"])
        self.assertEqual(json.loads((self.repo / ".agent" / "dispatch.local.json").read_text(encoding="utf-8")),
                         {"runtimes": {}})
        # 本机文件被跟踪时，读和写都拒绝
        subprocess.run(["git", "add", "-f", ".agent/dispatch.local.json"], cwd=str(self.repo), check=True)
        before = self.config_file.read_bytes()
        code, _out, err = run_config(["runtime", "add", "pi3", "--adapter", "pi", "--command", json.dumps(command)],
                                     self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("被 Git 跟踪", err)
        rows = {row["id"]: row for row in json.loads(run_config(["runtime", "list", "--json"], self.repo)[1])["runtimes"]}
        self.assertEqual(rows["pi3"]["source"], "path")  # 已登记，但本机文件不用
        self.assertTrue(any("被 Git 跟踪" in note for note in rows["pi3"]["notes"]))
        self.assertNotEqual(self.config_file.read_bytes(), before)  # 登记本身已写入（两份文件不是一个事务）
        self.assertNoPrompts()

    # M3
    def test_probe_and_models(self):
        self.write(self.base(allowed_executors=[{"provider": "bb", "model": "step-5-preview"}]))
        code, out, err = run_config(["runtime", "probe", "pi", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        probe = json.loads(out)
        self.assertEqual(probe["help"]["missing_flags"], [])
        self.assertEqual([call[0] for call in self.calls()], ["pi", "pi"])
        self.assertTrue(any("--help" in call for call in self.calls()) and any("--version" in call for call in self.calls()))
        self.log.unlink()
        code, out, err = run_config(["runtime", "probe", "oc", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.calls(), [["opencode", "--version"]])
        code, out, err = run_config(["models", "pi", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        marks = {(row["provider"], row["model"]): row["allowed"] for row in json.loads(out)["models"]}
        self.assertEqual(marks, {("bb", "step-5-preview"): True, ("bb", "step-5-mini"): False})
        code, _out, err = run_config(["models", "oc"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertNoPrompts()

    # M4
    def test_profile_add_edit_remove(self):
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}}))
        code, _out, err = run_config(["profile", "add", "p1", "--runtime", "pi", "--model", "bb/step-5-mini",
                                      "--thinking", "low", "--credential-env", "STEP_API_KEY"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.config()["profiles"]["p1"], {"runtime": "pi", "model": {"provider": "bb", "id": "step-5-mini"},
                                                           "options": {"thinking": "low"},
                                                           "credential_env": ["STEP_API_KEY"]})
        self.assertEqual(self.calls(), [])  # profile add 不运行任何 CLI（M9）
        code, _out, err = run_config(["profile", "edit", "p1", "--thinking", "high"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.config()["profiles"]["p1"]["options"], {"thinking": "high"})
        self.assertEqual(self.config()["profiles"]["p1"]["model"], {"provider": "bb", "id": "step-5-mini"})
        before = self.config_file.read_bytes()
        code, _out, err = run_config(["profile", "edit", "p1", "--runtime", "oc"], self.repo)  # opencode 不接受 thinking
        self.assertEqual(code, 1, err)
        self.assertEqual(self.config_file.read_bytes(), before)
        code, _out, err = run_config(["profile", "remove", "exec-step"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("roles.execution", err)
        self.assertEqual(run_config(["profile", "remove", "p1"], self.repo)[0], 0)
        self.assertNotIn("p1", self.config()["profiles"])

    # M5
    def test_role_set_modes_warnings_and_unset(self):
        self.write(self.base())
        for argv, expected in ((["contract", "manual"], {"mode": "manual"}),
                               (["planning_review", "interactive_host", "--host", "codex"],
                                {"mode": "interactive_host", "host": "codex"}),
                               (["scheduler_agent", "exec-low", "--cadence-seconds", "120"],
                                {"mode": "headless", "profile": "exec-low", "cadence_seconds": 120}),
                               (["execution", "exec-step"], {"mode": "headless", "profile": "exec-step"})):
            with self.subTest(argv=argv):
                code, out, err = run_config(["role", "set"] + argv, self.repo)
                self.assertEqual(code, 0, err)
                self.assertEqual(self.config()["roles"][argv[0]], expected)
        code, out, err = run_config(["role", "set", "execution", "oc-x"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertIn("WARN", out)
        self.assertIn("没有接通", out)
        code, _out, err = run_config(["role", "set", "execution", "manual"], self.repo)  # execution 只能 headless
        self.assertEqual(code, 1, err)
        self.assertEqual(run_config(["unset", "roles.execution"], self.repo)[0], 0)
        rows = {row["role"]: row for row in json.loads(run_config(["role", "show", "--json"], self.repo)[1])["roles"]}
        self.assertIsNone(rows["execution"]["binding"])
        self.assertIn("由合同决定", run_config(["role", "show"], self.repo)[1])

    # M6
    def test_presets_only_touch_listed_roles(self):
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"},
                                    "contract": {"mode": "manual"}}))
        self.assertEqual(run_config(["preset", "save", "full"], self.repo)[0], 0)
        self.assertEqual(set(self.config()["presets"]["full"]["roles"]), {"execution", "contract"})
        self.assertEqual(run_config(["role", "set", "execution", "exec-low"], self.repo)[0], 0)
        self.assertEqual(run_config(["preset", "save", "eco", "--roles", "execution", "--description", "便宜"],
                                    self.repo)[0], 0)
        self.assertEqual(run_config(["preset", "save", "eco", "--roles", "execution"], self.repo)[0], 1)  # 要 --force
        self.assertEqual(run_config(["role", "set", "contract", "exec-step"], self.repo)[0], 0)
        code, out, err = run_config(["preset", "use", "full"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertIn("运行中与已准备的 attempt 不受影响", out)
        self.assertEqual(self.config()["roles"]["execution"], {"mode": "headless", "profile": "exec-step"})
        self.assertEqual(self.config()["active_preset"], "full")
        code, out, err = run_config(["preset", "use", "eco"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.config()["roles"]["contract"], {"mode": "manual"})  # eco 没列 contract：保持原样
        diff = {row["role"]: row["same"] for row in json.loads(run_config(["preset", "diff", "full", "eco", "--json"],
                                                                        self.repo)[1])["roles"]}
        self.assertEqual(diff, {"contract": False, "execution": False})
        self.assertEqual(run_config(["role", "set", "execution", "exec-step"], self.repo)[0], 0)
        show = json.loads(run_config(["preset", "show", "eco", "--json"], self.repo)[1])
        self.assertTrue(show["active"] and [row["role"] for row in show["roles"] if row["differs"]] == ["execution"])
        rows = {row["role"]: row for row in json.loads(run_config(["role", "show", "--json"], self.repo)[1])["roles"]}
        self.assertTrue(rows["execution"]["differs_from_preset"])
        self.assertEqual(run_config(["preset", "remove", "eco"], self.repo)[0], 1)  # 当前在用
        self.assertEqual(run_config(["preset", "remove", "full"], self.repo)[0], 0)
        self.assertEqual(set(self.config()["presets"]), {"eco"})

    # M8、M9
    def test_doctor_per_role_readiness(self):
        profiles = self.base()["profiles"]
        profiles["exec-step"]["credential_env"] = ["STEP_KEY_SET", "GITHUB_TOKEN", "STEP_KEY_EMPTY", "STEP_KEY_DROPPED"]
        config = self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"},
                                  "contract": {"mode": "headless", "profile": "exec-low"}},
                           env_remove=["STEP_KEY_DROPPED"])
        config["profiles"] = profiles
        self.write(config)
        env = {"STEP_KEY_SET": "x", "GITHUB_TOKEN": "y", "STEP_KEY_EMPTY": "", "STEP_KEY_DROPPED": "z",
               "STUB_MODELS": "bb step-5-preview"}
        with mock.patch.dict(os.environ, env):
            code, out, err = run_config(["doctor", "--json"], self.repo)
        self.assertEqual(code, 1, err)
        rows = {row["role"]: row for row in json.loads(out)["roles"]}
        self.assertEqual(rows["execution"]["credentials"], {"STEP_KEY_SET": True, "GITHUB_TOKEN": False,
                                                            "STEP_KEY_EMPTY": False, "STEP_KEY_DROPPED": False})
        self.assertTrue(rows["execution"]["model_listed"] and rows["execution"]["auth_ready"])
        self.assertFalse(rows["contract"]["model_listed"])  # 共用 runtime 的两个 profile 分别判断
        self.assertNotIn("x", json.dumps(rows["execution"]["credentials"]))
        self.assertEqual(sum(1 for call in self.calls() if call[1:2] == ["--version"]), 1)  # 版本按 runtime 缓存
        with mock.patch.dict(os.environ, {"STEP_KEY_SET": "x", "GITHUB_TOKEN": "y", "STEP_KEY_EMPTY": "e",
                                          "STEP_KEY_DROPPED": "z"}):
            config["env_keep"] = ["GITHUB_TOKEN"]
            config["env_remove"] = []
            config["roles"]["contract"] = {"mode": "manual"}
            self.write(config)
            code, out, err = run_config(["doctor", "--json"], self.repo)
            self.assertEqual(code, 0, out + err)
            with mock.patch.dict(os.environ, {"STUB_AUTH": "missing"}):
                code, out, err = run_config(["doctor"], self.repo)
            self.assertEqual(code, 1, err)
            self.assertIn("凭据未就绪", out)
            config["roles"]["execution"] = {"mode": "headless", "profile": "oc-x"}
            self.write(config)
            code, out, err = run_config(["doctor", "--json"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertTrue(any("没有接通" in problem for row in json.loads(out)["roles"] for problem in row["problems"]))
        self.assertNoPrompts()
        self.assertEqual(run_config(["doctor", "--bogus"], self.repo)[0], 2)

    # M7（第 4 步的命令）：改变生效绑定的写入在运行中同样要 --yes
    def test_new_writers_need_yes_while_attempts_run(self):
        config = self.base(roles={"execution": {"mode": "headless", "profile": "alt-p"}},
                           presets={"eco": {"roles": {"execution": {"mode": "headless", "profile": "exec-low"}}}})
        config["runtimes"]["alt"] = {"adapter": "pi"}  # 不带 options 的 profile：改 adapter 之后仍是合法配置
        config["profiles"]["alt-p"] = {"runtime": "alt", "model": {"provider": "bb", "id": "step-5-preview"}}
        self.write(config)
        run_dir = self.repo / ".agent" / "runs" / "t1" / "attempt-001"
        run_dir.mkdir(parents=True)
        pd.set_state(run_dir, "RUNNING")
        for argv in (["role", "set", "execution", "exec-low"], ["preset", "use", "eco"],
                     ["profile", "edit", "alt-p", "--model", "bb/step-5-mini"],
                     ["runtime", "add", "alt", "--adapter", "opencode", "--force"]):
            with self.subTest(argv=argv[:2]):
                before = self.config_file.read_bytes()
                code, _out, err = run_config(argv, self.repo)
                self.assertEqual(code, 1, err)
                self.assertIn("--yes", err)
                self.assertEqual(self.config_file.read_bytes(), before)
        self.assertEqual(run_config(["role", "set", "execution", "exec-low", "--yes"], self.repo)[0], 0)

    # D9：手改进去的疑似凭据，新命令的显示同样只报位置、不显示取值，也不运行任何 CLI
    def test_new_commands_never_show_secret_values(self):
        config = self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}},
                           presets={"eco": {"roles": {"execution": {"mode": "headless", "profile": "exec-step"}}}})
        config["profiles"]["exec-step"]["model"]["id"] = "sk-" + "s" * 24
        self.write(config)
        for argv in (["profile", "show"], ["profile", "show", "--json"], ["role", "show"], ["role", "show", "--json"],
                     ["preset", "show", "eco", "--json"], ["preset", "list"], ["preset", "diff", "eco", "eco"],
                     ["runtime", "list", "--json"], ["runtime", "probe", "pi"], ["runtime", "scan"], ["models", "pi"],
                     ["doctor"], ["doctor", "--json"]):
            with self.subTest(argv=argv):  # 读命令先整份校验配置（闸二第 4 片 B1、S3）：不合法就只报错误
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 1, err)
                self.assertIn("疑似凭据", err)
                self.assertNotIn("s" * 24, out + err)
        self.assertEqual(self.calls(), [])  # 拒绝在探测之前

    # 闸二第 4 片 B1：配置里的取值到不了命令参数里——先整份校验，再对完整的 argv 做批处理安全检查
    def test_config_values_never_become_command_arguments(self):
        config = self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}})
        config["profiles"]["exec-step"]["model"]["id"] = "x&whoami"
        self.write(config)
        code, out, err = run_config(["doctor"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("配置无效", err)
        self.assertNotIn("whoami", out)
        self.assertEqual(self.calls(), [])
        if os.name == "nt":
            wrapper = str(self.work / "bin" / "pi.cmd")
            with self.assertRaises(pd.DispatchError):
                pd.pi_model_readiness([wrapper], "bb", "x&whoami", None, ["high"], None)
            self.assertEqual(self.calls(), [])

    # 闸二第 4 片 S3：合法 JSON 里的坏字段类型不冒堆栈
    def test_bad_shapes_are_reported_not_raised(self):
        config = self.base()
        config["profiles"]["exec-step"]["credential_env"] = None
        self.write(config)
        for argv in (["profile", "show"], ["profile", "show", "--json"], ["doctor"]):
            with self.subTest(argv=argv):
                code, out, err = run_config(argv, self.repo)
                self.assertEqual(code, 1, err)
                self.assertIn("credential_env", err)
                self.assertNotIn("Traceback", err)

    # 闸二第 4 片 B2：外部 CLI 的输出照 doctor 脱敏（键名、结构与令牌形状都算）
    def test_cli_output_is_redacted(self):
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "oc-x"}}))
        models = ";".join(("bb sk-" + "m" * 24, "Bearer " + "n" * 16, "bb api_key:" + "o" * 16, "bb step-5-preview"))
        with mock.patch.dict(os.environ, {"CLI_STUB_VERSION": '{"api_key": "ordinary-value"}', "STUB_MODELS": models}):
            for argv in (["runtime", "scan"], ["runtime", "scan", "--json"], ["runtime", "probe", "oc"],
                         ["runtime", "probe", "oc", "--json"], ["doctor"], ["doctor", "--json"],
                         ["models", "pi"], ["models", "pi", "--json"]):
                with self.subTest(argv=argv):
                    code, out, err = run_config(argv, self.repo)
                    self.assertNotIn("ordinary-value", out + err)
                    for fragment in ("m" * 24, "n" * 16, "o" * 16):  # 跨列的写法也算（闸二第 4 片第 2 轮 B2）
                        self.assertNotIn(fragment, out + err)
            self.assertIn("step-5-preview", run_config(["models", "pi"], self.repo)[1])

    # 闸二第 4 片 S1：runtime remove 的两步（配置、本机文件）在同一把配置锁里，别的写入插不进中间
    def test_runtime_remove_holds_the_lock_across_both_files(self):
        import threading  # noqa: PLC0415
        config = self.base()
        config["runtimes"]["r"] = {"adapter": "pi"}
        self.write(config)
        local = self.repo / ".agent" / "dispatch.local.json"
        command = [str(self.work / "bin" / ("pi.cmd" if os.name == "nt" else "pi"))]
        local.write_text(json.dumps({"runtimes": {"r": {"command": command}}}), encoding="utf-8")
        paused, go = threading.Event(), threading.Event()
        real = kit_roles.check_local

        def check_local(repo):  # 删配置之后、动本机文件之前停一下
            if threading.current_thread().name == "remover" and not paused.is_set():
                paused.set()
                go.wait(20)
            return real(repo)

        results = {}
        with mock.patch.object(kit_roles, "check_local", check_local):
            remover = threading.Thread(name="remover", target=lambda: results.setdefault(
                "remove", run_config(["runtime", "remove", "r"], self.repo)))
            remover.start()
            self.assertTrue(paused.wait(20))
            results["add"] = run_config(["runtime", "add", "r", "--adapter", "pi", "--command", json.dumps(command)],
                                        self.repo)
            go.set()
            remover.join(30)
        self.assertEqual(results["remove"][0], 0, results["remove"])
        self.assertEqual(results["add"][0], 1, results["add"])  # 等不到配置锁就报错，不插进两步之间
        self.assertNotIn("r", self.config()["runtimes"])
        self.assertNotIn("r", json.loads(local.read_text(encoding="utf-8"))["runtimes"])

    # 闸二第 4 片 S2：doctor 也看 --help 的退出码
    def test_doctor_counts_a_failing_help(self):
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}}))
        self.assertEqual(run_config(["doctor"], self.repo)[0], 0)
        with mock.patch.dict(os.environ, {"CLI_STUB_HELP_EXIT": "1"}):
            code, out, err = run_config(["doctor"], self.repo)
            self.assertEqual(run_config(["runtime", "probe", "pi"], self.repo)[0], 1)
        self.assertEqual(code, 1, out + err)
        self.assertIn("--help 退出码 1", out)

    # 闸二第 4 片 S4：preset use 同样提示未接通
    def test_preset_use_warns_about_unconnected_bindings(self):
        self.write(self.base(presets={"oc": {"roles": {"execution": {"mode": "headless", "profile": "oc-x"}}}}))
        code, out, err = run_config(["preset", "use", "oc"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertIn("WARN", out)
        self.assertIn("没有接通", out)

    # 闸二第 4 片 S5：doctor 的文本输出在全部就绪时也列出 D10 的各项
    def test_doctor_text_lists_every_item(self):
        profiles = self.base()["profiles"]
        profiles["exec-step"]["credential_env"] = ["STEP_KEY_SET"]
        config = self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}})
        config["profiles"] = profiles
        self.write(config)
        with mock.patch.dict(os.environ, {"STEP_KEY_SET": "x"}):
            code, out, err = run_config(["doctor"], self.repo)
        self.assertEqual(code, 0, out + err)
        for needle in ("模型 bb/step-5-preview", "thinking high", "模型列表 是", "登录 是", "思考级别 是", "允许列表 不限制",
                       "凭据 STEP_KEY_SET 可用", "已接通"):
            self.assertIn(needle, out)

    # M2 补：本机文件没被忽略、或经过链接时，写也拒绝
    def test_local_file_writes_are_refused_when_unignored_or_linked(self):
        self.write(self.base())
        command = json.dumps([str(self.work / "bin" / ("pi.cmd" if os.name == "nt" else "pi"))])
        (self.repo / ".gitignore").write_text(".agent/runs/\n", encoding="utf-8")
        code, _out, err = run_config(["runtime", "add", "pi", "--adapter", "pi", "--command", command], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("没有被 .gitignore 忽略", err)
        self.assertFalse((self.repo / ".agent" / "dispatch.local.json").exists())
        (self.repo / ".gitignore").write_text(IGNORE_RULES, encoding="utf-8")
        agent, moved = self.repo / ".agent", self.work / "agent-elsewhere"
        shutil.move(str(agent), str(moved))
        try:
            if os.name == "nt":
                import _winapi  # noqa: PLC0415
                _winapi.CreateJunction(str(moved), str(agent))
            else:
                os.symlink(str(moved), str(agent), target_is_directory=True)
        except (OSError, ImportError, AttributeError):
            shutil.move(str(moved), str(agent))
            self.skipTest("建不了目录链接")
        try:
            code, _out, err = run_config(["runtime", "add", "pi", "--adapter", "pi", "--command", command], self.repo)
        finally:
            os.rmdir(str(agent)) if os.name == "nt" else os.unlink(str(agent))
            shutil.move(str(moved), str(agent))
        self.assertEqual(code, 1, err)
        self.assertFalse((self.repo / ".agent" / "dispatch.local.json").exists())


    # 闸二总复核 B1：CLI 输出的 JSON 键像令牌时同样遮掉
    def test_final_cli_json_keys_are_redacted(self):
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "oc-x"}}))
        with mock.patch.dict(os.environ, {"CLI_STUB_VERSION": '{"sk-%s": "ok"}' % ("v" * 24)}):
            for argv in (["runtime", "scan"], ["runtime", "probe", "oc", "--json"], ["doctor", "--json"]):
                with self.subTest(argv=argv):
                    code, out, err = run_config(argv, self.repo)
                    self.assertNotIn("v" * 24, out + err)

    # 闸二总复核 S3：允许列表固定的 thinking，doctor 与 role set 的提示和内核一样判断
    def test_final_pinned_thinking_is_checked_like_the_kernel(self):
        allowed = [{"provider": "bb", "model": "step-5-mini", "thinking": "high"}]
        config = self.base(allowed_executors=allowed)
        self.write(config)
        self.assertEqual(pd.allowed_executor_check(config, "bb", "step-5-mini", "low"), ("thinking", "high"))
        self.assertIsNone(pd.allowed_executor_check(config, "bb", "step-5-mini", "high"))
        self.assertEqual(pd.allowed_executor_check(config, "bb", "x", "high"), ("missing", None))
        code, out, err = run_config(["role", "set", "execution", "exec-low"], self.repo)  # exec-low：step-5-mini、low
        self.assertEqual(code, 0, err)
        self.assertIn("思考级别固定为 high", out)
        code, out, err = run_config(["doctor", "--json"], self.repo)
        self.assertEqual(code, 1, out + err)
        row = {item["role"]: item for item in json.loads(out)["roles"]}["execution"]
        self.assertFalse(row["allowed"])
        self.assertTrue(any("思考级别固定为 high" in problem for problem in row["problems"]))

    # 闸二总复核第 2 轮 S4：已有版本记录的合同按记录核验，命令与 run 的解析顺序相同（本机文件先于 PATH），
    # 记录里的 runtime 不必仍在配置里登记；模型与思考级别取自记录，不看当前绑定
    def test_final_doctor_record_checks_what_run_would_use(self):
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "exec-low"}}))
        record = {"role": "execution", "profile": "exec-step", "runtime": "pi-old", "adapter": "pi", "provider": "bb",
                  "model": "step-5-preview", "thinking": "high", "contract_json_sha256": "0" * 64,
                  "created_at": "2026-10-18T00:00:00Z", "created_by_attempt": "attempt-001", "active_preset": None,
                  "config_sha256": None}
        path = self.repo / pd.binding_record_rel("demo", 1)
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps(record), encoding="utf-8")
        code, out, err = run_config(["doctor", "--record", "demo.v1", "--json"], self.repo)
        self.assertEqual(code, 0, out + err)  # 没有本机文件：与 run 一样用 PATH 上的 pi
        row = json.loads(out)["roles"][0]
        self.assertEqual((row["record"], row["source"], row["model"], row["thinking"], row["model_listed"]),
                         (".agent/runs/demo/binding-v1.json", "path", "step-5-preview", "high", True))
        # 本机文件给 pi-old 指了另一个 pi，它的模型列表里没有 step-5-preview：当前绑定照样就绪，记录不就绪
        old = self.work / "pi_old.py"
        old.write_text('import os, runpy, sys\nos.environ["STUB_MODELS"] = "bb step-5-mini"\n'
                       'sys.argv = [os.environ["CLI_STUB_PI"]] + sys.argv[1:]\n'
                       'runpy.run_path(os.environ["CLI_STUB_PI"], run_name="__main__")\n', encoding="utf-8")
        command = [sys.executable, str(old)]
        (self.repo / ".agent" / "dispatch.local.json").write_text(
            json.dumps({"runtimes": {"pi-old": {"command": command}}}), encoding="utf-8")
        self.assertEqual(run_config(["doctor"], self.repo)[0], 0)
        code, out, err = run_config(["doctor", "--record", "demo.v1", "--json"], self.repo)
        self.assertEqual(code, 1, out + err)
        row = json.loads(out)["roles"][0]
        self.assertEqual((row["source"], row["model_listed"]), ("local", False))
        with contextlib.redirect_stderr(io.StringIO()):  # run 解析出的是同一条命令
            self.assertEqual(pd.resolve_pi_command(pd.Repo(self.repo), "pi-old", self.config()), command)
        code, out, err = run_config(["doctor", "--record", "demo.v1"], self.repo)
        self.assertEqual(code, 1, out + err)
        self.assertIn("版本记录 .agent/runs/demo/binding-v1.json", out)
        # 思考级别同样取自记录
        (self.repo / ".agent" / "dispatch.local.json").unlink()
        path.write_text(json.dumps(dict(record, thinking="turbo")), encoding="utf-8")
        code, out, err = run_config(["doctor", "--record", "demo.v1", "--json"], self.repo)
        self.assertEqual(code, 1, out + err)
        self.assertTrue(any("思考级别 turbo" in problem for problem in json.loads(out)["roles"][0]["problems"]))
        # 写法不对是用法错误；没有记录时说明第一次 prepare 才建立
        self.assertEqual(run_config(["doctor", "--record", "demo"], self.repo)[0], 2)
        code, _out, err = run_config(["doctor", "--record", "demo.v2"], self.repo)
        self.assertEqual(code, 1)
        self.assertIn("还没有版本记录", err)
        self.assertNoPrompts()

    # 闸二总复核第 3 轮 S1：命令里有相对路径时，run（在 worktree 里运行）与这里的探测可能指向不同的文件：报未就绪
    def test_final_doctor_flags_cwd_relative_commands(self):
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}}))
        (self.work / "pi_rel.py").write_text('import os, runpy, sys\nsys.argv = [os.environ["CLI_STUB_PI"]] + sys.argv[1:]\n'
                                             'runpy.run_path(os.environ["CLI_STUB_PI"], run_name="__main__")\n',
                                             encoding="utf-8")
        local = self.repo / ".agent" / "dispatch.local.json"
        local.write_text(json.dumps({"runtimes": {"pi": {"command": [sys.executable, "pi_rel.py"]}}}), encoding="utf-8")
        here = os.getcwd()
        os.chdir(str(self.work))
        self.addCleanup(os.chdir, here)
        code, out, err = run_config(["doctor", "--json"], self.repo)
        self.assertEqual(code, 1, out + err)
        row = {item["role"]: item for item in json.loads(out)["roles"]}["execution"]
        self.assertEqual(row["source"], "local")
        self.assertTrue(row["model_listed"] and row["auth_ready"])  # 探测本身在这里成功
        self.assertTrue(any("相对路径" in problem and "pi_rel.py" in problem for problem in row["problems"]), row["problems"])
        local.write_text(json.dumps({"runtimes": {"pi": {"command": [sys.executable, str(self.work / "pi_rel.py")]}}}),
                         encoding="utf-8")
        code, out, err = run_config(["doctor"], self.repo)
        self.assertEqual(code, 0, out + err)
        # 第 4 轮 S2：第一项是不带路径分隔符的程序名时按 PATH 找，当前目录下同名的目录不算
        program = os.path.basename(sys.executable)
        (self.work / program).mkdir()
        local.write_text(json.dumps({"runtimes": {"pi": {"command": [program, str(self.work / "pi_rel.py")]}}}),
                         encoding="utf-8")
        with mock.patch.dict(os.environ, {"PATH": os.path.dirname(sys.executable) + os.pathsep + os.environ["PATH"]}):
            code, out, err = run_config(["doctor"], self.repo)
        self.assertEqual(code, 0, out + err)

    # M10：旧 doctor 的共用函数照旧继承环境；config doctor 传 child_env
    def test_shared_readiness_takes_the_environment_explicitly(self):
        seen = []

        def capture(cmd, cwd=None, env=None, timeout=60):
            seen.append(env)
            return 0, "provider model\nbb step-5-preview\n", ""

        with mock.patch.object(pd, "run_capture", capture):
            facts, problems = pd.pi_model_readiness(["pi"], "bb", "step-5-preview", "high", ["high"], None)
            pd.pi_model_readiness(["pi"], "bb", "step-5-preview", "high", ["high"], {"ONLY": "1"})
        self.assertEqual(seen, [None, None, {"ONLY": "1"}, {"ONLY": "1"}])
        self.assertEqual((facts["executor_model_listed"], problems), (True, []))
        self.assertEqual(set(facts), {"executor_model_list", "executor_model_listed", "executor_auth_check"})


class OldLayout(unittest.TestCase):
    """C9：只拷了旧文件、没有 kit_roles.py 的布局里，没有 v3 键的配置命令与插件写入照常可用（D12）。"""

    def test_old_files_only(self):
        work = Path(tempfile.mkdtemp(prefix="kit-roles-old-")).resolve()
        self.addCleanup(shutil.rmtree, str(work), True)
        kit = work / "kit"
        (kit / "scripts").mkdir(parents=True)
        for name in ("pi_dispatch.py", "kit_config.py", "kit_plugins.py"):
            shutil.copy(str(ROOT / "scripts" / name), str(kit / "scripts" / name))
        shutil.copytree(str(ROOT / "scripts" / "codekit"), str(kit / "scripts" / "codekit"))
        shutil.copytree(str(ROOT / "plugins"), str(kit / "plugins"))
        repo = work / "repo"
        repo.mkdir()
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
        (repo / ".gitignore").write_text(IGNORE_RULES, encoding="utf-8")
        env = dict(os.environ, PYTHONUTF8="1", CODEKIT_SECRET_STORE="off")

        def tool(*args):
            done = subprocess.run([sys.executable, str(kit / "scripts" / "pi_dispatch.py"), "--repo", str(repo)]
                                  + list(args), stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, timeout=120)
            return done.returncode, done.stdout.decode("utf-8"), done.stderr.decode("utf-8", "replace")

        for args in (("config", "set", "kill_grace_seconds", "20"), ("config", "decisions", "off"),
                     ("config", "show"), ("config", "validate"), ("plugins", "disable", "code-change"),
                     ("plugins", "enable", "code-change")):
            code, out, err = tool(*args)
            self.assertEqual(code, 0, (args, out, err))
            self.assertNotIn("Traceback", err)
        config = json.loads((repo / ".agent" / "dispatch.config.json").read_text(encoding="utf-8"))
        config["roles"] = {"execution": {"mode": "headless", "profile": "p"}}
        config["runtimes"] = {"pi": {"adapter": "pi"}}
        config["profiles"] = {"p": {"runtime": "pi", "model": {"provider": "bb", "id": "m"}}}
        (repo / ".agent" / "dispatch.config.json").write_text(json.dumps(config), encoding="utf-8")
        code, out, err = tool("config", "validate")
        self.assertEqual(code, 1, (out, err))  # 缺模块经整份校验报出：一行 ERROR，不冒堆栈（D12）
        self.assertEqual([line for line in out.splitlines() if "kit_roles.py" in line and line.startswith("ERROR")],
                         ["ERROR 配置里有角色绑定的键，但 scripts/kit_roles.py 不在本工具旁边"])  # 三个键只报一次
        self.assertNotIn("Traceback", err)


class SwitchConfirmation(RolesRepo):
    """M7：写入改变 execution 或 contract 的生效绑定、而这一刻有在运行的 attempt 时，要 --yes（D8）。"""

    def setUp(self):
        super().setUp()
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}}))

    def attempt(self, state, claimed=False, name="t1/attempt-001"):
        run_dir = self.repo / ".agent" / "runs" / name
        run_dir.mkdir(parents=True)
        pd.set_state(run_dir, state)
        if claimed:
            (run_dir / "claim").mkdir()
        return run_dir

    def switch(self, *extra):
        return run_config(["set", "roles.execution", json.dumps({"mode": "headless", "profile": "exec-low"})]
                          + list(extra), self.repo)

    def last_confirmation(self):
        records, _ = kit_config.read_audit(pd.Repo.discover(str(self.repo)))
        return [r for r in records if r["phase"] == "intent"][-1]["confirmation"]

    def test_running_attempts_require_yes(self):
        for state, claimed in (("RUNNING", False), ("COLLECTING", False), ("PREPARED", True)):
            with self.subTest(state=state, claimed=claimed):
                run_dir = self.attempt(state, claimed)
                before = self.config_file.read_bytes()
                code, _, err = self.switch()
                self.assertEqual(code, 1, err)
                self.assertIn("t1/attempt-001", err)
                self.assertEqual(self.config_file.read_bytes(), before)
                code, _, err = self.switch("--yes")
                self.assertEqual(code, 0, err)
                self.assertEqual(self.last_confirmation(), "flag")
                shutil.rmtree(str(run_dir))
                self.write(self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}}))

    def test_finished_or_unclaimed_attempts_do_not(self):
        self.attempt("NEEDS_REVIEW", claimed=True, name="t1/attempt-001")
        self.attempt("PREPARED", claimed=False, name="t2/attempt-001")
        code, _, err = self.switch()
        self.assertEqual(code, 0, err)
        self.assertEqual(self.last_confirmation(), "none")

    def test_writes_that_keep_the_binding_need_no_confirmation(self):
        self.attempt("RUNNING")
        self.assertEqual(run_config(["set", "kill_grace_seconds", "20"], self.repo)[0], 0)
        profiles = self.base()["profiles"]
        profiles["exec-low"]["model"]["id"] = "step-5-other"  # 没有绑定的 profile
        self.assertEqual(run_config(["set", "profiles", json.dumps(profiles)], self.repo)[0], 0)

    def test_every_entry_that_changes_the_binding_is_covered(self):
        self.attempt("RUNNING")
        profiles = self.base()["profiles"]
        profiles["exec-step"]["model"]["id"] = "step-5-other"
        cases = [["set", "profiles", json.dumps(profiles)],
                 ["set", "runtimes", json.dumps({"pi": {"adapter": "opencode"}, "oc": {"adapter": "opencode"}})],
                 ["unset", "roles.execution"]]
        for argv in cases:
            with self.subTest(argv=argv[:2]):
                config = self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}})
                if argv[1] == "runtimes":  # 改成 opencode 之后，profile 不能再带 pi 才有的 thinking
                    for profile in config["profiles"].values():
                        profile.pop("options", None)
                self.write(config)
                code, _, err = run_config(argv, self.repo)
                self.assertEqual(code, 1, (argv, err))
                self.assertIn("--yes", err)

    def test_g2s2_s4_an_unreadable_runs_directory_is_not_treated_as_idle(self):
        runs = self.repo / ".agent" / "runs"
        (runs / "t1").mkdir(parents=True)
        real = Path.iterdir

        def iterdir(path):
            if path == runs:
                raise PermissionError(13, "拒绝访问（替身）", str(path))
            return real(path)

        with mock.patch.object(Path, "iterdir", iterdir):
            code, _, err = self.switch()
            self.assertEqual(code, 1, err)
            self.assertIn("无法确认有没有在运行的 attempt", err)
            code, _, err = self.switch("--yes")
            self.assertEqual(code, 0, err)
        self.assertEqual(self.last_confirmation(), "flag")

    def test_g2s2r2_s4_an_unreadable_state_is_not_treated_as_idle(self):
        run_dir = self.attempt("RUNNING")
        real = Path.read_bytes

        def read_bytes(path):
            if path == run_dir / "state.json":
                raise PermissionError(13, "拒绝访问（替身）", str(path))
            return real(path)

        with mock.patch.object(Path, "read_bytes", read_bytes), \
                mock.patch.object(pd, "attempt_in_flight", lambda _run_dir: False):  # 吞掉错误的判定也挡不住
            code, _, err = self.switch()
        self.assertEqual(code, 1, err)
        self.assertIn("无法确认有没有在运行的 attempt", err)
        self.assertIn("state.json", err)

    def test_g2s2r3_s4_one_read_decides_both_readability_and_running(self):
        """第一次读成功、之后的读都失败：判定只能用第一次读到的对象（闸二第 2 片第 3 轮 S4）。"""
        run_dir = self.attempt("RUNNING")
        state = run_dir / "state.json"
        reads = []
        real_bytes, real_json = Path.read_bytes, pd.read_json

        def counted(path):
            reads.append(path)
            if len(reads) > 1:
                raise PermissionError(13, "拒绝访问（替身）", str(path))

        def read_bytes(path):
            if path == state:
                counted(path)
            return real_bytes(path)

        def read_json(path):
            if Path(path) == state:
                counted(path)
            return real_json(path)

        with mock.patch.object(Path, "read_bytes", read_bytes), mock.patch.object(pd, "read_json", read_json):
            code, _, err = self.switch()
        self.assertEqual(code, 1, err)
        self.assertIn("有 attempt 在运行", err)
        self.assertIn("t1/attempt-001", err)

    def test_g2s2r3_s4_a_state_that_is_not_an_object_is_not_idle(self):
        run_dir = self.attempt("RUNNING")
        (run_dir / "state.json").write_text(json.dumps(["RUNNING"]), encoding="utf-8")
        code, _, err = self.switch()
        self.assertEqual(code, 1, err)
        self.assertIn("无法确认有没有在运行的 attempt", err)
        self.assertIn("不是对象", err)
        self.assertEqual(self.switch("--yes")[0], 0)
        self.assertEqual(self.last_confirmation(), "flag")

    def test_g2s2r3_s4_entries_that_cannot_be_examined_are_not_idle(self):
        """拒绝访问时 os.path.lexists 返回 False、新版 Path.is_dir 也可能返回 False：扫描在 stat 这一层探测，
        只有“不存在”才算没有。替身让 os.lstat 与 os.stat 对一个位置都报拒绝访问（闸二第 2 片第 3 轮之后）。"""
        run_dir = self.attempt("PREPARED", claimed=True)
        for target in (run_dir / "claim", run_dir / "state.json", run_dir, run_dir.parent):
            with self.subTest(target=target.name):
                blocked = os.path.normcase(str(target))
                real_lstat, real_stat = os.lstat, os.stat

                def guard(real):
                    def call(path, *args, **kwargs):
                        if os.path.normcase(os.fspath(path)) == blocked:
                            raise PermissionError(13, "拒绝访问（替身）", os.fspath(path))
                        return real(path, *args, **kwargs)
                    return call

                with mock.patch.object(os, "lstat", guard(real_lstat)), mock.patch.object(os, "stat", guard(real_stat)):
                    code, _, err = self.switch()
                self.assertEqual(code, 1, err)
                self.assertIn("无法确认有没有在运行的 attempt", err)
                self.assertIn(target.name, err)
        self.assertEqual(run_config(["validate"], self.repo)[0], 0)  # 都没写进去

    def test_rollback_to_a_config_without_bindings(self):
        self.config_file.unlink()
        run_config(["set", "kill_grace_seconds", "20"], self.repo)  # 第 1 条：没有 v3 键
        config = json.loads(self.config_file.read_text(encoding="utf-8"))
        config.update(self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}}))
        self.assertEqual(run_config(["set", "runtimes", json.dumps(config["runtimes"])], self.repo)[0], 0)
        self.assertEqual(run_config(["set", "profiles", json.dumps(config["profiles"])], self.repo)[0], 0)
        self.assertEqual(run_config(["set", "roles", json.dumps(config["roles"])], self.repo)[0], 0)
        self.attempt("RUNNING")
        code, _, err = run_config(["rollback", "1"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertEqual(run_config(["rollback", "1", "--yes"], self.repo)[0], 0)


#: 子进程驱动（M7b）：在追加 intent 时（确认判定之后、替换之前）报告并等放行文件。
DRIVER = '''
import os, sys, time
sys.path.insert(0, sys.argv[1])
import kit_config
kit_config.LOCK_WAIT_SECONDS = 20.0
barrier = sys.argv[2]
original = kit_config._append_audit
def append(repo, record):
    if record.get("phase") == "intent":
        open(barrier + ".holding", "w").close()
        deadline = time.time() + 30
        while not os.path.exists(barrier + ".go") and time.time() < deadline:
            time.sleep(0.05)
    return original(repo, record)
kit_config._append_audit = append
sys.exit(kit_config.main(sys.argv[3:]))
'''


class SwitchCheckTime(RolesRepo):
    """M7b：判定在检查的那一刻；检查之后、替换之前才领取的 attempt 不纳入这次提醒（D8）。"""

    def test_attempt_claimed_after_the_check_is_not_part_of_this_reminder(self):
        self.write(self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}}))
        driver = self.work / "driver.py"
        driver.write_text(DRIVER, encoding="utf-8")
        barrier = self.work / "barrier"
        child = subprocess.Popen([sys.executable, str(driver), str(ROOT / "scripts"), str(barrier), "--repo",
                                  str(self.repo), "set", "roles.execution",
                                  json.dumps({"mode": "headless", "profile": "exec-low"})],
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            deadline = time.time() + 30
            while not (self.work / "barrier.holding").exists() and time.time() < deadline:
                time.sleep(0.05)
            self.assertTrue((self.work / "barrier.holding").exists())
            run_dir = self.repo / ".agent" / "runs" / "t1" / "attempt-001"
            run_dir.mkdir(parents=True)
            pd.set_state(run_dir, "RUNNING")  # 检查之后才领取
            (self.work / "barrier.go").write_text("go", encoding="utf-8")
        finally:
            _out, err = child.communicate(timeout=60)
        self.assertEqual(child.returncode, 0, err.decode("utf-8", "replace"))
        records, _ = kit_config.read_audit(pd.Repo.discover(str(self.repo)))
        self.assertEqual([r for r in records if r["phase"] == "intent"][-1]["confirmation"], "none")


def _preview_commands():
    """解析器里带 --dry-run 的写命令（子命令路径）：桌面端 D6、D13 的预览入口。"""
    found = []

    def walk(parser, path):
        for action in parser._actions:
            if isinstance(action, argparse._SubParsersAction):
                for name, child in action.choices.items():
                    walk(child, path + (name,))
            elif "--dry-run" in action.option_strings:
                found.append(path)
    walk(kit_config.build_parser(), ())
    return sorted(found)


class PreviewAndExpectedState(RolesRepo):
    """桌面端 D2（第 114 轮）：写命令的 --dry-run --json 与 --expect-state（D6、D13；U6b、U7、U8）。"""

    #: 每条带 --dry-run 的写命令在这个夹具里的一条合法参数；新加了 --dry-run 的命令要在这里补一条。
    #: {last} 换成历史里最后一条已发布的配置写入的编号
    ARGV = {("role", "set"): ["role", "set", "execution", "exec-low"],
            ("preset", "save"): ["preset", "save", "p1"],
            ("preset", "use"): ["preset", "use", "fast"],
            ("preset", "remove"): ["preset", "remove", "fast"],
            ("profile", "add"): ["profile", "add", "new-p", "--runtime", "pi", "--model", "bb/step-5-x"],
            ("profile", "edit"): ["profile", "edit", "exec-step", "--thinking", "low"],
            ("profile", "remove"): ["profile", "remove", "oc-x"],
            ("runtime", "add"): ["runtime", "add", "pi2", "--adapter", "pi", "--command", '["C:/tools/pi.exe"]'],
            ("runtime", "remove"): ["runtime", "remove", "spare"],
            ("rollback",): ["rollback", "{last}"],
            ("hub", "set"): ["hub", "set", "exec", "exec-low"],
            ("hub", "unset"): ["hub", "unset", "exec"],
            # r3 第 231 轮：站主回信；回的是 build_reply 夹具里 QUESTION 那封，正文是“选 A”的 base64
            ("hub", "reply"): ["hub", "reply", "--task", "T001", "--reply-to", "20261126T010001000000Z-planner-opus-a00001", "--body-b64", "6YCJIEE="],
            # r3 第 234 轮：站主停止主任务（正文是“停一下”的 base64）、追加 attempt 预算（build_budget 夹具里 T001 的合同 t001-doc.v3，理由是
            # “内核用掉了一次”的 base64）
            ("hub", "stop"): ["hub", "stop", "--task", "T002", "--body-b64", "5YGc5LiA5LiL"],
            ("hub", "budget"): ["hub", "budget", "--task", "T001", "--attempts", "5", "--reason-b64", "5YaF5qC455So5o6J5LqG5LiA5qyh"],
            # r3 第 239 轮：站主重新核验 attempt（build_recheck 夹具里 T001 的 attempt-003）、手动触发站主回归（要一个提交当末端）
            ("hub", "recheck"): ["hub", "recheck", "--task", "T001", "--attempt", "attempt-003"],
            ("hub", "sweep"): ["hub", "sweep"]}

    def setUp(self):
        super().setUp()
        config = self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}},
                           presets={"fast": {"roles": {"execution": {"mode": "headless", "profile": "exec-low"}}}})
        config["runtimes"]["spare"] = {"adapter": "opencode"}
        self.write(config)
        self.repo_obj = pd.Repo.discover(str(self.repo))

    def last_published(self):
        code, out, err = run_config(["history", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        return max(entry["number"] for entry in json.loads(out)["entries"]
                   if entry["resource"] == "config" and entry["state"] == "published")

    def local_file(self):
        return self.repo / ".agent" / "dispatch.local.json"

    def preview(self, argv):
        code, out, err = run_config(argv + ["--dry-run", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        return json.loads(out)

    def agent_files(self):
        root = self.repo / ".agent"
        return {str(path.relative_to(root)): path.read_bytes() if path.is_file() else None
                for path in sorted(root.rglob("*"))}

    def audit_bytes(self):
        path = kit_config.audit_path(self.repo_obj)
        return path.read_bytes() if path.exists() else None

    def test_every_preview_writes_nothing_and_prints_one_json(self):
        """凡是接受 --dry-run 的写命令：.agent/ 前后逐字节一致（配置、本机文件、内容寻址的快照、审计、锁目录），
        stdout 恰好是一份 JSON（themistally-15：redirect_stdout 收不住子进程直接写 fd 1 的输出，这条用例兜住）。"""
        self.assertEqual(_preview_commands(), sorted(self.ARGV))
        self.assertEqual(run_config(["set", "kill_grace_seconds", "20"], self.repo)[0], 0)  # 先有历史与审计
        self.local_file().write_text('{"runtimes": {"spare": {"command": ["C:/tools/oc.exe"]}}}\n', encoding="utf-8")
        last = str(self.last_published())
        # U15：再留下一条没有终结记录的 intent 和一次没记的外部改动，预览也不能提前补判或记录它们
        with mock.patch("os.replace", side_effect=OSError("disk full")):
            self.assertEqual(run_config(["set", "kill_grace_seconds", "25"], self.repo)[0], 1)
        config = json.loads(self.config_file.read_text(encoding="utf-8"))
        config["kill_grace_seconds"] = 30
        self.write(config)
        # hub reply 回的信要在站主收件箱里（r3 第 231 轮）；hub budget 的 T001 要有合同（第 234 轮）；hub recheck 要有可核验的 attempt、
        # hub sweep 要有末端（第 239 轮；build_recheck 先摆 build_budget 的那一份）
        build_recheck(self.repo)
        commit_base(self.repo)
        for path, argv in sorted(self.ARGV.items()):
            with self.subTest(command=path):
                before = self.agent_files()
                code, out, err = run_config([last if part == "{last}" else part for part in argv]
                                            + ["--dry-run", "--json"], self.repo)
                self.assertEqual(code, 0, err)
                self.assertTrue(json.loads(out)["dry_run"])
                self.assertEqual(self.agent_files(), before)

    def test_the_preview_reports_the_change_the_bindings_and_the_state(self):
        payload = self.preview(["role", "set", "execution", "exec-low"])
        config_bytes = self.config_file.read_bytes()
        # 交给服务、迁移计划第 ③ 步还要与 TS 逐字一致的形状：键集合钉死
        self.assertEqual(sorted(payload), ["action", "binding_changes", "changed", "dry_run", "hub_changes", "needs_yes",
                                           "notes", "resources", "running_attempts", "running_turns", "state",
                                           "unreadable", "warnings"])
        self.assertEqual(payload["running_turns"], [])  # 角色的写入不动七端岗位，也就不查回合（r3 第 163 轮）
        self.assertEqual(payload["hub_changes"], [])  # 角色的写入不动七端岗位（r3 第 162 轮）
        self.assertEqual(payload["notes"], [])  # notes 只有 plugins 用（权限差异）
        self.assertEqual(payload["action"], "role.set")
        self.assertTrue(payload["changed"])
        self.assertEqual(payload["resources"], [{"resource": "config", "changed": True,
                                                 "changed_keys": ["roles.execution.profile"]}])
        self.assertEqual(payload["binding_changes"], [{
            "role": "execution",
            "before": {"mode": "headless", "profile": "exec-step", "runtime": "pi", "adapter": "pi", "provider": "bb",
                       "model": "step-5-preview", "thinking": "high"},
            "after": {"mode": "headless", "profile": "exec-low", "runtime": "pi", "adapter": "pi", "provider": "bb",
                      "model": "step-5-mini", "thinking": "low"}}])
        self.assertEqual((payload["running_attempts"], payload["unreadable"], payload["needs_yes"]), ([], [], False))
        self.assertEqual(payload["state"], "v1;config=%s" % hashlib.sha256(config_bytes).hexdigest())
        # 没有变化的写入：changed 为假，令牌照给
        same = self.preview(["role", "set", "execution", "exec-step"])
        self.assertEqual((same["changed"], same["resources"][0]["changed_keys"], same["binding_changes"]),
                         (False, [], []))
        # handler 的 WARN 行进预览，其余文字不进
        oc = self.preview(["role", "set", "execution", "oc-x"])
        self.assertEqual(len(oc["warnings"]), 1)
        self.assertIn("没有接通 execution", oc["warnings"][0])

    def test_a_running_attempt_shows_in_the_preview_and_still_needs_yes(self):
        """U8：预览只是提示；执行时内核照样扫描，不带 --yes 的切换被拒绝，带上才写。"""
        run_dir = self.repo / ".agent" / "runs" / "t1" / "attempt-001"
        run_dir.mkdir(parents=True)
        pd.set_state(run_dir, "RUNNING")
        payload = self.preview(["role", "set", "execution", "exec-low"])
        self.assertEqual((payload["running_attempts"], payload["needs_yes"]), (["t1/attempt-001"], True))
        before = self.config_file.read_bytes()
        code, _out, err = run_config(["role", "set", "execution", "exec-low", "--expect-state", payload["state"]],
                                     self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("--yes", err)
        self.assertEqual(self.config_file.read_bytes(), before)
        code, _out, err = run_config(["role", "set", "execution", "exec-low", "--expect-state", payload["state"],
                                      "--yes"], self.repo)
        self.assertEqual(code, 0, err)
        records, _ = kit_config.read_audit(self.repo_obj)
        self.assertEqual([r for r in records if r["phase"] == "intent"][-1]["confirmation"], "flag")

    def test_an_attempt_that_cannot_be_read_also_needs_yes(self):
        """列不出来不当作“没有在运行的”（D8）：预览的 unreadable 非空、needs_yes 为真，执行时不带 --yes 照样被拒
        （themistally-15：needs_yes 只看 running 的变异存活过；界面靠它决定问不问用户）。"""
        run_dir = self.repo / ".agent" / "runs" / "t1" / "attempt-001"
        run_dir.mkdir(parents=True)
        (run_dir / "state.json").write_text(json.dumps(["RUNNING"]), encoding="utf-8")
        payload = self.preview(["role", "set", "execution", "exec-low"])
        self.assertEqual(payload["running_attempts"], [])
        self.assertEqual(len(payload["unreadable"]), 1)
        self.assertIn("不是对象", payload["unreadable"][0])
        self.assertTrue(payload["needs_yes"])
        before = self.config_file.read_bytes()
        code, _out, err = run_config(["role", "set", "execution", "exec-low", "--expect-state", payload["state"]],
                                     self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("无法确认有没有在运行的 attempt", err)
        self.assertEqual(self.config_file.read_bytes(), before)

    def test_a_role_that_had_no_binding_shows_null_before(self):
        """binding_changes 的形状要交给服务、第 ③ 步还要与 TS 逐字一致：原来没有绑定的角色，before 是 null，不是空对象
        （themistally-15）。没有绑定的只有没写的 execution（由合同决定，其余角色缺省是 manual）；role set 只能设、
        不能撤，after 为 null 的情形不经预览命令出现。"""
        self.write(self.base())
        payload = self.preview(["role", "set", "execution", "exec-step"])
        self.assertEqual(payload["binding_changes"], [{
            "role": "execution", "before": None,
            "after": {"mode": "headless", "profile": "exec-step", "runtime": "pi", "adapter": "pi", "provider": "bb",
                      "model": "step-5-preview", "thinking": "high"}}])

    def test_a_rollback_to_a_config_without_bindings_shows_null_after(self):
        """回滚到一份没有 v3 键的旧配置：旧配置有 v3 键、新配置没有，照样比较，执行端的 after 是 null（themistally-15）。"""
        self.config_file.unlink()
        self.assertEqual(run_config(["set", "kill_grace_seconds", "20"], self.repo)[0], 0)
        plain = self.last_published()
        bound = self.base(roles={"execution": {"mode": "headless", "profile": "exec-step"}})
        for key in ("runtimes", "profiles", "roles"):
            self.assertEqual(run_config(["set", key, json.dumps(bound[key])], self.repo)[0], 0)
        payload = self.preview(["rollback", str(plain)])
        self.assertEqual(payload["action"], "config.rollback")
        self.assertEqual(payload["binding_changes"], [{
            "role": "execution",
            "before": {"mode": "headless", "profile": "exec-step", "runtime": "pi", "adapter": "pi", "provider": "bb",
                       "model": "step-5-preview", "thinking": "high"},
            "after": None}])
        self.assertEqual(payload["resources"][0]["changed_keys"],
                         sorted(payload["resources"][0]["changed_keys"]))  # key_diff 按键排序
        self.assertIn("roles.execution.profile", payload["resources"][0]["changed_keys"])
        code, _out, err = run_config(["rollback", str(plain), "--expect-state", payload["state"]], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(json.loads(self.config_file.read_text(encoding="utf-8")), {"kill_grace_seconds": 20})

    def test_preset_use_previews_the_bindings_it_switches(self):
        payload = self.preview(["preset", "use", "fast"])
        self.assertEqual([(c["role"], c["before"]["profile"], c["after"]["profile"]) for c in payload["binding_changes"]],
                         [("execution", "exec-step", "exec-low")])
        self.assertEqual(payload["resources"][0]["changed_keys"], ["active_preset", "roles.execution.profile"])

    def test_a_two_resource_command_covers_the_local_file(self):
        """U6c：runtime add --command 预览之后只有本机文件被改了，同样退出 4，两个资源都不变。"""
        self.local_file().write_text('{"runtimes": {}}\n', encoding="utf-8")
        argv = ["runtime", "add", "pi2", "--adapter", "pi", "--command", '["C:/tools/pi.exe"]']
        payload = self.preview(argv)
        local = self.local_file().read_bytes()
        self.assertEqual(payload["state"], "v1;config=%s;local=%s" % (
            hashlib.sha256(self.config_file.read_bytes()).hexdigest(), hashlib.sha256(local).hexdigest()))
        self.assertEqual([(r["resource"], r["changed"]) for r in payload["resources"]], [("config", True), ("local", True)])
        self.assertNotIn("changed_keys", payload["resources"][1])  # 本机文件只记哈希（与 history 一致）
        self.local_file().write_text('{"runtimes": {"other": {"command": ["C:/x.exe"]}}}\n', encoding="utf-8")
        before, local, audit = self.config_file.read_bytes(), self.local_file().read_bytes(), self.audit_bytes()
        code, _out, err = run_config(argv + ["--expect-state", payload["state"]], self.repo)
        self.assertEqual(code, 4, err)
        self.assertIn(".agent/dispatch.local.json 在预览之后被改过", err)
        self.assertEqual((self.config_file.read_bytes(), self.local_file().read_bytes(), self.audit_bytes()),
                         (before, local, audit))

    def test_runtime_add_without_a_command_covers_only_the_config(self):
        argv = ["runtime", "add", "oc2", "--adapter", "opencode"]
        payload = self.preview(argv)
        self.assertEqual(payload["state"], "v1;config=%s" % hashlib.sha256(self.config_file.read_bytes()).hexdigest())
        self.local_file().write_text('{"runtimes": {}}\n', encoding="utf-8")  # 不写本机文件的命令不管它
        code, _out, err = run_config(argv + ["--expect-state", payload["state"]], self.repo)
        self.assertEqual(code, 0, err)

    def test_runtime_remove_covers_the_local_file_even_when_it_is_absent(self):
        payload = self.preview(["runtime", "remove", "spare"])
        self.assertTrue(payload["state"].endswith(";local=absent"), payload["state"])
        self.local_file().write_text('{"runtimes": {}}\n', encoding="utf-8")
        code, _out, err = run_config(["runtime", "remove", "spare", "--expect-state", payload["state"]], self.repo)
        self.assertEqual(code, 4, err)
        code, _out, err = run_config(["runtime", "remove", "spare", "--expect-state",
                                      self.preview(["runtime", "remove", "spare"])["state"]], self.repo)
        self.assertEqual(code, 0, err)
        self.assertNotIn("spare", json.loads(self.config_file.read_text(encoding="utf-8"))["runtimes"])

    def test_writing_a_resource_that_was_not_declared_is_an_internal_error(self):
        """令牌只覆盖声明了的资源：写没有声明的就绕过了比对。"""
        token = kit_config._WRITE_MODE.set(kit_config.WriteMode(True, None))
        self.addCleanup(kit_config._WRITE_MODE.reset, token)
        with kit_config.config_transactions(self.repo_obj, "runtime.add", "x", resources=("config",)) as transaction:
            transaction("config")
            with self.assertRaisesRegex(kit_config.ConfigError, "没有声明的资源 local"):
                transaction("local")

    def test_a_matching_state_writes_and_the_audit_records_user_ui(self):
        """U7：界面经服务执行，审计的 actor 是 user-ui。"""
        payload = self.preview(["role", "set", "execution", "exec-low"])
        with mock.patch.dict(os.environ, {"CODEKIT_ACTOR": "user-ui"}):
            code, out, err = run_config(["role", "set", "execution", "exec-low", "--expect-state", payload["state"]],
                                        self.repo)
        self.assertEqual(code, 0, err)
        self.assertIn("已设置 roles.execution", out)
        self.assertNotIn("WARN", err)
        self.assertEqual(json.loads(self.config_file.read_text(encoding="utf-8"))["roles"]["execution"]["profile"],
                         "exec-low")
        records, _ = kit_config.read_audit(self.repo_obj)
        self.assertEqual([r for r in records if r["phase"] == "intent"][-1]["actor"], "user-ui")

    def test_a_state_that_changed_after_the_preview_exits_4_and_writes_nothing(self):
        """U6b：预览之后另一个进程用 CLI 改了配置：锁内比对不一致，退出 4，配置与审计都不变。"""
        payload = self.preview(["role", "set", "execution", "exec-low"])
        self.assertEqual(run_config(["set", "kill_grace_seconds", "20"], self.repo)[0], 0)
        before, audit = self.config_file.read_bytes(), self.audit_bytes()
        code, _out, err = run_config(["role", "set", "execution", "exec-low", "--expect-state", payload["state"]],
                                     self.repo)
        self.assertEqual(code, 4, err)
        self.assertIn(".agent/dispatch.config.json 在预览之后被改过", err)
        self.assertEqual((self.config_file.read_bytes(), self.audit_bytes()), (before, audit))

    def test_a_missing_file_is_absent_not_the_hash_of_nothing(self):
        self.config_file.unlink()
        payload = self.preview(["role", "set", "contract", "manual"])
        self.assertEqual(payload["state"], "v1;config=absent")
        self.assertEqual(payload["resources"], [{"resource": "config", "changed": True,
                                                 "changed_keys": ["roles.contract.mode"]}])
        self.config_file.write_bytes(b"")  # 空文件不是“没有文件”
        code, _out, err = run_config(["role", "set", "contract", "manual", "--expect-state", payload["state"]],
                                     self.repo)
        self.assertEqual(code, 4, err)
        self.assertEqual(self.config_file.read_bytes(), b"")
        self.config_file.unlink()
        code, _out, err = run_config(["role", "set", "contract", "manual", "--expect-state", payload["state"]],
                                     self.repo)
        self.assertEqual(code, 0, err)

    def test_malformed_and_foreign_states_are_refused(self):
        sha = hashlib.sha256(self.config_file.read_bytes()).hexdigest()
        before, audit = self.config_file.read_bytes(), self.audit_bytes()
        cases = [("v2;config=%s" % sha, 2, "格式不对"), ("v1;config=%s" % sha[:63], 2, "格式不对"),
                 ("v1", 2, "格式不对"), ("v1;config=%s;config=%s" % (sha, sha), 2, "格式不对"),
                 ("v1;local=absent;config=%s" % sha, 2, "格式不对"),  # 资源没按名字排序
                 ("v1;config=%s;local=absent" % sha, 4, "令牌是预览写 .agent/dispatch.config.json、.agent/dispatch.local.json")]
        for token, expected, needle in cases:
            with self.subTest(token=token):
                code, _out, err = run_config(["role", "set", "execution", "exec-low", "--expect-state", token],
                                             self.repo)
                self.assertEqual(code, expected, err)
                self.assertIn(needle, err)
                self.assertEqual((self.config_file.read_bytes(), self.audit_bytes()), (before, audit))

    def test_usage_errors(self):
        for extra, needle in ((["--dry-run"], "加 --json"), (["--dry-run", "--json", "--expect-state", "v1"], "不能一起用"),
                              (["--json"], "--json 只与 --dry-run 一起用")):  # 以前单给 --json 会被悄悄忽略
            with self.subTest(extra=extra):
                code, out, err = run_config(["role", "set", "execution", "exec-low"] + extra, self.repo)
                self.assertEqual((code, out), (2, ""), err)
                self.assertIn(needle, err)

    def test_the_write_mode_does_not_outlive_the_command(self):
        """同一进程里接着跑的写入不能还是预览（themistally-15）：成功与出错两条路都复位。"""
        self.preview(["role", "set", "execution", "exec-low"])
        code, _out, err = run_config(["role", "set", "execution", "exec-nope", "--dry-run", "--json"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIsNone(kit_config._WRITE_MODE.get())
        self.assertEqual(run_config(["role", "set", "execution", "exec-low"], self.repo)[0], 0)
        self.assertEqual(json.loads(self.config_file.read_text(encoding="utf-8"))["roles"]["execution"]["profile"],
                         "exec-low")

    def test_a_second_transaction_in_one_command_is_an_internal_error(self):
        """一条命令只比对一次令牌：第二次进事务会拿自己刚写的状态去比，误报对不上（themistally-15）。"""
        token = kit_config._WRITE_MODE.set(kit_config.WriteMode(True, None))
        self.addCleanup(kit_config._WRITE_MODE.reset, token)
        with kit_config.config_transaction(self.repo_obj, "role.set", "execution"):
            pass
        with self.assertRaisesRegex(kit_config.ConfigError, "只能进一次写入事务"):
            with kit_config.config_transaction(self.repo_obj, "role.set", "execution"):
                pass


# r3 第 154 轮：七端各岗位的绑定（docs/themis-tally-3.0-模型配置.md 第 3 节）
HUB_RUNTIMES = {"pi": {"adapter": "pi"}, "qz": {"adapter": "quizs"}, "cc": {"adapter": "claude-code"}}
HUB_PROFILES = {
    "pi-glm": {"runtime": "pi", "model": {"provider": "zhipu", "id": "glm-5.3"}},
    "pi-flash": {"runtime": "pi", "model": {"provider": "dsf", "id": "deepseek-flash"}, "options": {"thinking": "high"}},
    "qz-flash": {"runtime": "qz", "model": {"provider": "deepseek", "id": "deepseek-flash"}, "options": {"thinking": "low"}},
    "qz-step": {"runtime": "qz", "model": {"provider": "stepfun", "id": "step-5"}},
    "cc-opus": {"runtime": "cc", "model": {"provider": "anthropic", "id": "claude-opus-5-5"}, "options": {"thinking": "max"}},
}


class HubRoles(RolesRepo):
    def hub(self, **hub_roles):
        return {"runtimes": json.loads(json.dumps(HUB_RUNTIMES)), "profiles": json.loads(json.dumps(HUB_PROFILES)),
                "hub_roles": hub_roles}

    def cfg(self):
        return json.loads(self.config_file.read_bytes().decode("utf-8"))

    def preview(self, argv):
        code, out, err = run_config(argv + ["--dry-run", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        return json.loads(out)

    def test_shapes_posts_and_allowed_adapters(self):
        self.assertEqual(self.errors(self.hub(coordinator={"profile": "qz-flash", "fallback": "pi-flash"},
                                              planner={"profile": "cc-opus"}, gate={"profile": "pi-glm"})), [])
        # r3 第 200 轮：门禁端也能绑 quizs（工作区模式），替补照协调人的规矩
        self.assertEqual(self.errors(self.hub(gate={"profile": "qz-flash", "fallback": "pi-glm"})), [])
        # 第 216 轮（执行端迁 Quizs 阶段 F1）：执行端也能绑 quizs（hub 写的合同改成按角色写）
        self.assertEqual(self.errors(self.hub(exec={"profile": "qz-step"})), [])
        cases = [
            ({"reviewer": {"profile": "pi-glm"}}, "未知岗位：reviewer"),
            ({"gate": "pi-glm"}, "hub_roles.gate 必须是对象"),
            ({"gate": {"profile": "pi-glm", "tools": ["bash"]}}, "hub_roles.gate 有未知键：tools"),
            ({"gate": {"profile": "nope"}}, "hub_roles.gate.profile 'nope' 没有登记"),
            ({"gate": {}}, "hub_roles.gate.profile （值不显示） 没有登记"),
            ({"exec": {"profile": "cc-opus"}}, "适配器 claude-code 不能用在 exec 岗位"),
            ({"planner": {"profile": "pi-glm"}}, "适配器 pi 不能用在 planner 岗位"),
            ({"coordinator": {"profile": "cc-opus"}}, "适配器 claude-code 不能用在 coordinator 岗位"),
            ({"coordinator": {"profile": "pi-flash", "fallback": "pi-glm"}}, "fallback 只用于 quizs 上的岗位"),
            ({"coordinator": {"profile": "qz-flash", "fallback": "qz-step"}}, "替补自己不能是 quizs"),
            ({"coordinator": {"profile": "qz-flash", "fallback": "nope"}}, "hub_roles.coordinator.fallback 'nope' 没有登记"),
        ]
        for hub_roles, needle in cases:
            errors = self.errors(self.hub(**hub_roles))
            self.assertTrue(any(needle in error for error in errors), (hub_roles, errors))
        self.assertTrue(any("hub_roles 必须是对象" in error for error in self.errors(
            {"runtimes": HUB_RUNTIMES, "profiles": HUB_PROFILES, "hub_roles": ["gate"]})))

    def test_claude_profiles_take_claude_effort_levels(self):
        config = self.hub()
        self.assertEqual(self.errors(config), [])
        config["profiles"]["cc-opus"]["options"] = {"thinking": "off"}  # pi 有 off，claude 的 --effort 没有
        self.assertTrue(any("profiles.cc-opus.options.thinking" in error for error in self.errors(config)))
        config["profiles"]["cc-opus"]["options"] = {"thinking": "xhigh"}
        config["profiles"]["pi-glm"]["options"] = {"thinking": "off"}
        self.assertEqual(self.errors(config), [])

    def test_show_lists_six_posts_with_kernel_defaults(self):
        self.write({})
        code, out, err = run_config(["hub", "show", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        posts = json.loads(out)["posts"]
        self.assertEqual([row["post"] for row in posts], list(kit_roles.HUB_POSTS))
        for row in posts:
            self.assertEqual(row["source"], "default")
            self.assertIsNone(row["profile"])
            self.assertEqual(row["allowed_adapters"], list(kit_roles.HUB_POST_ADAPTERS[row["post"]]))
            for field in ("adapter", "provider", "model", "thinking", "fallback"):
                self.assertEqual(row[field], kit_roles.HUB_DEFAULTS[row["post"]][field], (row["post"], field))
        code, out, _err = run_config(["hub", "show"], self.repo)
        self.assertEqual(code, 0)
        self.assertEqual(len(out.splitlines()), 6)
        self.assertIn("（内核缺省）", out)

    def rows(self):
        code, out, err = run_config(["hub", "show", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        return {row["post"]: row for row in json.loads(out)["posts"]}

    def test_show_gives_each_post_its_turn_limits_and_quizs_budgets(self):
        # 模型配置 §6 第二条（r3 第 168 轮）：每个岗位一回合拿到的时限与工具面；绑在 quizs 上的另有每回合的预算，
        # 读整棵仓库的合同端、审核端用大的一份。执行端的时限与工具由合同与调度器定
        self.write(self.hub(contract={"profile": "qz-step"}))
        rows = self.rows()
        self.assertEqual(rows["coordinator"]["turn"], {"timeout_seconds": 600, "tools": ["read", "grep", "find", "ls"],
                                                       "budgets": kit_roles.QUIZS_TURN_BUDGETS})  # 缺省就在 quizs 上
        self.assertEqual(rows["contract"]["turn"]["budgets"], dict(kit_roles.QUIZS_TURN_BUDGETS, max_requests=128, max_tool_calls=128))
        self.assertEqual(rows["planner"]["turn"], {"timeout_seconds": 2400, "tools": ["Read", "Grep", "Glob", "Bash(npm view:*)"],
                                                   "budgets": None})
        self.assertEqual(rows["gate"]["turn"]["tools"], ["read", "grep", "find", "ls", "edit", "write", "bash"])
        self.assertIsNone(rows["audit"]["turn"]["budgets"])  # 缺省在 pi 上
        self.assertIsNone(rows["exec"]["turn"])
        self.write(self.hub(coordinator={"profile": "pi-flash"}))
        self.assertIsNone(self.rows()["coordinator"]["turn"]["budgets"])  # 绑到 pi 上就没有 quizs 的预算
        self.assertIsNone(self.rows()["gate"]["turn"]["budgets"])  # 门禁端缺省在 pi 上
        # r3 第 200 轮：门禁端绑到 quizs 上走工作区模式，预算是 hub 传给 Quizs 的那一份（请求 160、工具调用 128）
        self.write(self.hub(gate={"profile": "qz-flash", "fallback": "pi-glm"}))
        self.assertEqual(self.rows()["gate"]["turn"]["budgets"], dict(kit_roles.QUIZS_TURN_BUDGETS, max_requests=160, max_tool_calls=128))

    def finished_turn(self, agent, name, record):
        where = self.repo / ".agent" / "mailbox" / "turns" / agent / name
        where.mkdir(parents=True)
        (where / "result.json").write_text(record if isinstance(record, str) else json.dumps(record), encoding="utf-8")

    def test_show_gives_each_post_its_last_finished_turn(self):
        # r3 第 168 轮：最近一个跑完的回合实际拿到了什么，档位照要求、映射、生效三值；还在跑的（没有 result.json）跳过，
        # 读不出或不是对象的整项是 None；claude 的载体照配置中心的叫法写成 claude-code；执行端不看
        self.write(self.hub())
        self.assertEqual({post: row["last_turn"] for post, row in self.rows().items()}, dict.fromkeys(kit_roles.HUB_POSTS))
        self.finished_turn("womovie-c8", "20261115T000000000000Z-0001", {"finished_at": "2026-11-15T00:00:09Z", "adapter": "pi"})
        self.finished_turn("womovie-c8", "20261115T000100000000Z-0002", {
            "finished_at": "2026-11-15T00:01:09Z", "adapter": "quizs", "models": ["deepseek-flash"], "binding_profile": "qz-flash",
            "effort_requested": "high", "effort_mapped": "high", "effort_effective": None, "quizs_fallback": None})
        self.turn("womovie-c8", "20261115T000200000000Z-0003")  # 还在跑
        self.finished_turn("planner-opus", "20261115T000000000000Z-0004", {
            "finished_at": "2026-11-15T00:07:30Z", "adapter": "claude", "models": ["claude-opus-5-5"], "effort_requested": "max",
            "effort_effective": "max"})
        self.finished_turn("gate-sonnet", "20261115T000000000000Z-0005", {"finished_at": "2026-11-15T00:00:01Z", "adapter": "pi"})
        self.finished_turn("gate-sonnet", "20261115T000100000000Z-0006", "{")
        self.finished_turn("audit-sonnet", "20261115T000000000000Z-0007", "[]")
        self.finished_turn("exec-step", "20261115T000000000000Z-0008", {"adapter": "pi"})
        rows = self.rows()
        self.assertEqual(rows["coordinator"]["last_turn"], {
            "at": "2026-11-15T00:01:09Z", "adapter": "quizs", "models": ["deepseek-flash"], "profile": "qz-flash",
            "thinking": {"requested": "high", "mapped": "high", "effective": None}, "fallback": None})
        self.assertEqual(rows["planner"]["last_turn"], {
            "at": "2026-11-15T00:07:30Z", "adapter": "claude-code", "models": ["claude-opus-5-5"], "profile": None,
            "thinking": {"requested": "max", "mapped": None, "effective": "max"}, "fallback": None})
        self.assertEqual([rows[post]["last_turn"] for post in ("contract", "gate", "audit", "exec")], [None] * 4)

    def test_set_and_unset_one_post_leave_the_rest_alone(self):
        self.write(dict(self.hub(), roles={"contract": {"mode": "manual"}}))
        del_key = self.cfg()
        del del_key["hub_roles"]
        self.write(del_key)
        code, out, err = run_config(["hub", "set", "coordinator", "qz-flash", "--fallback", "pi-flash"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertIn("已设置 hub_roles.coordinator", out)
        self.assertEqual(self.cfg()["hub_roles"], {"coordinator": {"profile": "qz-flash", "fallback": "pi-flash"}})
        self.assertEqual(self.cfg()["roles"], {"contract": {"mode": "manual"}})  # 四个角色那一段不动
        self.assertEqual(run_config(["hub", "set", "gate", "pi-glm"], self.repo)[0], 0)
        rows = {row["post"]: row for row in json.loads(run_config(["hub", "show", "--json"], self.repo)[1])["posts"]}
        self.assertEqual((rows["coordinator"]["source"], rows["coordinator"]["adapter"], rows["coordinator"]["provider"],
                          rows["coordinator"]["model"], rows["coordinator"]["thinking"]),
                         ("config", "quizs", "deepseek", "deepseek-flash", "low"))
        self.assertEqual((rows["coordinator"]["fallback"]["adapter"], rows["coordinator"]["fallback"]["provider"]), ("pi", "dsf"))
        self.assertEqual((rows["gate"]["source"], rows["gate"]["provider"], rows["gate"]["model"], rows["gate"]["thinking"],
                          rows["gate"]["fallback"]), ("config", "zhipu", "glm-5.3", "high", None))  # 不写 thinking 时按 high
        self.assertEqual(rows["audit"]["source"], "default")
        code, out, err = run_config(["hub", "unset", "coordinator"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.cfg()["hub_roles"], {"gate": {"profile": "pi-glm"}})
        self.assertEqual(run_config(["hub", "unset", "gate"], self.repo)[0], 0)
        self.assertNotIn("hub_roles", self.cfg())  # 最后一个岗位取消之后整段拿掉
        code, out, _err = run_config(["hub", "unset", "gate"], self.repo)
        self.assertEqual(code, 0)
        self.assertIn("没有变化", out)

    def test_refused_bindings_write_nothing(self):
        self.write(self.hub(gate={"profile": "pi-glm"}))
        before = self.config_file.read_bytes()
        for argv, code_wanted, needle in (
                (["hub", "set", "exec", "cc-opus"], 1, "不能用在 exec 岗位"),
                (["hub", "set", "gate", "nope"], 1, "没有登记"),
                (["hub", "set", "gate", "pi-glm", "--fallback", "pi-flash"], 1, "fallback 只用于 quizs 上的岗位"),
                (["hub", "set", "reviewer", "pi-glm"], 2, "岗位只能是"),
                (["hub", "unset", "reviewer"], 2, "岗位只能是")):
            code, _out, err = run_config(argv, self.repo)
            self.assertEqual(code, code_wanted, (argv, err))
            self.assertIn(needle, err)
            self.assertEqual(self.config_file.read_bytes(), before, argv)

    def test_dry_run_previews_and_writes_nothing(self):
        self.write(self.hub())
        before = self.config_file.read_bytes()
        code, out, err = run_config(["hub", "set", "gate", "pi-glm", "--dry-run", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        preview = json.loads(out)
        self.assertTrue(preview["dry_run"])
        self.assertTrue(preview["changed"])
        self.assertTrue(preview["state"].startswith("v1;config="))
        self.assertEqual(self.config_file.read_bytes(), before)
        code, _out, err = run_config(["hub", "set", "gate", "pi-glm", "--expect-state", preview["state"]], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.cfg()["hub_roles"], {"gate": {"profile": "pi-glm"}})
        code, _out, err = run_config(["hub", "set", "gate", "pi-flash", "--expect-state", preview["state"]], self.repo)
        self.assertEqual(code, 4, err)  # 预览之后配置变了：锁内比对不过，什么也不写
        self.assertEqual(self.cfg()["hub_roles"], {"gate": {"profile": "pi-glm"}})

    def test_the_preview_shows_each_changed_post_before_and_after(self):
        # 模型配置 §3.4（r3 第 162 轮）：预览列出生效绑定前后不同的岗位，没配的一侧取内核缺省；改岗位绑着的 profile 也算
        self.write(self.hub())
        default_gate = {"source": "default", "profile": None, "runtime": None, "adapter": "pi", "provider": "cc-switch-zhipu-glm",
                        "model": "glm-5.3", "thinking": "high", "fallback": None}
        bound_gate = {"source": "config", "profile": "pi-glm", "runtime": "pi", "adapter": "pi", "provider": "zhipu",
                      "model": "glm-5.3", "thinking": "high", "fallback": None}
        preview = self.preview(["hub", "set", "gate", "pi-glm"])
        self.assertEqual(preview["hub_changes"], [{"post": "gate", "before": default_gate, "after": bound_gate}])
        self.assertEqual(preview["binding_changes"], [])  # 四个角色那一段不动
        coordinator = self.preview(["hub", "set", "coordinator", "qz-flash", "--fallback", "pi-flash"])["hub_changes"]
        self.assertEqual([change["post"] for change in coordinator], ["coordinator"])
        self.assertEqual(coordinator[0]["before"]["fallback"], {"profile": None, "runtime": None, "adapter": "pi", "provider": "dsf",
                                                                "model": "deepseek-flash", "thinking": "high"})
        self.assertEqual(coordinator[0]["after"]["fallback"], {"profile": "pi-flash", "runtime": "pi", "adapter": "pi",
                                                               "provider": "dsf", "model": "deepseek-flash", "thinking": "high"})
        self.assertEqual((coordinator[0]["after"]["source"], coordinator[0]["after"]["adapter"],
                          coordinator[0]["after"]["thinking"]), ("config", "quizs", "low"))
        self.write(self.hub(gate={"profile": "pi-glm"}))
        self.assertEqual(self.preview(["hub", "set", "gate", "pi-glm"])["hub_changes"], [])  # 没有变化
        self.assertEqual(self.preview(["hub", "unset", "gate"])["hub_changes"],
                         [{"post": "gate", "before": bound_gate, "after": default_gate}])
        self.assertEqual(self.preview(["profile", "edit", "pi-glm", "--thinking", "low"])["hub_changes"],
                         [{"post": "gate", "before": bound_gate, "after": dict(bound_gate, thinking="low")}])

    def test_the_exec_post_takes_a_quizs_profile_like_the_other_posts(self):
        # 第 216 轮（执行端迁 Quizs 阶段 F1）：执行端绑 quizs 照常预览前后、照常写；hub show 里执行端照旧没有回合的时限与预算。
        # hub 之后写的合同按角色写，那一段在 test_kit_hub
        self.write(self.hub())
        default_exec = {"source": "default", "profile": None, "runtime": None, "adapter": "pi", "provider": "cc-switch-step-fun",
                        "model": "step-5-preview", "thinking": "high", "fallback": None}
        bound_exec = {"source": "config", "profile": "qz-step", "runtime": "qz", "adapter": "quizs", "provider": "stepfun",
                      "model": "step-5", "thinking": "high", "fallback": None}
        preview = self.preview(["hub", "set", "exec", "qz-step"])
        self.assertEqual(preview["hub_changes"], [{"post": "exec", "before": default_exec, "after": bound_exec}])
        self.assertEqual((preview["changed"], preview["running_turns"], preview["needs_yes"]), (True, [], False))
        code, _out, err = run_config(["hub", "set", "exec", "qz-step"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.cfg()["hub_roles"], {"exec": {"profile": "qz-step"}})
        row = self.rows()["exec"]
        self.assertEqual((row["source"], row["adapter"], row["provider"], row["model"], row["turn"]),
                         ("config", "quizs", "stepfun", "step-5", None))
        self.assertEqual(self.preview(["hub", "unset", "exec"])["hub_changes"],
                         [{"post": "exec", "before": bound_exec, "after": default_exec}])

    def test_contract_and_audit_on_one_model_get_a_warning(self):
        # 模型配置第 8 节第 2 条（r3 第 162 轮）：合同端与审核端用同一个模型时给一条警告，照样写入；只在改这两个岗位时说
        config = self.hub()
        config["profiles"]["pi-mm"] = {"runtime": "pi", "model": {"provider": "minimax", "id": "MiniMax-M3.1-Flash"}}
        self.write(config)
        same = "合同端与审核端用的是同一个模型（minimax/MiniMax-M3.1-Flash）：审核少一层独立性；照样生效"
        code, out, err = run_config(["hub", "set", "contract", "pi-mm"], self.repo)  # 审核端没配，内核缺省也是这个模型
        self.assertEqual(code, 0, err)
        self.assertIn("WARN  " + same, out)
        self.assertEqual(self.cfg()["hub_roles"], {"contract": {"profile": "pi-mm"}})
        self.assertNotIn("WARN", run_config(["hub", "set", "gate", "pi-glm"], self.repo)[1])  # 改的不是这两个岗位
        self.assertNotIn("WARN", run_config(["hub", "set", "audit", "pi-glm"], self.repo)[1])  # 两个岗位分开了
        self.assertIn("WARN  " + same, run_config(["hub", "unset", "audit"], self.repo)[1])  # 审核端回到缺省，又是同一个
        self.assertEqual(self.preview(["hub", "set", "contract", "pi-mm"])["warnings"], [same])

    def turn(self, agent, name, done=False):
        where = self.repo / ".agent" / "mailbox" / "turns" / agent / name
        where.mkdir(parents=True)
        (where / "inputs.json").write_text("{}", encoding="utf-8")
        if done:
            (where / "result.json").write_text("{}", encoding="utf-8")

    def test_a_running_turn_on_a_changed_post_needs_yes(self):
        # 模型配置 §3.3（r3 第 163 轮）：改到的岗位此刻有回合在跑（回合目录里还没有 result.json），预览列出、要 --yes；
        # 不加就拒绝、什么也不写，加了照写、审计记 flag。跑完的回合不算；改岗位绑着的 profile 同样牵连这个岗位
        self.write(self.hub())
        self.turn("audit-sonnet", "20261114T000000000000Z-0001", done=True)
        self.turn("audit-sonnet", "20261114T000100000000Z-0002")
        self.turn("audit-sonnet", "20261114T000200000000Z-0003")
        running = ["审核端（audit）：2 个回合在跑"]
        preview = self.preview(["hub", "set", "audit", "pi-glm"])
        self.assertEqual((preview["running_turns"], preview["needs_yes"]), (running, True))
        self.assertEqual((preview["running_attempts"], preview["unreadable"]), ([], []))
        code, _out, err = run_config(["hub", "set", "audit", "pi-glm"], self.repo)
        self.assertEqual(code, 1, err)
        self.assertIn("这次写入会改变有回合在跑的岗位的绑定：审核端（audit）：2 个回合在跑。在跑的回合照旧用原来的绑定，"
                      "下一个回合起用新的；确认要切换就加 --yes", err)
        self.assertEqual(self.cfg()["hub_roles"], {})
        code, _out, err = run_config(["hub", "set", "audit", "pi-glm", "--yes"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.cfg()["hub_roles"], {"audit": {"profile": "pi-glm"}})
        records, _ = kit_config.read_audit(pd.Repo.discover(str(self.repo)))
        self.assertEqual([r for r in records if r["phase"] == "intent"][-1]["confirmation"], "flag")
        self.assertEqual(self.preview(["profile", "edit", "pi-glm", "--thinking", "low"])["running_turns"], running)
        self.assertEqual(run_config(["profile", "edit", "pi-glm", "--thinking", "low"], self.repo)[0], 1)

    def test_running_turns_count_only_posts_this_write_changes(self):
        # 执行端不算（执行模型在合同写出时就定下了，§3.3 的例外）；没改到的岗位有回合在跑也不算；没有信箱的仓库照常写
        self.write(self.hub())
        self.assertEqual(self.preview(["hub", "set", "gate", "pi-glm"])["running_turns"], [])
        self.turn("exec-step", "20261114T000000000000Z-0001")
        self.turn("audit-sonnet", "20261114T000100000000Z-0002")
        preview = self.preview(["hub", "set", "exec", "pi-glm"])
        self.assertEqual((preview["running_turns"], preview["needs_yes"]), ([], False))
        self.assertEqual(run_config(["hub", "set", "exec", "pi-glm"], self.repo)[0], 0)
        self.assertEqual(self.preview(["hub", "set", "gate", "pi-glm"])["running_turns"], [])
        self.assertEqual(run_config(["hub", "set", "gate", "pi-glm"], self.repo)[0], 0)
        self.assertEqual(self.cfg()["hub_roles"], {"exec": {"profile": "pi-glm"}, "gate": {"profile": "pi-glm"}})

    def test_running_turns_that_cannot_be_listed_are_not_idle(self):
        # 列不出来的照 D8 不当作“没有”：预览记进 unreadable、要 --yes，写入不加 --yes 就拒绝
        self.write(self.hub())
        self.turn("audit-sonnet", "20261114T000000000000Z-0001", done=True)
        blocked = os.path.normcase(str(self.repo / ".agent" / "mailbox" / "turns" / "audit-sonnet"))
        real_lstat = os.lstat

        def guard(path, *args, **kwargs):
            if os.path.normcase(os.fspath(path)) == blocked:
                raise PermissionError(13, "拒绝访问（替身）", os.fspath(path))
            return real_lstat(path, *args, **kwargs)

        with mock.patch.object(os, "lstat", guard):
            preview = self.preview(["hub", "set", "audit", "pi-glm"])
            code, _out, err = run_config(["hub", "set", "audit", "pi-glm"], self.repo)
        self.assertEqual((preview["running_turns"], preview["needs_yes"]), ([], True))
        self.assertEqual(len(preview["unreadable"]), 1)
        self.assertIn("audit-sonnet（拒绝访问（替身））", preview["unreadable"][0])
        self.assertEqual(code, 1, err)
        self.assertIn("这次写入会改变岗位的绑定，但无法确认有没有在跑的回合（列不出来：", err)
        self.assertEqual(self.cfg()["hub_roles"], {})

    def test_a_profile_bound_to_a_post_cannot_be_removed(self):
        self.write(self.hub(coordinator={"profile": "qz-flash", "fallback": "pi-flash"}))
        for profile, user in (("qz-flash", "hub_roles.coordinator.profile"), ("pi-flash", "hub_roles.coordinator.fallback")):
            code, _out, err = run_config(["profile", "remove", profile], self.repo)
            self.assertEqual(code, 1, err)
            self.assertIn(user, err)
        self.assertEqual(run_config(["profile", "remove", "qz-step"], self.repo)[0], 0)


#: config quizs 的替身（r3 第 165 轮）：按参数从旁边的 quizs.json 取回答（providers list 取 "providers"，live status 取
#: "live:<--live-dir 那个目录的名字>"；T071 起后面可能还跟着 --provider-state-dir，不能取最后一个参数），把收到的参数记进旁边的 quizs.log
FAKE_QUIZS = """import json, sys
from pathlib import Path
here = Path(__file__).resolve().parent
args = sys.argv[1:]
with open(here / "quizs.log", "a", encoding="utf-8") as handle:
    handle.write(json.dumps(args) + chr(10))
spec = json.loads((here / "quizs.json").read_text(encoding="utf-8"))
live = "live:" + Path(args[args.index("--live-dir") + 1]).name if args[:2] == ["live", "status"] else "other"
key = "providers" if args[:2] == ["providers", "list"] else live
reply = spec.get(key) or {"code": 9}
sys.stdout.write(reply.get("out", ""))
sys.stderr.write(reply.get("err", ""))
sys.exit(reply.get("code", 0))
"""


class QuizsFacts(RolesRepo):
    """r3 第 165 轮：config quizs providers、live 只跑 Quizs 的两条只读命令，输出照 Quizs 的形状核对之后交回。"""

    PROVIDERS = {"schema_version": "quizs.providers.v1", "build_id": "b1", "providers": [
        {"provider": "stepfun", "id": "stepfun-cn-step-plan", "model": "step-5-preview", "thinking": ["low", "medium", "high"]},
        {"provider": "deepseek", "id": "deepseek-api", "model": "deepseek-flash", "thinking": ["low", "high"],
         "credential_import": "import-deepseek-env"}]}

    def setUp(self):
        super().setUp()
        self.fake = self.work / "fake"
        self.fake.mkdir()
        (self.fake / "quizs.py").write_text(FAKE_QUIZS, encoding="utf-8")
        self.spec({})
        patcher = mock.patch.dict(os.environ, {"QUIZS_CMD": json.dumps([sys.executable, str(self.fake / "quizs.py")])})
        patcher.start()
        self.addCleanup(patcher.stop)
        for name in kit_roles.QUIZS_LIVE_ENV:
            os.environ.pop(name, None)

    def spec(self, replies):
        (self.fake / "quizs.json").write_text(json.dumps(replies, ensure_ascii=False), encoding="utf-8")

    def calls(self):
        log = self.fake / "quizs.log"
        return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []

    @staticmethod
    def status(state, profile_id=None, **extra):
        body = {"schema_version": "quizs.live-status.v1", "live_dir": "x", "build_id": "b1", "now_ms": 5, "state": state,
                "problem": None, "missing": [], "profile": None if profile_id is None else {"id": profile_id}, "plan": None,
                "certificate": None}
        body.update(extra)
        return {"out": json.dumps(body)}

    def test_providers_lists_the_approved_routes_from_quizs(self):
        self.spec({"providers": {"out": json.dumps(self.PROVIDERS)}})
        code, out, err = run_config(["quizs", "providers", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(json.loads(out), {"build_id": "b1", "providers": self.PROVIDERS["providers"]})
        code, out, err = run_config(["quizs", "providers"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(out.splitlines(), ["stepfun    stepfun-cn-step-plan   step-5-preview   low、medium、high",
                                            "deepseek   deepseek-api           deepseek-flash   low、high"])
        self.assertEqual(self.calls(), [["providers", "list"], ["providers", "list"]])

    def test_providers_says_what_went_wrong(self):
        secret = "sk-" + "a" * 24
        cases = [({"code": 2, "err": "first" + chr(10) + "USAGE bad option " + secret + chr(10)},
                  "quizs providers list 失败（退出码 2）：USAGE bad option"),
                 ({"out": "not json"}, "quizs providers list 失败（输出不是 quizs.providers.v1 的 JSON 对象）：not json"),
                 ({"out": json.dumps({"schema_version": "quizs.providers.v2", "providers": []})}, "输出不是 quizs.providers.v1 的 JSON 对象"),
                 ({"out": json.dumps({"schema_version": "quizs.providers.v1", "providers": ["x"]})},
                  "quizs providers list 给的 providers 不是对象的列表")]
        for reply, needle in cases:
            self.spec({"providers": reply})
            code, out, err = run_config(["quizs", "providers"], self.repo)
            self.assertEqual((code, out), (1, ""), err)
            self.assertIn(needle, err)
            self.assertNotIn(secret, err)
        with mock.patch.dict(os.environ, {"QUIZS_CMD": "[1]"}):
            code, _out, err = run_config(["quizs", "providers"], self.repo)
        self.assertEqual(code, 1)
        self.assertIn("QUIZS_CMD 要是非空的字符串列表（JSON）", err)
        with mock.patch.dict(os.environ, {"QUIZS_CMD": "", "PATH": os.path.dirname(shutil.which("git"))}):  # 缺省找 PATH 里的 quizs（只留 git）
            code, _out, err = run_config(["quizs", "providers"], self.repo)
        self.assertEqual(code, 1)
        self.assertIn("quizs providers list 失败（退出码 127）", err)
        self.assertEqual(len(self.calls()), len(cases))

    def test_live_runs_live_status_for_every_set(self):
        live = self.repo / ".agent" / "mailbox" / "quizs-live"
        for name in ("minimax", "stepfun", "zz-broken", "aa-odd"):
            (live / name).mkdir(parents=True)
        (live / "notes.txt").write_text("不是一套", encoding="utf-8")
        given = self.work / "env-live"
        secret = "sk-" + "b" * 24
        self.spec({"live:minimax": self.status("expired", "minimax-m-plan", problem="QUALIFICATION_EXPIRED"),
                   "live:stepfun": self.status("missing", missing=["plan.json", "qualification.json"]),
                   "live:zz-broken": {"code": 2, "err": "Unsupported live option " + secret},  # 进 stdout 的 JSON，只有这一层脱敏
                   "live:aa-odd": self.status("weird"),
                   "live:env-live": self.status("ready", "deepseek-api")})
        paths = {name: str(given / file) for name, file in zip(kit_roles.QUIZS_LIVE_ENV, kit_roles.QUIZS_LIVE_NAMES)}
        with mock.patch.dict(os.environ, paths):
            code, out, err = run_config(["quizs", "live", "--json"], self.repo)
            self.assertEqual(code, 0, err)
            code, text, err = run_config(["quizs", "live"], self.repo)
        self.assertEqual(code, 0, err)
        rows = json.loads(out)["live"]
        self.assertEqual([(row["source"], row["provider"]) for row in rows],
                         [("mailbox", "aa-odd"), ("mailbox", "minimax"), ("mailbox", "stepfun"), ("mailbox", "zz-broken"),
                          ("env", "deepseek")])
        for row, folder in zip(rows, [live / "aa-odd", live / "minimax", live / "stepfun", live / "zz-broken", given]):
            self.assertEqual(os.path.normcase(row["live_dir"]), os.path.normcase(str(folder)))
        self.assertEqual([row["status"] and row["status"]["state"] for row in rows], [None, "expired", "missing", None, "ready"])
        self.assertEqual([row["problem"] for row in rows], ["quizs live status 给的 state 不认得：'weird'", None, None,
                                                            "quizs live status 失败（退出码 2）：Unsupported live option <redacted>", None])
        self.assertNotIn(secret, out + text)
        shown = [("aa-odd", "mailbox", "读不出", "quizs live status 给的 state 不认得：'weird'"),
                 ("minimax", "mailbox", "expired", "QUALIFICATION_EXPIRED"),
                 ("stepfun", "mailbox", "missing", "缺 plan.json、qualification.json"),
                 ("zz-broken", "mailbox", "读不出", "quizs live status 失败（退出码 2）：Unsupported live option <redacted>"),
                 ("deepseek", "env", "ready", None)]
        expected = []
        for (provider, source, state, note), row in zip(shown, rows):
            expected.append("%-10s %-8s %-15s %s" % (provider, source, state, row["live_dir"]))
            expected += [] if note is None else ["  " + note]
        self.assertEqual(text.splitlines(), expected)
        self.assertEqual(self.calls(), [["live", "status", "--live-dir", row["live_dir"]] for row in rows] * 2)

    def test_live_without_sets_and_with_a_broken_environment_set(self):
        code, out, err = run_config(["quizs", "live", "--json"], self.repo)
        self.assertEqual((code, json.loads(out)), (0, {"live": []}), err)
        code, out, err = run_config(["quizs", "live"], self.repo)
        self.assertEqual(out.splitlines(), ["没有 live 文件：信箱的 quizs-live/ 下没有目录，也没有设 "
                                            "QUIZS_LIVE_PLAN、QUIZS_PROVIDER_PROFILE、QUIZS_QUALIFICATION"])
        one, other = self.work / "one", self.work / "other"
        cases = [({"QUIZS_LIVE_PLAN": str(one / "plan.json")}, "没有设 QUIZS_PROVIDER_PROFILE、QUIZS_QUALIFICATION"),
                 ({"QUIZS_LIVE_PLAN": str(one / "plan.json"), "QUIZS_PROVIDER_PROFILE": str(other / "profile.json"),
                   "QUIZS_QUALIFICATION": str(one / "qualification.json")}, "环境给的三份 live 文件不在同一个目录"),
                 ({"QUIZS_LIVE_PLAN": str(one / "live-plan.json"), "QUIZS_PROVIDER_PROFILE": str(one / "profile.json"),
                   "QUIZS_QUALIFICATION": str(one / "qualification.json")}, "不叫 plan.json、profile.json、qualification.json")]
        for env, needle in cases:
            with mock.patch.dict(os.environ, env):
                code, out, err = run_config(["quizs", "live", "--json"], self.repo)
            self.assertEqual(code, 0, err)
            (row,) = json.loads(out)["live"]
            self.assertEqual((row["source"], row["provider"], row["live_dir"], row["status"]), ("env", None, None, None))
            self.assertIn(needle, row["problem"])
        self.assertEqual(self.calls(), [])

    def test_live_brings_the_permit_store_only_when_its_file_is_there(self):
        # T071 D1/D2：Quizs M14 的 live status 给了 --provider-state-dir 才报 permits；名额库目录不在、是文件、里面没有库文件，
        # Quizs 都按用法错退出 2，所以只在 provider-permits.sqlite 是文件时才带上。文字输出多一行名额
        live = self.repo / ".agent" / "mailbox" / "quizs-live"
        names = ("glm", "minimax", "stepfun", "zz-flat", "zz-null", "zz-odd")
        for name in names:
            (live / name).mkdir(parents=True)
        self.spec({"live:" + name: self.status("ready") for name in names})
        state = self.repo / ".agent" / "mailbox" / "quizs-state"
        plain = [["live", "status", "--live-dir", str(live / name)] for name in names]

        def run_both():
            code, out, err = run_config(["quizs", "live", "--json"], self.repo)
            self.assertEqual(code, 0, err)
            code, text, err = run_config(["quizs", "live"], self.repo)
            self.assertEqual(code, 0, err)
            return json.loads(out)["live"], text.splitlines()

        run_both()  # 名额库目录不在
        state.write_text("不是目录", encoding="utf-8")
        run_both()  # 是个文件
        state.unlink()
        (state / "provider-permits.sqlite").mkdir(parents=True)
        run_both()  # 目录在，库文件那个名字却是个目录
        (state / "provider-permits.sqlite").rmdir()
        _rows, lines = run_both()  # 目录在、没有库文件
        self.assertEqual(self.calls(), plain * 8)
        self.assertFalse(any("名额" in line for line in lines))

        def permits(occupied, capacity, counts, orphaned):
            return {"scope": "s" * 64, "capacity": capacity, "registered": True, "counts": counts, "occupied": occupied,
                    "orphaned": orphaned}

        given = {"glm": permits(1, 4, {"queued": 0, "held": 1, "dispatched": 0, "unknown_remote": 0}, 0),
                 "minimax": permits(4, 4, {"queued": 2, "held": 0, "dispatched": 0, "unknown_remote": 4}, 3),
                 "stepfun": permits(2, 2, {"queued": 1, "held": 2, "dispatched": 0, "unknown_remote": 0}, 0),
                 "zz-flat": {"capacity": 1, "occupied": 0, "counts": "x", "orphaned": "2"},
                 "zz-null": None,
                 "zz-odd": {"capacity": "4", "occupied": True, "counts": {"queued": True}, "orphaned": 1.5}}
        self.spec({"live:" + name: self.status("ready", permits=value) for name, value in given.items()})
        (state / "provider-permits.sqlite").write_bytes(b"")
        rows, lines = run_both()
        self.assertEqual(self.calls()[len(plain) * 8:], [args + ["--provider-state-dir", str(state)] for args in plain] * 2)
        self.assertEqual([row["status"]["permits"] for row in rows], [given[name] for name in names])  # 原样带出
        self.assertEqual([line for line in lines if line.startswith("  ")],
                         ["  名额：已占 1/4", "  名额：已占 4/4；排队 2；其中 3 个的请求进程已退出", "  名额：已占 2/2；排队 1",
                          "  名额：已占 0/1", "  名额：已占 True/4"])  # null 没有这一行；不是整数的排队、已退出当 0，已占与容量照打
        self.assertEqual([line.split()[0] for line in lines if not line.startswith("  ")], list(names))


#: config hub status（r3 第 218 轮）：九个阶段与各自的工人、各收件人的次序，照 kit_hub 的 STAGES 与 ROSTER 加站主手写
#: （kit_roles 另放的那两份常量由 test_kit_hub 核对）
HUB_NINE = [("1-plan", "planner-opus"), ("2-contract", "contract-glm"), ("3-gate-pre", "gate-sonnet"), ("3j-jev", "jev-judge"),
            ("4-audit-pre", "audit-sonnet"), ("5-exec", "exec-step"), ("6-gate-post", "gate-sonnet"), ("6j-jev", "jev-judge"),
            ("7-audit-post", "audit-sonnet")]
HUB_INBOXES = ["womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主"]


class HubStatus(RolesRepo):
    """r3 第 218 轮：config hub status 只读信箱的 state.json 与各收件人的 new/，主任务与阶段只给列出的几个键。"""

    def setUp(self):
        super().setUp()
        self.mailbox = self.repo / ".agent" / "mailbox"
        self.state_file = self.mailbox / "ledger" / "state.json"

    def state(self, tasks=None, raw=None):
        self.state_file.parent.mkdir(parents=True, exist_ok=True)
        data = raw if isinstance(raw, bytes) else (raw if raw is not None else json.dumps({"tasks": tasks}, ensure_ascii=False)).encode("utf-8")
        self.state_file.write_bytes(data)

    def letters(self, name, *files, box="new"):
        folder = self.mailbox / "inbox" / name / box
        folder.mkdir(parents=True, exist_ok=True)
        for file in files:
            (folder / file).write_text("信", encoding="utf-8")
        return folder

    def status(self):
        code, out, err = run_config(["hub", "status", "--json"], self.repo)
        self.assertEqual(code, 0, err)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["schema_version", "tasks", "unread"])
        self.assertEqual(payload["schema_version"], "hub-status.v1")
        return payload

    def refused(self, needle, reason=""):
        """两种输出都报同一行错、退出 1、stdout 为空：“ERROR: <needle><state.json 的路径><reason>”。"""
        for argv in (["hub", "status", "--json"], ["hub", "status"]):
            code, out, err = run_config(argv, self.repo)
            self.assertEqual((code, out), (1, ""), err)
            head, tail = "ERROR: " + needle, reason + chr(10)
            self.assertTrue(err.startswith(head) and err.endswith(tail), err)
            self.assertEqual(os.path.normcase(err[len(head):len(err) - len(tail)]), os.path.normcase(str(self.state_file)))

    def link_dir(self, link, target):
        """目录链接：Windows 上建 junction（Python 3.12 之前 islink 认不出它），别的平台建符号链接；建不了就跳过。"""
        try:
            if os.name == "nt":
                import _winapi
                _winapi.CreateJunction(str(target), str(link))
            else:
                os.symlink(str(target), str(link), target_is_directory=True)
        except (OSError, ImportError, AttributeError):
            self.skipTest("建不了目录链接")

    def link_file(self, link, target):
        try:
            os.symlink(str(target), str(link))
        except (OSError, NotImplementedError):
            self.skipTest("建不了文件的符号链接")

    @staticmethod
    def bare(stage, worker):
        return {"stage": stage, "worker": worker, "status": None, "last_letter": None, "assigned_at": None, "delivered_at": None,
                "paused_at": None}

    def test_only_the_listed_keys_are_given(self):
        # 阶段的 note、fields、kind、owner_text、problems、redelivered 与主任务的 contract、notes、workspaces 等都不给：里面有自由文本与路径
        hidden, path = "自由文本的备注", "C:/Users/someone/secret-notes.txt"
        self.state({"T071": {
            "task": "T071", "slug": "hub-status", "title": "七端页的读路由", "status": "active", "created_at": "2026-11-24T00:00:00Z",
            "base_head": "a" * 40, "contract_task": "t071-hub-status", "jev_enabled": True, "contract": {"key": "t071.v1", "path": path},
            "oracle": {"sha": "b" * 40}, "exec": {"run_dir": path}, "notes": [hidden], "workspaces": {"stage": {"path": path}},
            "stages": {"1-plan": {"status": "delivered", "last_letter": "交付", "assigned_at": "2026-11-24T00:01:00Z",
                                  "delivered_at": "2026-11-24T00:02:00Z", "note": hidden, "fields": {"摘要": hidden}, "kind": "交付",
                                  "owner_text": hidden, "problems": [hidden], "redelivered": True},
                       "2-contract": {"status": "paused", "last_letter": "提问", "paused_at": "2026-11-24T00:03:00Z", "note": path}}}})
        self.assertIn(hidden, self.state_file.read_text(encoding="utf-8"))
        (task,) = self.status()["tasks"]
        self.assertEqual(list(task), ["task", "slug", "title", "status", "created_at", "stages"])
        self.assertEqual([task[field] for field in ("task", "slug", "title", "status", "created_at")],
                         ["T071", "hub-status", "七端页的读路由", "active", "2026-11-24T00:00:00Z"])
        for stage in task["stages"]:
            self.assertEqual(list(stage), ["stage", "worker", "status", "last_letter", "assigned_at", "delivered_at", "paused_at"])
        self.assertEqual(task["stages"][0], {"stage": "1-plan", "worker": "planner-opus", "status": "delivered", "last_letter": "交付",
                                             "assigned_at": "2026-11-24T00:01:00Z", "delivered_at": "2026-11-24T00:02:00Z",
                                             "paused_at": None})
        self.assertEqual(task["stages"][1], {"stage": "2-contract", "worker": "contract-glm", "status": "paused", "last_letter": "提问",
                                             "assigned_at": None, "delivered_at": None, "paused_at": "2026-11-24T00:03:00Z"})
        for argv in (["hub", "status", "--json"], ["hub", "status"]):
            code, out, err = run_config(argv, self.repo)
            self.assertEqual(code, 0, err)
            self.assertIn("T071", out)
            self.assertNotIn(hidden, out)
            self.assertNotIn("secret-notes", out)

    def test_main_tasks_sort_by_number_and_other_keys_are_skipped(self):
        # T 后面按整数排（T1000 在 T999 之后）；一样大时按键名。位数不对、小写、不是 ASCII 数字、末尾带换行的键都跳过
        wide, arabic = "T" + chr(0xFF11) + chr(0xFF12) + chr(0xFF13), "T" + chr(0x661) + chr(0x662) + chr(0x663)
        keys = ["T1000", "T999", "T100", "T099", "T0999", "T12", "T1234567", "t100", "TX01", wide, arabic, "T100" + chr(10), "notes"]
        self.state({key: {"task": key} for key in keys})
        self.assertEqual([task["task"] for task in self.status()["tasks"]], ["T099", "T100", "T0999", "T999", "T1000"])

    def test_values_that_are_not_strings_become_null(self):
        self.state({
            "T001": {"task": 1, "slug": ["a"], "title": {"t": "x"}, "status": None, "created_at": 1.5,
                     "stages": {"1-plan": {"status": 2, "last_letter": ["交付"], "assigned_at": {"at": "x"}, "delivered_at": None,
                                           "paused_at": True}}},
            "T002": "主任务不是对象",
            "T003": {"task": "T003", "stages": ["1-plan"]},
            "T004": {"task": "T004", "stages": {"1-plan": "delivered"}}})
        tasks = self.status()["tasks"]
        bare = [self.bare(stage, worker) for stage, worker in HUB_NINE]
        nothing = dict.fromkeys(("task", "slug", "title", "status", "created_at"))
        self.assertEqual(tasks[0], dict(nothing, stages=bare))
        self.assertEqual(tasks[1], dict(nothing, stages=bare))
        self.assertEqual(tasks[2], dict(nothing, task="T003", stages=bare))
        self.assertEqual(tasks[3], dict(nothing, task="T004", stages=bare))

    def test_missing_stages_are_null(self):
        self.state({"T005": {"task": "T005", "slug": "s", "status": "active",
                             "stages": {"5-exec": {"status": "assigned", "assigned_at": "2026-11-24T01:00:00Z"}, "8-extra": {"status": "x"}}}})
        (task,) = self.status()["tasks"]
        self.assertEqual((task["title"], task["created_at"]), (None, None))
        self.assertEqual([(stage["stage"], stage["worker"]) for stage in task["stages"]], HUB_NINE)
        expected = [self.bare(stage, worker) for stage, worker in HUB_NINE]
        expected[5].update(status="assigned", assigned_at="2026-11-24T01:00:00Z")
        self.assertEqual(task["stages"], expected)

    def test_without_a_mailbox_the_lists_are_empty_and_exit_0(self):
        self.write({"runtimes": {"pi": {"adapter": "nope"}}})  # 配置无效也照答：不读配置
        with kit_config.ConfigLock(pd.Repo.discover(str(self.repo))):  # 不拿配置锁：锁被占着也不等
            self.assertEqual(self.status(), {"schema_version": "hub-status.v1", "tasks": [], "unread": dict.fromkeys(HUB_INBOXES, 0)})
            self.assertEqual(run_config(["hub", "status"], self.repo), (0, "未读：无" + chr(10), ""))
        # 信箱在、还没有 ledger：没有主任务，信照数
        self.letters("站主", "a.md")
        self.assertEqual(self.status()["tasks"], [])
        self.assertEqual(self.status()["unread"]["站主"], 1)
        # state.json 是合法的对象、只是没有 tasks：照 hub 的读法当作没有主任务
        self.state(raw="{}")
        self.assertEqual(self.status()["tasks"], [])

    def test_an_unreadable_or_malformed_state_file_is_an_error(self):
        for raw in ("{", "", "[]", '"T001"', bytes([0xFF, 0x7B, 0x7D])):
            self.state(raw=raw)
            self.refused("hub 的状态文件不是合法的 JSON 对象：")
        for raw in ('{"tasks": []}', '{"tasks": null}', '{"tasks": "T001"}'):
            self.state(raw=raw)
            self.refused("hub 的状态文件里的 tasks 不是对象：")
        self.state_file.unlink()
        self.state_file.mkdir()  # 在，却读不出（OSError）
        with self.assertRaises(OSError) as raised:
            self.state_file.read_bytes()
        self.refused("读不出 hub 的状态文件：", "（%s）" % raised.exception.strerror)

    def test_a_ledger_that_cannot_be_examined_is_an_error_and_a_box_counts_0(self):
        self.state({})
        self.letters("womovie-c8", "a.md")
        self.letters("站主", "a.md", "b.md")
        real_lstat = os.lstat
        blocked = set()

        def guard(path, *args, **kwargs):
            if os.path.normcase(os.fspath(path)) in blocked:
                raise PermissionError(13, "拒绝访问（替身）", os.fspath(path))
            return real_lstat(path, *args, **kwargs)

        with mock.patch.object(os, "lstat", guard):
            blocked.add(os.path.normcase(str(self.mailbox / "inbox" / "站主" / "new")))
            self.assertEqual(self.status()["unread"], dict(dict.fromkeys(HUB_INBOXES, 0), **{"womovie-c8": 1}))
            blocked.add(os.path.normcase(str(self.state_file.parent)))
            self.refused("读不出 hub 的状态文件：", "（拒绝访问（替身））")

    def test_unread_counts_only_md_files_in_new(self):
        self.letters("womovie-c8", "a.md", "b.md", ".hidden.md", "notes.txt", "upper.MD")
        (self.mailbox / "inbox" / "womovie-c8" / "new" / "dir.md").mkdir()
        self.letters("womovie-c8", "c.md", "d.md", "e.md", box="cur")  # 读过的信不算
        self.letters("planner-opus")
        self.letters("contract-glm", "x.md", box="cur")
        own = self.letters("站主", "x.md")
        self.link_file(own / "link.md", own / "x.md")  # 链接不是普通文件
        (self.mailbox / "inbox" / "audit-sonnet").mkdir(parents=True)
        (self.mailbox / "inbox" / "audit-sonnet" / "new").write_text("不是目录", encoding="utf-8")
        elsewhere = self.work / "elsewhere"
        (elsewhere / "new").mkdir(parents=True)
        (elsewhere / "new" / "far.md").write_text("信", encoding="utf-8")
        (self.mailbox / "inbox" / "gate-sonnet").mkdir(parents=True)
        self.link_dir(self.mailbox / "inbox" / "gate-sonnet" / "new", elsewhere / "new")  # new/ 是链接
        self.link_dir(self.mailbox / "inbox" / "jev-judge", elsewhere)  # 中间一级是链接
        self.letters("exec-step", "y.md")
        self.letters("stranger", "s.md")  # 不在名单上的收件人不列
        unread = self.status()["unread"]
        self.assertEqual(list(unread), HUB_INBOXES)
        self.assertEqual(unread, {"womovie-c8": 2, "planner-opus": 0, "contract-glm": 0, "gate-sonnet": 0, "audit-sonnet": 0,
                                  "exec-step": 1, "jev-judge": 0, "站主": 1})
        self.assertEqual(len(list((elsewhere / "new").iterdir())), 1)  # 对照：链接那头确实有信

    def test_a_linked_state_file_or_ledger_is_treated_as_absent(self):
        tasks = {"T001": {"task": "T001", "slug": "s", "status": "active"}}
        real = self.work / "real-ledger"
        real.mkdir()
        (real / "state.json").write_text(json.dumps({"tasks": tasks}), encoding="utf-8")
        self.state_file.parent.mkdir(parents=True)
        self.link_file(self.state_file, real / "state.json")
        self.assertEqual(self.status()["tasks"], [])
        self.state_file.unlink()
        self.state(tasks)  # 对照：同一份内容是普通文件就读得出
        self.assertEqual([task["task"] for task in self.status()["tasks"]], ["T001"])
        shutil.rmtree(str(self.state_file.parent))
        self.link_dir(self.state_file.parent, real)
        self.assertEqual(self.status()["tasks"], [])

    def test_a_linked_mailbox_is_treated_as_absent(self):
        elsewhere = self.work / "mailbox-elsewhere"
        (elsewhere / "ledger").mkdir(parents=True)
        (elsewhere / "ledger" / "state.json").write_text(json.dumps({"tasks": {"T001": {"task": "T001"}}}), encoding="utf-8")
        (elsewhere / "inbox" / "站主" / "new").mkdir(parents=True)
        (elsewhere / "inbox" / "站主" / "new" / "a.md").write_text("信", encoding="utf-8")
        self.link_dir(self.mailbox, elsewhere)
        self.assertEqual(self.status(), {"schema_version": "hub-status.v1", "tasks": [], "unread": dict.fromkeys(HUB_INBOXES, 0)})

    def test_the_text_lists_one_line_per_task_and_the_unread(self):
        self.state({"T072": {"task": "T072", "slug": None, "status": "active",
                             "stages": {"1-plan": {"status": "delivered"}, "2-contract": {"status": "assigned"}}},
                    "T071": {"task": "T071", "slug": "hub-status", "status": "landed",
                             "stages": {stage: {"status": "delivered"} for stage, _worker in HUB_NINE}}})
        self.letters("womovie-c8", "a.md")
        self.letters("站主", "a.md", "b.md")
        code, out, err = run_config(["hub", "status"], self.repo)
        self.assertEqual(code, 0, err)
        self.assertEqual(out.splitlines(), [
            "T071 hub-status（landed） · 1-plan delivered · 2-contract delivered · 3-gate-pre delivered · 3j-jev delivered · "
            "4-audit-pre delivered · 5-exec delivered · 6-gate-post delivered · 6j-jev delivered · 7-audit-post delivered",
            "T072 -（active） · 1-plan delivered · 2-contract assigned · 3-gate-pre - · 3j-jev - · 4-audit-pre - · 5-exec - · "
            "6-gate-post - · 6j-jev - · 7-audit-post -",
            "未读：womovie-c8 1、站主 2"])


#: config hub letters（r3 第 222 轮）：一封信的头部照 kit_hub.render_letter 的六行；每封交出的十个键依次是 LETTER_KEYS
LF, CR = chr(10), chr(13)
LETTER_HEAD = {"msg-id": "x", "from": "womovie-c8", "to": "planner-opus", "task-id": "T072", "in-reply-to": "none", "type": "开工"}
LETTER_KEYS = ["msg_id", "at", "from", "to", "task_id", "in_reply_to", "type", "unread", "body", "body_truncated"]


def letter_text(head=None, body=("正文",), drop=(), newline=LF):
    """一封信：头部是 LETTER_HEAD 改上 head、去掉 drop 里的键（键: 值，一行一个），正文各行接在第二条 --- 之后，行尾都是 newline。"""
    fields = {**LETTER_HEAD, **(head or {})}
    lines = ["---"] + ["%s: %s" % (key, value) for key, value in fields.items() if key not in drop] + ["---"] + list(body)
    return newline.join(lines) + newline


class HubLetters(RolesRepo):
    """r3 第 222 轮：config hub letters 只读各收件人的 new/ 与 cur/，给一个主任务的信，每封恰好十个键。"""

    link_dir = HubStatus.link_dir
    link_file = HubStatus.link_file

    def setUp(self):
        super().setUp()
        self.mailbox = self.repo / ".agent" / "mailbox"

    def put(self, name, file, data, box="new"):
        """inbox/<name>/<box>/<file>：字符串按 UTF-8 写，bytes 原样写。"""
        path = self.mailbox / "inbox" / name / box / file
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data if isinstance(data, bytes) else data.encode("utf-8"))
        return path

    def letters(self, task="T072"):
        code, out, err = run_config(["hub", "letters", "--task", task, "--json"], self.repo)
        self.assertEqual((code, err), (0, ""))
        payload = json.loads(out)
        self.assertEqual(list(payload), ["schema_version", "task", "letters"])
        self.assertEqual((payload["schema_version"], payload["task"]), ("hub-letters.v1", task))
        for letter in payload["letters"]:
            self.assertEqual(list(letter), LETTER_KEYS)
        return payload["letters"]

    def ids(self, task="T072"):
        return [letter["msg_id"] for letter in self.letters(task)]

    def test_each_letter_gives_exactly_the_ten_keys(self):
        # 头部多出来的键（自由文本、路径）不给；头部的 msg-id 也不给，msg_id 用文件名
        path = self.put("planner-opus", "20261124T010203123456Z-c8-a1b2c3.md", letter_text(
            {"msg-id": "header-id-unused", "secret-note": "自由文本 C:/secret/notes.txt", "x-extra": "1"}, body=["开工：照合同做", "第二行"]))
        self.assertIn("自由文本", path.read_text(encoding="utf-8"))
        (letter,) = self.letters()
        self.assertEqual(letter, {"msg_id": "20261124T010203123456Z-c8-a1b2c3", "at": "2026-11-24T01:02:03Z", "from": "womovie-c8",
                                  "to": "planner-opus", "task_id": "T072", "in_reply_to": "none", "type": "开工", "unread": True,
                                  "body": "开工：照合同做" + LF + "第二行", "body_truncated": False})
        for argv in (["hub", "letters", "--task", "T072", "--json"], ["hub", "letters", "--task", "T072"]):
            code, out, err = run_config(argv, self.repo)
            self.assertEqual((code, err), (0, ""))
            for hidden in ("自由文本", "secret", "x-extra", "header-id-unused"):
                self.assertNotIn(hidden, out)

    def test_letters_are_picked_by_the_task_id_in_the_head(self):
        # task-id 等于主任务号或以它加 - 开头才算（值去掉首尾空白）；前缀相同的 T0721、短的 T07、none、大小写不同的、缺 task-id 的都不算
        picked = {"a": "T072", "b": "T072-5-exec", "c": "  T072  "}
        others = {"d": "T0721", "e": "T07", "f": "none", "g": "t072", "h": "T072x", "i": "XT072", "j": ""}
        for stem, task_id in {**picked, **others}.items():
            self.put("womovie-c8", stem + ".md", letter_text({"task-id": task_id}))
        self.put("womovie-c8", "k.md", letter_text(drop=("task-id",)))
        self.put("womovie-c8", "l.md", letter_text({"Task-Id": "T072"}, drop=("task-id",)))
        letters = self.letters()
        self.assertEqual([(letter["msg_id"], letter["task_id"]) for letter in letters], [("a", "T072"), ("b", "T072-5-exec"), ("c", "T072")])
        self.assertEqual(self.ids("T0721"), ["d"])

    def test_order_is_file_name_then_roster_then_new_before_cur(self):
        same = "20261124T000002000000Z-c8-000002.md"
        for name, box in (("站主", "new"), ("planner-opus", "cur"), ("planner-opus", "new"), ("womovie-c8", "cur")):
            self.put(name, same, letter_text({"to": name}, body=["%s/%s" % (name, box)]), box=box)
        self.put("站主", "20261124T000001000000Z-owner-000001.md", letter_text({"from": "站主", "to": "womovie-c8"}), box="cur")
        self.put("audit-sonnet", "20261124T000003000000Z-c8-000003.md", letter_text({"to": "audit-sonnet"}))
        self.assertEqual([(letter["msg_id"][-6:], letter["body"], letter["unread"]) for letter in self.letters()], [
            ("000001", "正文", False), ("000002", "womovie-c8/cur", False), ("000002", "planner-opus/new", True),
            ("000002", "planner-opus/cur", False), ("000002", "站主/new", True), ("000003", "正文", True)])

    def test_the_body_is_normalized_and_cut_by_code_points(self):
        # CRLF 换成 LF；去掉末尾只有空白的行，中间的空行留着；按码点截到 BODY_LIMIT，跨在边界上的 emoji 整个留着
        limit, emoji = kit_roles.BODY_LIMIT, chr(0x1F600)
        self.assertEqual(limit, 16000)
        self.put("womovie-c8", "a.md", letter_text(body=["第一段", "", "  第二段", "", "  ", chr(9), ""], newline=CR + LF))
        self.put("womovie-c8", "b.md", letter_text(body=["x" * limit]))
        self.put("womovie-c8", "c.md", letter_text(body=["x" * (limit + 1)]))
        self.put("womovie-c8", "d.md", letter_text(body=["y" * (limit - 1) + emoji + "尾巴"]))
        self.put("womovie-c8", "e.md", letter_text(body=[emoji * limit]))
        self.put("womovie-c8", "f.md", letter_text(body=["中" * limit, "第二行"]))
        self.put("womovie-c8", "g.md", letter_text(body=[]))
        self.assertIn(CR + LF, (self.mailbox / "inbox" / "womovie-c8" / "new" / "a.md").read_bytes().decode("utf-8"))
        a, b, c, d, e, f, g = self.letters()
        self.assertEqual((a["task_id"], a["type"]), ("T072", "开工"))  # CRLF 的头部照样读得出
        self.assertEqual([(x["body"], x["body_truncated"]) for x in (a, b, c, d, e, f, g)], [
            ("第一段" + LF + LF + "  第二段", False), ("x" * limit, False), ("x" * limit, True), ("y" * (limit - 1) + emoji, True),
            (emoji * limit, False), ("中" * limit, True), ("", False)])

    def test_missing_head_keys_are_null_and_at_comes_from_the_msg_id(self):
        bare = "---" + LF + "task-id: T072" + LF + "---" + LF + "正文" + LF
        wide = "".join(chr(0xFF10 + int(digit)) for digit in "20261124")
        names = {"20261124T010203123456Z-c8-a.md": "2026-11-24T01:02:03Z", "20261124T010203-short.md": "2026-11-24T01:02:03Z",
                 "99999999T999999Z-x.md": "9999-99-99T99:99:99Z", "2026112T010203-seven.md": None, "20261124T01020-five.md": None,
                 "20261124-010203-dash.md": None, "x20261124T010203-prefixed.md": None, wide + "T010203-wide.md": None}
        for name in names:
            self.put("exec-step", name, bare)
        letters = self.letters()
        self.assertEqual({letter["msg_id"] + ".md": letter["at"] for letter in letters}, names)
        for letter in letters:
            self.assertEqual([letter[key] for key in ("from", "to", "in_reply_to", "type")], [None] * 4, letter["msg_id"])

    def test_letters_that_do_not_parse_or_are_not_lowercase_md_files_are_skipped(self):
        good = letter_text()
        self.put("womovie-c8", "good.md", good)
        self.put("womovie-c8", "no-opening.md", "注释" + LF + "task-id: T072" + LF + "---" + LF + "正文" + LF)
        self.put("womovie-c8", "no-closing.md", "---" + LF + "task-id: T072" + LF + "from: womovie-c8" + LF + "正文没有结束线" + LF)
        self.put("womovie-c8", "not-utf8.md", good.encode("utf-8") + bytes([0xFF]))
        self.put("womovie-c8", "bom.md", chr(0xFEFF) + good)  # str.strip 不去 BOM：第一行不是 ---
        self.put("womovie-c8", "empty.md", "")
        self.put("womovie-c8", ".hidden.md", good)
        self.put("womovie-c8", "upper.MD", good)
        self.put("womovie-c8", "notes.txt", good)
        (self.mailbox / "inbox" / "womovie-c8" / "new" / "dir.md").mkdir()
        self.put("stranger", "s.md", good)  # 名册外的收件人不读
        self.assertEqual(self.ids(), ["good"])

    def test_a_linked_letter_is_skipped(self):
        outside = self.work / "outside.md"
        outside.write_bytes(letter_text().encode("utf-8"))
        own = self.put("站主", "own.md", letter_text())
        self.link_file(own.parent / "link.md", outside)
        self.assertEqual(self.ids(), ["own"])

    def test_a_linked_box_or_recipient_folder_is_skipped(self):
        elsewhere = self.work / "elsewhere"
        (elsewhere / "new").mkdir(parents=True)
        (elsewhere / "new" / "far.md").write_bytes(letter_text().encode("utf-8"))
        self.put("womovie-c8", "own.md", letter_text())
        self.put("gate-sonnet", "cur-own.md", letter_text(), box="cur")
        self.link_dir(self.mailbox / "inbox" / "gate-sonnet" / "new", elsewhere / "new")  # new/ 是链接，旁边的 cur/ 照读
        self.link_dir(self.mailbox / "inbox" / "jev-judge", elsewhere)  # 收件人目录是链接
        self.assertEqual(self.ids(), ["cur-own", "own"])
        self.assertTrue((self.mailbox / "inbox" / "jev-judge" / "new" / "far.md").exists())  # 对照：经链接看得到那封信

    def test_a_linked_inbox_gives_no_letters(self):
        elsewhere = self.work / "inbox-elsewhere"
        (elsewhere / "womovie-c8" / "new").mkdir(parents=True)
        (elsewhere / "womovie-c8" / "new" / "far.md").write_bytes(letter_text().encode("utf-8"))
        self.mailbox.mkdir(parents=True)
        self.link_dir(self.mailbox / "inbox", elsewhere)
        self.assertTrue((self.mailbox / "inbox" / "womovie-c8" / "new" / "far.md").exists())
        self.assertEqual(self.letters(), [])

    def test_a_linked_mailbox_gives_no_letters(self):
        elsewhere = self.work / "mailbox-elsewhere"
        (elsewhere / "inbox" / "womovie-c8" / "new").mkdir(parents=True)
        (elsewhere / "inbox" / "womovie-c8" / "new" / "far.md").write_bytes(letter_text().encode("utf-8"))
        self.link_dir(self.mailbox, elsewhere)
        self.assertTrue((self.mailbox / "inbox" / "womovie-c8" / "new" / "far.md").exists())
        self.assertEqual(self.letters(), [])

    def test_without_a_mailbox_the_list_is_empty_and_exit_0(self):
        self.write({"runtimes": {"pi": {"adapter": "nope"}}})  # 配置无效也照答：不读配置
        with kit_config.ConfigLock(pd.Repo.discover(str(self.repo))):  # 不拿配置锁：锁被占着也不等
            self.assertEqual(self.letters(), [])
            self.assertEqual(run_config(["hub", "letters", "--task", "T072"], self.repo), (0, "没有 T072 的信" + LF, ""))
        self.put("站主", "a.md", letter_text({"task-id": "T071"}))  # 信箱在、这个主任务没有信：一样
        self.assertEqual(self.letters(), [])
        self.assertEqual(self.ids("T071"), ["a"])

    def test_a_task_that_is_not_t_and_3_to_6_ascii_digits_is_a_usage_error(self):
        wide = "T" + chr(0xFF10) + chr(0xFF17) + chr(0xFF12)
        for value in ("T07", "T0721234", "t072", "T072" + LF, "072", "T 072", "", wide, "T072-5-exec"):
            for argv in (["hub", "letters", "--task", value, "--json"], ["hub", "letters", "--task", value]):
                self.assertEqual(run_config(argv, self.repo), (2, "", "ERROR: 任务号要是 T 加 3 到 6 位数字：%s" % value + LF))
        plain = self.work / "plain"
        plain.mkdir()
        self.assertEqual(run_config(["hub", "letters", "--task", "T07"], plain)[:2], (2, ""))  # 先核任务号，再找仓库
        self.assertIn("任务号要是", run_config(["hub", "letters", "--task", "T07"], plain)[2])
        self.assertIn("不在 Git 仓库里", run_config(["hub", "letters", "--task", "T072"], plain)[2])

    def test_the_text_lists_one_line_per_letter(self):
        self.put("planner-opus", "20261124T010203000001Z-c8-a.md", letter_text())
        self.put("womovie-c8", "20261124T010204000001Z-planner-b.md",
                 letter_text({"from": "planner-opus", "to": "womovie-c8", "task-id": "T072-1-plan", "type": "交付"}), box="cur")
        self.put("站主", "x-no-time.md", letter_text(drop=("from", "type")))
        self.assertEqual(run_config(["hub", "letters", "--task", "T072"], self.repo), (0, LF.join([
            "2026-11-24T01:02:03Z womovie-c8 → planner-opus 开工 T072（未读）",
            "2026-11-24T01:02:04Z planner-opus → womovie-c8 交付 T072-1-plan",
            "x-no-time - → planner-opus - T072（未读）"]) + LF, ""))


#: config hub letters --to（r3 第 227 轮，站主收件箱）：给了 --to 时的顶层键依次是 INBOX_KEYS
INBOX_KEYS = ["schema_version", "to", "task", "unread_only", "last", "total", "unread", "letters"]
INBOX_RECIPIENTS = ["womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主"]
#: build_inbox 在站主的 new/ 与 cur/ 里放的七封（msg_id, 盒子, task-id），按文件名排好就是这个次序；同名的 a4 new/、cur/ 各一封
OWNER_LETTERS = (("20261125T010001000000Z-kernel-a1", "new", "T072"), ("20261125T010002000000Z-c8-a2", "cur", "T072-6-gate-post"),
                 ("20261125T010003000000Z-c8-a3", "new", "T073"), ("20261125T010004000000Z-c8-a4", "new", "T072"),
                 ("20261125T010004000000Z-c8-a4", "cur", "T072"), ("20261125T010005000000Z-c8-a5", "cur", "T0721"),
                 ("x-no-time", "cur", "T072"))
#: 改动之前的内核（c7a56168）在 build_inbox 的信箱上答 --task 的输出：（argv, stdout 的 UTF-8 字节数, sha256），ui/r227_old_sample.py 取得
OLD_TASK_ANSWERS = ((["--task", "T072", "--json"], 2155, "aa84e0a9b40d3f48ec0be8c26c135a33b1231fb337956449b25407a67313b56f"),
                    (["--task", "T072"], 404, "769e1d9bc8c739a4f382f3d3fbae806f2818c0382f92b85691cfdbcce8b92ba8"),
                    (["--task", "T074"], 19, "571acaeecd108f2e44f3495b387e1ead5d1c626c261693e34e00d1c8f862447a"))


def build_inbox(mailbox):
    """站主收件箱的夹具：OWNER_LETTERS 七封（from 内核、to 站主，正文是“盒子/文件名的末两位”）；站主 new/ 里另有解析不出的（没有结束的
    ---、不是 UTF-8）、点开头的、大写 .MD、.txt 与目录，都不算；womovie-c8、planner-opus 那里各有一封写给站主的 T072 的信，只在它们自己的
    信箱里。ui/r227_old_sample.py 也用它搭旧内核的样例。"""
    def put(name, box, file, data):
        path = mailbox / "inbox" / name / box / file
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data if isinstance(data, bytes) else data.encode("utf-8"))

    for msg_id, box, task_id in OWNER_LETTERS:
        head = {"from": "内核", "to": "站主", "task-id": task_id, "type": "核验"}
        put("站主", box, msg_id + ".md", letter_text(head, body=[box + "/" + msg_id[-2:]]))
    good = letter_text({"to": "站主"})
    put("站主", "new", "skip-noclose.md", "---" + LF + "task-id: T072" + LF + "正文没有结束线" + LF)
    put("站主", "new", "skip-badutf8.md", good.encode("utf-8") + bytes([0xFF]))
    for file in (".skip-hidden.md", "skip-upper.MD", "skip-notes.txt"):
        put("站主", "new", file, good)
    (mailbox / "inbox" / "站主" / "new" / "skip-dir.md").mkdir()
    put("womovie-c8", "new", "20261125T010000000000Z-c8-w1.md", letter_text({"to": "站主"}))
    put("planner-opus", "cur", "20261125T010006000000Z-planner-p1.md", letter_text({"from": "planner-opus", "to": "站主"}))


class HubInbox(RolesRepo):
    """r3 第 227 轮：config hub letters --to 只读这个收件人的 new/ 与 cur/，给了 --task 取交集；total、unread 数的是匹配的信，
    --unread、--last 只挑交出的几封。"""

    def setUp(self):
        super().setUp()
        self.mailbox = self.repo / ".agent" / "mailbox"

    def inbox(self, *argv):
        """--json 的整份输出：顶层键依次是 INBOX_KEYS、每封恰好十个键。"""
        code, out, err = run_config(["hub", "letters", *argv, "--json"], self.repo)
        self.assertEqual((code, err), (0, ""))
        payload = json.loads(out)
        self.assertEqual(list(payload), INBOX_KEYS)
        self.assertEqual(payload["schema_version"], "hub-inbox.v1")
        for letter in payload["letters"]:
            self.assertEqual(list(letter), LETTER_KEYS)
        return payload

    def picked(self, *argv):
        """（交出的各封的（msg_id, unread, body）, total, unread）。"""
        payload = self.inbox(*argv)
        return ([(letter["msg_id"], letter["unread"], letter["body"]) for letter in payload["letters"]], payload["total"],
                payload["unread"])

    def owner(self, *indexes):
        """OWNER_LETTERS 里这几封的（msg_id, unread, body）。"""
        return [(OWNER_LETTERS[i][0], OWNER_LETTERS[i][1] == "new", OWNER_LETTERS[i][1] + "/" + OWNER_LETTERS[i][0][-2:]) for i in indexes]

    def test_to_gives_that_recipients_new_and_cur_in_file_name_order(self):
        build_inbox(self.mailbox)
        payload = self.inbox("--to", "站主")
        self.assertEqual({key: payload[key] for key in INBOX_KEYS[:-1]}, {
            "schema_version": "hub-inbox.v1", "to": "站主", "task": None, "unread_only": False, "last": None, "total": 7, "unread": 3})
        self.assertEqual(self.picked("--to", "站主"), (self.owner(0, 1, 2, 3, 4, 5, 6), 7, 3))
        first = payload["letters"][0]
        self.assertEqual(first, {"msg_id": OWNER_LETTERS[0][0], "at": "2026-11-25T01:00:01Z", "from": "内核", "to": "站主", "task_id": "T072",
                                 "in_reply_to": "none", "type": "核验", "unread": True, "body": "new/a1", "body_truncated": False})
        # 写给站主却放在别人信箱里的信只在那个收件人名下
        self.assertEqual(self.picked("--to", "womovie-c8")[0], [("20261125T010000000000Z-c8-w1", True, "正文")])
        self.assertEqual(self.picked("--to", "planner-opus")[0], [("20261125T010006000000Z-planner-p1", False, "正文")])
        self.assertEqual(self.picked("--to", "exec-step"), ([], 0, 0))

    def test_letters_that_do_not_parse_or_are_not_md_files_are_skipped_and_not_counted(self):
        build_inbox(self.mailbox)
        new = self.mailbox / "inbox" / "站主" / "new"
        names = sorted(path.name for path in new.iterdir())
        self.assertEqual(names, [".skip-hidden.md", "20261125T010001000000Z-kernel-a1.md", "20261125T010003000000Z-c8-a3.md",
                                 "20261125T010004000000Z-c8-a4.md", "skip-badutf8.md", "skip-dir.md", "skip-noclose.md", "skip-notes.txt",
                                 "skip-upper.MD"])  # 对照：九样东西都在 new/ 里
        letters, total, unread = self.picked("--to", "站主")
        self.assertEqual((len(letters), total, unread), (7, 7, 3))
        self.assertFalse(any(msg_id.startswith(("skip", ".skip")) for msg_id, _unread, _body in letters))

    def test_to_and_task_take_the_intersection(self):
        build_inbox(self.mailbox)
        payload = self.inbox("--to", "站主", "--task", "T072")
        self.assertEqual((payload["to"], payload["task"]), ("站主", "T072"))
        self.assertEqual(self.picked("--to", "站主", "--task", "T072"), (self.owner(0, 1, 3, 4, 6), 5, 2))
        self.assertEqual(self.picked("--task", "T0721", "--to", "站主"), (self.owner(5), 1, 0))
        self.assertEqual(self.picked("--to", "站主", "--task", "T073"), (self.owner(2), 1, 1))
        self.assertEqual(self.picked("--to", "站主", "--task", "T074"), ([], 0, 0))
        self.assertEqual(self.picked("--to", "womovie-c8", "--task", "T073"), ([], 0, 0))

    def test_unread_keeps_only_the_letters_in_new_and_the_counts_stay(self):
        build_inbox(self.mailbox)
        payload = self.inbox("--to", "站主", "--unread")
        self.assertEqual((payload["unread_only"], payload["last"]), (True, None))
        self.assertEqual(self.picked("--to", "站主", "--unread"), (self.owner(0, 2, 3), 7, 3))
        self.assertEqual(self.picked("--to", "站主", "--unread", "--task", "T072"), (self.owner(0, 3), 5, 2))
        self.assertEqual(self.picked("--to", "站主", "--unread", "--task", "T0721"), ([], 1, 0))

    def test_last_keeps_the_newest_n_still_oldest_first(self):
        build_inbox(self.mailbox)
        self.assertEqual(self.picked("--to", "站主", "--last", "2"), (self.owner(5, 6), 7, 3))
        self.assertEqual(self.picked("--to", "站主", "--last", "1"), (self.owner(6), 7, 3))
        for count in ("7", "8", "1000"):  # 等于、多于封数：全给
            self.assertEqual(self.picked("--to", "站主", "--last", count), (self.owner(0, 1, 2, 3, 4, 5, 6), 7, 3), count)
        payload = self.inbox("--to", "站主", "--last", "002")  # 前导 0 照算，交出的是整数
        self.assertEqual((payload["last"], [letter["msg_id"] for letter in payload["letters"]]), (2, [OWNER_LETTERS[5][0], OWNER_LETTERS[6][0]]))
        long_two = "0" * 4999 + "2"  # 去掉前导 0 是 2：照样认
        self.assertEqual(self.inbox("--to", "站主", "--last", long_two)["last"], 2)
        # 先挑未读、再取最后 N 封；先按主任务筛
        self.assertEqual(self.picked("--to", "站主", "--unread", "--last", "2"), (self.owner(2, 3), 7, 3))
        self.assertEqual(self.picked("--to", "站主", "--task", "T072", "--unread", "--last", "1"), (self.owner(3), 5, 2))
        self.assertEqual(self.picked("--to", "站主", "--task", "T072", "--last", "3"), (self.owner(3, 4, 6), 5, 2))

    def test_the_text_lists_one_line_per_letter_and_always_ends_with_the_counts(self):
        build_inbox(self.mailbox)
        self.assertEqual(run_config(["hub", "letters", "--to", "站主", "--task", "T072"], self.repo), (0, LF.join([
            "2026-11-25T01:00:01Z 内核 → 站主 核验 T072（未读）",
            "2026-11-25T01:00:02Z 内核 → 站主 核验 T072-6-gate-post",
            "2026-11-25T01:00:04Z 内核 → 站主 核验 T072（未读）",
            "2026-11-25T01:00:04Z 内核 → 站主 核验 T072",
            "x-no-time 内核 → 站主 核验 T072",
            "站主：共 5 封，未读 2 封"]) + LF, ""))
        self.assertEqual(run_config(["hub", "letters", "--to", "站主", "--unread", "--last", "1"], self.repo), (0, LF.join([
            "2026-11-25T01:00:04Z 内核 → 站主 核验 T072（未读）", "站主：共 7 封，未读 3 封"]) + LF, ""))
        # 一封都不交时只有计数那一行
        self.assertEqual(run_config(["hub", "letters", "--to", "站主", "--task", "T0721", "--unread"], self.repo),
                         (0, "站主：共 1 封，未读 0 封" + LF, ""))
        self.assertEqual(run_config(["hub", "letters", "--to", "jev-judge"], self.repo), (0, "jev-judge：共 0 封，未读 0 封" + LF, ""))

    def test_without_a_mailbox_the_counts_are_0_and_exit_0(self):
        self.write({"runtimes": {"pi": {"adapter": "nope"}}})  # 配置无效也照答：不读配置
        with kit_config.ConfigLock(pd.Repo.discover(str(self.repo))):  # 不拿配置锁：锁被占着也不等
            self.assertEqual(self.picked("--to", "站主"), ([], 0, 0))
            self.assertEqual(self.picked("--to", "站主", "--task", "T072", "--unread", "--last", "5"), ([], 0, 0))
            self.assertEqual(run_config(["hub", "letters", "--to", "站主"], self.repo), (0, "站主：共 0 封，未读 0 封" + LF, ""))
            build_inbox(self.mailbox)
            self.assertEqual(self.picked("--to", "站主")[1:], (7, 3))

    def test_nothing_in_the_mailbox_is_moved_or_changed(self):
        build_inbox(self.mailbox)

        def snapshot():
            return sorted((str(path.relative_to(self.mailbox)), path.read_bytes() if path.is_file() else None)
                          for path in self.mailbox.rglob("*"))

        before = snapshot()
        self.assertIn((str(Path("inbox", "站主", "new", "20261125T010001000000Z-kernel-a1.md")), letter_text(
            {"from": "内核", "to": "站主", "task-id": "T072", "type": "核验"}, body=["new/a1"]).encode("utf-8")), before)
        for argv in (["--to", "站主"], ["--to", "站主", "--unread"], ["--to", "站主", "--last", "1", "--json"], ["--to", "womovie-c8", "--json"]):
            self.assertEqual(run_config(["hub", "letters", *argv], self.repo)[0], 0, argv)
        self.assertEqual(snapshot(), before)
        self.assertEqual(self.picked("--to", "站主")[2], 3)  # 读过之后照旧未读

    def test_usage_errors_are_checked_in_order_before_the_repository(self):
        neither = "要给 --task 或 --to（两个都给就取交集）"
        alone = "--unread、--last 只能和 --to 一起用"

        def stranger(value):
            return "收件人只能是 %s 之一：%s" % ("、".join(INBOX_RECIPIENTS), value)

        def bad_last(value):
            return "--last 要是 1 到 1000 的整数（只写 ASCII 数字）：%s" % value

        cases = [([], neither), (["--unread"], neither), (["--last", "5"], neither), (["--last", "abc"], neither),
                 (["--task", "T072", "--unread"], alone), (["--task", "T072", "--last", "5"], alone),
                 (["--task", "T07", "--unread"], alone),  # 组合先于取值
                 (["--to", "站主", "--task", "T07"], "任务号要是 T 加 3 到 6 位数字：T07"),
                 (["--to", "nobody", "--task", "T07"], "任务号要是 T 加 3 到 6 位数字：T07"),  # 任务号先于收件人
                 (["--to", "nobody", "--last", "0"], stranger("nobody"))]  # 收件人先于封数
        cases += [(["--to", value], stranger(value)) for value in ("nobody", "站主 ", " 站主", "Womovie-c8", "", "stranger", "owner")]
        long_values = ("0" * 4999 + "1001", "1" * 5000)  # 位数多的不交给 int()，照样是用法错误
        cases += [(["--to", "站主", "--last", value], bad_last(value)) for value in (
            "0", "000", "1001", "abc", " 5", "5 ", "+5", "-1", "1_0", "5.0", "1e3", "", chr(0x665), chr(0xFF15)) + long_values]
        for argv, message in cases:
            for flags in ([], ["--json"]):
                self.assertEqual(run_config(["hub", "letters", *argv, *flags], self.repo), (2, "", "ERROR: %s" % message + LF), argv)
        self.assertTrue(stranger("x").startswith("收件人只能是 womovie-c8、planner-opus、contract-glm、gate-sonnet、audit-sonnet、exec-step、jev-judge、站主 之一"))
        plain = self.work / "plain"
        plain.mkdir()
        for argv, message in (([], neither), (["--to", "nobody"], stranger("nobody")), (["--to", "站主", "--last", "0"], bad_last("0"))):
            self.assertEqual(run_config(["hub", "letters", *argv], plain), (2, "", "ERROR: %s" % message + LF), argv)
        self.assertIn("不在 Git 仓库里", run_config(["hub", "letters", "--to", "站主"], plain)[2])

    def test_task_alone_answers_byte_for_byte_as_before(self):
        # 只给 --task：照旧是 hub-letters.v1 的三个键、各收件人的信都读；整份输出与改动之前的内核逐字节相同（OLD_TASK_ANSWERS）
        build_inbox(self.mailbox)
        code, out, err = run_config(["hub", "letters", "--task", "T072", "--json"], self.repo)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["schema_version", "task", "letters"])
        self.assertEqual([letter["msg_id"][-2:] for letter in payload["letters"]], ["w1", "a1", "a2", "a4", "a4", "p1", "me"])
        for argv, size, digest in OLD_TASK_ANSWERS:
            code, out, err = run_config(["hub", "letters", *argv], self.repo)
            data = out.encode("utf-8")
            self.assertEqual((code, err, len(data), hashlib.sha256(data).hexdigest()), (0, "", size, digest), argv)


#: config hub metrics（r3 第 228 轮，界面的“用量按工人”）：--json 的顶层键与各行的键依次是这几个
METRICS_KEYS = ["schema_version", "agents", "tasks", "totals"]
METRICS_AGENT_KEYS = ["agent", "turns", "seconds", "cost_usd", "cost_turns", "deliver_refusals", "prompt_tokens", "cache_read_tokens",
                      "output_tokens"]
METRICS_TASK_KEYS = ["task", "turns", "seconds", "cost_usd", "cost_turns", "exec_attempts", "exec_seconds"]
METRICS_TOTAL_KEYS = ["turns", "seconds", "cost_usd", "cost_turns", "prompt_tokens", "output_tokens", "exec_attempts", "exec_seconds"]
#: 空 hub 的汇总：一个回合、一个 attempt 都没有
EMPTY_TOTALS = {"turns": 0, "seconds": 0.0, "cost_usd": None, "cost_turns": 0, "prompt_tokens": None, "output_tokens": None,
                "exec_attempts": 0, "exec_seconds": 0.0}
EMPTY_TABLE = "工人回合合计：0 个，0.0 分钟，0.00 美元（回报了花费的部分），token：读上下文 未记、输出 未记（回报了用量的部分）" + LF


def put_turn(mailbox, agent, turn_id, session_key, seconds, cost=None, legacy=False, **extra):
    """一个回合的 result.json（turns/<工人>/<回合>/result.json，kit_hub 的 TurnRunner 写的那份里 turn_metrics 读的几个键）。带花费的
    缺省另记 session_cost_usd（第 16 轮之后的记录，花费就是这一回合的）；legacy 的不记，花费是会话累计值，turn_metrics 按会话相减。"""
    record = dict({"turn_id": turn_id, "agent": agent, "session_key": session_key, "session_id": "s-" + agent,
                   "wall_seconds": seconds, "cost_usd": cost}, **extra)
    if cost is not None and not legacy:
        record["session_cost_usd"] = cost
    path = mailbox / "turns" / agent / turn_id / "result.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")


def build_metrics(mailbox, ledger=True):
    """回合与执行端的夹具：九个回合，按 turn_id 排是 a、b、c、e、d、f、g、h、i（e 的 T999 先于 d 的 T0999 出现：任务号一样大时按名字排，
    不按出现的先后）。womovie-c8 四个（带花费的两个、按会话累计的两个：0.125 与
    0.375，换算成 0.125 与 0.25；只有 a 有 usage 与交差退回），planner-opus 一个只有花费，contract-glm 一个 usage 里有不是整数的值，
    gate-sonnet 一个交差退回 0 次、没有花费，名册外的 zeta-old、alpha-old 各一个（alpha-old 的 session_key 是空的，主任务记成 ?）。
    ledger 为真时账本里有 T072 的两个 attempt（1800 与 600 秒）、只在账本里的 T078 一个（330 秒）与 T1000 一个没结束的。"""
    put_turn(mailbox, "womovie-c8", "20261125T010000Z-a", "T072", 60.5, 0.25, deliver_refusals=1,
             usage={"input": 1000, "cacheRead": 500, "cacheWrite": 100, "output": 200})
    put_turn(mailbox, "gate-sonnet", "20261125T010100Z-b", "T072-3-gate-pre", 120.25, deliver_refusals=0,
             usage={"input": 4000, "cacheRead": 6000, "output": 900})
    put_turn(mailbox, "womovie-c8", "20261125T010200Z-c", "T1000", 30.125, 0.5)
    put_turn(mailbox, "contract-glm", "20261125T010450Z-d", "T0999-2-contract", 10, usage={"input": 5000, "cacheRead": True, "output": 1.5})
    put_turn(mailbox, "zeta-old", "20261125T010400Z-e", "T999-1-plan", 1)
    put_turn(mailbox, "alpha-old", "20261125T010500Z-f", "", 2)
    put_turn(mailbox, "planner-opus", "20261125T010600Z-g", "T072-1-plan", 15, 1.0)
    put_turn(mailbox, "womovie-c8", "20261125T010700Z-h", "T999", 4, 0.125, legacy=True)
    put_turn(mailbox, "womovie-c8", "20261125T010800Z-i", "T999", 8, 0.375, legacy=True)
    if not ledger:
        return
    events = [("exec.started", "T072", "r1", "2026-11-25T02:00:00Z"), ("exec.finished", "T072", "r1", "2026-11-25T02:30:00Z"),
              ("exec.started", "T078", "r3", "2026-11-25T04:00:00Z"), ("exec.started", "T072", "r2", "2026-11-25T03:00:00Z"),
              ("exec.finished", "T072", "r2", "2026-11-25T03:10:00Z"), ("exec.finished", "T078", "r3", "2026-11-25T04:05:30Z"),
              ("exec.started", "T1000", "r4", "2026-11-25T05:00:00Z")]
    path = mailbox / "ledger" / "events.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps({"event": event, "task": task, "run_dir": run_dir, "at": at}) + LF
                            for event, task, run_dir, at in events), encoding="utf-8")


def agent_row(agent, turns, seconds, cost, cost_turns, refusals, prompt, cache_read, output):
    return dict(zip(METRICS_AGENT_KEYS, (agent, turns, seconds, cost, cost_turns, refusals, prompt, cache_read, output)))


def task_row(task, turns, seconds, cost, cost_turns, attempts, exec_seconds):
    return dict(zip(METRICS_TASK_KEYS, (task, turns, seconds, cost, cost_turns, attempts, exec_seconds)))


#: build_metrics 的夹具上的汇总（按上面的说明逐项算：用时、花费都选了二进制下精确的值）
METRICS_AGENTS = [agent_row("womovie-c8", 4, 102.625, 1.125, 4, 1, 1600, 500, 200),
                  agent_row("planner-opus", 1, 15.0, 1.0, 1, None, None, None, None),
                  agent_row("contract-glm", 1, 10.0, None, 0, None, 5000, 0, 0),
                  agent_row("gate-sonnet", 1, 120.25, None, 0, 0, 10000, 6000, 900),
                  agent_row("alpha-old", 1, 2.0, None, 0, None, None, None, None),
                  agent_row("zeta-old", 1, 1.0, None, 0, None, None, None, None)]
METRICS_TASKS = [task_row("T072", 3, 195.75, 1.25, 2, 2, 2400.0), task_row("T078", 0, 0.0, None, 0, 1, 330.0),
                 task_row("T0999", 1, 10.0, None, 0, 0, 0.0), task_row("T999", 3, 13.0, 0.375, 2, 0, 0.0),
                 task_row("T1000", 1, 30.125, 0.5, 1, 0, 0.0), task_row("?", 1, 2.0, None, 0, 0, 0.0)]
METRICS_TOTALS = {"turns": 9, "seconds": 250.875, "cost_usd": 2.125, "cost_turns": 5, "prompt_tokens": 16600, "output_tokens": 1100,
                  "exec_attempts": 3, "exec_seconds": 2730.0}


class HubMetrics(RolesRepo):
    """r3 第 228 轮：config hub metrics 照 kit_hub 的 turn_metrics、exec_metrics 按工人、按主任务与全部加总（hub-metrics.v1），文字照
    kit_hub.py metrics 的表；只读回合记录与账本，不读配置、不拿锁。"""

    def setUp(self):
        super().setUp()
        self.mailbox = self.repo / ".agent" / "mailbox"

    def metrics(self):
        """--json 的整份输出：顶层键与各行的键都照次序。"""
        code, out, err = run_config(["hub", "metrics", "--json"], self.repo)
        self.assertEqual((code, err), (0, ""))
        payload = json.loads(out)
        self.assertEqual(list(payload), METRICS_KEYS)
        self.assertEqual(payload["schema_version"], "hub-metrics.v1")
        self.assertEqual([list(row) for row in payload["agents"]], [METRICS_AGENT_KEYS] * len(payload["agents"]))
        self.assertEqual([list(row) for row in payload["tasks"]], [METRICS_TASK_KEYS] * len(payload["tasks"]))
        self.assertEqual(list(payload["totals"]), METRICS_TOTAL_KEYS)
        # 用时照原值加总，交的是浮点：一个回合、一个 attempt 都没有时也写 0.0（json.loads 读成 float，写成 0 就是 int）
        for row in payload["agents"] + payload["tasks"] + [payload["totals"]]:
            self.assertIsInstance(row["seconds"], float, row)
        for row in payload["tasks"] + [payload["totals"]]:
            self.assertIsInstance(row["exec_seconds"], float, row)
        return payload

    def hub_table(self):
        """kit_hub.py metrics（不带 --json）的文字表：在同一个进程里照 kit_hub 的命令行跑 cmd_metrics。"""
        import kit_hub  # noqa: PLC0415
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            args = kit_hub.build_parser().parse_args(["--repo", str(self.repo), "metrics"])
            self.assertEqual(args.func(args), 0)
        return out.getvalue()

    def test_an_empty_hub_answers_zeros_and_nulls_without_reading_the_config(self):
        self.write({"runtimes": {"pi": {"adapter": "nope"}}})  # 配置无效也照答：不读配置
        with kit_config.ConfigLock(pd.Repo.discover(str(self.repo))):  # 不拿配置锁：锁被占着也不等
            self.assertEqual(self.metrics(), {"schema_version": "hub-metrics.v1", "agents": [], "tasks": [], "totals": EMPTY_TOTALS})
            self.assertEqual(run_config(["hub", "metrics"], self.repo), (0, EMPTY_TABLE, ""))
        self.assertFalse(self.mailbox.exists())  # 没有信箱时不建
        self.assertEqual(self.hub_table(), EMPTY_TABLE)

    def test_turns_without_exec_records_follow_the_roster_then_names_and_task_numbers(self):
        build_metrics(self.mailbox, ledger=False)
        payload = self.metrics()
        # 工人照名册（womovie-c8、planner-opus、contract-glm、gate-sonnet……），名册外的 alpha-old、zeta-old 按名字排在后面
        self.assertEqual(payload["agents"], METRICS_AGENTS)
        # 主任务按任务号排（T0999 与 T999 一样大时按名字），? 排在最后；没有执行端记录时两项是 0
        self.assertEqual([row["task"] for row in payload["tasks"]], ["T072", "T0999", "T999", "T1000", "?"])
        self.assertEqual(payload["tasks"], [dict(row, exec_attempts=0, exec_seconds=0.0) for row in METRICS_TASKS if row["task"] != "T078"])
        self.assertEqual(payload["totals"], dict(METRICS_TOTALS, exec_attempts=0, exec_seconds=0.0))

    def test_exec_records_add_attempts_and_seconds_and_a_row_for_a_task_with_only_exec(self):
        build_metrics(self.mailbox)
        payload = self.metrics()
        self.assertEqual(payload["tasks"], METRICS_TASKS)
        self.assertEqual(payload["totals"], METRICS_TOTALS)
        self.assertEqual(payload["agents"], METRICS_AGENTS)  # 执行端不在回合记录里，各工人照旧

    def test_costs_and_tokens_count_only_the_turns_that_reported_them(self):
        build_metrics(self.mailbox)
        agents = {row["agent"]: row for row in self.metrics()["agents"]}
        # 部分回报：womovie-c8 四个回合都有花费（两个按会话累计的换算成这一回合的），只有一个有 usage 与交差退回
        self.assertEqual([agents["womovie-c8"][key] for key in ("cost_usd", "cost_turns", "deliver_refusals", "prompt_tokens")],
                         [1.125, 4, 1, 1600])
        # 全不回报：花费是 null、回合数是 0；交差退回 0 次照算 0，不当成没回报
        self.assertEqual([agents["gate-sonnet"][key] for key in ("cost_usd", "cost_turns", "deliver_refusals")], [None, 0, 0])
        self.assertEqual([agents["planner-opus"][key] for key in METRICS_AGENT_KEYS[5:]], [None, None, None, None])
        # usage 里不是整数的值（True、1.5）照 turn_metrics 记 0：有 usage 就不是 null
        self.assertEqual([agents["contract-glm"][key] for key in METRICS_AGENT_KEYS[6:]], [5000, 0, 0])

    def test_the_text_is_the_kit_hub_metrics_table(self):
        build_metrics(self.mailbox)
        code, out, err = run_config(["hub", "metrics"], self.repo)
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(out, self.hub_table())
        self.assertIn("| womovie-c8 | 2 | 0.2 | 0.38 | 未记 | 未记 | 未记 | 未记 | 未记 | 未记 |" + LF, out)  # T999 的两个回合
        self.assertIn("| 执行端（调度器 run） | 2 个 attempt | 40.0 | 见 pi_dispatch metrics |" + LF, out)
        self.assertTrue(out.startswith("## ?" + LF), out[:40])  # 表照 kit_hub 按文字排，? 在最前
        self.assertTrue(out.endswith("工人回合合计：9 个，4.2 分钟，2.12 美元（回报了花费的部分），token：读上下文 1.7 万、输出 0.1 万（回报了用量的部分）" + LF))

    def test_nothing_in_the_mailbox_is_written(self):
        build_metrics(self.mailbox)

        def snapshot():
            return sorted((str(path.relative_to(self.mailbox)), path.read_bytes() if path.is_file() else None)
                          for path in self.mailbox.rglob("*"))

        before = snapshot()
        self.assertEqual(len([name for name, data in before if data is not None]), 10)  # 九个 result.json 与账本
        for argv in (["hub", "metrics"], ["hub", "metrics", "--json"]):
            self.assertEqual(run_config(argv, self.repo)[0], 0, argv)
        self.assertEqual(snapshot(), before)

    def test_outside_a_repository_and_without_kit_hub(self):
        plain = self.work / "plain"
        plain.mkdir()
        code, out, err = run_config(["hub", "metrics", "--json"], plain)
        self.assertEqual((code, out), (2, ""))
        self.assertIn("ERROR: 不在 Git 仓库里", err)
        # kit 装进别的仓库时不带 kit_hub.py：报一行错，不冒堆栈
        with mock.patch.dict(sys.modules, {"kit_hub": None}):
            self.assertEqual(run_config(["hub", "metrics", "--json"], self.repo),
                             (1, "", "ERROR: config hub metrics 要用 hub 的内核（scripts/kit_hub.py），这个 kit 里没有" + LF))


#: config hub turns（r3 第 236 轮）：--json 的顶层键、每回合的键与 totals 的键依次是这几个
TURNS_KEYS = ["schema_version", "task", "turns", "totals", "truncated"]
TURN_KEYS = ["turn_id", "session_key", "agent", "started_at", "finished_at", "seconds", "exit_code", "output_ok", "timed_out", "violations",
             "deliver_refusals", "cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens", "adapter", "model_requested", "models",
             "binding_profile", "effort_requested", "effort_mapped", "effort_effective", "quizs_fallback"]
TURNS_TOTAL_KEYS = METRICS_TASK_KEYS[1:]
#: kit_hub.py metrics --json 每回合的键：turn_metrics 不带 detail 时一个不多
METRICS_ROW_KEYS = ["task", "agent", "seconds", "cost_usd", "deliver_refusals", "thinking_chars", "thinking_tokens", "prompt_tokens",
                    "cache_read_tokens", "output_tokens"]
#: build_turns 里 T072 的回合，按 turn_id（a、b、g 来自 build_metrics，j 到 m 是记录齐全的）
T072_TURNS = ["20261125T010000Z-a", "20261125T010100Z-b", "20261125T010600Z-g", "20261125T011000Z-j", "20261125T011200Z-k",
              "20261125T011300Z-l", "20261125T011400Z-m"]
#: T072 的合计：用时 60.5 + 120.25 + 15 + 90.5 + 600 + 2.25 + 30，花费 a、g、l、m 的 0.25 + 1.0 + 0.125 + 0.5，执行端是账本里的两个 attempt
T072_TOTALS = {"turns": 7, "seconds": 918.5, "cost_usd": 1.875, "cost_turns": 4, "exec_attempts": 2, "exec_seconds": 2400.0}


def stamp(minute, seconds):
    """回合的起止（照内核的 utc_now 写法）：01:<minute>:00Z 开始，seconds 秒之后结束（都在同一个小时里）。"""
    end = minute * 60 + int(seconds)
    return {"started_at": "2026-11-25T01:%02d:00Z" % minute, "finished_at": "2026-11-25T01:%02d:%02dZ" % (end // 60, end % 60)}


def build_turns(mailbox):
    """build_metrics 的九个回合与账本，再加 T072 的五个记录齐全的回合（j 到 m）与 T0721 的一个（任务号只差一位，不算 T072 的）：
    j 门禁前段交上了（quizs、档位三值都有）；k 审核前段跑满时限、output_error 有字（pi，没有 effort_mapped 这一项，退回过替补）；l 是 JEV
    阶段的、带花费；m 规划端越权两条（output_error 是 None 照样没交上）、退出 1。"""
    build_metrics(mailbox)
    put_turn(mailbox, "gate-sonnet", "20261125T011000Z-j", "T072-3-gate-pre", 90.5, deliver_refusals=0, exit_code=0, timed_out=False,
             output_error=None, violations=[], adapter="quizs", model_requested="glm-5.3", models=["glm-5.3"], binding_profile="quizs-glm",
             effort_requested="high", effort_mapped="high", effort_effective="high", usage={"input": 3000, "cacheRead": 2000, "output": 400},
             **stamp(10, 90.5))
    put_turn(mailbox, "audit-sonnet", "20261125T011200Z-k", "T072-4-audit-pre", 600.0, exit_code=None, timed_out=True,
             output_error="这一回合跑满时限", violations=[], adapter="pi", model_requested="MiniMax-M3.1-Flash",
             models=["minimax/MiniMax-M3.1-Flash"], binding_profile=None, effort_requested="max", effort_effective=None,
             quizs_fallback="证书过期，退回 pi", **stamp(12, 600))
    put_turn(mailbox, "jev-judge", "20261125T011300Z-l", "T072-3j-jev", 2.25, 0.125, exit_code=0, timed_out=False, output_error=None,
             violations=[], **stamp(13, 2.25))
    put_turn(mailbox, "planner-opus", "20261125T011400Z-m", "T072-1-plan", 30.0, 0.5, exit_code=1, timed_out=False, output_error=None,
             violations=["写到了工作区之外", "bash 碰了主工作区"], **stamp(14, 30))
    put_turn(mailbox, "contract-glm", "20261125T011500Z-n", "T0721-2-contract", 5, **stamp(15, 5))


class HubTurns(RolesRepo):
    """r3 第 236 轮：config hub turns 交一个主任务（连同它九个阶段的）或一个阶段的逐回合记录（hub-turns.v1）。每回合的用时、花费与 token
    出自 kit_hub.turn_metrics（同 config hub metrics），合计同 metrics 的 tasks 一行；只读回合记录与账本，不读配置、不拿锁。"""

    def setUp(self):
        super().setUp()
        self.mailbox = self.repo / ".agent" / "mailbox"

    def turns(self, *argv):
        """--json 的整份输出：顶层、每回合与 totals 的键都照次序，用时是浮点。"""
        code, out, err = run_config(["hub", "turns", *argv, "--json"], self.repo)
        self.assertEqual((code, err), (0, ""), argv)
        payload = json.loads(out)
        self.assertEqual(list(payload), TURNS_KEYS)
        self.assertEqual(payload["schema_version"], "hub-turns.v1")
        self.assertEqual([list(turn) for turn in payload["turns"]], [TURN_KEYS] * len(payload["turns"]))
        self.assertEqual(list(payload["totals"]), TURNS_TOTAL_KEYS)
        for row in payload["turns"] + [payload["totals"]]:
            self.assertIsInstance(row["seconds"], float, row)
        self.assertIsInstance(payload["totals"]["exec_seconds"], float)
        return payload

    def test_an_unregistered_task_answers_empty_without_reading_the_config(self):
        # 同 hub letters：没登记、没有回合的主任务照答空的，退出 0；配置无效、配置锁被占着也照答，没有信箱时不建
        self.write({"runtimes": {"pi": {"adapter": "nope"}}})
        with kit_config.ConfigLock(pd.Repo.discover(str(self.repo))):
            self.assertEqual(self.turns("--task", "T999"), {
                "schema_version": "hub-turns.v1", "task": "T999", "turns": [],
                "totals": {"turns": 0, "seconds": 0.0, "cost_usd": None, "cost_turns": 0, "exec_attempts": 0, "exec_seconds": 0.0},
                "truncated": False})
            self.assertEqual(run_config(["hub", "turns", "--task", "T999"], self.repo),
                             (0, "T999 合计：0 个回合，0.0 分钟，花费未回报；执行端 0 个 attempt，0.0 分钟" + LF, ""))
        self.assertFalse(self.mailbox.exists())
        build_turns(self.mailbox)
        self.assertEqual(self.turns("--task", "T5000")["turns"], [])  # 有别的主任务的回合时也一样
        self.assertEqual(self.turns("--task", "T5000-3-gate-pre")["totals"]["turns"], 0)

    def test_a_main_task_has_its_own_and_its_stage_turns_in_turn_order(self):
        build_turns(self.mailbox)
        payload = self.turns("--task", "T072")
        self.assertEqual(payload["task"], "T072")
        # 协调人（session_key 就是 T072）与各阶段的回合按 turn_id 排；T0721 的不算
        self.assertEqual([turn["turn_id"] for turn in payload["turns"]], T072_TURNS)
        self.assertEqual(payload["totals"], T072_TOTALS)
        self.assertIs(payload["truncated"], False)
        rows = {turn["turn_id"][-1]: turn for turn in payload["turns"]}
        self.assertEqual(rows["j"], dict(zip(TURN_KEYS, (
            "20261125T011000Z-j", "T072-3-gate-pre", "gate-sonnet", "2026-11-25T01:10:00Z", "2026-11-25T01:11:30Z", 90.5, 0, True, False, 0,
            0, None, 5000, 2000, 400, "quizs", "glm-5.3", ["glm-5.3"], "quizs-glm", "high", "high", "high", None))))
        # 早先的记录没有这些项：照记录给 None，不编
        self.assertEqual(rows["a"], dict(dict.fromkeys(TURN_KEYS), turn_id="20261125T010000Z-a", session_key="T072", agent="womovie-c8",
                                         seconds=60.5, deliver_refusals=1, cost_usd=0.25, prompt_tokens=1600, cache_read_tokens=500,
                                         output_tokens=200))
        self.assertEqual([rows["k"][key] for key in ("exit_code", "timed_out", "adapter", "models", "binding_profile", "effort_requested",
                                                    "effort_mapped", "effort_effective", "quizs_fallback")],
                         [None, True, "pi", ["minimax/MiniMax-M3.1-Flash"], None, "max", None, None, "证书过期，退回 pi"])

    def test_output_ok_and_violations_come_from_the_record(self):
        build_turns(self.mailbox)
        rows = {turn["turn_id"][-1]: turn for turn in self.turns("--task", "T072")["turns"]}
        # output_error 是 None、没有越权才算交上；越权只交条数；记录里没有 output_error、violations 的是 None
        self.assertEqual([(key, rows[key]["output_ok"], rows[key]["violations"]) for key in "abgjklm"],
                         [("a", None, None), ("b", None, None), ("g", None, None), ("j", True, 0), ("k", False, 0), ("l", True, 0),
                          ("m", False, 2)])
        code, out, _err = run_config(["hub", "turns", "--task", "T072", "--json"], self.repo)
        self.assertNotIn("写到了工作区之外", out)
        self.assertNotIn("跑满时限", out)

    def test_the_numbers_are_the_metrics_numbers(self):
        import kit_hub  # noqa: PLC0415
        build_turns(self.mailbox)
        code, out, _err = run_config(["hub", "metrics", "--json"], self.repo)
        tasks = [row for row in json.loads(out)["tasks"] if row["task"] != "?"]
        self.assertEqual([row["task"] for row in tasks], ["T072", "T078", "T0721", "T0999", "T999", "T1000"])
        hub = kit_hub.Hub(self.repo)
        plain, detailed = kit_hub.turn_metrics(hub), kit_hub.turn_metrics(hub, detail=True)
        # 带 detail 只多几项、前面各项不变；不带时一个键不多（kit_hub.py metrics --json 照旧）
        self.assertEqual([{key: row[key] for key in METRICS_ROW_KEYS} for row in detailed], plain)
        self.assertEqual({tuple(row) for row in plain}, {tuple(METRICS_ROW_KEYS)})
        metrics_rows = {row["turn_id"]: row for row in detailed}
        for row in tasks:
            payload = self.turns("--task", row["task"])
            # 合计就是 metrics 那个主任务的一行（去掉 task），各回合的用时、花费与 token 就是 turn_metrics 的
            self.assertEqual(payload["totals"], {key: value for key, value in row.items() if key != "task"}, row["task"])
            for turn in payload["turns"]:
                self.assertEqual([turn[key] for key in METRICS_ROW_KEYS[2:5] + METRICS_ROW_KEYS[7:]],
                                 [metrics_rows[turn["turn_id"]][key] for key in METRICS_ROW_KEYS[2:5] + METRICS_ROW_KEYS[7:]])

    def test_a_stage_subtask_has_only_that_stage(self):
        build_turns(self.mailbox)
        gate = self.turns("--task", "T072-3-gate-pre")
        self.assertEqual((gate["task"], [turn["turn_id"][-1] for turn in gate["turns"]]), ("T072-3-gate-pre", ["b", "j"]))
        # 执行端的 attempt 记在主任务上：别的阶段是 0 与 0.0，5-exec 才算（它没有工人回合）
        self.assertEqual(gate["totals"], {"turns": 2, "seconds": 210.75, "cost_usd": None, "cost_turns": 0, "exec_attempts": 0,
                                          "exec_seconds": 0.0})
        self.assertEqual(self.turns("--task", "T072-5-exec")["totals"], {"turns": 0, "seconds": 0.0, "cost_usd": None, "cost_turns": 0,
                                                                         "exec_attempts": 2, "exec_seconds": 2400.0})
        self.assertEqual([turn["turn_id"][-1] for turn in self.turns("--task", "T072-3j-jev")["turns"]], ["l"])
        plan = self.turns("--task", "T072-1-plan")
        self.assertEqual(([turn["turn_id"][-1] for turn in plan["turns"]], plan["totals"]["cost_usd"], plan["totals"]["seconds"]),
                         (["g", "m"], 1.5, 45.0))
        self.assertEqual(self.turns("--task", "T072-7-audit-post")["turns"], [])

    def test_last_keeps_the_latest_turns_and_says_truncated(self):
        build_turns(self.mailbox)
        payload = self.turns("--task", "T072", "--last", "2")
        self.assertEqual(([turn["turn_id"] for turn in payload["turns"]], payload["truncated"]), (T072_TURNS[-2:], True))
        self.assertEqual(payload["totals"], T072_TOTALS)  # 合计照旧数全部
        for last, truncated in (("6", True), ("7", False), ("007", False), ("1000", False)):
            payload = self.turns("--task", "T072", "--last", last)
            self.assertEqual((len(payload["turns"]), payload["truncated"]), (min(int(last), 7), truncated), last)
        code, out, err = run_config(["hub", "turns", "--task", "T072", "--last", "2"], self.repo)
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(out, LF.join([
            "## T072",
            "| 回合 | 阶段 | 工人 | 开始 | 分钟 | 退出码 | 交出 | 超时 | 越权 | 交差退回 | 美元 | 读上下文 token | 其中缓存读 | 输出 token |",
            "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
            "| 20261125T011300Z-l | T072-3j-jev | jev-judge | 2026-11-25T01:13:00Z | 0.0 | 0 | 是 | 否 | 0 | 未记 | 0.12 | 未记 | 未记 | 未记 |",
            "| 20261125T011400Z-m | T072-1-plan | planner-opus | 2026-11-25T01:14:00Z | 0.5 | 1 | 否 | 否 | 2 | 未记 | 0.50 | 未记 | 未记 | 未记 |",
            "",
            "T072 合计：7 个回合，15.3 分钟，1.88 美元（回报了花费的 4 个回合）；执行端 2 个 attempt，40.0 分钟（表里只列了最后 2 个回合）", ""]))

    def test_the_text_table_has_a_row_per_turn(self):
        build_turns(self.mailbox)
        code, out, err = run_config(["hub", "turns", "--task", "T072"], self.repo)
        self.assertEqual((code, err), (0, ""))
        lines = out.split(LF)
        self.assertEqual(len(lines), 3 + 7 + 3)  # 标题、表头两行、七个回合、空行、合计与末尾的换行
        self.assertEqual(lines[3], "| 20261125T010000Z-a | T072 | womovie-c8 | - | 1.0 | - | - | - | - | 1 | 0.25 | 0.2 万 | 0.1 万 | 0.0 万 |")
        self.assertEqual(lines[7], "| 20261125T011200Z-k | T072-4-audit-pre | audit-sonnet | 2026-11-25T01:12:00Z | 10.0 | - | 否 | 是 | 0 "
                                   "| 未记 | 未回报 | 未记 | 未记 | 未记 |")
        self.assertEqual(lines[-2], "T072 合计：7 个回合，15.3 分钟，1.88 美元（回报了花费的 4 个回合）；执行端 2 个 attempt，40.0 分钟")
        # 只有执行端记录的主任务：没有表，合计里有执行端
        self.assertEqual(run_config(["hub", "turns", "--task", "T078"], self.repo),
                         (0, "T078 合计：0 个回合，0.0 分钟，花费未回报；执行端 1 个 attempt，5.5 分钟" + LF, ""))

    def test_usage_errors_come_before_the_repository(self):
        build_turns(self.mailbox)
        plain = self.work / "plain"
        plain.mkdir()
        task_error = "ERROR: 任务号要是 T 加 3 到 6 位数字，或者再接一个阶段（例如 T087-3-gate-pre）：%s" + LF
        for value in ("T07", "T0721234", "t072", "T072" + LF, "T072-5", "T072-exec", "T072-3-gate-pre-x", "T072-", "T" + chr(0xff10) * 3):
            for repo in (self.repo, plain):
                self.assertEqual(run_config(["hub", "turns", "--task", value], repo), (2, "", task_error % value), (value, repo))
        last_error = "ERROR: --last 要是 1 到 1000 的整数（只写 ASCII 数字）：%s" + LF
        for value in ("0", "1001", "-1", "1.5", " 5", chr(0xff15)):
            self.assertEqual(run_config(["hub", "turns", "--task", "T072", "--last", value], plain), (2, "", last_error % value), value)
        code, out, err = run_config(["hub", "turns", "--task", "T072", "--json"], plain)
        self.assertEqual((code, out), (2, ""))
        self.assertIn("ERROR: 不在 Git 仓库里", err)
        self.assertEqual(run_config(["hub", "turns", "--json"], self.repo)[0], 2)  # --task 是必填的，argparse 拦下
        with mock.patch.dict(sys.modules, {"kit_hub": None}):
            self.assertEqual(run_config(["hub", "turns", "--task", "T072"], self.repo),
                             (1, "", "ERROR: config hub turns 要用 hub 的内核（scripts/kit_hub.py），这个 kit 里没有" + LF))

    def test_nothing_in_the_mailbox_is_written(self):
        build_turns(self.mailbox)

        def snapshot():
            return sorted((str(path.relative_to(self.mailbox)), path.read_bytes() if path.is_file() else None)
                          for path in self.mailbox.rglob("*"))

        before = snapshot()
        self.assertEqual(len([name for name, data in before if data is not None]), 15)  # 十四个 result.json 与账本
        for argv in (["--task", "T072"], ["--task", "T072", "--json"], ["--task", "T072-3-gate-pre", "--last", "1", "--json"]):
            self.assertEqual(run_config(["hub", "turns", *argv], self.repo)[0], 0, argv)
        self.assertEqual(snapshot(), before)


# --- config hub reports（r3 第 240 轮，路线图 C7：基准测试、门禁报告与变异）---------------------------------------------

REPORTS_KEYS = ["schema_version", "task", "slug", "oracles", "coordinator", "stages"]
REPORT_STAGE_KEYS = ["stage", "worker", "exists", "report", "report_history", "state", "files", "evidence", "mutation"]
#: 修改时刻 2025-12-01T00:00:00.75Z：交出的时刻截成整秒、向下取整
REPORT_MTIME_NS = 1764547200750000000
REPORT_AT = "2025-12-01T00:00:00Z"


def report_file(mailbox, rel, data):
    path = mailbox / "tasks" / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data.encode("utf-8") if isinstance(data, str) else data)
    os.utime(str(path), ns=(REPORT_MTIME_NS, REPORT_MTIME_NS))


def oracle_ref(repo, family, version, when):
    env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid", GIT_COMMITTER_NAME="t",
               GIT_COMMITTER_EMAIL="t@example.invalid", GIT_AUTHOR_DATE="%d +0000" % when, GIT_COMMITTER_DATE="%d +0000" % when)
    sha = subprocess.run(["git", "commit-tree", "4b825dc642cb6eb9a060e54bf8d69288fbee4904", "-m", family], cwd=str(repo), env=env,
                         check=True, capture_output=True).stdout.decode("ascii").strip()
    subprocess.run(["git", "update-ref", "refs/themis/oracle/%s/%s" % (family, version), sha], cwd=str(repo), check=True)
    return sha


def mutations_json(counts, results):
    return json.dumps({"tree": "C:/wt", "counts": counts, "results": results}, ensure_ascii=False)


class HubReports(RolesRepo):
    """r3 第 240 轮：config hub reports 交一个主任务的各版基准测试、协调人与九个阶段的报告与断点（每份最多 200 KB）、历史报告的份数、阶段目录与
    evidence/ 的文件清单、最近一次变异的摘要（hub-reports.v1）。只读信箱的 tasks/ 与 git 的 ref，不读配置、不拿锁、不写信箱。"""

    def setUp(self):
        super().setUp()
        self.mailbox = self.repo / ".agent" / "mailbox"

    def build(self):
        """T072：协调人有断点没报告；门禁前段两版 brief、当前与两份历史报告（report.x.md 不算）、evidence 一份 diff；战后门禁报告、空断点、变异清单，
        evidence 下白盒测试与三次变异（最新的没有 mutations.json、次新的有）；JEV 阶段的目录空着。基准测试 v2、v10、v1 与 T0721 的、名字不合规的。"""
        files = {"T072/brief.md": "# T072" + LF, "T072/state.md": "断点：等门禁" + LF, "T072-3-gate-pre/brief.md": "二" + LF, "T072-3-gate-pre/brief.1.md": "一" + LF,
                 "T072-3-gate-pre/report.md": "## 门禁前段" + LF + "通过" + CR + LF, "T072-3-gate-pre/report.1.md": "旧" + LF, "T072-3-gate-pre/report.2.md": "更旧" + LF,
                 "T072-3-gate-pre/report.x.md": "不算" + LF, "T072-3-gate-pre/evidence/hotfix-1.diff": "diff" + LF,
                 "T072-6-gate-post/report.md": "## 战后门禁" + LF, "T072-6-gate-post/state.md": "", "T072-6-gate-post/mutation-spec-1.json": "{}",
                 "T072-6-gate-post/evidence/whitebox-1.py": "x" + LF, "T072-6-gate-post/evidence/mutate-20261203T0/M01.log": "跑" + LF,
                 "T072-6-gate-post/evidence/mutate-20261202T0/M01.log": "caught" + LF,
                 "T072-6-gate-post/evidence/mutate-20261202T0/mutations.json": mutations_json(
                     {"caught": 2, "missed": 1, "skipped": 0, "error": 0},
                     [{"id": "M01", "name": "去掉检查", "status": "caught", "log": "M01.log"}, {"id": "M02", "name": "改坏次序", "status": "missed"}]),
                 "T072-6-gate-post/evidence/mutate-20261201T0/mutations.json": mutations_json({"caught": 9}, []),
                 "T0721-6-gate-post/report.md": "别的主任务" + LF}
        for rel, data in files.items():
            report_file(self.mailbox, rel, data)
        (self.mailbox / "tasks" / "T072-6j-jev").mkdir()
        shas = {version: oracle_ref(self.repo, "t072-doc", version, when)
                for version, when in (("v2", 1764550800), ("v10", 1764554400), ("v1", 1764547200))}
        oracle_ref(self.repo, "t0721-doc", "v1", 1764547200)
        oracle_ref(self.repo, "t072-doc", "vx", 1764547200)
        return shas

    def reports(self, *argv):
        code, out, err = run_config(["hub", "reports", *argv, "--json"], self.repo)
        self.assertEqual((code, err), (0, ""), argv)
        payload = json.loads(out)
        self.assertEqual(list(payload), REPORTS_KEYS)
        for stage in payload["stages"] + ([payload["coordinator"]] if payload["coordinator"] else []):
            self.assertEqual(list(stage), REPORT_STAGE_KEYS)
        return payload

    def stage(self, payload, name):
        return next(stage for stage in payload["stages"] if stage["stage"] == name)

    def test_a_main_task_has_its_oracles_coordinator_and_nine_stages(self):
        shas = self.build()
        payload = self.reports("--task", "T072")
        self.assertEqual((payload["schema_version"], payload["task"], payload["slug"]), ("hub-reports.v1", "T072", "doc"))
        # 按版本号排（v10 在 v2 之后），T0721 的与名字不合规的不算；提交时刻是 committer 的 UTC
        self.assertEqual(payload["oracles"], [
            {"ref": "refs/themis/oracle/t072-doc/v%d" % version, "version": version, "commit": shas["v%d" % version], "committed_at": at,
             "gate_file": "tests/test_gate_t072_baseline.py"}
            for version, at in ((1, "2025-12-01T00:00:00Z"), (2, "2025-12-01T01:00:00Z"), (10, "2025-12-01T02:00:00Z"))])
        self.assertEqual(payload["coordinator"], {
            "stage": "T072", "worker": "womovie-c8", "exists": True, "report": None, "report_history": 0,
            "state": {"text": "断点：等门禁" + LF, "bytes": 19, "truncated": False},
            "files": [{"name": "brief.md", "bytes": 7, "modified_at": REPORT_AT}, {"name": "state.md", "bytes": 19, "modified_at": REPORT_AT}],
            "evidence": [], "mutation": None})
        self.assertEqual([(stage["stage"], stage["worker"], stage["exists"]) for stage in payload["stages"]], [
            ("T072-1-plan", "planner-opus", False), ("T072-2-contract", "contract-glm", False), ("T072-3-gate-pre", "gate-sonnet", True),
            ("T072-3j-jev", "jev-judge", False), ("T072-4-audit-pre", "audit-sonnet", False), ("T072-5-exec", "exec-step", False),
            ("T072-6-gate-post", "gate-sonnet", True), ("T072-6j-jev", "jev-judge", True), ("T072-7-audit-post", "audit-sonnet", False)])
        pre = self.stage(payload, "T072-3-gate-pre")
        self.assertEqual((pre["report"], pre["report_history"], pre["state"], pre["mutation"]),
                         ({"text": "## 门禁前段" + LF + "通过" + CR + LF, "bytes": 24, "truncated": False}, 2, None, None))
        self.assertEqual([item["name"] for item in pre["files"]],
                         ["brief.1.md", "brief.md", "report.1.md", "report.2.md", "report.md", "report.x.md"])
        self.assertEqual(pre["evidence"], [{"path": "hotfix-1.diff", "bytes": 5, "modified_at": REPORT_AT}])
        post = self.stage(payload, "T072-6-gate-post")
        self.assertEqual([item["path"] for item in post["evidence"]], [
            "mutate-20261201T0/mutations.json", "mutate-20261202T0/M01.log", "mutate-20261202T0/mutations.json", "mutate-20261203T0/M01.log",
            "whitebox-1.py"])
        # 最新的那次没有 mutations.json：取次新的；每条只交 id、name、status
        self.assertEqual(post["mutation"], {
            "record": "evidence/mutate-20261202T0/mutations.json", "caught": 2, "missed": 1, "skipped": 0, "error": 0,
            "results": [{"id": "M01", "name": "去掉检查", "status": "caught"}, {"id": "M02", "name": "改坏次序", "status": "missed"}]})
        self.assertEqual(self.stage(payload, "T072-6j-jev"), {
            "stage": "T072-6j-jev", "worker": "jev-judge", "exists": True, "report": None, "report_history": 0, "state": None, "files": [],
            "evidence": [], "mutation": None})
        self.assertEqual(self.stage(payload, "T072-1-plan"), {
            "stage": "T072-1-plan", "worker": "planner-opus", "exists": False, "report": None, "report_history": 0, "state": None, "files": [],
            "evidence": [], "mutation": None})
        # --stage 只交那一个阶段，不交协调人
        one = self.reports("--task", "T072", "--stage", "T072-6-gate-post")
        self.assertEqual((one["coordinator"], one["stages"], one["oracles"]), (None, [post], payload["oracles"]))

    def test_the_text_lists_oracles_and_a_row_per_stage(self):
        shas = self.build()
        code, out, err = run_config(["hub", "reports", "--task", "T072"], self.repo)
        self.assertEqual((code, err), (0, ""))
        lines = out.split(LF)
        self.assertEqual(lines[:6], [
            "## T072 doc",
            "- 基准测试：v1 %s（2025-12-01T00:00:00Z）；v2 %s（2025-12-01T01:00:00Z）；v10 %s（2025-12-01T02:00:00Z）；门禁文件 "
            "tests/test_gate_t072_baseline.py" % (shas["v1"][:10], shas["v2"][:10], shas["v10"][:10]),
            "| 阶段 | 工人 | 报告 | 历史报告 | 断点 | 证据文件 | 变异 |", "|---|---|---|---|---|---|---|",
            "| T072 | womovie-c8 | 无 | 0 | 19 字节 | 0 | - |", "| T072-1-plan | planner-opus | 目录不在 | 0 | 目录不在 | 0 | - |"])
        self.assertEqual(len(lines), 4 + 10 + 1)
        self.assertIn("| T072-3-gate-pre | gate-sonnet | 24 字节 | 2 | 无 | 1 | - |", lines)
        self.assertIn("| T072-6-gate-post | gate-sonnet | 16 字节 | 0 | 0 字节 | 5 | 抓住 2、漏掉 1、跳过 0、出错 0 |", lines)
        self.assertEqual(run_config(["hub", "reports", "--task", "T072", "--stage", "T072-6j-jev"], self.repo)[1].split(LF)[4:],
                         ["| T072-6j-jev | jev-judge | 无 | 0 | 无 | 0 | - |", ""])
        # 没有基准测试时 slug 是 None，写成 -
        report_file(self.mailbox, "T080-1-plan/report.md", "x")
        self.assertEqual(run_config(["hub", "reports", "--task", "T080"], self.repo)[1].split(LF)[:2], ["## T080 -", "- 基准测试：无"])

    def test_reports_are_capped_at_200_kb_on_a_character_boundary(self):
        limit = kit_roles.HUB_REPORT_LIMIT
        self.assertEqual(limit, 200 * 1024)
        report_file(self.mailbox, "T080-1-plan/report.md", "a" * (limit - 1) + "中" + "b" * 10)
        report_file(self.mailbox, "T080-1-plan/state.md", "c" * limit)
        report_file(self.mailbox, "T080-2-contract/report.md", "a" * (limit - 2) + "中")
        report_file(self.mailbox, "T080-2-contract/state.md", bytes([0x41, 0xFF, 0xE4, 0xB8, 0x41, 0xED, 0xA0, 0x80, 0x0A]))
        (self.mailbox / "tasks" / "T080-3-gate-pre" / "report.md").mkdir(parents=True)
        payload = self.reports("--task", "T080")
        plan = self.stage(payload, "T080-1-plan")
        # 截点落在“中”的第二个字节：退到它的开头，整个字不交；bytes 是文件的字节数
        self.assertEqual((plan["report"]["text"], plan["report"]["bytes"], plan["report"]["truncated"]), ("a" * (limit - 1), limit + 12, True))
        self.assertEqual((len(plan["state"]["text"]), plan["state"]["bytes"], plan["state"]["truncated"]), (limit, limit, False))
        contract = self.stage(payload, "T080-2-contract")
        # 超出一个字节、截点落在最后一个字的末字节上：退两个字节
        self.assertEqual((contract["report"]["text"], contract["report"]["truncated"]), ("a" * (limit - 2), True))
        self.assertEqual(contract["state"]["text"], "A" + chr(0xFFFD) * 2 + "A" + chr(0xFFFD) * 3 + LF)
        self.assertIsNone(self.stage(payload, "T080-3-gate-pre")["report"])  # 目录冒充的 report.md 不算
        # 文字照样标出截断（字节数是文件的）；正好 200 KB 的不标
        lines = run_config(["hub", "reports", "--task", "T080"], self.repo)[1].split(LF)
        self.assertIn("| T080-1-plan | planner-opus | %d 字节（截断） | 0 | %d 字节 | 0 | - |" % (limit + 12, limit), lines)

    def test_the_mutation_summary_takes_the_newest_readable_record(self):
        report_file(self.mailbox, "T080-6-gate-post/evidence/mutate-5/mutations.json", bytes([0xEF, 0xBB, 0xBF, 0x7B, 0x7D]))  # BOM
        report_file(self.mailbox, "T080-6-gate-post/evidence/mutate-4/mutations.json", "[1, 2]")
        report_file(self.mailbox, "T080-6-gate-post/evidence/mutate-3/mutations.json", bytes([0x7B, 0xFF, 0x7D]))
        (self.mailbox / "tasks" / "T080-6-gate-post" / "evidence" / "mutate-6" / "mutations.json").mkdir(parents=True)
        report_file(self.mailbox, "T080-6-gate-post/evidence/mutate-2/mutations.json", mutations_json(
            {"caught": "2", "missed": 1.0, "skipped": True, "error": 12345678901234567890},
            [{"id": 1, "name": None, "status": "caught"}, "不是对象", {"id": "M02"}]))
        report_file(self.mailbox, "T080-6-gate-post/evidence/mutate-1/mutations.json", mutations_json({"caught": 1}, []))
        report_file(self.mailbox, "T080-6j-jev/evidence/mutate-1/mutations.json", mutations_json("不是对象", "不是列表"))
        report_file(self.mailbox, "T080-7-audit-post/evidence/mutate-1", "不是目录")
        payload = self.reports("--task", "T080")
        self.assertEqual(self.stage(payload, "T080-6-gate-post")["mutation"], {
            "record": "evidence/mutate-2/mutations.json", "caught": None, "missed": None, "skipped": None, "error": 12345678901234567890,
            "results": [{"id": None, "name": None, "status": "caught"}, {"id": "M02", "name": None, "status": None}]})
        self.assertEqual(self.stage(payload, "T080-6j-jev")["mutation"], {
            "record": "evidence/mutate-1/mutations.json", "caught": None, "missed": None, "skipped": None, "error": None, "results": []})
        self.assertIsNone(self.stage(payload, "T080-7-audit-post")["mutation"])

    def test_usage_errors_come_before_the_repository_and_unknown_tasks_exit_2(self):
        self.build()
        plain = self.work / "plain"
        plain.mkdir()
        for value in ("T07", "T0721234", "t072", "T072" + LF, "T072-6-gate-post"):
            for repo in (self.repo, plain):
                self.assertEqual(run_config(["hub", "reports", "--task", value], repo),
                                 (2, "", "ERROR: 任务号要是 T 加 3 到 6 位数字：%s" % value + LF), (value, repo))
        for value in ("T073-6-gate-post", "6-gate-post", "T072", "T072-8-x", "T072-6-gate-post" + LF, "t072-6-gate-post"):
            for repo in (self.repo, plain):
                self.assertEqual(run_config(["hub", "reports", "--task", "T072", "--stage", value], repo),
                                 (2, "", "ERROR: --stage 要是 T072 的一个阶段的全名，例如 T072-6-gate-post：%s" % value + LF), (value, repo))
        code, out, err = run_config(["hub", "reports", "--task", "T072", "--json"], plain)
        self.assertEqual((code, out), (2, ""))
        self.assertIn("ERROR: 不在 Git 仓库里", err)
        self.assertEqual(run_config(["hub", "reports", "--json"], self.repo)[0], 2)  # --task 是必填的，argparse 拦下
        report_file(self.mailbox, "T090", "不是目录")
        for task in ("T073", "T090"):
            self.assertEqual(run_config(["hub", "reports", "--task", task, "--json"], self.repo),
                             (2, "", "ERROR: 信箱里没有主任务 %s 的目录（tasks/%s 与它的九个阶段都不在）" % (task, task) + LF), task)

    def test_it_reads_no_config_waits_for_no_lock_and_writes_nothing(self):
        self.build()
        self.write({"runtimes": {"pi": {"adapter": "nope"}}})

        def snapshot():
            return sorted((str(path.relative_to(self.repo / ".agent")), path.read_bytes() if path.is_file() else None)
                          for path in (self.repo / ".agent").rglob("*"))

        before = snapshot()
        with kit_config.ConfigLock(pd.Repo.discover(str(self.repo))):
            for argv in (["--task", "T072"], ["--task", "T072", "--json"], ["--task", "T072", "--stage", "T072-3-gate-pre", "--json"]):
                self.assertEqual(run_config(["hub", "reports", *argv], self.repo)[0], 0, argv)
        self.assertEqual(snapshot(), before)


# --- config hub reply（r3 第 231 轮，站主回信）--------------------------------------------------------

#: 站主收件箱里的信：(msg-id, 盒子, 发信人, task-id, 类型)；task-id 是 None 的那封头部没有这一行
REPLY_INBOX = (("20261126T010001000000Z-planner-opus-a00001", "new", "planner-opus", "T001-1-plan", "提问"),
               ("20261126T010002000000Z-kernel-a00002", "cur", "内核", "T001", "阻塞"),
               ("20261126T010003000000Z-kernel-a00003", "cur", "内核", "T002", "核验"),
               ("20261126T010004000000Z-kernel-a00004", "new", "内核", "T0011", "核验"),
               ("20261126T010005000000Z-kernel-a00005", "new", "内核", None, "核验"),
               ("20261126T010006000000Z-kernel-a00006", "new", "内核", "T003", "提问"))
QUESTION, BLOCKED, OTHER_TASK, LOOKALIKE, NO_TASK, UNREGISTERED = (row[0] for row in REPLY_INBOX)
#: 站主早先回过 BLOCKED 的一封（协调人的 cur/ 里，账本记着）；内核那封 in-reply-to 是 QUESTION，可它不是站主发的
EARLIER, KERNEL_ECHO = "20261126T010010000000Z-owner-a00010", "20261126T010011000000Z-kernel-a00011"
REPLY_PREVIEW_KEYS = ["from", "to", "task_id", "in_reply_to", "type", "decision", "rework", "carry", "facts_checked", "chars", "sha256_12"]
REPLY_AUDIT_KEYS = ["action", "actor", "at", "audit_id", "chars", "decision", "delivered", "expect_state", "flags", "in_reply_to", "record_type",
                    "schema_version", "sha256", "task"]
REPLY_STATE_RE = re.compile("v1;letter=[0-9a-f]{64};replies=(?:[0-9a-f]{64}|absent);task=[0-9a-f]{64}")
OWNER_MSG_RE = re.compile("[0-9]{8}T[0-9]{12}Z-owner-[0-9a-f]{6}")
AT_RE = re.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")
DECIDED = "已记为站主决定：之后合同端交的合同末尾会附上这封信的原文（不想附就带 --no-decision）"
STALE_TAIL = " 在预览之后变了：什么也没写，重新预览"
NOT_IN_INBOX = "不是站主收件箱（inbox/站主 的 new/ 或 cur/）里的信"


def b64(text):
    return base64.b64encode(text.encode("utf-8")).decode("ascii")


def build_reply(repo, edit=None):
    """config hub reply 的夹具：T001、T002 两个主任务（T001 的合同还没写出来，T003 没登记），站主收件箱里 REPLY_INBOX 六封，协调人的 cur/
    里站主早先回 BLOCKED 的一封与内核一封“回” QUESTION 的信，账本记着这两封的投递。edit(ts) 再改 T001。"""
    import kit_hub as kh  # noqa: PLC0415
    hub = kh.Hub(repo)
    hub.ensure()
    t001 = kh.new_task_state("T001", "doc", "改文档", "a" * 40, True)
    if edit is not None:
        edit(t001)
    hub.save_state({"tasks": {"T001": t001, "T002": kh.new_task_state("T002", "ui", "改界面", "a" * 40, True)}})
    for msg_id, box, sender, task_id, kind in REPLY_INBOX:
        head = {"msg-id": msg_id, "from": sender, "to": "站主", "task-id": task_id, "type": kind}
        text = letter_text(head, ["摘要: 第 %s 封" % msg_id[-2:]], drop=() if task_id else ("task-id",))
        (hub.inbox("站主", box) / (msg_id + ".md")).write_bytes(text.encode("utf-8"))
    for msg_id, sender, answered in ((EARLIER, "站主", BLOCKED), (KERNEL_ECHO, "内核", QUESTION)):
        text = letter_text({"msg-id": msg_id, "from": sender, "to": "womovie-c8", "task-id": "T001", "in-reply-to": answered, "type": "回复"})
        (hub.inbox("womovie-c8", "cur") / (msg_id + ".md")).write_bytes(text.encode("utf-8"))
        hub.append_event("letter.delivered", msg_id=msg_id, sender=sender, to="womovie-c8", type="回复", task_id="T001",
                         sha256=hashlib.sha256(text.encode("utf-8")).hexdigest())
    return hub


def carryable_attempt(repo, violations):
    """t001-doc 的 attempt-001：跑满了时限、候选里有活，越界是 violations（站主随 --rework 2-contract 指名接着改的那种）。"""
    run = repo / ".agent" / "runs" / "t001-doc" / "attempt-001"
    run.mkdir(parents=True)
    (run / "state.json").write_text(json.dumps({"state": "TIMEOUT"}), encoding="utf-8")
    (run / "candidate.patch").write_text("diff", encoding="utf-8")
    (run / "scope.json").write_text(json.dumps({"violations": violations}, ensure_ascii=False), encoding="utf-8")


class HubReply(RolesRepo):
    """r3 第 231 轮：config hub reply 替站主回一封站主收件箱里的信。校验与落信同 kit_hub.py send --type 回复（同一份 owner_letter、
    owner_send）；正文经 --body-b64；--dry-run --json 交预览与令牌、什么也不写；--expect-state 在信箱的状态锁里先重算令牌，不等退出 4；
    落信之后在 .agent/audit/hub.jsonl 记一条（不记正文）。"""

    def setUp(self):
        super().setUp()
        self.mailbox = self.repo / ".agent" / "mailbox"
        patcher = mock.patch.dict(os.environ, {"CODEKIT_ACTOR": "user-ui"})
        patcher.start()
        self.addCleanup(patcher.stop)

    def reply(self, body, *flags, task="T001", to=QUESTION, repo=None):
        return run_config(["hub", "reply", "--task", task, "--reply-to", to, "--body-b64", b64(body), *flags], repo or self.repo)

    def delivered(self, body, *flags, **where):
        """--json 落信：(落下的 msg-id, 整份输出)。"""
        code, out, err = self.reply(body, *flags, "--json", **where)
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["delivered", "decision", "audit", "notes"])
        self.assertRegex(payload["delivered"], OWNER_MSG_RE)
        return payload["delivered"], payload

    def preview(self, body="选 A", *flags, **where):
        code, out, err = self.reply(body, *flags, "--dry-run", "--json", **where)
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["dry_run", "action", "preview", "needs_yes", "notes", "state"])
        self.assertEqual(list(payload["preview"]), REPLY_PREVIEW_KEYS)
        self.assertRegex(payload["state"], REPLY_STATE_RE)
        return payload

    def state(self, repo=None):
        return json.loads(((repo or self.repo) / ".agent" / "mailbox" / "ledger" / "state.json").read_text(encoding="utf-8"))

    def edit_state(self, change, repo=None):
        import kit_hub as kh  # noqa: PLC0415
        data = self.state(repo)
        change(data["tasks"])
        kh.Hub(repo or self.repo).save_state(data)

    def events(self, repo=None):
        path = (repo or self.repo) / ".agent" / "mailbox" / "ledger" / "events.jsonl"
        return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]

    def audit_lines(self, repo=None):
        path = (repo or self.repo) / ".agent" / "audit" / "hub.jsonl"
        return path.read_text(encoding="utf-8").splitlines() if path.exists() else []

    def letter_of(self, msg_id, repo=None):
        return ((repo or self.repo) / ".agent" / "mailbox" / "inbox" / "womovie-c8" / "new" / (msg_id + ".md")).read_text(encoding="utf-8")

    def snapshot(self):
        return sorted((str(path.relative_to(self.repo)), path.read_bytes() if path.is_file() else None)
                      for path in (self.repo / ".agent").rglob("*"))

    def test_a_reply_lands_in_the_coordinators_inbox_and_is_recorded_like_send(self):
        import kit_hub as kh  # noqa: PLC0415
        build_reply(self.repo)
        before = len(self.events())
        msg, payload = self.delivered("选 A：照合同 v1 的写法")
        self.assertEqual((payload["decision"], payload["notes"]), (True, []))  # 合同写出来之前答复“提问”：默认记为决定
        meta, fields, _lines = kh.parse_letter(self.letter_of(msg))
        self.assertEqual(meta, {"msg-id": msg, "from": "站主", "to": "womovie-c8", "task-id": "T001", "in-reply-to": QUESTION, "type": "回复"})
        self.assertEqual((fields["摘要"], fields["需协调人决定"]), ("选 A：照合同 v1 的写法", "无"))
        self.assertEqual([(item["msg"], item["text"]) for item in self.state()["tasks"]["T001"]["decisions"]], [(msg, "选 A：照合同 v1 的写法")])
        added = self.events()[before:]
        self.assertEqual([(e["event"], e.get("msg_id") or e.get("msg")) for e in added], [("letter.delivered", msg), ("owner.decision_recorded", msg)])
        self.assertEqual((added[0]["sender"], added[0]["to"], added[0]["type"], added[0]["task_id"]), ("站主", "womovie-c8", "回复", "T001"))
        self.assertEqual(added[0]["sha256"], hashlib.sha256(self.letter_of(msg).encode("utf-8")).hexdigest())
        self.assertFalse((self.repo / ".agent" / "audit" / "management.jsonl").exists())  # 配置写入的审计不动
        [record] = [json.loads(line) for line in self.audit_lines()]
        # 审计记生效的决定（算好缺省之后的），各标志照命令行
        self.assertEqual((record["decision"], record["flags"]["decision"], record["delivered"], record["audit_id"]), (True, False, msg, payload["audit"]))

    def test_the_audit_record_has_who_when_what_and_no_body(self):
        build_reply(self.repo)
        body = "Q1 选 A，F4 核实过了（机密：不进审计）"
        msg, payload = self.delivered(body, "--no-decision")
        [line] = self.audit_lines()
        record = json.loads(line)
        self.assertEqual(list(record), REPLY_AUDIT_KEYS)  # sort_keys 写出，同 management.jsonl
        self.assertRegex(record.pop("at"), AT_RE)
        self.assertRegex(record["audit_id"], "aud-[0-9a-f]{32}")
        self.assertEqual(record.pop("audit_id"), payload["audit"])
        self.assertEqual(record, {
            "action": "hub.reply", "actor": "user-ui", "chars": len(body), "decision": False, "delivered": msg, "expect_state": None,
            "flags": {"carry": None, "decision": False, "facts_checked": False, "no_decision": True, "rework": None}, "in_reply_to": QUESTION,
            "record_type": "hub-audit", "schema_version": 1, "sha256": hashlib.sha256(body.encode("utf-8")).hexdigest(), "task": "T001"})
        self.assertNotIn("机密", line)
        self.assertNotIn("Q1", line)
        # 来源照现有审计：CODEKIT_ACTOR 的自声明，不合规的记 undeclared 并在 stderr 提一句
        with mock.patch.dict(os.environ, {"CODEKIT_ACTOR": "Robot"}):
            code, out, err = self.reply("再说一句", "--json", to=BLOCKED)
        self.assertEqual((code, err), (0, "WARN  CODEKIT_ACTOR='Robot' 不是 user、user-ui 或 agent:<角色>，审计记为 undeclared" + LF))
        self.assertEqual(json.loads(self.audit_lines()[1])["actor"], "undeclared")
        with mock.patch.dict(os.environ, {"CODEKIT_ACTOR": ""}):
            self.assertEqual(self.reply("第三句", to=BLOCKED)[0], 0)
        self.assertEqual(json.loads(self.audit_lines()[2])["actor"], "undeclared")

    def test_the_text_output_is_what_send_prints(self):
        build_reply(self.repo)
        code, out, err = self.reply("选 A")
        self.assertEqual((code, err), (0, ""))
        lines = out.splitlines()
        self.assertRegex(lines[0], "已投递 " + OWNER_MSG_RE.pattern)
        self.assertEqual(lines[1:], [DECIDED])
        code, out, _err = self.reply("知道了", "--no-decision", to=BLOCKED)
        self.assertEqual((code, len(out.splitlines())), (0, 1))

    def twin(self, name, body, flags, to=QUESTION, edit=None, prepare=None):
        """同一个夹具摆两份：一份由 config hub reply 回，一份由 kit_hub.py send --type 回复（正文写进文件）回。交回两边的
        (退出码与 stdout, 新信, state.json, 新加的账本事件)，msg-id 与时刻都换成占位、信的 sha256 先核对再拿掉。"""
        import kit_hub as kh  # noqa: PLC0415
        sides = []
        for side in ("reply", "send"):
            repo = self.work / name / side
            repo.mkdir(parents=True)
            subprocess.run(["git", "init", "-q"], cwd=str(repo), check=True)
            build_reply(repo, edit)
            if prepare is not None:
                prepare(repo)
            before = len(self.events(repo))
            if side == "reply":
                code, out, err = run_config(["hub", "reply", "--task", "T001", "--reply-to", to, "--body-b64", b64(body), *flags], repo)
            else:
                (self.work / name / "reply.md").write_bytes(body.encode("utf-8"))
                captured = io.StringIO()
                with contextlib.redirect_stdout(captured), contextlib.redirect_stderr(io.StringIO()):
                    code = kh.main(["--repo", str(repo), "send", "T001", "--type", "回复", "--reply-to", to,
                                    "--file", str(self.work / name / "reply.md"), *flags])
                out, err = captured.getvalue(), ""
            self.assertEqual((code, err), (0, ""), (side, out))
            msg = OWNER_MSG_RE.search(out).group(0)
            letter = self.letter_of(msg, repo)
            added = self.events(repo)[before:]
            self.assertEqual(added[0]["sha256"], hashlib.sha256(letter.encode("utf-8")).hexdigest(), side)
            added[0].pop("sha256")

            def shown(text, msg=msg):
                return AT_RE.sub("<AT>", text.replace(msg, "<MSG>"))
            state = (repo / ".agent" / "mailbox" / "ledger" / "state.json").read_text(encoding="utf-8")
            sides.append((shown(out), shown(letter), shown(state), shown(json.dumps(added, ensure_ascii=False, sort_keys=True))))
        self.assertEqual(sides[0], sides[1])
        return sides[0]

    def test_reply_and_send_land_the_same_letter_state_and_events(self):
        def blocked(ts):
            ts.update(status="blocked", coordinator_rejections=2)
            ts["contract"]["version"] = 1
            ts["exec"]["gate_claim"] = True

        def facts(ts):
            ts["stages"]["1-plan"]["status"] = "delivered"
            ts["external_facts"] = {"pending": ["F1 仓库外的接口还在"]}

        out, letter, state, events = self.twin("plain", "选 A", [])
        self.assertIn(DECIDED, out)
        self.assertIn('"decisions"', state)
        out, letter, state, events = self.twin("no-decision", "选 A", ["--no-decision"])
        self.assertNotIn('"decisions"', state)
        out, letter, state, events = self.twin("blocked", "恢复吧", ["--decision"], to=BLOCKED, edit=blocked)
        self.assertIn("exec.gate_claim_answered", events)
        self.assertIn('"status": "active"', state)
        out, letter, state, events = self.twin("rework", "合同第 3 条改成照旧", ["--rework", "2-contract"])
        self.assertIn('"owner_rework"', state)
        self.assertNotIn(DECIDED, out)  # 带了 --rework：不默认记为决定
        out, letter, state, events = self.twin("facts", "F1 核实过了", ["--facts-checked"], edit=facts)
        self.assertIn("external_facts.checked", events)
        out, letter, state, events = self.twin("carry", "接着 attempt-001 改", ["--rework", "2-contract", "--carry", "attempt-001"],
                                               prepare=lambda repo: carryable_attempt(repo, [{"path": "src/新文件.ts", "kind": "out_of_scope"}]))
        self.assertIn("attempt-001 有 1 条越界不在原合同的 Scope 里（src/新文件.ts）", out)
        self.assertIn('"owner_carry"', state)
        # 换行照 send 读文件的通用换行：CRLF 与单独的 CR 都换成 LF
        out, letter, state, events = self.twin("newlines", "第一行" + CR + LF + "第二行" + CR + "第三行", [])
        self.assertIn("摘要: 第一行" + LF + "  第二行" + LF + "  第三行" + LF, letter)

    def test_dry_run_previews_without_writing_or_locking(self):
        import kit_hub as kh  # noqa: PLC0415
        build_reply(self.repo)
        before = self.snapshot()
        with kh.DirLock(self.mailbox / ".lock"):  # 预览不拿信箱的状态锁（同配置的预览不拿配置锁）
            payload = self.preview("选 A")
        self.assertEqual(self.snapshot(), before)  # 不落信、不改状态、不记账本与审计
        self.assertEqual({key: payload[key] for key in ("dry_run", "action", "needs_yes", "notes")},
                         {"dry_run": True, "action": "hub.reply", "needs_yes": False, "notes": []})
        self.assertEqual(payload["preview"], {
            "from": "站主", "to": "womovie-c8", "task_id": "T001", "in_reply_to": QUESTION, "type": "回复", "decision": True, "rework": None,
            "carry": None, "facts_checked": False, "chars": 3, "sha256_12": hashlib.sha256("选 A".encode("utf-8")).hexdigest()[:12]})
        letter = (self.mailbox / "inbox" / "站主" / "new" / (QUESTION + ".md")).read_bytes()
        self.assertTrue(payload["state"].startswith("v1;letter=%s;replies=absent;task=" % hashlib.sha256(letter).hexdigest()))
        self.assertEqual(self.preview("选 A")["state"], payload["state"])  # 什么都没变：令牌照旧
        self.assertNotIn("选 A", json.dumps(payload, ensure_ascii=False))  # 不交正文原文
        # 站主回过的信：replies 不是 absent；内核那封“回” QUESTION 的信不算
        self.assertNotIn("replies=absent", self.preview("再说一句", "--no-decision", to=BLOCKED)["state"])
        carryable_attempt(self.repo, [{"path": "src/a.ts", "kind": "out_of_scope"}])
        preview = self.preview("接着改", "--rework", "2-contract", "--carry", "attempt-001")
        self.assertEqual({key: preview["preview"][key] for key in ("decision", "rework", "carry")}, {"decision": False, "rework": "2-contract", "carry": "attempt-001"})
        self.assertEqual(preview["notes"], ["attempt-001 有 1 条越界不在原合同的 Scope 里（src/a.ts）：派遣时照重写之后的那一版重算，"
                                            "新版本的 allowed_new_files 或 allowed_modified_files 都盖住了才接得上，不然执行端照旧从基准测试重来"])

    def test_the_default_decision_is_computed_like_send(self):
        build_reply(self.repo)
        self.assertTrue(self.preview()["preview"]["decision"])  # 合同写出来之前答复“提问”
        self.assertFalse(self.preview("x", "--no-decision")["preview"]["decision"])
        self.assertFalse(self.preview("x", "--rework", "1-plan")["preview"]["decision"])  # 带 --rework 不默认记
        self.assertFalse(self.preview("x", to=BLOCKED)["preview"]["decision"])  # 答复的不是“提问”
        self.assertTrue(self.preview("x", "--decision", to=BLOCKED)["preview"]["decision"])
        self.edit_state(lambda tasks: tasks["T001"]["contract"].update(version=1))
        self.assertFalse(self.preview()["preview"]["decision"])  # 合同写出来之后
        self.assertTrue(self.preview("x", "--decision")["preview"]["decision"])
        msg, payload = self.delivered("x")
        self.assertFalse(payload["decision"])
        self.assertNotIn("decisions", self.state()["tasks"]["T001"])

    def test_a_matching_expect_state_delivers_and_a_stale_one_exits_4_without_writing(self):
        import kit_hub as kh  # noqa: PLC0415
        build_reply(self.repo)
        token = self.preview()["state"]
        msg, payload = self.delivered("选 A", "--expect-state", token)
        self.assertEqual(json.loads(self.audit_lines()[0])["expect_state"], token)
        before = self.snapshot()
        code, out, err = self.reply("选 A", "--expect-state", token)  # 站主刚回过它：同一个令牌过期了
        self.assertEqual((code, out, err), (4, "", "ERROR: 站主对 %s 的回信%s" % (QUESTION, STALE_TAIL) + LF))
        self.assertEqual(self.snapshot(), before)
        # 收信（从 new 挪到 cur）不算变：令牌照旧
        token = self.preview("知道了", to=BLOCKED)["state"]
        kh.Hub(self.repo).take(self.mailbox / "inbox" / "站主" / "new" / (UNREGISTERED + ".md"))
        os.rename(str(self.mailbox / "inbox" / "站主" / "cur" / (BLOCKED + ".md")), str(self.mailbox / "inbox" / "站主" / "new" / (BLOCKED + ".md")))
        self.assertEqual(self.reply("知道了", "--expect-state", token, to=BLOCKED)[0], 0)

    def stale(self, change, expected, to=QUESTION):
        """先预览，再 change，带着预览的令牌执行：退出 4、stdout 空、信箱与审计一个字节不变，报的是 expected 这几项。"""
        token = self.preview("选 A", to=to)["state"]
        change()
        before = self.snapshot()
        code, out, err = self.reply("选 A", "--expect-state", token, to=to)
        self.assertEqual((code, out, err), (4, "", "ERROR: %s%s" % ("、".join(expected), STALE_TAIL) + LF))
        self.assertEqual(self.snapshot(), before)

    def test_each_fact_the_token_covers(self):
        self.setup_base()
        task = "主任务 T001 的状态"
        for change in (lambda tasks: tasks["T001"].update(status="blocked"),
                       lambda tasks: tasks["T001"]["stages"]["2-contract"].update(status="assigned"),
                       lambda tasks: tasks["T001"]["stages"]["7-audit-post"].update(status="delivered"),
                       lambda tasks: tasks["T001"].update(owner_rework={"suffix": "2-contract", "msg": "m", "requested_at": "t", "text": "x"}),
                       lambda tasks: tasks["T001"].update(owner_carry={"attempt": "attempt-001", "msg": "m", "at": "t"}),
                       lambda tasks: tasks["T001"]["contract"].update(version=2)):
            self.stale(lambda change=change: self.edit_state(change), [task])
            self.edit_state(lambda tasks: tasks.update(T001=json.loads(json.dumps(self.base_t001))))
        letter = self.mailbox / "inbox" / "站主" / "new" / (QUESTION + ".md")
        saved = letter.read_bytes()
        self.stale(letter.unlink, ["被回的信 %s" % QUESTION])
        letter.write_bytes(saved)
        self.stale(lambda: self.reply("先回一封", "--no-decision"), ["站主对 %s 的回信" % QUESTION])
        # 几项一起变：照令牌的次序列出
        self.stale(lambda: (letter.unlink(), self.edit_state(lambda tasks: tasks["T001"].update(status="stopped"))),
                   ["被回的信 %s" % QUESTION, task])

    def test_facts_the_token_leaves_out(self):
        build_reply(self.repo)
        for change in (lambda tasks: tasks["T001"]["stages"]["1-plan"].update(assigned_at="2026-11-26T09:00:00Z", note="在办"),
                       lambda tasks: tasks["T001"].update(coordinator_rejections=3, notes=["一条备注"], created_at="2026-11-27T00:00:00Z"),
                       lambda tasks: tasks["T002"].update(status="blocked"),
                       lambda tasks: tasks["T001"].update(decisions=[{"msg": "m", "text": "x", "at": "t"}])):
            token = self.preview()["state"]
            self.edit_state(change)
            self.assertEqual(self.preview()["state"], token)
        token = self.preview()["state"]
        build_letter = letter_text({"msg-id": "20261126T020000000000Z-kernel-b00001", "from": "内核", "to": "站主", "task-id": "T001", "type": "核验"})
        (self.mailbox / "inbox" / "站主" / "new" / "20261126T020000000000Z-kernel-b00001.md").write_text(build_letter, encoding="utf-8")
        self.assertEqual(self.preview()["state"], token)  # 收件箱里来了别的信
        self.assertEqual(self.reply("选 A", "--expect-state", token)[0], 0)

    def setup_base(self):
        build_reply(self.repo)
        self.base_t001 = self.state()["tasks"]["T001"]

    def test_usage_errors_come_in_order_before_the_repository(self):
        good = b64("选 A")
        token = "v1;letter=%s;replies=absent;task=%s" % ("0" * 64, "1" * 64)
        base64_error = "--body-b64 不是标准的 base64（字母表 A–Z、a–z、0–9、+、/，末尾用 = 补齐到 4 的倍数）"

        def argv(*flags, task="T001", body=good):
            return ["hub", "reply", "--task", task, "--reply-to", QUESTION, "--body-b64", body, *flags]

        cases = [(argv("--dry-run", "--json", "--expect-state", token), "--dry-run 与 --expect-state 不能一起用"),
                 (argv("--dry-run"), "--dry-run 只输出 JSON：加 --json"),
                 (argv("--dry-run", task="T01"), "--dry-run 只输出 JSON：加 --json")]  # 组合先于任务号
        for bad in ("v1;config=" + "0" * 64, token.replace("v1;", "v2;"), token.upper(), token + ";", token.replace("absent", "ABSENT"),
                    "v1;letter=absent;task=%s;replies=absent" % ("1" * 64), ""):
            cases.append((argv("--expect-state", bad), "--expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state"))
        for task in ("T01", "t001", "T001-1-plan", "T0000001", "T001 ", "T٠٠١"):
            cases.append((argv(task=task, body="QQ"), "任务号要是 T 加 3 到 6 位数字：%s" % task))  # 任务号先于正文
        for body in ("QQ", "QQ=", "Q Q==", "QR==", "Q-==", "QQ==" + LF, "中文", "=QQ=", "QQ==QQ=="):
            cases.append((argv("--rework", "3j-jev", body=body), base64_error))  # 正文先于 --rework 那几条
        for raw in (bytes([0xFF, 0xFE]), bytes([0xED, 0xA0, 0x80]), bytes([0xC0, 0xAF]), "好".encode("utf-8")[:2]):
            cases.append((argv(body=base64.b64encode(raw).decode("ascii")), "--body-b64 解出来不是 UTF-8"))
        for blank in ("", " " + LF + chr(9), chr(0x3000), CR + LF):
            cases.append((argv(body=b64(blank)), "正文是空的：--body-b64 解出来去掉首尾空白之后一个字也没有"))
        cases += [(argv(body=b64("长" * 2001)), "信有 2001 字，超过 2000 字：压缩一下，或把细节写进仓库里的文件、在信里给路径"),
                  (argv(body=b64(LF.join("第 %d 行" % n for n in range(36)))), "正文 41 行，超过 40 行：细节放进 report.md"),
                  (argv("--rework", "3j-jev"), "--rework 只能随“回复”发，写阶段后缀（例如 2-contract；JEV 不用返工）"),
                  (argv("--rework", "9-nope"), "--rework 只能随“回复”发，写阶段后缀（例如 2-contract；JEV 不用返工）"),
                  (argv("--carry", "attempt-001"), "--carry 只能随 --rework 2-contract 发，写 attempt 的目录名（例如 attempt-001）"),
                  (argv("--rework", "3-gate-pre", "--carry", "attempt-001"), "--carry 只能随 --rework 2-contract 发，写 attempt 的目录名（例如 attempt-001）"),
                  (argv("--rework", "2-contract", "--carry", "attempt-1"), "--carry 只能随 --rework 2-contract 发，写 attempt 的目录名（例如 attempt-001）")]
        plain = self.work / "plain"
        plain.mkdir()
        for args, message in cases:
            for where in (self.repo, plain):  # 都在找仓库之前：不在 Git 仓库里也照样先报
                for flags in ([[]] if "--dry-run" in args else [[], ["--json"]]):  # 预览的组合本身就看 --json
                    self.assertEqual(run_config(args + flags, where), (2, "", "ERROR: %s" % message + LF), (args, where))
        self.assertEqual(run_config(argv(body=b64("长" * 2000)) + ["--dry-run", "--json"], plain)[:2], (2, ""))  # 2000 字照收，接着才找仓库
        self.assertIn("ERROR: 不在 Git 仓库里", run_config(argv(body=b64("长" * 2000)) + ["--dry-run", "--json"], plain)[2])
        # 两种 --decision 同给：argparse 拒（退出 2），也在找仓库之前
        code, out, err = run_config(argv("--decision", "--no-decision"), plain)
        self.assertEqual((code, out), (2, ""))
        self.assertIn("argument --no-decision: not allowed with argument --decision", err)

    def test_usage_errors_that_need_the_mailbox(self):
        self.setup_base()
        before = self.snapshot()
        for to, message in ((OTHER_TASK, "--reply-to %s 不是 T001 的信：它的 task-id 是 T002" % OTHER_TASK),
                            (LOOKALIKE, "--reply-to %s 不是 T001 的信：它的 task-id 是 T0011" % LOOKALIKE),
                            (NO_TASK, "--reply-to %s 不是 T001 的信：它的头部没有 task-id" % NO_TASK),
                            (EARLIER, "--reply-to %s %s" % (EARLIER, NOT_IN_INBOX)),  # 在协调人的信箱里，不在站主的
                            ("20261126T019999000000Z-kernel-ffffff", "--reply-to 20261126T019999000000Z-kernel-ffffff %s" % NOT_IN_INBOX),
                            (QUESTION.upper(), "--reply-to %s %s" % (QUESTION.upper(), NOT_IN_INBOX)),
                            ("../站主/new/" + QUESTION, "--reply-to ../站主/new/%s %s" % (QUESTION, NOT_IN_INBOX)),
                            ("", "--reply-to  %s" % NOT_IN_INBOX)):
            for flags in ([], ["--json"], ["--dry-run", "--json"]):
                self.assertEqual(self.reply("选 A", *flags, to=to), (2, "", "ERROR: %s" % message + LF), (to, flags))
        not_pending = "T001 没有待核实的仓库外事实：规划端还没交付，事实在交付时才登记。这次先不带 --facts-checked 回复（核实结果写进正文），交付后内核会再来信"
        refused = "attempt-001 接不上：要有这个 attempt、还没有结论（TIMEOUT 或 NEEDS_REVIEW）、候选里有活，只差 Scope 的（out_of_scope）之外越界 0 条"
        for flags, where, message in ((["--facts-checked"], {}, not_pending), (["--rework", "2-contract", "--carry", "attempt-001"], {}, refused),
                                      (["--decision"], {"task": "T003", "to": UNREGISTERED}, "没有登记主任务 T003"),
                                      (["--rework", "2-contract"], {"task": "T003", "to": UNREGISTERED}, "没有登记主任务 T003")):
            for more in ([], ["--dry-run", "--json"]):
                self.assertEqual(self.reply("选 A", *flags, *more, **where), (2, "", "ERROR: %s" % message + LF), (flags, more))
        self.assertEqual(self.snapshot(), before)  # 拒收的一封也不落、什么都不改
        self.edit_state(lambda tasks: tasks["T001"]["stages"]["1-plan"].update(status="delivered"))
        self.assertEqual(self.reply("选 A", "--facts-checked"), (2, "", "ERROR: T001 没有待核实的仓库外事实" + LF))
        carryable_attempt(self.repo, [{"path": "x", "kind": "forbidden_path"}])
        self.assertEqual(self.reply("选 A", "--rework", "2-contract", "--carry", "attempt-001"), (2, "", "ERROR: %s" % refused + LF))
        # 没登记的主任务也照 send 回得了（不记决定、不要返工时）
        self.assertEqual(self.reply("知道了", task="T003", to=UNREGISTERED)[0], 0)

    def test_without_kit_hub(self):
        build_reply(self.repo)
        with mock.patch.dict(sys.modules, {"kit_hub": None}):
            self.assertEqual(self.reply("选 A", "--json"),
                             (1, "", "ERROR: config hub reply 要用 hub 的内核（scripts/kit_hub.py），这个 kit 里没有" + LF))
        self.assertEqual(self.audit_lines(), [])


# --- config hub stop、config hub budget（r3 第 234 轮，站主停止主任务、追加 attempt 预算）-------------------------------------------

STOP_PREVIEW_KEYS = ["from", "to", "task_id", "type", "chars", "sha256_12"]
STOP_AUDIT_KEYS = ["action", "actor", "at", "audit_id", "chars", "delivered", "expect_state", "record_type", "schema_version", "sha256", "task"]
STOP_STATE_RE = re.compile("v1;task=[0-9a-f]{64}")
BUDGET_PREVIEW_KEYS = ["task_id", "version", "attempts_used", "max_attempts_total", "max_wall_seconds_total", "chars", "sha256_12"]
BUDGET_AUDIT_KEYS = ["action", "actor", "at", "attempts", "audit_id", "chars", "contract", "expect_state", "record_type", "schema_version",
                     "sha256", "task", "validated", "wall_total"]
BUDGET_STATE_RE = re.compile("v1;task=[0-9a-f]{64};contract=[0-9a-f]{64}")
BUDGET_LINE_RE = re.compile("(?m)^- (max_[a-z_]+): *([0-9]+)")
BUDGET_MD = LF.join(["# TASK: t001-doc", "- plan_version: 3", "- base_sha: " + "o" * 40, "", "## Budget", "- max_attempts_total: 3",
                     "- max_wall_seconds_per_attempt: 7200", "- max_wall_seconds_total: 21600", ""])
REASON = "内核用掉了一次"
RAISED = "T001 的预算追加到 5 次（合同 %s）。接着用 send 回复协调人，让它给执行端重发返工"
EXEC_BUSY = "T001 的执行端正在办：等它交付再追加"
RUNNER_BUSY = "T001 的 runner 正在办手上这一步（不等它让出锁）：稍后再试"
#: 第 242 轮（候选 #130）：带令牌确认时执行端或 runner 正在办就排队，执行端正在办时预览的 notes 说确认后会排队
EXEC_QUEUE_NOTE = "T001 的执行端正在办：确认后会排队，等它交付、runner 在下一步开始前取走再追加"


def derive_budget(plans, key):
    """derive-json 的替身：照 md 的 Budget 行写出合同 JSON（只有 budget 一段）。"""
    text = (plans / ("%s.md" % key)).read_text(encoding="utf-8")
    budget = {name: int(value) for name, value in BUDGET_LINE_RE.findall(text)}
    (plans / ("%s.json" % key)).write_text(json.dumps({"budget": budget}), encoding="utf-8")


def build_budget(repo, dispatched=True, attempts=3):
    """config hub budget 的夹具：build_reply 的信箱；T001 的合同 t001-doc.v3（Budget 三行，JSON 照 md 写出），执行阶段 failed（attempt 预算
    用完、协调人来问时的样子）；runs 里 attempts 个领取过的 attempt，各用了 6000 秒。"""
    def contract(ts):
        ts["contract"] = {"key": "t001-doc.v3", "version": 3, "dispatched": dispatched, "md": ".agent/plans/t001-doc.v3.md"}
        ts["exec"] = {"run_dir": "r", "check_ok": False, "attempts_left": 0}
        ts["stages"]["5-exec"]["status"] = "failed"
    hub = build_reply(repo, contract)
    plans = repo / ".agent" / "plans"
    plans.mkdir(parents=True, exist_ok=True)
    (plans / "t001-doc.v3.md").write_bytes(BUDGET_MD.encode("utf-8"))
    derive_budget(plans, "t001-doc.v3")
    for number in range(1, attempts + 1):
        run = repo / ".agent" / "runs" / "t001-doc" / ("attempt-%03d" % number)
        (run / "claim").mkdir(parents=True)
        (run / "run.json").write_text(json.dumps({"wall_seconds": 6000}), encoding="utf-8")
    return hub


class HubOwnerBase(RolesRepo):
    """hub stop、hub budget 的用例共用的读写：信箱的状态、账本与审计，.agent 的快照。"""

    def setUp(self):
        super().setUp()
        self.mailbox = self.repo / ".agent" / "mailbox"
        patcher = mock.patch.dict(os.environ, {"CODEKIT_ACTOR": "user-ui"})
        patcher.start()
        self.addCleanup(patcher.stop)

    def state(self, repo=None):
        return json.loads(((repo or self.repo) / ".agent" / "mailbox" / "ledger" / "state.json").read_text(encoding="utf-8"))

    def edit_state(self, change, repo=None):
        import kit_hub as kh  # noqa: PLC0415
        data = self.state(repo)
        change(data["tasks"])
        kh.Hub(repo or self.repo).save_state(data)

    def events(self, repo=None):
        path = (repo or self.repo) / ".agent" / "mailbox" / "ledger" / "events.jsonl"
        return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]

    def audit_lines(self):
        path = self.repo / ".agent" / "audit" / "hub.jsonl"
        return path.read_text(encoding="utf-8").splitlines() if path.exists() else []

    def snapshot(self):
        return sorted((str(path.relative_to(self.repo)), path.read_bytes() if path.is_file() else None)
                      for path in (self.repo / ".agent").rglob("*"))

    def fresh(self, *parts):
        repo = self.work.joinpath(*parts)
        repo.mkdir(parents=True)
        subprocess.run(["git", "init", "-q"], cwd=str(repo), check=True)
        return repo


class HubStop(HubOwnerBase):
    """r3 第 234 轮：config hub stop 替站主停止一个主任务。校验与落信同 kit_hub.py send --type 停止（同一份 owner_letter、owner_send）；
    正文经 --body-b64；没登记、已结项、已停止的拒收；--dry-run --json 交预览与令牌（只有主任务的状态一项）、什么也不写；--expect-state 在
    信箱的状态锁里先重算，不等就退出 4；落信之后在 .agent/audit/hub.jsonl 记一条（不记正文）。"""

    def stop(self, body, *flags, task="T001", repo=None):
        return run_config(["hub", "stop", "--task", task, "--body-b64", b64(body), *flags], repo or self.repo)

    def preview(self, body="停一下", task="T001"):
        code, out, err = self.stop(body, "--dry-run", "--json", task=task)
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["dry_run", "action", "preview", "needs_yes", "notes", "state"])
        self.assertEqual(list(payload["preview"]), STOP_PREVIEW_KEYS)
        self.assertRegex(payload["state"], STOP_STATE_RE)
        return payload

    def test_a_stop_lands_what_send_stop_lands(self):
        """同一个夹具摆两份，一份由 config hub stop 停，一份由 kit_hub.py send --type 停止（正文写进文件）停：落下的信、state.json、新加的
        账本事件与 stdout 去掉 msg-id 与时刻之后逐字相同，主任务成了 stopped（blocked 的也一样）。"""
        import kit_hub as kh  # noqa: PLC0415
        body = "合同方向错了，先停" + CR + LF + "第二行"
        for name, edit in (("active", None), ("blocked", lambda ts: ts.update(status="blocked", coordinator_rejections=2))):
            sides = []
            for side in ("stop", "send"):
                repo = self.fresh(name, side)
                build_reply(repo, edit)
                before = len(self.events(repo))
                if side == "stop":
                    code, out, err = self.stop(body, repo=repo)
                else:
                    (self.work / name / "stop.md").write_bytes(body.encode("utf-8"))
                    captured = io.StringIO()
                    with contextlib.redirect_stdout(captured), contextlib.redirect_stderr(io.StringIO()):
                        code = kh.main(["--repo", str(repo), "send", "T001", "--type", "停止", "--file", str(self.work / name / "stop.md")])
                    out, err = captured.getvalue(), ""
                self.assertEqual((code, err), (0, ""), (side, out))
                msg = OWNER_MSG_RE.search(out).group(0)
                letter = (repo / ".agent" / "mailbox" / "inbox" / "womovie-c8" / "new" / (msg + ".md")).read_text(encoding="utf-8")
                added = self.events(repo)[before:]
                self.assertEqual(added[0]["sha256"], hashlib.sha256(letter.encode("utf-8")).hexdigest(), side)
                added[0].pop("sha256")

                def shown(text, msg=msg):
                    return AT_RE.sub("<AT>", text.replace(msg, "<MSG>"))
                state = (repo / ".agent" / "mailbox" / "ledger" / "state.json").read_text(encoding="utf-8")
                sides.append((shown(out), shown(letter), shown(state), shown(json.dumps(added, ensure_ascii=False, sort_keys=True))))
            self.assertEqual(sides[0], sides[1], name)
            out, letter, state, events = sides[0]
            self.assertEqual(out, "已投递 <MSG>" + LF)
            self.assertIn("type: 停止", letter)
            self.assertIn("摘要: 合同方向错了，先停" + LF + "  第二行" + LF, letter)
            self.assertEqual(json.loads(state)["tasks"]["T001"]["status"], "stopped")
            self.assertEqual([event["event"] for event in json.loads(events)], ["letter.delivered"])

    def test_the_audit_record_has_who_when_what_and_no_body(self):
        build_reply(self.repo)
        body = "停：合同方向错了（机密：不进审计）"
        code, out, err = self.stop(body, "--json")
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["delivered", "audit", "notes"])
        self.assertRegex(payload["delivered"], OWNER_MSG_RE)
        self.assertRegex(payload["audit"], "aud-[0-9a-f]{32}")
        self.assertEqual(payload["notes"], [])
        [line] = self.audit_lines()
        record = json.loads(line)
        self.assertEqual(list(record), STOP_AUDIT_KEYS)  # sort_keys 写出，同 management.jsonl 与 hub reply 的
        self.assertRegex(record.pop("at"), AT_RE)
        self.assertEqual(record.pop("audit_id"), payload["audit"])
        self.assertEqual(record, {
            "action": "hub.stop", "actor": "user-ui", "chars": len(body), "delivered": payload["delivered"], "expect_state": None,
            "record_type": "hub-audit", "schema_version": 1, "sha256": hashlib.sha256(body.encode("utf-8")).hexdigest(), "task": "T001"})
        self.assertNotIn("机密", line)
        self.assertFalse((self.repo / ".agent" / "audit" / "management.jsonl").exists())  # 配置写入的审计不动

    def test_dry_run_previews_without_writing_or_locking(self):
        import kit_hub as kh  # noqa: PLC0415
        build_reply(self.repo)
        before = self.snapshot()
        with kh.DirLock(self.mailbox / ".lock"):  # 预览不拿信箱的状态锁
            payload = self.preview("停一下")
        self.assertEqual(self.snapshot(), before)
        self.assertEqual({key: payload[key] for key in ("dry_run", "action", "needs_yes", "notes")},
                         {"dry_run": True, "action": "hub.stop", "needs_yes": False, "notes": []})
        self.assertEqual(payload["preview"], {"from": "站主", "to": "womovie-c8", "task_id": "T001", "type": "停止", "chars": 3,
                                              "sha256_12": hashlib.sha256("停一下".encode("utf-8")).hexdigest()[:12]})
        self.assertNotIn("停一下", json.dumps(payload, ensure_ascii=False))  # 不交正文原文
        # 令牌就是 hub reply 的 task 那一项
        code, out, _err = run_config(["hub", "reply", "--task", "T001", "--reply-to", QUESTION, "--body-b64", b64("x"), "--dry-run", "--json"],
                                     self.repo)
        self.assertEqual((code, payload["state"]), (0, "v1;" + json.loads(out)["state"].split(";")[-1]))

    def test_a_matching_expect_state_stops_and_the_same_token_is_stale_after(self):
        build_reply(self.repo)
        token = self.preview()["state"]
        code, out, err = self.stop("停一下", "--expect-state", token)
        self.assertEqual((code, err), (0, ""), out)
        self.assertEqual(json.loads(self.audit_lines()[0])["expect_state"], token)
        before = self.snapshot()
        self.assertEqual(self.stop("停一下", "--expect-state", token), (4, "", "ERROR: 主任务 T001 的状态" + STALE_TAIL + LF))
        self.assertEqual(self.snapshot(), before)

    def test_each_fact_the_token_covers_and_leaves_out(self):
        build_reply(self.repo)
        base = self.state()["tasks"]["T001"]
        for change in (lambda tasks: tasks["T001"].update(status="done"),  # 预览之后结项了：先报过期，不是“已结项”
                       lambda tasks: tasks["T001"].update(status="blocked"),
                       lambda tasks: tasks["T001"]["stages"]["5-exec"].update(status="assigned"),
                       lambda tasks: tasks["T001"].update(owner_rework={"suffix": "2-contract", "msg": "m", "requested_at": "t", "text": "x"}),
                       lambda tasks: tasks["T001"]["contract"].update(version=2)):
            token = self.preview()["state"]
            self.edit_state(change)
            before = self.snapshot()
            self.assertEqual(self.stop("停一下", "--expect-state", token), (4, "", "ERROR: 主任务 T001 的状态" + STALE_TAIL + LF))
            self.assertEqual(self.snapshot(), before)
            self.edit_state(lambda tasks: tasks.update(T001=json.loads(json.dumps(base))))
        token = self.preview()["state"]
        for change in (lambda tasks: tasks["T001"]["stages"]["1-plan"].update(assigned_at="2026-11-28T09:00:00Z", note="在办"),
                       lambda tasks: tasks["T001"].update(coordinator_rejections=3, notes=["一条备注"], created_at="2026-11-28T00:00:00Z"),
                       lambda tasks: tasks["T002"].update(status="stopped"),
                       lambda tasks: tasks["T001"].update(decisions=[{"msg": "m", "text": "x", "at": "t"}])):
            self.edit_state(change)
            self.assertEqual(self.preview()["state"], token)
        self.assertEqual(self.stop("停一下", "--expect-state", token)[0], 0)

    def test_unregistered_finished_and_stopped_tasks_are_refused(self):
        build_reply(self.repo)
        self.edit_state(lambda tasks: tasks["T002"].update(status="done"))
        before = self.snapshot()
        for task, message in (("T003", "没有登记主任务 T003"), ("T002", "主任务 T002 已结项")):
            for flags in ([], ["--json"], ["--dry-run", "--json"]):
                self.assertEqual(self.stop("停一下", *flags, task=task), (2, "", "ERROR: %s" % message + LF), (task, flags))
        self.assertEqual(self.snapshot(), before)  # 拒收的一封也不落、什么都不改
        self.assertEqual(self.stop("停一下")[0], 0)
        for flags in ([], ["--dry-run", "--json"]):
            self.assertEqual(self.stop("再停一次", *flags), (2, "", "ERROR: 主任务 T001 已停止" + LF))

    def test_send_stop_refuses_the_same_tasks_in_the_same_words(self):
        """第 238 轮（候选 #116）：kit_hub.py send --type 停止 对没登记、已结项、已停止的主任务同 config hub stop 一样拒收，退出码、stdout、
        stderr 逐字相同，一封也不落、什么都不改（已结项的不再被改成 stopped）；阶段任务号不是登记的主任务，同样拒收。"""
        import kit_hub as kh  # noqa: PLC0415
        build_reply(self.repo)
        self.edit_state(lambda tasks: tasks["T002"].update(status="done"))
        body = self.work / "stop.md"
        body.write_bytes("停一下".encode("utf-8"))

        def send(task):
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = kh.main(["--repo", str(self.repo), "send", task, "--type", "停止", "--file", str(body)])
            return code, out.getvalue(), err.getvalue()

        before = self.snapshot()
        for task in ("T003", "T002"):
            self.assertEqual(send(task), self.stop("停一下", task=task), task)
            self.assertEqual(send(task)[0], 2, task)
        self.assertEqual(send("T001-1-plan"), (2, "", "ERROR: 没有登记主任务 T001-1-plan" + LF))
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(send("T001")[0], 0)
        self.assertEqual(send("T001"), self.stop("停一下"))
        self.assertEqual(send("T001"), (2, "", "ERROR: 主任务 T001 已停止" + LF))
        self.assertEqual(self.state()["tasks"]["T002"]["status"], "done")

    def test_usage_errors_come_in_order_before_the_repository(self):
        good = b64("停一下")
        token = "v1;task=" + "1" * 64
        base64_error = "--body-b64 不是标准的 base64（字母表 A–Z、a–z、0–9、+、/，末尾用 = 补齐到 4 的倍数）"

        def argv(*flags, task="T001", body=good):
            return ["hub", "stop", "--task", task, "--body-b64", body, *flags]

        cases = [(argv("--dry-run", "--json", "--expect-state", token), "--dry-run 与 --expect-state 不能一起用"),
                 (argv("--dry-run", task="T01"), "--dry-run 只输出 JSON：加 --json")]  # 组合先于任务号
        for bad in ("v1;letter=absent;replies=absent;task=" + "1" * 64, token + ";contract=absent", token.upper(), token + ";", "v1;task=ABSENT", ""):
            cases.append((argv("--expect-state", bad), "--expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state"))
        for task in ("T01", "T001-1-plan", "T0000001"):
            cases.append((argv(task=task, body="QQ"), "任务号要是 T 加 3 到 6 位数字：%s" % task))  # 任务号先于正文
        for body in ("QQ", "Q-==", "中文"):
            cases.append((argv(body=body), base64_error))
        cases += [(argv(body=base64.b64encode(bytes([0xC0, 0xAF])).decode("ascii")), "--body-b64 解出来不是 UTF-8"),
                  (argv(body=b64(" " + LF)), "正文是空的：--body-b64 解出来去掉首尾空白之后一个字也没有"),
                  (argv(body=b64("长" * 2001)), "信有 2001 字，超过 2000 字：压缩一下，或把细节写进仓库里的文件、在信里给路径"),
                  (argv(body=b64(LF.join("第 %d 行" % n for n in range(36)))), "正文 41 行，超过 40 行：细节放进 report.md")]
        plain = self.work / "plain"
        plain.mkdir()
        for args, message in cases:
            for where in (self.repo, plain):  # 都在找仓库之前：不在 Git 仓库里也照样先报
                for flags in ([[]] if "--dry-run" in args else [[], ["--json"]]):
                    self.assertEqual(run_config(args + flags, where), (2, "", "ERROR: %s" % message + LF), (args, where))
        self.assertIn("ERROR: 不在 Git 仓库里", run_config(argv(body=b64("长" * 2000)) + ["--dry-run", "--json"], plain)[2])  # 2000 字照收

    def test_without_kit_hub(self):
        build_reply(self.repo)
        with mock.patch.dict(sys.modules, {"kit_hub": None}):
            self.assertEqual(self.stop("停一下", "--json"),
                             (1, "", "ERROR: config hub stop 要用 hub 的内核（scripts/kit_hub.py），这个 kit 里没有" + LF))
        self.assertEqual(self.audit_lines(), [])


class HubBudget(HubOwnerBase):
    """r3 第 234 轮：config hub budget 替站主追加主任务的 attempt 预算，做的事同 kit_hub.py task budget（同一份 owner_budget、raise_budget）；
    理由经 --reason-b64；--dry-run --json 交预览与令牌（主任务的状态、合同与它的 Budget）、什么也不写，执行端正在办写进 notes；确认时执行端
    正在办照 task budget 拒绝，runner 正在办手上这一步不等、也拒绝；追加之后在 .agent/audit/hub.jsonl 记一条（不记理由原文）。"""

    def setUp(self):
        super().setUp()
        import kit_hub as kh  # noqa: PLC0415
        self.calls, self.answer = [], {}

        def fake_pd(hub_, args, timeout=600):
            self.calls.append(args[0])
            if args[0] == "derive-json":
                derive_budget(Path(hub_.repo) / ".agent" / "plans", args[1])
            return self.answer.get(args[0], (0, "ok"))

        for patcher in (mock.patch.object(kh, "run_pd", fake_pd), mock.patch.object(kh, "contract_requirements", lambda hub_, ts_: [])):
            patcher.start()
            self.addCleanup(patcher.stop)

    def budget(self, *flags, attempts="5", reason=REASON, task="T001", repo=None):
        return run_config(["hub", "budget", "--task", task, "--attempts", attempts, "--reason-b64", b64(reason), *flags], repo or self.repo)

    def preview(self, **where):
        code, out, err = self.budget("--dry-run", "--json", **where)
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["dry_run", "action", "preview", "needs_yes", "notes", "state"])
        self.assertEqual(list(payload["preview"]), BUDGET_PREVIEW_KEYS)
        self.assertRegex(payload["state"], BUDGET_STATE_RE)
        return payload

    def test_a_raise_is_what_task_budget_does(self):
        """同一个夹具摆两份，一份由 config hub budget 追加，一份由 kit_hub.py task budget 追加：写下的合同、state.json、新加的账本事件与
        stdout 去掉时刻之后逐字相同（派遣过的出 v4，没派遣过的就地改 v3）。"""
        import kit_hub as kh  # noqa: PLC0415
        for dispatched, reason in ((True, REASON), (False, "  " + REASON + LF)):  # 理由照 task budget 去掉首尾空白
            sides = []
            for side in ("budget", "task"):
                repo = self.fresh(str(dispatched), side)
                build_budget(repo, dispatched)
                before = len(self.events(repo))
                if side == "budget":
                    code, out, err = self.budget(repo=repo, reason=reason)
                else:
                    captured = io.StringIO()
                    with contextlib.redirect_stdout(captured), contextlib.redirect_stderr(io.StringIO()):
                        code = kh.main(["--repo", str(repo), "task", "budget", "T001", "--attempts", "5", "--reason", reason])
                    out, err = captured.getvalue(), ""
                self.assertEqual((code, err), (0, ""), (side, out))
                plans = sorted((path.name, path.read_text(encoding="utf-8")) for path in (repo / ".agent" / "plans").iterdir())
                state = (repo / ".agent" / "mailbox" / "ledger" / "state.json").read_text(encoding="utf-8")
                added = json.dumps(self.events(repo)[before:], ensure_ascii=False, sort_keys=True)
                sides.append((out, plans, AT_RE.sub("<AT>", state), AT_RE.sub("<AT>", added)))
            self.assertEqual(sides[0], sides[1], dispatched)
            out, plans, state, added = sides[0]
            key = "t001-doc.v4" if dispatched else "t001-doc.v3"
            self.assertEqual(out, RAISED % key + LF)
            self.assertIn("- max_attempts_total: 5" + LF, dict(plans)[key + ".md"])
            self.assertIn("- max_wall_seconds_total: 32400" + LF, dict(plans)[key + ".md"])  # 已用 18000 秒，再留两次单次时限
            ts = json.loads(state)["tasks"]["T001"]
            self.assertEqual((ts["contract"]["key"], ts["exec"]["attempts_left"]), (key, 2))
            self.assertEqual([event["event"] for event in json.loads(added)], ["contract.bumped", "budget.raised"] if dispatched else ["budget.raised"])

    def test_the_json_output_and_the_audit_record(self):
        build_budget(self.repo)
        code, out, err = self.budget("--json")
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["contract", "attempts", "audit", "notes"])
        self.assertEqual((payload["contract"], payload["attempts"], payload["notes"]), ("t001-doc.v4", 5, []))
        self.assertRegex(payload["audit"], "aud-[0-9a-f]{32}")
        [line] = self.audit_lines()
        record = json.loads(line)
        self.assertEqual(list(record), BUDGET_AUDIT_KEYS)
        self.assertRegex(record.pop("at"), AT_RE)
        self.assertEqual(record.pop("audit_id"), payload["audit"])
        self.assertEqual(record, {
            "action": "hub.budget", "actor": "user-ui", "attempts": [3, 5], "chars": len(REASON), "contract": "t001-doc.v4", "expect_state": None,
            "record_type": "hub-audit", "schema_version": 1, "sha256": hashlib.sha256(REASON.encode("utf-8")).hexdigest(), "task": "T001",
            "validated": True, "wall_total": [21600, 32400]})
        self.assertNotIn(REASON, line)  # 理由原文只在 task budget 本来就记的 budget.raised 里
        self.assertFalse((self.repo / ".agent" / "audit" / "management.jsonl").exists())
        self.assertEqual(self.calls, ["derive-json", "validate"])
        self.assertEqual([path.name for path in (self.mailbox / ".pause").glob("*")] if (self.mailbox / ".pause").is_dir() else [], [])
        self.assertFalse((self.mailbox / ".runners" / "T001").exists())  # runner 的锁用完放回

    def test_a_raise_whose_contract_fails_validation_is_kept_and_audited(self):
        build_budget(self.repo)
        self.answer["validate"] = (1, "合同坏了")
        self.assertEqual(self.budget("--json"), (3, "", "ERROR: 预算没有追加成：validate 失败：" + LF + "合同坏了" + LF))
        ts = self.state()["tasks"]["T001"]
        self.assertEqual((ts["contract"]["key"], bool(ts["contract"]["problems"])), ("t001-doc.v4", True))  # 同 task budget：新版本已经写下
        self.assertFalse(json.loads(self.audit_lines()[0])["validated"])

    def test_dry_run_previews_without_writing_or_locking(self):
        import kit_hub as kh  # noqa: PLC0415
        build_budget(self.repo)
        kh.runner_lock(kh.Hub(self.repo), "T001").parent.mkdir(parents=True)  # 用例自己拿的 runner 锁放回之后 .runners 留着
        before = self.snapshot()
        with kh.DirLock(self.mailbox / ".lock"), kh.DirLock(kh.runner_lock(kh.Hub(self.repo), "T001")):  # 两把锁都不拿
            payload = self.preview()
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.calls, [])
        self.assertEqual({key: payload[key] for key in ("dry_run", "action", "needs_yes", "notes")},
                         {"dry_run": True, "action": "hub.budget", "needs_yes": False, "notes": []})
        self.assertEqual(payload["preview"], {
            "task_id": "T001", "version": [3, 4], "attempts_used": 3, "max_attempts_total": [3, 5], "max_wall_seconds_total": [21600, 32400],
            "chars": len(REASON), "sha256_12": hashlib.sha256(REASON.encode("utf-8")).hexdigest()[:12]})
        self.assertNotIn(REASON, json.dumps(payload, ensure_ascii=False))  # 不交理由原文
        # 令牌的 task 一项同 hub stop 的
        code, out, _err = run_config(["hub", "stop", "--task", "T001", "--body-b64", b64("x"), "--dry-run", "--json"], self.repo)
        self.assertEqual((code, payload["state"].split(";")[1]), (0, json.loads(out)["state"].split(";")[1]))
        # 没派遣过的合同就地改，版本前后一样；累计墙钟够再跑两次时两边相同
        self.edit_state(lambda tasks: tasks["T001"]["contract"].update(dispatched=False))
        plans = self.repo / ".agent" / "plans"
        (plans / "t001-doc.v3.md").write_bytes(BUDGET_MD.replace("21600", "99999").encode("utf-8"))
        derive_budget(plans, "t001-doc.v3")
        preview = self.preview(attempts="6")["preview"]
        self.assertEqual((preview["version"], preview["max_attempts_total"], preview["max_wall_seconds_total"]), ([3, 3], [3, 6], [99999, 99999]))

    def test_a_matching_expect_state_raises_and_the_same_token_is_stale_after(self):
        build_budget(self.repo, dispatched=False)
        token = self.preview()["state"]
        code, out, err = self.budget("--expect-state", token, "--json")
        self.assertEqual((code, err), (0, ""), out)
        self.assertEqual(json.loads(self.audit_lines()[0])["expect_state"], token)
        before = self.snapshot()
        # 没派遣过的合同就地改：版本号没变，靠 contract 一项过期
        self.assertEqual(self.budget("--expect-state", token, attempts="6"), (4, "", "ERROR: 主任务 T001 的合同与预算" + STALE_TAIL + LF))
        self.assertEqual(self.snapshot(), before)
        self.edit_state(lambda tasks: tasks["T001"]["contract"].update(dispatched=True))
        token = self.preview(attempts="6")["state"]
        self.assertEqual(self.budget("--expect-state", token, attempts="6")[0], 0)
        self.assertEqual(self.budget("--expect-state", token, attempts="7"),
                         (4, "", "ERROR: 主任务 T001 的状态、主任务 T001 的合同与预算" + STALE_TAIL + LF))

    def test_each_fact_the_token_covers_and_leaves_out(self):
        build_budget(self.repo)
        base = self.state()["tasks"]["T001"]
        plans = self.repo / ".agent" / "plans"
        saved = (plans / "t001-doc.v3.json").read_bytes()
        task, contract = "主任务 T001 的状态", "主任务 T001 的合同与预算"

        def stale(change, expected):
            token = self.preview()["state"]
            change()
            before = self.snapshot()
            self.assertEqual(self.budget("--expect-state", token), (4, "", "ERROR: %s%s" % ("、".join(expected), STALE_TAIL) + LF), expected)
            self.assertEqual(self.snapshot(), before)
            self.edit_state(lambda tasks: tasks.update(T001=json.loads(json.dumps(base))))
            (plans / "t001-doc.v3.json").write_bytes(saved)

        stale(lambda: self.edit_state(lambda tasks: tasks["T001"].update(status="blocked")), [task])
        stale(lambda: self.edit_state(lambda tasks: tasks["T001"]["stages"]["5-exec"].update(status="assigned")), [task])  # 执行端开了工
        stale(lambda: self.edit_state(lambda tasks: tasks["T001"]["contract"].update(version=4)), [task])  # 合同出了新版本
        stale(lambda: self.edit_state(lambda tasks: tasks["T001"]["contract"].update(dispatched=False)), [contract])
        stale(lambda: self.edit_state(lambda tasks: tasks["T001"]["contract"].update(key="t001-doc.v2")), [contract])
        budget = dict(json.loads(saved)["budget"], max_attempts_total=4)
        stale(lambda: (plans / "t001-doc.v3.json").write_text(json.dumps({"budget": budget}), encoding="utf-8"), [contract])
        stale(lambda: self.edit_state(lambda tasks: tasks["T001"].update(status="blocked", contract=dict(tasks["T001"]["contract"], dispatched=False))),
              [task, contract])  # 几项一起变：照令牌的次序
        token = self.preview()["state"]
        for change in (lambda tasks: tasks["T001"]["stages"]["5-exec"].update(failed_at="2026-11-28T09:00:00Z", note="预算用完"),
                       lambda tasks: tasks["T001"].update(coordinator_rejections=3, notes=["一条备注"], created_at="2026-11-28T00:00:00Z"),
                       lambda tasks: tasks["T001"]["exec"].update(attempts_left=1),
                       lambda tasks: tasks["T002"].update(status="blocked")):
            self.edit_state(change)
            self.assertEqual(self.preview()["state"], token)
        # 合同 JSON 里 Budget 之外的键也不算
        (plans / "t001-doc.v3.json").write_text(json.dumps({"budget": json.loads(saved)["budget"], "checks": []}), encoding="utf-8")
        self.assertEqual(self.preview()["state"], token)
        self.assertEqual(self.budget("--expect-state", token)[0], 0)

    def test_the_exec_stage_at_work_is_a_note_in_the_preview_and_a_refusal_on_confirm(self):
        import kit_hub as kh  # noqa: PLC0415
        build_budget(self.repo)
        hub = kh.Hub(self.repo)
        kh.exec_marks(hub).mkdir(parents=True)
        mark = kh.exec_marks(hub) / "T001.json"
        mark.write_text(json.dumps({"pid": os.getpid(), "task": "T001"}), encoding="utf-8")
        payload = self.preview()
        self.assertEqual(payload["notes"], [EXEC_QUEUE_NOTE])
        before = self.snapshot()
        for flags in (["--json"],):  # 不带令牌照 task budget 拒绝：文字与退出码相同
            self.assertEqual(self.budget(*flags), (3, "", "ERROR: " + EXEC_BUSY + LF), flags)
        self.assertEqual(self.snapshot(), before)
        code, out, err = self.budget("--expect-state", payload["state"])  # 第 242 轮：带令牌的排队
        self.assertEqual((code, err), (0, ""))
        self.assertIn("已排队，runner 在下一步开始前取走", out)
        mark.unlink()
        # 预览之后执行端开了工：带令牌确认是退出 4（不是“正在办”）；不带令牌照 task budget 拒绝
        token = self.preview()["state"]
        self.edit_state(lambda tasks: tasks["T001"]["stages"]["5-exec"].update(status="assigned"))
        self.assertEqual(self.budget("--expect-state", token), (4, "", "ERROR: 主任务 T001 的状态" + STALE_TAIL + LF))
        self.assertEqual(self.budget(), (3, "", "ERROR: " + EXEC_BUSY + LF))
        self.assertEqual(self.calls, [])

    def test_a_runner_at_work_on_the_task_is_refused_without_waiting(self):
        import kit_hub as kh  # noqa: PLC0415
        build_budget(self.repo)
        token = self.preview()["state"]
        with kh.DirLock(kh.runner_lock(kh.Hub(self.repo), "T001")):
            before = self.snapshot()
            started = time.monotonic()
            self.assertEqual(self.budget("--json"), (3, "", "ERROR: " + RUNNER_BUSY + LF))  # 第 242 轮：不带令牌的照旧拒绝
            self.assertLess(time.monotonic() - started, 5)  # 不等它让出锁
            self.assertEqual(self.snapshot(), before)  # 也不挂暂停标记
            self.assertEqual(self.budget("--expect-state", token)[0], 0)  # 第 242 轮：带令牌的排队
        self.assertEqual(self.budget("--expect-state", token)[0], 0)

    def test_an_exec_stage_running_under_its_runner_is_reported_before_the_runner_lock(self):
        """执行端跑的时候 runner 一直拿着锁：确认先不拿锁核一遍，预览之后开了工的退出 4、不带令牌的照 task budget 说执行端正在办，
        都不报“runner 正在办”。"""
        import kit_hub as kh  # noqa: PLC0415
        build_budget(self.repo)
        token = self.preview()["state"]
        self.edit_state(lambda tasks: tasks["T001"]["stages"]["5-exec"].update(status="assigned"))
        with kh.DirLock(kh.runner_lock(kh.Hub(self.repo), "T001")):
            self.assertEqual(self.budget("--expect-state", token), (4, "", "ERROR: 主任务 T001 的状态" + STALE_TAIL + LF))
            self.assertEqual(self.budget("--json"), (3, "", "ERROR: " + EXEC_BUSY + LF))
            self.assertEqual(self.preview()["notes"], [EXEC_QUEUE_NOTE])
        self.assertEqual(self.calls, [])

    def test_refusals_are_the_ones_task_budget_gives(self):
        build_budget(self.repo)
        before = self.snapshot()
        small = "预算没有追加成：--attempts 要大于现在的 3、不超过 20，而且至少 5（已用掉 3 次，返工之后还要留一次）"
        for where, code, message in ((dict(task="T003"), 2, "没有登记主任务 T003"),
                                     (dict(task="T002"), 2, "T002 是 active、合同 还没写：没有可追加预算的执行阶段"),
                                     (dict(attempts="4"), 3, small), (dict(attempts="3"), 3, small), (dict(attempts="21"), 3, small)):
            for flags in ([], ["--json"], ["--dry-run", "--json"]):
                self.assertEqual(self.budget(*flags, **where), (code, "", "ERROR: %s" % message + LF), (where, flags))
        self.assertEqual(self.snapshot(), before)
        plans = self.repo / ".agent" / "plans"
        (plans / "t001-doc.v3.md").write_bytes(BUDGET_MD.replace("- max_attempts_total: 3" + LF, "").encode("utf-8"))
        self.assertEqual(self.budget(), (3, "", "ERROR: 预算没有追加成：合同 Budget 里找不到唯一的“- max_attempts_total:”行" + LF))
        for status in ("done", "stopped"):
            self.edit_state(lambda tasks, status=status: tasks["T001"].update(status=status))
            for flags in ([], ["--dry-run", "--json"]):
                self.assertEqual(self.budget(*flags), (2, "", "ERROR: T001 是 %s、合同 t001-doc.v3：没有可追加预算的执行阶段" % status + LF))
        self.assertEqual((self.calls, self.audit_lines()), ([], []))

    def test_usage_errors_come_in_order_before_the_repository(self):
        good = b64(REASON)
        token = "v1;task=%s;contract=absent" % ("1" * 64)

        def argv(*flags, task="T001", reason=good, attempts="5"):
            return ["hub", "budget", "--task", task, "--attempts", attempts, "--reason-b64", reason, *flags]

        cases = [(argv("--dry-run", "--json", "--expect-state", token), "--dry-run 与 --expect-state 不能一起用"),
                 (argv("--dry-run", task="T01"), "--dry-run 只输出 JSON：加 --json")]
        for bad in ("v1;task=" + "1" * 64, "v1;letter=absent;replies=absent;task=" + "1" * 64, "v1;contract=absent;task=" + "1" * 64,
                    token.upper(), token + ";", ""):
            cases.append((argv("--expect-state", bad), "--expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state"))
        for task in ("T01", "T001-5-exec"):
            cases.append((argv(task=task, reason="QQ"), "任务号要是 T 加 3 到 6 位数字：%s" % task))  # 任务号先于理由
        for reason in ("QQ", "Q-==", "中文"):
            cases.append((argv(reason=reason), "--reason-b64 不是标准的 base64（字母表 A–Z、a–z、0–9、+、/，末尾用 = 补齐到 4 的倍数）"))
        cases += [(argv(reason=base64.b64encode(bytes([0xC0, 0xAF])).decode("ascii")), "--reason-b64 解出来不是 UTF-8"),
                  (argv(reason=b64(" " + CR + LF + chr(0x3000))), "理由是空的：--reason-b64 解出来去掉首尾空白之后一个字也没有")]
        plain = self.work / "plain"
        plain.mkdir()
        for args, message in cases:
            for where in (self.repo, plain):
                for flags in ([[]] if "--dry-run" in args else [[], ["--json"]]):
                    self.assertEqual(run_config(args + flags, where), (2, "", "ERROR: %s" % message + LF), (args, where))
        self.assertIn("ERROR: 不在 Git 仓库里", run_config(argv("--dry-run", "--json"), plain)[2])
        code, out, err = run_config(argv(attempts="五"), plain)  # --attempts 不是整数：argparse 拒
        self.assertEqual((code, out), (2, ""))
        self.assertIn("argument --attempts: invalid int value", err)

    def test_without_kit_hub(self):
        build_budget(self.repo)
        with mock.patch.dict(sys.modules, {"kit_hub": None}):
            self.assertEqual(self.budget("--json"),
                             (1, "", "ERROR: config hub budget 要用 hub 的内核（scripts/kit_hub.py），这个 kit 里没有" + LF))
        self.assertEqual(self.audit_lines(), [])


RECHECK_PREVIEW_KEYS = ["task_id", "attempt", "stage", "interrupted", "attempt_state", "run_exit", "last_check", "heavy_lane", "lane_holder"]
RECHECK_AUDIT_KEYS = ["action", "actor", "at", "attempt", "audit_id", "check_exit", "check_ok", "expect_state", "interrupted", "record_type",
                      "schema_version", "scope_violations", "status", "task"]
RECHECK_STATE_RE = re.compile("v1;task=[0-9a-f]{64};attempt=[0-9a-f]{64}")
RECHECK_BUSY = "T001 的执行端正在办：等它交付再重新核验"
SWEEP_PREVIEW_KEYS = ["head", "last", "running", "pending"]
SWEEP_AUDIT_KEYS = ["action", "actor", "at", "audit_id", "expect_state", "head", "record_type", "schema_version", "since"]
SWEEP_STATE_RE = re.compile("v1;sweep=[0-9a-f]{64}")
NOT_RECHECKABLE = "只有执行阶段判为失败、attempt 目录还在时，或者执行被打断、停在 assigned 时，才能重新核验（现在：%s）"


def build_recheck(repo, interrupted=False):
    """config hub recheck 的夹具：build_budget 的信箱与合同；T001 的执行阶段判了失败，最近一次是 attempt-003（调度器记 NEEDS_REVIEW、执行端
    退出码 0；内核上次核验时 check --fresh 退出 1）。interrupted 时是 hub 在核验做到一半时被杀的样子：阶段停在 assigned、ts["exec"] 还是空的。"""
    build_budget(repo)
    run = repo / ".agent" / "runs" / "t001-doc" / "attempt-003"
    (run / "state.json").write_text(json.dumps({"state": "NEEDS_REVIEW", "exit_code": 0}), encoding="utf-8")
    (run / "scope.json").write_text(json.dumps({"violations": [], "files": ["src/a.ts"]}), encoding="utf-8")
    (run / "executor-report.json").write_text(json.dumps({"executor_status": "completed", "dod": []}), encoding="utf-8")
    recheck_state(repo, interrupted)
    return run


def recheck_state(repo, interrupted=False):
    """把 T001、T002 摆回 build_recheck 的样子（同一个仓库里换着用：判失败的、被打断的）。"""
    import kit_hub as kh  # noqa: PLC0415
    t001 = kh.new_task_state("T001", "doc", "改文档", "a" * 40, True)
    t001["contract"] = {"key": "t001-doc.v3", "version": 3, "dispatched": True, "md": ".agent/plans/t001-doc.v3.md"}
    if interrupted:
        t001["stages"]["5-exec"].update(status="assigned", last_letter=None)
    else:
        t001["stages"]["5-exec"]["status"] = "failed"
        t001["exec"] = {"run_dir": str(repo / ".agent" / "runs" / "t001-doc" / "attempt-003"), "run_exit": 0, "status": "NEEDS_REVIEW",
                        "check_exit": 1, "check_ok": False, "scope_violations": 0, "attempts_left": 0}
    kh.Hub(repo).save_state({"tasks": {"T001": t001, "T002": kh.new_task_state("T002", "ui", "改界面", "a" * 40, True)}})


def commit_base(repo):
    """hub sweep 要读末端：给夹具仓库一个空提交（作者、时刻写死），交回它的提交号。"""
    env = dict(os.environ, GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid", GIT_COMMITTER_NAME="t",
               GIT_COMMITTER_EMAIL="t@example.invalid", GIT_AUTHOR_DATE="2026-01-01T00:00:00+00:00",
               GIT_COMMITTER_DATE="2026-01-01T00:00:00+00:00")
    subprocess.run(["git", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "base"], cwd=str(repo), check=True, env=env)
    return subprocess.run(["git", "rev-parse", "HEAD"], cwd=str(repo), check=True, stdout=subprocess.PIPE).stdout.decode("ascii").strip()


class HubRecheck(HubOwnerBase):
    """r3 第 239 轮：config hub recheck 替站主对主任务最近一次 attempt 重新核验，做的事同 kit_hub.py exec-recheck（同一份 recheck_target 与
    Engine.recheck_exec）。--attempt 写明要核验哪一个；--dry-run --json 交预览与令牌（主任务的状态与要核验的 attempt）、什么也不写，执行端正在办
    写进 notes；确认时执行端正在办拒绝，runner 正在办手上这一步不等、也拒绝；核验之后在 .agent/audit/hub.jsonl 记一条。"""

    def setUp(self):
        super().setUp()
        import kit_hub as kh  # noqa: PLC0415
        self.calls, self.answer = [], (0, "ok")

        def fake_pd(hub_, args, timeout=600):
            self.calls.append(list(args[:2]))
            return self.answer

        patcher = mock.patch.object(kh, "run_pd", fake_pd)
        patcher.start()
        self.addCleanup(patcher.stop)

    def recheck(self, *flags, task="T001", repo=None):
        return run_config(["hub", "recheck", "--task", task, *flags], repo or self.repo)

    def preview(self, *flags, task="T001"):
        code, out, err = self.recheck("--dry-run", "--json", *flags, task=task)
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["dry_run", "action", "preview", "needs_yes", "notes", "state"])
        self.assertEqual(list(payload["preview"]), RECHECK_PREVIEW_KEYS)
        self.assertRegex(payload["state"], RECHECK_STATE_RE)
        return payload

    def test_a_recheck_is_what_exec_recheck_does(self):
        """同一个夹具摆两份，一份由 config hub recheck 核验，一份由 kit_hub.py exec-recheck 核验：交给协调人的交差信、state.json、新加的账本
        事件与 stdout 去掉 msg-id、时刻与仓库路径之后逐字相同（执行阶段判失败的、被打断停在 assigned 的；check --fresh 过与不过）。"""
        import kit_hub as kh  # noqa: PLC0415
        for name, interrupted, answer in (("failed", False, (0, "ok")), ("interrupted", True, (0, "ok")), ("red", False, (1, "V01 没过"))):
            self.answer = answer
            sides = []
            for side in ("config", "kit"):
                repo = self.fresh(name, side)
                build_recheck(repo, interrupted)
                before = len(self.events(repo))
                if side == "config":
                    code, out, err = self.recheck(repo=repo)
                else:
                    captured = io.StringIO()
                    with contextlib.redirect_stdout(captured), contextlib.redirect_stderr(io.StringIO()):
                        code = kh.main(["--repo", str(repo), "exec-recheck", "T001"])
                    out, err = captured.getvalue(), ""
                self.assertEqual((code, err), (0 if answer[0] == 0 else 1, ""), (name, side, out))
                [letter] = sorted((repo / ".agent" / "mailbox" / "inbox" / "womovie-c8" / "new").glob("*-exec-step-*.md"))
                added = self.events(repo)[before:]

                def shown(text, repo=repo, msg=letter.stem):
                    text = text.replace(json.dumps(str(repo))[1:-1], "<REPO>").replace(str(repo), "<REPO>").replace(msg, "<MSG>")
                    return AT_RE.sub("<AT>", text)
                state = (repo / ".agent" / "mailbox" / "ledger" / "state.json").read_text(encoding="utf-8")
                sides.append((shown(out), shown(letter.read_text(encoding="utf-8")), shown(state),
                              shown(json.dumps([dict(event, sha256=None) for event in added], ensure_ascii=False, sort_keys=True))))
            self.assertEqual(sides[0], sides[1], name)
            out, letter_text_, state, events = sides[0]
            self.assertTrue(out.startswith("T001 执行阶段重新核验：%s（attempt 状态 NEEDS_REVIEW，check --fresh 退出码 %d，范围违规 0）" % (
                "通过" if answer[0] == 0 else "未通过", answer[0])), out)
            self.assertIn("（站主 exec-recheck 重新核验，没有重跑执行端）", letter_text_)
            self.assertEqual(json.loads(state)["tasks"]["T001"]["stages"]["5-exec"]["status"], "delivered" if answer[0] == 0 else "failed")
            kinds = [event["event"] for event in json.loads(events)]
            self.assertEqual([kind for kind in kinds if kind.startswith("exec.")],
                             (["exec.resumed"] if interrupted else []) + ["exec.finished", "exec.rechecked"], name)

    def test_the_json_output_the_exit_code_and_the_audit_record(self):
        build_recheck(self.repo)
        self.answer = (1, "V01 没过")
        code, out, err = self.recheck("--attempt", "attempt-003", "--json")
        self.assertEqual((code, err), (1, ""), out)  # 没过照 exec-recheck 退出 1，JSON 照给
        payload = json.loads(out)
        self.assertEqual(list(payload), ["task_id", "attempt", "check_ok", "status", "check_exit", "scope_violations", "audit", "notes"])
        self.assertEqual({key: payload[key] for key in ("task_id", "attempt", "check_ok", "status", "check_exit", "scope_violations", "notes")},
                         {"task_id": "T001", "attempt": "attempt-003", "check_ok": False, "status": "NEEDS_REVIEW", "check_exit": 1,
                          "scope_violations": 0, "notes": []})
        [line] = self.audit_lines()
        record = json.loads(line)
        self.assertEqual(list(record), RECHECK_AUDIT_KEYS)
        self.assertRegex(record.pop("at"), AT_RE)
        self.assertEqual(record.pop("audit_id"), payload["audit"])
        self.assertEqual(record, {"action": "hub.recheck", "actor": "user-ui", "attempt": "attempt-003", "check_exit": 1, "check_ok": False,
                                  "expect_state": None, "interrupted": False, "record_type": "hub-audit", "schema_version": 1,
                                  "scope_violations": 0, "status": "NEEDS_REVIEW", "task": "T001"})
        self.assertEqual(self.calls, [["check", str(self.repo / ".agent" / "runs" / "t001-doc" / "attempt-003")]])
        self.answer = (0, "ok")
        code, out, err = self.recheck("--json")
        self.assertEqual((code, json.loads(out)["check_ok"]), (0, True), err)
        self.assertFalse((self.repo / ".agent" / "audit" / "management.jsonl").exists())

    def test_dry_run_previews_without_writing_or_locking(self):
        import kit_hub as kh  # noqa: PLC0415
        run = build_recheck(self.repo)
        hub = kh.Hub(self.repo)
        with kh.DirLock(self.mailbox / ".lock"), kh.DirLock(kh.runner_lock(hub, "T001")):  # 预览不拿信箱的状态锁、不等 runner
            before = self.snapshot()
            payload = self.preview("--attempt", "attempt-003")
            self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.calls, [])
        self.assertEqual({key: payload[key] for key in ("dry_run", "action", "needs_yes", "notes")},
                         {"dry_run": True, "action": "hub.recheck", "needs_yes": False, "notes": []})
        self.assertEqual(payload["preview"], {
            "task_id": "T001", "attempt": "attempt-003", "stage": "failed", "interrupted": False, "attempt_state": "NEEDS_REVIEW", "run_exit": 0,
            "last_check": {"check_ok": False, "check_exit": 1, "status": "NEEDS_REVIEW", "scope_violations": 0}, "heavy_lane": True,
            "lane_holder": None})
        with kh.heavy_lane(hub, "基线检查", "T002"):  # 车道里有人：确认之后要排队
            self.assertEqual(self.preview()["preview"]["lane_holder"], "T002 的基线检查")
        recheck_state(self.repo, interrupted=True)
        preview = self.preview()["preview"]
        self.assertEqual({key: preview[key] for key in ("attempt", "stage", "interrupted", "run_exit", "last_check")},
                         {"attempt": "attempt-003", "stage": "assigned", "interrupted": True, "run_exit": 0, "last_check": None})
        self.assertTrue(run.is_dir())

    def test_a_matching_expect_state_rechecks_and_the_same_token_is_stale_after(self):
        build_recheck(self.repo)
        token = self.preview()["state"]
        code, out, err = self.recheck("--expect-state", token, "--json")
        self.assertEqual((code, err), (0, ""), out)
        self.assertEqual(json.loads(self.audit_lines()[0])["expect_state"], token)
        self.edit_state(lambda tasks: tasks["T001"]["stages"]["5-exec"].update(status="failed"))  # 再判失败：核验过一次的 exec 变了
        before = self.snapshot()
        self.assertEqual(self.recheck("--expect-state", token),
                         (4, "", "ERROR: 主任务 T001 要重新核验的 attempt" + STALE_TAIL + LF))
        self.assertEqual((self.snapshot(), len(self.calls)), (before, 1))

    def test_each_fact_the_token_covers_and_leaves_out(self):
        run = build_recheck(self.repo)
        token = self.preview()["state"]
        task_item, attempt_item = (part.split("=", 1)[1] for part in token.split(";")[1:])

        def items():
            return tuple(part.split("=", 1)[1] for part in self.preview()["state"].split(";")[1:])

        for label, change, covered in (
                ("阶段的时刻与备注", lambda tasks: tasks["T001"]["stages"]["5-exec"].update(note="x", assigned_at="2026-12-01T00:00:00Z"), ()),
                ("别的主任务", lambda tasks: tasks["T002"].update(status="blocked"), ()),
                ("备注与协调人退回", lambda tasks: tasks["T001"].update(notes=["一条"], coordinator_rejections=2), ()),
                ("上次核验的退出码", lambda tasks: tasks["T001"]["exec"].update(check_exit=2), ("attempt",)),
                ("执行端的退出码", lambda tasks: tasks["T001"]["exec"].update(run_exit=1), ("attempt",)),
                ("主任务 blocked", lambda tasks: tasks["T001"].update(status="blocked"), ("task",)),
                ("合同版本", lambda tasks: tasks["T001"]["contract"].update(version=4), ("task",))):
            recheck_state(self.repo)
            self.edit_state(change)
            now = items()
            self.assertEqual(tuple(name for name, old, new in (("task", task_item, now[0]), ("attempt", attempt_item, now[1])) if old != new),
                             covered, label)
        recheck_state(self.repo)
        (run / "state.json").write_text(json.dumps({"state": "ABANDONED", "exit_code": 0}), encoding="utf-8")
        self.assertEqual(items(), (task_item, items()[1]))
        self.assertNotEqual(items()[1], attempt_item)  # 调度器记的状态
        (run / "state.json").write_text(json.dumps({"state": "NEEDS_REVIEW", "exit_code": 0}), encoding="utf-8")
        self.assertEqual(items(), (task_item, attempt_item))
        (run / "checks" / "01").mkdir(parents=True)  # 别人先核验过一轮：检查目录多了一轮
        self.assertEqual(items()[0], task_item)
        self.assertNotEqual(items()[1], attempt_item)

    def test_refusals_are_the_ones_exec_recheck_gives(self):
        import kit_hub as kh  # noqa: PLC0415
        run = build_recheck(self.repo)
        before = self.snapshot()
        for where, code, message in ((dict(task="T003"), 2, "没有登记主任务 T003"), (dict(task="T002"), 2, NOT_RECHECKABLE % "idle")):
            for flags in ([], ["--json"], ["--dry-run", "--json"]):
                self.assertEqual(self.recheck(*flags, **where), (code, "", "ERROR: %s" % message + LF), (where, flags))
        for flags in ([], ["--dry-run", "--json"]):  # --attempt 只能是 exec-recheck 会选的那一个
            self.assertEqual(self.recheck("--attempt", "attempt-002", *flags),
                             (2, "", "ERROR: T001 要重新核验的是 attempt-003，不是 --attempt 给的 attempt-002" + LF))
        self.assertEqual((self.snapshot(), self.calls, self.audit_lines()), (before, [], []))
        shutil.move(str(run), str(run.with_name("moved")))  # attempt 目录不在了
        self.assertEqual(self.recheck(), (2, "", "ERROR: %s" % NOT_RECHECKABLE % "failed" + LF))
        shutil.move(str(run.with_name("moved")), str(run))
        recheck_state(self.repo, interrupted=True)
        kh.pd.set_state(run, "RUNNING")  # 被打断的那一次还在跑：照 exec-recheck 退出 3
        for flags in ([], ["--dry-run", "--json"]):
            code, out, err = self.recheck(*flags)
            self.assertEqual((code, out), (3, ""), flags)
            self.assertIn("attempt-003 还是 RUNNING：调度器若已退出，先跑 pi_dispatch.py collect --recover", err)
        self.assertEqual(self.calls, [])

    def test_the_exec_stage_at_work_is_a_note_in_the_preview_and_a_refusal_on_confirm(self):
        import kit_hub as kh  # noqa: PLC0415
        build_recheck(self.repo)
        hub = kh.Hub(self.repo)
        kh.exec_marks(hub).mkdir(parents=True)
        mark = kh.exec_marks(hub) / "T001.json"
        mark.write_text(json.dumps({"pid": os.getpid(), "task": "T001"}), encoding="utf-8")
        payload = self.preview()
        self.assertEqual(payload["notes"], [RECHECK_BUSY + "（这时确认会被拒绝，稍后再试）"])
        kh.runner_lock(hub, "T001").parent.mkdir(parents=True, exist_ok=True)  # 下面拿 runner 的锁时建的上一级目录，不算命令写的
        before = self.snapshot()
        for flags in (["--expect-state", payload["state"]], ["--json"]):
            self.assertEqual(self.recheck(*flags), (3, "", "ERROR: " + RECHECK_BUSY + LF), flags)
        # 执行端跑的时候它的 runner 一直拿着锁：先不拿锁核一遍，报的是执行端，不是 runner
        with kh.DirLock(kh.runner_lock(hub, "T001")):
            self.assertEqual(self.recheck(), (3, "", "ERROR: " + RECHECK_BUSY + LF))
        self.assertEqual((self.snapshot(), self.calls), (before, []))
        mark.write_text(json.dumps({"pid": 2 ** 22 + 7, "task": "T001"}), encoding="utf-8")  # 持有的进程不在了：不算
        self.assertEqual(self.preview()["notes"], [])

    def test_a_runner_at_work_on_the_task_is_refused_without_waiting(self):
        import kit_hub as kh  # noqa: PLC0415
        build_recheck(self.repo)
        token = self.preview()["state"]
        with kh.DirLock(kh.runner_lock(kh.Hub(self.repo), "T001")):
            before = self.snapshot()
            started = time.monotonic()
            self.assertEqual(self.recheck("--expect-state", token), (3, "", "ERROR: " + RUNNER_BUSY + LF))
            self.assertLess(time.monotonic() - started, 5)  # 不等它让出锁
            self.assertEqual(self.snapshot(), before)  # 也不挂暂停标记
        self.assertEqual(self.recheck("--expect-state", token)[0], 0)

    def test_usage_errors_come_in_order_before_the_repository(self):
        token = "v1;task=%s;attempt=absent" % ("1" * 64)

        def argv(*flags, task="T001"):
            return ["hub", "recheck", "--task", task, *flags]

        cases = [(argv("--dry-run", "--json", "--expect-state", token), "--dry-run 与 --expect-state 不能一起用"),
                 (argv("--dry-run", task="T01"), "--dry-run 只输出 JSON：加 --json")]
        for bad in ("v1;task=" + "1" * 64, "v1;task=%s;contract=absent" % ("1" * 64), "v1;attempt=absent;task=" + "1" * 64,
                    token.upper(), token + ";", ""):
            cases.append((argv("--expect-state", bad), "--expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state"))
        for task in ("T01", "T001-5-exec"):
            cases.append((argv("--attempt", "attempt-1", task=task), "任务号要是 T 加 3 到 6 位数字：%s" % task))  # 任务号先于 attempt
        for attempt in ("attempt-1", "attempt-0001", "Attempt-001", "attempt-001 ", "003"):
            cases.append((argv("--attempt", attempt), "--attempt 要写 attempt 的目录名（例如 attempt-003）：%s" % attempt))
        plain = self.work / "plain"
        plain.mkdir()
        for args, message in cases:
            for where in (self.repo, plain):
                for flags in ([[]] if "--dry-run" in args else [[], ["--json"]]):
                    self.assertEqual(run_config(args + flags, where), (2, "", "ERROR: %s" % message + LF), (args, where))
        self.assertIn("ERROR: 不在 Git 仓库里", run_config(argv("--dry-run", "--json"), plain)[2])

    def test_without_kit_hub(self):
        build_recheck(self.repo)
        with mock.patch.dict(sys.modules, {"kit_hub": None}):
            self.assertEqual(self.recheck("--json"),
                             (1, "", "ERROR: config hub recheck 要用 hub 的内核（scripts/kit_hub.py），这个 kit 里没有" + LF))
        self.assertEqual(self.audit_lines(), [])


class HubSweep(HubOwnerBase):
    """r3 第 239 轮：config hub sweep 替站主手动触发一次站主回归：owner-sweep.json 的标记设成待跑、指向当前末端（kit_hub.mark_owner_sweep，
    站主经 exclusive 动了 HEAD 时用的同一份），supervisor 照常起回归；已有一份在跑或待跑的拒绝；--dry-run --json 交预览与令牌；标好之后记审计。"""

    def setUp(self):
        super().setUp()
        import kit_hub as kh  # noqa: PLC0415
        kh.Hub(self.repo).ensure()
        self.head = commit_base(self.repo)
        self.marker = self.mailbox / "ledger" / "owner-sweep.json"

    def sweep(self, *flags, repo=None):
        return run_config(["hub", "sweep", *flags], repo or self.repo)

    def preview(self):
        code, out, err = self.sweep("--dry-run", "--json")
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["dry_run", "action", "preview", "needs_yes", "notes", "state"])
        self.assertEqual(list(payload["preview"]), SWEEP_PREVIEW_KEYS)
        self.assertRegex(payload["state"], SWEEP_STATE_RE)
        return payload

    def swept_before(self, head="b" * 40, code=0, flaky=None):
        """上一次站主回归跑完的样子：owner_sweep_run 写下的 last，标记不在待跑。"""
        last = {"head": head, "exit": code, "tests": ["tests/test_gate_t001_baseline.py", "tests/test_gate_t002_baseline.py"],
                "tail": "2 passed", "at": "2026-12-01T00:00:00Z"}
        if flaky is not None:
            last["flaky"] = flaky
        data = {"pending": False, "head": head, "since": "c" * 40, "command": ["git", "merge"], "at": "2026-11-30T00:00:00Z", "last": last}
        self.marker.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + LF, encoding="utf-8")

    def test_a_sweep_marks_what_an_exclusive_move_marks(self):
        """标记照 mark_owner_moved 的写法（同一份 mark_owner_sweep）：pending、head 是当前末端、since 是上一次回归的末端（没跑过是当前末端）、
        command、at；supervisor 的下一轮照常起 owner-sweep 子进程。账本记 owner.sweep_requested（不记 owner.moved：HEAD 没动）。"""
        import kit_hub as kh  # noqa: PLC0415
        self.swept_before()
        code, out, err = self.sweep()
        self.assertEqual((code, err), (0, ""), out)
        self.assertEqual(out, "站主回归标成待跑了（末端 %s）：supervisor 下一轮起回归，跑完记进 .agent/mailbox/ledger/owner-sweep.json，红了写信"
                         % self.head[:12] + LF)
        data = json.loads(self.marker.read_text(encoding="utf-8"))
        self.assertRegex(data.pop("at"), AT_RE)
        self.assertEqual({key: data[key] for key in ("pending", "head", "since", "command")},
                         {"pending": True, "head": self.head, "since": "b" * 40, "command": ["config", "hub", "sweep"]})
        self.assertEqual(data["last"]["head"], "b" * 40)  # 上一次的结论留着
        kinds = [event["event"] for event in self.events()]
        self.assertEqual(kinds[-1], "owner.sweep_requested")
        self.assertNotIn("owner.moved", kinds)
        self.assertEqual({key: self.events()[-1][key] for key in ("head", "since")}, {"head": self.head, "since": "b" * 40})
        started = []

        class Proc:
            pid = 4321

            def poll(self):
                return None

        with (mock.patch.object(kh.subprocess, "Popen", lambda *a, **k: started.append(a[0]) or Proc()),
              mock.patch.object(kh, "kernel_dirty", lambda *a: False)):
            self.assertTrue(kh.owner_sweep_tick(kh.Hub(self.repo), {"proc": None}))
        self.assertEqual(started[0][-1], "owner-sweep")
        # 同一个仓库从没跑过回归：since 是当前末端；写法与 mark_owner_moved 的相同
        other = self.fresh("other")
        kh.Hub(other).ensure()
        head = commit_base(other)
        self.assertEqual(self.sweep(repo=other)[0], 0)
        mine = json.loads((other / ".agent" / "mailbox" / "ledger" / "owner-sweep.json").read_text(encoding="utf-8"))
        self.assertEqual((mine["since"], mine["head"]), (head, head))
        third = self.fresh("third")
        kh.mark_owner_moved(kh.Hub(third), head, head, ["config", "hub", "sweep"])
        moved = json.loads((third / ".agent" / "mailbox" / "ledger" / "owner-sweep.json").read_text(encoding="utf-8"))
        self.assertEqual(dict(moved, at=None), dict(mine, at=None))

    def test_the_json_output_and_the_audit_record(self):
        self.swept_before()
        code, out, err = self.sweep("--json")
        self.assertEqual((code, err), (0, ""), out)
        payload = json.loads(out)
        self.assertEqual(list(payload), ["pending", "since", "audit", "notes"])
        self.assertEqual((payload["pending"], payload["since"], payload["notes"]), (self.head, "b" * 40, []))
        [line] = self.audit_lines()
        record = json.loads(line)
        self.assertEqual(list(record), SWEEP_AUDIT_KEYS)
        self.assertRegex(record.pop("at"), AT_RE)
        self.assertEqual(record.pop("audit_id"), payload["audit"])
        self.assertEqual(record, {"action": "hub.sweep", "actor": "user-ui", "expect_state": None, "head": self.head, "record_type": "hub-audit",
                                  "schema_version": 1, "since": "b" * 40})

    def test_dry_run_previews_without_writing(self):
        import kit_hub as kh  # noqa: PLC0415
        before = self.snapshot()
        payload = self.preview()
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(payload["preview"], {"head": self.head, "last": None, "running": False, "pending": False})
        self.assertEqual(payload["notes"], ["现在没有在跑的 supervisor：标记会留到下一次 kit_hub.py run 才起回归"])
        self.swept_before(code=1, flaky=["tests/test_gate_t002_baseline.py::test_x"])
        self.assertEqual(self.preview()["preview"]["last"], {
            "head": "b" * 40, "at": "2026-12-01T00:00:00Z", "exit": 1, "passed": True, "flaky": ["tests/test_gate_t002_baseline.py::test_x"],
            "gates": 2})
        self.swept_before(code=1)
        self.assertEqual(self.preview()["preview"]["last"]["passed"], False)
        hub = kh.Hub(self.repo)
        with kh.DirLock(kh.runner_lock(hub, None)):
            (kh.runner_lock(hub, None) / "mode").write_text("supervisor" + LF, encoding="utf-8")
            self.assertEqual(self.preview()["notes"], [])

    def test_a_matching_expect_state_marks_and_the_same_token_is_stale_after(self):
        import kit_hub as kh  # noqa: PLC0415
        self.swept_before()
        token = self.preview()["state"]
        code, out, err = self.sweep("--expect-state", token)
        self.assertEqual((code, err), (0, ""), out)
        self.assertEqual(json.loads(self.audit_lines()[0])["expect_state"], token)
        self.assertEqual(self.sweep("--expect-state", token), (4, "", "ERROR: 站主回归的标记、末端或在跑的回归" + STALE_TAIL + LF))
        # 末端动了、回归跑起来了：令牌都变
        self.swept_before()
        token = self.preview()["state"]
        commit_base(self.repo)
        before = self.snapshot()
        self.assertEqual(self.sweep("--expect-state", token)[0], 4)
        self.assertEqual(self.snapshot(), before)
        token = self.preview()["state"]
        with kh.DirLock(self.mailbox / ".owner-sweep"):
            self.assertEqual(self.sweep("--expect-state", token)[0], 4)

    def test_a_sweep_running_or_already_pending_is_refused(self):
        import kit_hub as kh  # noqa: PLC0415
        self.swept_before()
        with kh.DirLock(self.mailbox / ".owner-sweep"):
            payload = self.preview()
            self.assertEqual(payload["preview"]["running"], True)
            self.assertEqual(payload["notes"][0], "站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起（这时确认会被拒绝）")
            before = self.snapshot()
            for flags in ([], ["--json"], ["--expect-state", payload["state"]]):
                self.assertEqual(self.sweep(*flags), (3, "", "ERROR: 站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起" + LF), flags)
            self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.sweep()[0], 0)
        pending = "已有一份站主回归待跑（末端 %s）：supervisor 会起它，不用再标" % self.head[:12]
        self.assertEqual(self.preview()["notes"][0], pending + "（这时确认会被拒绝）")
        before = self.snapshot()
        self.assertEqual(self.sweep("--json"), (3, "", "ERROR: " + pending + LF))
        self.assertEqual((self.snapshot(), len(self.audit_lines())), (before, 1))

    def test_usage_errors_come_before_the_repository(self):
        token = "v1;sweep=" + "1" * 64
        cases = [(["hub", "sweep", "--dry-run", "--json", "--expect-state", token], "--dry-run 与 --expect-state 不能一起用"),
                 (["hub", "sweep", "--dry-run"], "--dry-run 只输出 JSON：加 --json")]
        for bad in ("v1;task=" + "1" * 64, "v1;sweep=absent", token.upper(), token + ";", "v2;sweep=" + "1" * 64, ""):
            cases.append((["hub", "sweep", "--expect-state", bad], "--expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state"))
        plain = self.work / "plain"
        plain.mkdir()
        for args, message in cases:
            for where in (self.repo, plain):
                self.assertEqual(run_config(args, where), (2, "", "ERROR: %s" % message + LF), (args, where))
        self.assertIn("ERROR: 不在 Git 仓库里", run_config(["hub", "sweep", "--dry-run", "--json"], plain)[2])

    def test_without_kit_hub(self):
        with mock.patch.dict(sys.modules, {"kit_hub": None}):
            self.assertEqual(self.sweep("--json"),
                             (1, "", "ERROR: config hub sweep 要用 hub 的内核（scripts/kit_hub.py），这个 kit 里没有" + LF))
        self.assertEqual(self.audit_lines(), [])



class HubBudgetQueue(HubOwnerBase):
    """r3 第 242 轮（候选 #130）：config hub budget 带 --expect-state 确认时碰上 runner 正在办手上这一步、或执行端正在办，不再拒绝、改为排队：待办记在
    主任务目录下（请求的上限、理由、预览令牌、时刻），退出 0，文字写明“已排队，runner 在下一步开始前取走”；再排就覆盖，并说明覆盖了。排队时照旧核
    令牌与上限规则（不合的照旧退出 4 或 3、不排）；审计记一条 queued（不记理由原文）；不带令牌的照旧拒绝。"""

    def setUp(self):
        super().setUp()
        import kit_hub as kh  # noqa: PLC0415
        self.calls = []
        patcher = mock.patch.object(kh, "run_pd", lambda hub_, args, timeout=600: self.calls.append(args[0]) or (0, "ok"))
        patcher.start()
        self.addCleanup(patcher.stop)
        build_budget(self.repo)
        self.queue_file = self.mailbox / "tasks" / "T001" / "budget-queue.json"

    def budget(self, *flags, attempts="5"):
        return run_config(["hub", "budget", "--task", "T001", "--attempts", attempts, "--reason-b64", b64(REASON), *flags], self.repo)

    def preview(self):
        code, out, err = self.budget("--dry-run", "--json")
        self.assertEqual((code, err), (0, ""), out)
        return json.loads(out)

    def test_a_confirm_while_the_runner_is_at_work_is_queued_for_its_next_step(self):
        import kit_hub as kh  # noqa: PLC0415
        token = self.preview()["state"]
        state_before = self.state()
        with kh.DirLock(kh.runner_lock(kh.Hub(self.repo), "T001")):
            self.assertEqual(self.preview()["notes"], [])  # 预览照旧不看 runner 的锁
            code, out, err = self.budget("--expect-state", token)
            first = json.loads(self.queue_file.read_text(encoding="utf-8"))
            said = "T001 的预算追加（到 5 次）已排队，runner 在下一步开始前取走，取走之后内核写信告诉站主追加了没有"
            self.assertEqual((code, out, err), (0, said + LF, ""))
            self.assertEqual((first["task"], first["attempts"], first["reason"], first["state"], first["contract"]),
                             ("T001", 5, REASON, token, "t001-doc.v3"))
            code, out, err = self.budget("--expect-state", token, "--json", attempts="6")  # 再排就覆盖，说明覆盖了
            self.assertEqual((code, err), (0, ""))
            payload = json.loads(out)
            second = json.loads(self.queue_file.read_text(encoding="utf-8"))
            self.assertEqual(list(payload), ["queued", "contract", "attempts", "audit", "replaced", "notes"])
            self.assertEqual((payload["queued"], payload["contract"], payload["attempts"], payload["replaced"], payload["audit"]),
                             (True, "t001-doc.v3", 6, first["at"], second["audit"]))
            self.assertEqual(payload["notes"], ["T001 的预算追加（到 6 次）已排队，runner 在下一步开始前取走，取走之后内核写信告诉站主追加了没有"
                                                "；覆盖了 %s 排的那一份（到 5 次）" % first["at"]])
        self.assertEqual(self.state(), state_before)  # 排队不改合同、不改状态，也不跑调度器
        self.assertEqual(self.calls, [])
        self.assertFalse((self.repo / ".agent" / "plans" / "t001-doc.v4.md").exists())
        audits = [json.loads(line) for line in self.audit_lines()]
        self.assertEqual([(item["action"], item["queued"], item["validated"], item["attempts"]) for item in audits],
                         [("hub.budget", True, None, [3, 5]), ("hub.budget", True, None, [3, 6])])
        self.assertNotIn(REASON, "".join(self.audit_lines()))
        self.assertEqual([event["attempts"] for event in self.events() if event["event"] == "budget.queued"], [5, 6])

    def test_a_confirm_while_the_exec_stage_is_at_work_is_queued_too(self):
        import kit_hub as kh  # noqa: PLC0415
        hub = kh.Hub(self.repo)
        kh.exec_marks(hub).mkdir(parents=True)
        (kh.exec_marks(hub) / "T001.json").write_text(json.dumps({"pid": os.getpid(), "task": "T001"}), encoding="utf-8")
        payload = self.preview()
        self.assertEqual(payload["notes"], [EXEC_QUEUE_NOTE])
        code, out, err = self.budget("--expect-state", payload["state"])
        self.assertEqual((code, err), (0, ""))
        self.assertTrue(out.startswith("T001 的预算追加（到 5 次）已排队，runner 在下一步开始前取走") and self.queue_file.exists())
        self.assertEqual(self.budget(), (3, "", "ERROR: " + EXEC_BUSY + LF))  # 不带令牌的照 task budget 拒绝

    def test_queueing_keeps_the_token_and_limit_checks(self):
        import kit_hub as kh  # noqa: PLC0415
        token = self.preview()["state"]
        small = "预算没有追加成：--attempts 要大于现在的 3、不超过 20，而且至少 5（已用掉 3 次，返工之后还要留一次）"
        with kh.DirLock(kh.runner_lock(kh.Hub(self.repo), "T001")):
            for attempts in ("4", "21"):
                self.assertEqual(self.budget("--expect-state", token, attempts=attempts), (3, "", "ERROR: " + small + LF), attempts)
            self.edit_state(lambda tasks: tasks["T001"].update(owner_carry={"attempt": "attempt-001"}))
            self.assertEqual(self.budget("--expect-state", token), (4, "", "ERROR: 主任务 T001 的状态" + STALE_TAIL + LF))
            self.assertEqual(self.budget("--json"), (3, "", "ERROR: " + RUNNER_BUSY + LF))
        self.assertFalse(self.queue_file.exists())
        self.assertEqual(self.audit_lines(), [])
        self.assertEqual([event for event in self.events() if event["event"] == "budget.queued"], [])


if __name__ == "__main__":
    unittest.main()
