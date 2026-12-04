#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""kit_config —— Code-Kit 的配置管理器（2.7.0）：看、改、校验 `.agent/dispatch.config.json`，开关决策模式，存取凭据。

用法：走调度器（`python scripts/pi_dispatch.py config …` 与它等价）。选择文件 `scripts/kernel-impl.json` 的 config 为 ts 时，
除 `secret set` 以外的命令由 TS 实现回答（迁移计划第 ③ 步）；直接运行本文件总是 Python 实现。
  bash scripts/dispatch-pi.sh config show [--json]            每个键的生效值、来源与说明；决策模式与原因；凭据的来源（不报值）
  bash scripts/dispatch-pi.sh config validate                 整份校验（复用调度器各键自己的校验），有错退出 1
  bash scripts/dispatch-pi.sh config set <键路径> <值>        例如 set decisions.mode shadow、set kill_grace_seconds 20、
                                                              set release_check.allow '["tests/fixtures/**:home path"]'
  bash scripts/dispatch-pi.sh config unset <键路径>
  bash scripts/dispatch-pi.sh config init                     从 kit 的 dispatch.config.example.json 生成，已存在则拒绝
  bash scripts/dispatch-pi.sh config decisions off|shadow|on  等于 set decisions.mode
  bash scripts/dispatch-pi.sh config decisions marker on|off  建或删 .agent/DECISIONS_OFF（存在就一票否决）
  bash scripts/dispatch-pi.sh config secret set <环境变量名> [--tty] [--no-browser] [--timeout 秒] [--verify]
                                                              一次性本机网页（或 --tty 隐藏输入）把值直接存进凭据库；
                                                              规划端只看到 {"stored": true, "verified": …} 一行
  bash scripts/dispatch-pi.sh config secret check <环境变量名>  在哪一层找到（env / credential_store / file / none）
  bash scripts/dispatch-pi.sh config secret remove <环境变量名>

值的写法：先按 JSON 解析，解析不了的按字符串；键路径最多两层（`release_check.allow`、`decisions.mode`）。
写回原子：读原文件、改、整份校验、写临时文件再替换；以下划线开头的说明键与键顺序保留。
本工具不打印、不记录任何凭据的值；凭据库见 codekit/secrets.py。只依赖标准库。
"""
from __future__ import annotations

import argparse
import contextlib
import contextvars
import getpass
import hashlib
import html
import io
import json
import os
import re
import secrets as _secrets
import shutil
import socket
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple
from urllib.parse import parse_qs

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import pi_dispatch as pd  # noqa: E402

try:
    from codekit import decisions as _decisions
    from codekit import plugins as _plugins
    from codekit import secrets as _store
except ModuleNotFoundError:  # pragma: no cover - the package sits next to this file in the kit
    from scripts.codekit import decisions as _decisions  # type: ignore[no-redef]
    from scripts.codekit import plugins as _plugins  # type: ignore[no-redef]
    from scripts.codekit import secrets as _store  # type: ignore[no-redef]

TOOL_VERSION = pd.TOOL_VERSION
EXIT_OK, EXIT_FAIL, EXIT_USAGE = 0, 1, 2
CONFIG_NAME = "dispatch.config.json"
EXAMPLE_NAME = "dispatch.config.example.json"
MAX_BODY = 8192
PAGE_TIMEOUT = 600.0


class ConfigError(Exception):
    def __init__(self, message: str, code: int = EXIT_FAIL) -> None:
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------------------
# 键的登记：说明、缺省、校验（复用调度器的函数）
# ---------------------------------------------------------------------------

def _check_allowed_executors(config: Dict[str, Any], _repo: Any) -> None:
    value = config.get("allowed_executors")
    if value is None:
        return
    if not isinstance(value, list):
        raise ConfigError("allowed_executors 必须是数组")
    for index, item in enumerate(value):
        if not isinstance(item, dict) or not isinstance(item.get("provider"), str) or not isinstance(item.get("model"), str):
            raise ConfigError("allowed_executors[%d] 必须是 {provider, model[, thinking]}" % index)
        for field in ("provider", "model"):
            if not pd.MODEL_TOKEN_RE.match(item[field]):
                raise ConfigError("allowed_executors[%d].%s 不是合法的标识：%r" % (index, field, item[field]))
        thinking = item.get("thinking")
        if thinking is not None and thinking not in pd.FALLBACK_THINKING_LEVELS:
            raise ConfigError("allowed_executors[%d].thinking 必须是 %s 之一" % (index, "/".join(pd.FALLBACK_THINKING_LEVELS)))
        unknown = set(item) - {"provider", "model", "thinking"}
        if unknown:
            raise ConfigError("allowed_executors[%d] 有未知键：%s" % (index, ", ".join(sorted(unknown))))


def _check_worktree_root(config: Dict[str, Any], repo: Any) -> None:
    value = config.get("worktree_root")
    if value is not None and not isinstance(value, str):
        raise ConfigError("worktree_root 必须是路径字符串或 null")
    if repo is not None:
        try:
            repo.worktree_root(config)
        except pd.DispatchError as exc:
            raise ConfigError(str(exc))


def _check_kill_grace(config: Dict[str, Any], _repo: Any) -> None:
    value = config.get("kill_grace_seconds", 15)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 < float(value) <= 600:
        raise ConfigError("kill_grace_seconds 必须是 0 到 600 之间的秒数")


def _check_patterns(key: str) -> Callable[[Dict[str, Any], Any], None]:
    def check(config: Dict[str, Any], _repo: Any) -> None:
        value = config.get(key, [])
        if not isinstance(value, list) or any(not isinstance(item, str) or not item for item in value):
            raise ConfigError("%s 必须是仓库相对 glob 的数组" % key)
        for item in value:
            problem = pd.pattern_error(item)
            if problem:
                raise ConfigError("%s 的 %r：%s" % (key, item, problem))
    return check


def _check_via(function: Callable[[Dict[str, Any]], Any]) -> Callable[[Dict[str, Any], Any], None]:
    def check(config: Dict[str, Any], _repo: Any) -> None:
        try:
            function(config)
        except pd.DispatchError as exc:
            raise ConfigError(str(exc))
    return check


def _check_env_names(key: str) -> Callable[[Dict[str, Any], Any], None]:
    def check(config: Dict[str, Any], _repo: Any) -> None:
        value = config.get(key, [])
        if not isinstance(value, list) or any(not isinstance(item, str) or not pd.ENV_NAME_RE.match(item) for item in value):
            raise ConfigError("%s 必须是环境变量名的数组" % key)
    return check


def _check_release(config: Dict[str, Any], _repo: Any) -> None:
    value = config.get("release_check")
    if value is None:
        return
    if not isinstance(value, dict) or set(value) - {"allow", "denylist"}:
        raise ConfigError("release_check 只能有 allow（规则数组）与 denylist（路径）两个键")
    if "denylist" in value and not isinstance(value["denylist"], str):
        raise ConfigError("release_check.denylist 必须是路径字符串")
    try:
        pd._release_allow_rules(config, [])
    except pd.DispatchError as exc:
        raise ConfigError(str(exc))


def _check_decisions(config: Dict[str, Any], repo: Any) -> None:
    try:
        settings = _decisions.settings_from_config(config, repo.agent_dir if repo is not None else None,
                                                   pd.DECISIONS_PLUGIN_DIR)
    except _decisions.DecisionError as exc:
        raise ConfigError("decisions 无效：%s" % exc.detail)
    if settings.active:  # 2.8.0：生效时问题清单必须与插件内容锁一致，否则 prepare 也会拒绝
        link = battery_link_problem()
        if link is not None:  # 3.0 第一轮：读之前先查链接，不跟随它去读（与 plugins verify 一致）
            raise ConfigError("decisions 的问题清单经过链接（无效：链接 %s），没有读取" % link)
        try:
            _decisions.verify_battery_lock(pd.DECISIONS_PLUGIN_DIR)
        except _decisions.DecisionError as exc:
            raise ConfigError("decisions 的问题清单与插件内容锁不符：%s" % exc.detail)


def battery_link_problem() -> Optional[str]:
    """决策插件问题清单读之前的链接检查：第一个链接或 junction 的那一级，没有则 None。

    配置校验、写入门禁与修复提示的模拟都先过这一关（3.0 第一轮闸二 B1）。实现挪到了 pd.battery_link_problem：
    调度器运行时加载题库、doctor 与 config show 的展示也要先查，只保留一份实现。
    """
    return pd.battery_link_problem()


PLUGINS_SUBKEYS = ("enabled", "allowed_permissions")


def _check_plugins(config: Dict[str, Any], _repo: Any) -> None:
    """3.0 第一轮：plugins.enabled 与 plugins.allowed_permissions（决策插件读它们，codekit/decisions.py）。

    缺省就是不限制；存在时必须是列表。只校验格式，不校验是否已安装：同一份配置要在外部运行与
    安装布局下都合法，“列入但未安装”由 plugins list / verify 报告。修复提示由 validate_config 附上。
    """
    if "plugins" not in config:
        return
    value = config["plugins"]
    if not isinstance(value, dict):
        raise ConfigError("plugins 必须是对象（子键 enabled、allowed_permissions），现在是 %s" % json.dumps(value, ensure_ascii=False))
    unknown = sorted(str(key) for key in value if not (isinstance(key, str) and (key in PLUGINS_SUBKEYS or key.startswith("_"))))
    if unknown:
        raise ConfigError("plugins 有未知子键：%s（只允许 enabled、allowed_permissions 与下划线开头的说明）" % ", ".join(unknown))
    for key in PLUGINS_SUBKEYS:
        if key in value and not isinstance(value[key], list):
            raise ConfigError("plugins.%s 必须是列表，现在是 %s；不写这个子键表示不限制" % (key, json.dumps(value[key], ensure_ascii=False)))
    for index, item in enumerate(value.get("enabled", [])):
        if not isinstance(item, str) or not _plugins.PLUGIN_ID.fullmatch(item):  # match 会放过末尾的换行
            raise ConfigError("plugins.enabled[%d] 不是合法的插件 ID：%s" % (index, json.dumps(item, ensure_ascii=False)))
    for index, item in enumerate(value.get("allowed_permissions", [])):
        if not isinstance(item, str) or not item:
            raise ConfigError("plugins.allowed_permissions[%d] 必须是非空字符串：%s" % (index, json.dumps(item, ensure_ascii=False)))
    for key in PLUGINS_SUBKEYS:
        items = value.get(key, [])
        duplicates = sorted({item for item in items if items.count(item) > 1})
        if duplicates:
            raise ConfigError("plugins.%s 有重复项：%s" % (key, ", ".join(duplicates)))


def plugins_section_error(config: Dict[str, Any]) -> Optional[str]:
    """plugins 段的格式错误（与 validate_config 报的同一句，不带修复提示）；合法或缺省时为 None。

    3.0 第一轮：plugins enable / disable 在计算变化之前先查原配置，不合法就拒绝并附上
    plugins_fix_hint(原配置)——按变化之后的配置算出的提示，在原配置上未必执行得了。
    plugins 的各个命令都先经过这里：疑似凭据先报（只含位置），不再跑会回显取值的格式检查，list / verify 也不会
    把列入的 ID 当作“未安装”打印出来（闸二第 2 片第 3 轮 B1）。
    """
    secret = pd.secret_config_error(config, "plugins")
    if secret is not None:
        return secret
    try:
        _check_plugins(config, None)
    except ConfigError as exc:
        return str(exc)
    return None


def _check_v3(key: str) -> Callable[[Dict[str, Any], Any], None]:
    """角色绑定的五个键（3.0 第二轮 D1）：键缺省时立即返回、不导入 kit_roles（D12）；存在时交给 kit_roles 校验。"""
    def check(config: Dict[str, Any], _repo: Any) -> None:
        if key not in config:
            return
        errors = _kit_roles().check_key(config, key)
        if errors:
            raise ConfigError("；".join(errors))
    return check


#: 键 → (说明, 缺省值的文字, 校验函数)。顺序就是 show 的顺序；3.0 第二轮的五个键追加在末尾（测试钉住了前面的顺序）。
KEYS: Dict[str, Tuple[str, str, Callable[[Dict[str, Any], Any], None]]] = {
    "allowed_executors": ("允许的执行模型 [{provider, model, thinking}]；为空不限制", "[]（不限制）", _check_allowed_executors),
    "worktree_root": ("worktree 的父目录（必须在仓库之外）；null 用系统临时目录下的 pi-worktrees/", "null", _check_worktree_root),
    "kill_grace_seconds": ("超时或取消后给进程树的宽限秒数", "15", _check_kill_grace),
    "check_artifact_patterns": ("检查可以产生、不算候选漂移的缓存文件（仓库相对 glob）", "[]", _check_patterns("check_artifact_patterns")),
    "extra_protected_paths": ("本仓库对执行器永远只读的路径（仓库相对模式）", "[]", _check_via(pd.extra_protected_paths)),
    "planner_paths": ("规划端自己会编辑的路径（运行期间变化只记备注）", "内置：.agent/plans/**、reviews/**、design/**、*.md", _check_via(pd.planner_paths)),
    "commit_trailers": ("branch 创建候选提交时追加的尾注 `Key: value`", "[]", _check_via(pd.commit_trailers)),
    "env_remove": ("在默认列表之外还要对执行器移除的环境变量名", "[]", _check_env_names("env_remove")),
    "env_keep": ("默认移除列表里确实要保留的环境变量名", "[]", _check_env_names("env_keep")),
    "release_check": ("release-check 的放过规则 allow（`<glob>:<模式名>`）与拒绝清单路径 denylist", "{}", _check_release),
    "pricing": ("执行模型单价（2.8.0）：<provider>/<model> → input、output、cache_read、cache_write（每 per_tokens 个 token，"
                "缺省一百万）、currency、source、as_of；metrics 用 token 乘单价估算费用。kit 不内置价格，由你填",
                "{}（不估算）", _check_via(pd.pricing_table)),
    "decisions": ("决策模型：mode（off/shadow/on）、api_key_env、base_url、model、timeout_seconds、budget_seconds、max_state_chars、points",
                  "mode off", _check_decisions),
    "plugins": ("插件的启用与权限（3.0）：enabled 插件 ID 列表，allowed_permissions 权限名列表；不写的子键表示不限制",
                "不限制", _check_plugins),
    "runtimes": ("登记的 CLI（3.0 第二轮）：{ID: {adapter}}；命令路径只放未提交的 .agent/dispatch.local.json",
                 "无", _check_v3("runtimes")),
    "profiles": ("profile：{ID: {runtime, model: {provider, id}, options, credential_env}}", "无", _check_v3("profiles")),
    "roles": ("四个角色的绑定：planning_review、contract、execution、scheduler_agent → {mode, profile 或 host}",
              "execution 由合同决定；contract 为 manual；scheduler_agent 为 disabled", _check_v3("roles")),
    "presets": ("方案：{名: {description, roles}}，切换时只覆盖它列出的角色", "无", _check_v3("presets")),
    "active_preset": ("当前方案名", "无", _check_v3("active_preset")),
    "hub_roles": ("七端各岗位的绑定（r3 第 154 轮）：coordinator、planner、contract、gate、audit、exec → {profile, fallback}",
                  "各岗位用 hub 内核里的缺省", _check_v3("hub_roles")),
}


# ---------------------------------------------------------------------------
# 读写
# ---------------------------------------------------------------------------

def _repo(path: Optional[str]) -> Any:
    try:
        return pd.Repo.discover(path)
    except pd.DispatchError as exc:
        raise ConfigError("不在 Git 仓库里：%s" % exc, EXIT_USAGE)


def config_path(repo: Any) -> Path:
    return repo.agent_dir / CONFIG_NAME


def load_config(repo: Any) -> Dict[str, Any]:
    path = config_path(repo)
    if not path.exists():
        return {}
    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise ConfigError("无法解析 %s：%s" % (path, exc))
    return _parse_object(path, raw)


def _parse_object(path: Path, raw: bytes) -> Dict[str, Any]:
    """配置文件的字节 → 顶层对象；解析不了或顶层不是对象都是 ConfigError。"""
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError) as exc:  # RecursionError：嵌套过深的 JSON
        raise ConfigError("无法解析 %s：%s" % (path, type(exc).__name__ if isinstance(exc, RecursionError) else exc))
    if not isinstance(data, dict):
        raise ConfigError("%s 顶层必须是对象" % path)
    return data


def validate_config(config: Dict[str, Any], repo: Any, *, hints: bool = True) -> List[str]:
    """整份校验；返回错误列表（空表示有效）。未知键是错误，下划线键是说明。

    hints 为真时，plugins 键的错误后面附上 plugins_fix_hint 给出的修复命令；plugins_fix_hint 模拟候选时
    传 hints=False，所以不会重入。
    """
    errors: List[str] = []
    for key in config:
        if not isinstance(key, str):
            errors.append("键必须是字符串")
        elif key.startswith("_"):  # 说明键只免形状检查，不免凭据检查：内核读配置时整份都查（闸二总复核 S1）
            secret = pd.secret_config_error(config, key)
            if secret is not None and secret not in errors:
                errors.append(secret)
        elif key not in KEYS:
            shown = pd.SECRET_KEY_SHOWN if pd.secret_like_paths({key: None}) else repr(key)  # 键名像令牌时不回显
            errors.append("未知键 %s（已知：%s）" % (shown, ", ".join(KEYS)))
    for key, (_desc, _default, check) in KEYS.items():
        secret = pd.secret_config_error(config, key)
        if secret is not None:  # 只报键路径，不跑这个键自己的检查：那些错误可能把取值带进输出（闸二第 2 片 B1，D9）
            if secret not in errors:
                errors.append(secret)
            continue
        try:
            check(config, repo)
        except ConfigError as exc:
            message = str(exc)
            if key == "plugins" and hints:
                hint = plugins_fix_hint(config, repo)
                if hint:
                    message += "；修复：%s" % hint
            if message not in errors:  # 例如缺 kit_roles.py 时几个 v3 键报的是同一句，只报一次
                errors.append(message)
    return errors


SECRET_CONFIG_MESSAGE = pd.SECRET_CONFIG_MESSAGE
SECRET_SHOWN = "（含疑似凭据，不显示）"


def _installed_plugin_ids() -> Optional[List[str]]:
    """当前布局下 KIT_ROOT/plugins/ 里的插件目录名（匹配插件 ID、不是链接），按名字排序。

    plugins/ 根是目录却列不出来时 None（闸二第 2 轮 B2）：调用方不能把它当作“没有插件”。
    """
    root = pd.KIT_ROOT / "plugins"
    try:
        if pd.is_link_or_junction(root) or not root.is_dir():
            return []
        return sorted(entry.name for entry in root.iterdir()
                      if _plugins.PLUGIN_ID.fullmatch(entry.name) and entry.is_dir()
                      and not pd.is_link_or_junction(entry))
    except OSError:
        return None


def plugins_fix_hint(config: Dict[str, Any], repo: Any) -> Optional[str]:
    """plugins 存在非列表的子键（或 plugins 本身不是对象）时，给出一条执行后能通过整份校验的命令；没有则 None。

    D6、D7 共用（3.0 第一轮设计）。候选依次是：删掉非法的子键；决策插件生效且题库不一致时，换成
    enabled =“当前布局全部插件减去 decisions”的合法对象（一次替换同时修好非法值并关掉决策插件）。
    每个候选先用 validate_config(…, hints=False) 模拟，通过才给出；都不通过时返回 None。
    """
    if "plugins" not in config:
        return None
    section = config["plugins"]
    if isinstance(section, dict):
        bad = [key for key in PLUGINS_SUBKEYS if key in section and not isinstance(section[key], list)]
        if not bad:
            return None
    else:
        bad = list(PLUGINS_SUBKEYS)
    candidates: List[Tuple[str, Dict[str, Any]]] = []
    removed = json.loads(json.dumps(config))
    if isinstance(section, dict) and len(bad) == 1:
        del removed["plugins"][bad[0]]
        if not removed["plugins"]:
            del removed["plugins"]
        candidates.append(("config unset plugins.%s" % bad[0], removed))
    else:
        del removed["plugins"]
        candidates.append(("config unset plugins", removed))
    replacement: Dict[str, Any] = {}
    if isinstance(section, dict):
        replacement = {key: value for key, value in section.items()
                       if key.startswith("_") or (key in PLUGINS_SUBKEYS and isinstance(value, list))}
    # 已有合法的 enabled 列表：保持原样只去掉 decisions；缺省或非法（都等于不限制）：全部已安装插件减去 decisions。
    kept = replacement.get("enabled")
    base = kept if isinstance(kept, list) else _installed_plugin_ids()
    if base is None:  # plugins/ 根列不出来：不给“换成显式列表”的提示，它会把全部插件关掉
        for command, candidate in candidates:
            if not validate_config(candidate, repo, hints=False):
                return command
        return None
    replacement["enabled"] = [name for name in base if name != _decisions.PLUGIN_ID]
    replaced = json.loads(json.dumps(config))
    replaced["plugins"] = replacement
    # 单引号写成 JSON 的 \u0027 转义：整段放进单引号，bash 与 PowerShell 都能原样执行（闸二 S1）
    # 闸二第 2 轮 S1：非 ASCII 字符（含 PowerShell 也当作单引号的弯引号 U+2018–U+201B）一并写成 JSON 转义
    text = json.dumps(replacement, ensure_ascii=True, separators=(",", ":")).replace("'", "\\u0027")
    candidates.append(("config set plugins '%s'" % text, replaced))
    for command, candidate in candidates:
        if not validate_config(candidate, repo, hints=False):
            return command
    return None


# ---------------------------------------------------------------------------
# 配置锁、写入事务、历史与审计（3.0 第二轮设计 D7）
# ---------------------------------------------------------------------------

LOCK_NAME = ".config.lock"
#: 等配置锁的秒数。测试把它改小：锁从不自动清除，泄漏的锁会让之后的每次写入都等满这么久。
LOCK_WAIT_SECONDS = 30.0
HISTORY_DIR = "config-history"
AUDIT_DIR = "audit"
AUDIT_NAME = "management.jsonl"
LOCAL_NAME = "dispatch.local.json"
ACTOR_ENV = "CODEKIT_ACTOR"
#: user-ui 是桌面端本机服务给子进程设的（桌面端 D6、D13）；和其余取值一样是自声明，不是认证
ACTOR_RE = re.compile(r"^(?:user|user-ui|agent:[a-z][a-z_]{0,31})$")
#: 审计记录的 resource → .agent/ 下的文件。补判、外部改动都只在同一资源内比较；只有 config 存快照。
RESOURCES = {"config": CONFIG_NAME, "local": LOCAL_NAME}
APPROVAL_NOTE = "P3 之前没有批准记录"


class AuditIncomplete(ConfigError):
    """配置已经替换，但 commit 记录没有写进审计：退出 1；下一次写入同一资源时补判（D7 第 8 步）。"""


class ConfigLock:
    """配置锁 .agent/.config.lock/：mkdir 成功就持有，owner.json 记 pid、主机、令牌与创建时间。

    从不自动抢占（闸一第 3 轮 B1）：被占用时等 LOCK_WAIT_SECONDS 秒，之后报错并写明持有者是否还在运行，
    由人确认后删除。释放时令牌一致才删除目录。不复用 pi_dispatch.TaskLock：它按年龄清锁、退出时不核对所有权，
    会让被挂起的旧持有者恢复后接着写。替换用的临时文件也放在锁目录里，锁释放时一并删掉。
    """

    def __init__(self, repo: Any, wait_seconds: Optional[float] = None) -> None:
        self.path = repo.agent_dir / LOCK_NAME
        self.wait_seconds = LOCK_WAIT_SECONDS if wait_seconds is None else wait_seconds
        self.token = _secrets.token_hex(16)

    def __enter__(self) -> "ConfigLock":
        self.path.parent.mkdir(parents=True, exist_ok=True)
        deadline = time.monotonic() + self.wait_seconds
        while True:
            try:
                self.path.mkdir()
                break
            except FileExistsError:
                if time.monotonic() >= deadline:
                    raise ConfigError(self._busy_message())
                time.sleep(0.1)
        try:  # 目录已建、初始化还没完成：任何异常（含 KeyboardInterrupt）都要把锁删掉，否则它永远不会被自动清除
            owner = {"pid": os.getpid(), "host": socket.gethostname(), "token": self.token,
                     "created_at": pd.utc_now()}
            (self.path / "owner.json").write_text(json.dumps(owner) + "\n", encoding="utf-8")
        except BaseException as exc:
            shutil.rmtree(str(self.path), ignore_errors=True)
            if isinstance(exc, OSError):
                raise ConfigError("写不进配置锁 %s：%s" % (self.path, exc))
            raise
        return self

    def __exit__(self, *_exc: Any) -> None:
        owner = _read_owner(self.path)
        if owner is not None and owner.get("token") == self.token:  # 令牌不同：锁已被人删掉又被别人重建，不动它
            shutil.rmtree(str(self.path), ignore_errors=True)

    def _busy_message(self) -> str:
        owner = _read_owner(self.path)
        if owner is None:
            who = "持有者信息读不出来"
        else:
            pid = owner.get("pid") if isinstance(owner.get("pid"), int) else None
            host = owner.get("host")
            if host == socket.gethostname():
                state = {True: "仍在运行", False: "已退出", None: "无法判断是否在运行"}[pd.pid_alive(pid)]
            else:
                state = "在另一台主机上，无法判断是否在运行"
            who = "进程 %s（主机 %s，%s，%s 起持有）" % (pid, host, state, owner.get("created_at"))
        return ("配置锁被占用：%s，%s。确认没有别的写配置的命令在运行之后，删除这个目录再重试（锁从不自动清除）"
                % (self.path, who))


def _read_owner(lock_dir: Path) -> Optional[Dict[str, Any]]:
    try:
        owner = json.loads((lock_dir / "owner.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return owner if isinstance(owner, dict) else None


def _sha(data: Optional[bytes]) -> Optional[str]:
    return hashlib.sha256(data).hexdigest() if data is not None else None


def _actor() -> str:
    """CODEKIT_ACTOR 的自声明（user、user-ui 或 agent:<角色>），没设记 undeclared。这不是认证（上位设计 8.6）。"""
    value = os.environ.get(ACTOR_ENV)
    if not value:
        return "undeclared"
    if ACTOR_RE.match(value):
        return value
    print("WARN  %s=%r 不是 user、user-ui 或 agent:<角色>，审计记为 undeclared" % (ACTOR_ENV, value), file=sys.stderr)
    return "undeclared"


def audit_path(repo: Any) -> Path:
    return repo.agent_dir / AUDIT_DIR / AUDIT_NAME


def read_audit(repo: Any) -> Tuple[List[Dict[str, Any]], List[int]]:
    """审计记录（文件顺序，每条带 _line）与损坏行的行号。末尾的半行、解析不了的行都记为损坏，不中断。"""
    try:
        data = audit_path(repo).read_bytes()
    except FileNotFoundError:
        return [], []
    except OSError as exc:
        raise ConfigError("读不出审计 %s：%s" % (audit_path(repo), exc))
    records: List[Dict[str, Any]] = []
    broken: List[int] = []
    for number, raw in enumerate(data.split(b"\n"), 1):
        if not raw.strip():
            continue
        try:
            record = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError, RecursionError):
            broken.append(number)
            continue
        if not _valid_record(record):  # JSON 合法、结构不对的也算损坏：后面的代码依赖这些字段的类型
            broken.append(number)
            continue
        record["_line"] = number
        records.append(record)
    return records, broken


AUDIT_PHASES = ("intent", "commit", "resolve", "observed")


def _valid_ref(ref: Any) -> bool:
    return ref is None or (isinstance(ref, dict) and isinstance(ref.get("sha256"), str))


def _valid_record(record: Any) -> bool:
    """审计记录的结构：阶段与资源是已知值，事务记录有字符串的 txn，终结记录有字符串的 result，引用是 None 或带哈希的对象。"""
    if not isinstance(record, dict) or record.get("record_type") != "management-audit":
        return False
    phase, resource = record.get("phase"), record.get("resource")
    # 先看类型再做成员判断：不可哈希的值（数组、对象）在 dict 里查成员会抛 TypeError（闸二第 2 片 S1）
    if not isinstance(phase, str) or phase not in AUDIT_PHASES or not isinstance(resource, str) \
            or resource not in RESOURCES:
        return False
    if phase != "observed" and not isinstance(record.get("txn"), str):
        return False
    if phase in ("commit", "resolve") and not isinstance(record.get("result"), str):
        return False
    if phase == "intent" and not isinstance(record.get("action"), str):
        return False
    return all(_valid_ref(record.get(key)) for key in ("before_ref", "after_ref"))


def _append_audit(repo: Any, record: Dict[str, Any]) -> None:
    """只在配置锁内调用：同一时间只有一个追加者。"""
    _append_line(audit_path(repo), record)


def _append_line(path: Path, record: Dict[str, Any]) -> None:
    """审计文件追加一行（management.jsonl 与 r3 第 231 轮的 hub.jsonl 共用）：调用方保证同一时间只有一个追加者。文件不以换行
    结尾时先补一个，中断留下的半行单独成行。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    prefix = b""
    if path.exists():
        with open(path, "rb") as handle:
            handle.seek(0, os.SEEK_END)
            if handle.tell():
                handle.seek(-1, os.SEEK_END)
                prefix = b"" if handle.read(1) == b"\n" else b"\n"
    line = prefix + (json.dumps(record, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")
    with open(path, "ab") as handle:
        handle.write(line)
        handle.flush()
        os.fsync(handle.fileno())


#: 站主经 config hub reply 落信的审计（r3 第 231 轮）：与 management.jsonl 同一个目录、同一种写法，另放一个文件。management.jsonl
#: 的每一条都是某个配置资源（config、local）的事务，history、中断事务的补判与外部改动都逐条按资源解析它，信箱不是那里的资源
HUB_AUDIT_NAME = "hub.jsonl"


def hub_audit_path(repo: Any) -> Path:
    return repo.agent_dir / AUDIT_DIR / HUB_AUDIT_NAME


def append_hub_audit(repo: Any, action: str, fields: Dict[str, Any]) -> str:
    """记一条站主改信箱的审计，交回审计编号（aud- 加 32 位十六进制，同配置写入的）。谁记 CODEKIT_ACTOR 的自声明（同 _actor：
    桌面端本机服务给子进程设 user-ui，命令行没设记 undeclared），何时记 UTC 时刻，其余由 action 与 fields 给。只在信箱的状态锁里
    调用：同一时间只有一个追加者。"""
    record = {"record_type": "hub-audit", "schema_version": 1, "action": action, "audit_id": "aud-%s" % _secrets.token_hex(16),
              "at": pd.utc_now(), "actor": _actor()}
    record.update(fields)
    _append_line(hub_audit_path(repo), record)
    return record["audit_id"]


def _secret_reason(data: bytes) -> Optional[str]:
    """快照存内容之前的凭据检查（D7）：疑似凭据时返回原因（只含键路径，不含值），否则 None。"""
    try:
        parsed = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        text = data.decode("utf-8", "replace")
        return "不是合法的 JSON，文本里有疑似凭据" if pd.redact_secrets(text) != text else None
    paths = pd.secret_like_paths(parsed)
    return ("疑似凭据：%s" % "、".join(paths[:5])) if paths else None


def _snapshot_ref(repo: Any, resource: str, data: Optional[bytes], *, store: bool) -> Optional[Dict[str, Any]]:
    """一份内容在审计里的引用；store 为真且是 config、没有疑似凭据时，按内容寻址存进 config-history/。"""
    if data is None:
        return None
    sha = _sha(data)
    if resource != "config":
        return {"kind": "local-file", "sha256": sha, "stored": False}
    target = repo.agent_dir / HISTORY_DIR / ("%s.json" % sha)
    reason = _secret_reason(data)  # 先查再看是否已存：规则变严之前存下的同一内容，同样不算“已存”（闸二第 2 片第 4 轮 S1）
    if reason is not None:
        return {"kind": "config-snapshot", "sha256": sha, "stored": False, "reason": reason}
    if target.is_file():
        return {"kind": "config-snapshot", "sha256": sha, "stored": True}
    if not store:
        return {"kind": "config-snapshot", "sha256": sha, "stored": False}
    target.parent.mkdir(parents=True, exist_ok=True)
    pd.publish_new(target, data)  # 已存在（同一内容）返回 False，无妨
    return {"kind": "config-snapshot", "sha256": sha, "stored": True}


def _ledger(records: List[Dict[str, Any]], resource: str) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, str],
                                                                    List[str], Optional[str]]:
    """一个资源的账：intent（txn → 记录）、终结结果（txn → result）、未终结的 txn（日志顺序），
    以及按日志顺序最后一条“已知内容”的哈希——已发布事务的 after 或 observed 的 after（D7 第 3、4 步）。"""
    intents: Dict[str, Dict[str, Any]] = {}
    order: List[str] = []
    terminal: Dict[str, str] = {}
    last_known: Optional[str] = None
    for record in records:
        if record.get("resource") != resource:
            continue
        phase, txn = record.get("phase"), record.get("txn")
        if phase == "intent" and isinstance(txn, str) and txn not in intents:
            intents[txn] = record
            order.append(txn)
        elif phase in ("commit", "resolve") and txn in intents and txn not in terminal:
            terminal[txn] = str(record.get("result"))
            if record.get("result") == "published":
                last_known = (intents[txn].get("after_ref") or {}).get("sha256")
        elif phase == "observed":
            last_known = (record.get("after_ref") or {}).get("sha256")
    return intents, terminal, [txn for txn in order if txn not in terminal], last_known


def _warn_unignored(repo: Any) -> None:
    """历史与审计目录没被忽略（旧安装没补规则）时提示：它们会作为未跟踪文件出现，运行期间写配置会进复审关注。"""
    for name in (HISTORY_DIR, AUDIT_DIR):
        probe = ".agent/%s/probe" % name
        if pd.git(["check-ignore", "-q", probe], repo.root, check=False).returncode != 0:
            print("WARN  .agent/%s/ 没有被 .gitignore 忽略：运行 kit_install update 补上 kit 的忽略规则" % name,
                  file=sys.stderr)


def _read_resource(repo: Any, resource: str) -> Optional[bytes]:
    path = repo.agent_dir / RESOURCES[resource]
    try:
        return path.read_bytes() if path.exists() else None
    except OSError as exc:
        raise ConfigError("读不出 %s：%s" % (path, exc))


class ConfigTransaction:
    """一次写入：在配置锁内读入资源，调用方修改后 publish；不 publish 就什么也不写（D7）。

    preview 不为 None 是预览（--dry-run，桌面端 D6、D13）：不拿锁（lock 为 None），publish 照常整份校验，把会怎样
    记进 preview；不写文件、不存快照、不记审计。
    """

    def __init__(self, repo: Any, lock: Optional[ConfigLock], resource: str, action: str, target: Optional[str],
                 confirm: bool, before: Optional[bytes], preview: Optional[List[Dict[str, Any]]] = None) -> None:
        self.repo, self.lock, self.resource = repo, lock, resource
        self.action, self.target, self.confirm = action, target, confirm
        self.path = repo.agent_dir / RESOURCES[resource]
        self.before = before
        self.preview = preview
        # 调用方改的是 config；original 由同一份字节另外解析，保持写入前的样子，供 D8 比较前后的生效绑定
        self.original: Dict[str, Any] = {} if self.before is None else _parse_object(self.path, self.before)
        self.config: Dict[str, Any] = {} if self.before is None else _parse_object(self.path, self.before)
        self.published = False

    def _record(self, phase: str, **fields: Any) -> Dict[str, Any]:
        record = {"record_type": "management-audit", "schema_version": 1, "phase": phase,
                  "resource": self.resource, "audit_id": "aud-%s" % _secrets.token_hex(16), "at": pd.utc_now()}
        record.update(fields)
        return record

    def publish(self, new_config: Dict[str, Any], raw_text: Optional[str] = None) -> bool:
        """校验并写入；新字节与当前相同时什么也不写、返回 False。raw_text 给定时原样写这份字节（rollback 用）。

        顺序（D7）：校验 → 确认（D8）→ 补判本资源中断的事务 → 外部改动 → 快照 → intent → 替换 → commit。
        校验不过、需要确认而没有确认、没有变化时一条记录也不写。
        """
        data = (raw_text if raw_text is not None
                else json.dumps(new_config, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        if self.resource == "config":  # 先整份校验，再看有没有变化：无效的配置不会因为“没有变化”而被放过
            errors = validate_config(new_config, self.repo)
            if errors:
                raise ConfigError("没有写入：" + "；".join(errors))
        if self.preview is not None:
            return self._preview(new_config, data)
        if self.before is not None and data == self.before:
            return False
        confirmation = _binding_switch_confirmation(self.repo, self.original, new_config, self.confirm) \
            if self.resource == "config" else "none"
        records, _broken = read_audit(self.repo)
        intents, _terminal, pending, last_known = _ledger(records, self.resource)
        current = _sha(self.before)
        for txn in pending:  # 持锁者总会先写完自己的事务再放锁、锁又不自动清除，所以未终结的都是中断者留下的
            intent = intents[txn]
            after = (intent.get("after_ref") or {}).get("sha256")
            before = (intent.get("before_ref") or {}).get("sha256")
            result = "published" if current == after else ("aborted" if current == before else "unknown")
            self._append(self._record("resolve", txn=txn, result=result))
            if result == "published":
                last_known = after
        if current != last_known:
            self._append(self._record("observed", action="external",
                                      after_ref=self._snapshot(self.before, store=True)))
        after_ref = self._snapshot(data, store=True)
        before_ref = self._snapshot(self.before, store=False)
        txn = _secrets.token_hex(16)
        # target 来自命令行（例如 unset 的键路径）：有令牌形状时不记原文（D9；闸二第 2 片第 3 轮）
        target = SECRET_SHOWN if self.target is not None and pd.secret_like_paths(self.target) else self.target
        intent = self._record("intent", txn=txn, action=self.action, target=target, actor=_actor(),
                              confirmation=confirmation, before_ref=before_ref, after_ref=after_ref,
                              invalidated_approvals=[], note=APPROVAL_NOTE)
        try:
            _append_audit(self.repo, intent)
        except OSError as exc:
            raise ConfigError("没有写入：审计写不进去（%s）" % exc)
        temp = self.lock.path / ("%s.%s.tmp" % (self.path.name, _secrets.token_hex(8)))
        try:
            temp.write_bytes(data)
            os.replace(str(temp), str(self.path))
        except OSError as exc:
            raise ConfigError("写入失败：%s" % exc)
        try:
            _append_audit(self.repo, self._record("commit", txn=txn, result="published"))
        except OSError as exc:
            raise AuditIncomplete("已写入 %s，但审计记录不全（%s）：下一次写入时补判" % (self.path, exc))
        self.published = True
        _warn_unignored(self.repo)
        return True

    def _preview(self, new_config: Dict[str, Any], data: bytes) -> bool:
        """预览这次写入（桌面端 D6）：只给键路径不给取值，与 history 的 changed_keys 一致；运行中切换只扫描、不拒绝。"""
        entry: Dict[str, Any] = {"resource": self.resource, "changed": data != self.before}
        if self.resource == "config":
            diff = key_diff(self.before if self.before is not None else b"{}", data)
            entry["changed_keys"] = [item[0] for item in diff] if diff is not None else None
            entry.update(_switch_preview(self.repo, self.original, new_config))
        self.preview.append(entry)
        return entry["changed"]

    def _append(self, record: Dict[str, Any]) -> None:
        try:
            _append_audit(self.repo, record)
        except OSError as exc:
            raise ConfigError("没有写入：审计写不进去（%s）" % exc)

    def _snapshot(self, data: Optional[bytes], *, store: bool) -> Optional[Dict[str, Any]]:
        try:
            return _snapshot_ref(self.repo, self.resource, data, store=store)
        except OSError as exc:
            raise ConfigError("没有写入：快照存不下（%s）" % exc)


@contextlib.contextmanager
def config_transaction(repo: Any, action: str, target: Optional[str] = None, *, resource: str = "config",
                       confirm: bool = False):
    """持配置锁读入资源（config 或 local），交给调用方修改并 publish。所有写配置的入口都经过这里（D7）。

    CLI 层设了写模式时（桌面端 D6、D13）：预览不拿锁、什么也不写；--expect-state 在锁内先比对令牌，再用比对过的
    那批字节建事务。
    """
    mode = _enter_write_mode(action)
    if mode is not None and mode.dry_run:
        mode.snapshot[resource] = _read_resource(repo, resource)
        yield ConfigTransaction(repo, None, resource, action, target, confirm, mode.snapshot[resource], mode.preview)
        return
    with ConfigLock(repo) as lock:
        before = (_check_state(repo, str(mode.expect_state), (resource,))[resource] if mode is not None
                  else _read_resource(repo, resource))
        yield ConfigTransaction(repo, lock, resource, action, target, confirm, before)


@contextlib.contextmanager
def config_transactions(repo: Any, action: str, target: Optional[str] = None, *, confirm: bool = False,
                        resources: Sequence[str] = ("config", "local")):
    """同一把配置锁里按资源各开一个事务（3.0 第二轮第 4 步，闸二第 4 片 S1）：runtime add --command 与 remove 先改配置、
    再改本机文件，中间不放锁，别的写入插不进两步之间。给调用方一个函数 resource → ConfigTransaction，用到时才读入
    该资源；每个资源各记自己的历史与审计。

    resources 是这条命令可能写的资源，也就是令牌覆盖的（桌面端 D13）：写模式下一开始就读齐，带令牌时在第一次
    publish 之前比对，不等用到本机文件时才读。
    """
    mode = _enter_write_mode(action)
    if mode is None:
        with ConfigLock(repo) as lock:
            yield lambda resource: ConfigTransaction(repo, lock, resource, action, target, confirm,
                                                     _read_resource(repo, resource))
        return
    if mode.dry_run:
        mode.snapshot.update({name: _read_resource(repo, name) for name in resources})
        yield lambda resource: ConfigTransaction(repo, None, resource, action, target, confirm,
                                                 _declared(mode.snapshot, resource, action), mode.preview)
        return
    with ConfigLock(repo) as lock:
        snapshot = _check_state(repo, str(mode.expect_state), resources)
        yield lambda resource: ConfigTransaction(repo, lock, resource, action, target, confirm,
                                                 _declared(snapshot, resource, action))


def _declared(snapshot: Dict[str, Optional[bytes]], resource: str, action: str) -> Optional[bytes]:
    if resource not in snapshot:  # 令牌没有覆盖它：写了就绕过了比对
        raise ConfigError("内部错误：%s 写了没有声明的资源 %s" % (action, resource))
    return snapshot[resource]


#: --expect-state 对不上的退出码（桌面端 D6、D13）：本机服务转成 409，界面要求重新预览
EXIT_STALE = 4
STATE_RE = re.compile(r"^v1(?:;(?:config|local)=(?:[0-9a-f]{64}|absent))+$")


class WriteMode:
    """一条写命令的预览或带令牌的执行（桌面端 D6、D13）：CLI 层设进 _WRITE_MODE，config_transaction 读它，handler 不用知道。"""

    def __init__(self, dry_run: bool, expect_state: Optional[str]) -> None:
        self.dry_run, self.expect_state = dry_run, expect_state
        self.entered = False
        self.action: Optional[str] = None
        self.snapshot: Dict[str, Optional[bytes]] = {}
        self.preview: List[Dict[str, Any]] = []
        self.notes: List[str] = []


_WRITE_MODE: "contextvars.ContextVar[Optional[WriteMode]]" = contextvars.ContextVar("kit_config_write_mode",
                                                                                     default=None)


def preview_notes(lines: Sequence[str]) -> None:
    """handler 给预览加的说明（plugins 的权限差异，第 116 轮）：显示用的文字，界面原样显示、不解析。不在预览时什么也不做。"""
    mode = _WRITE_MODE.get()
    if mode is not None and mode.dry_run:
        mode.notes.extend(lines)


def _enter_write_mode(action: str) -> Optional[WriteMode]:
    """同一条命令第二次进事务是内部错误：第二次会拿自己刚写的状态去比令牌，误报对不上（themistally-15）。"""
    mode = _WRITE_MODE.get()
    if mode is None:
        return None
    if mode.entered:
        raise ConfigError("内部错误：带 --dry-run 或 --expect-state 的命令只能进一次写入事务（%s）" % action)
    mode.entered, mode.action = True, action
    return mode


def state_token(snapshot: Dict[str, Optional[bytes]]) -> str:
    """预览给的令牌：v1;<资源>=<原始字节的 sha256|absent>，资源按名字排序，只列这条命令会写的（与 themistally-15 定死，
    迁移计划第 ③ 步照它逐字移植）。sha256 与审计 before_ref、after_ref 里的是同一个值；absent 与空文件分得开。"""
    return ";".join(["v1"] + ["%s=%s" % (name, _sha(data) or "absent") for name, data in sorted(snapshot.items())])


def _check_state(repo: Any, token: str, resources: Sequence[str]) -> Dict[str, Optional[bytes]]:
    """拿锁之后、第一次 publish 之前：一次读齐这条命令要写的资源，与令牌比对，对上了返回这批字节（r1-1）。"""
    names = [part.split("=", 1)[0] for part in token.split(";")[1:]]
    if not STATE_RE.match(token) or names != sorted(set(names)):
        raise ConfigError("--expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state", EXIT_USAGE)
    if names != sorted(resources):
        raise ConfigError("--expect-state 的令牌是预览写 %s 的命令时给的，这条命令要写 %s：什么也没写，按这条命令重新预览"
                          % (_resource_files(names), _resource_files(sorted(resources))), EXIT_STALE)
    expected = dict(part.split("=", 1) for part in token.split(";")[1:])
    snapshot = {name: _read_resource(repo, name) for name in names}
    changed = [name for name in names if (_sha(snapshot[name]) or "absent") != expected[name]]
    if changed:
        raise ConfigError("%s 在预览之后被改过：什么也没写，重新预览" % _resource_files(changed), EXIT_STALE)
    return snapshot


def _resource_files(names: Sequence[str]) -> str:
    return "、".join(".agent/" + RESOURCES[name] for name in names)


def _binding_switch_confirmation(repo: Any, old_config: Dict[str, Any], new_config: Dict[str, Any],
                                 confirm: bool) -> str:
    """运行中切换的确认（D8）：返回审计的 confirmation（flag / none）。

    写入前后两份配置都没有 v3 键时，生效绑定两边都是“由合同决定”，不用比较；有 v3 键的比较在 kit_roles 里。改到的岗位
    此刻有回合在跑时同样要 --yes（模型配置 §3.3，r3 第 163 轮）：在跑的回合照旧用原来的绑定，下一个回合起用新的。
    """
    if not any(key in config for config in (old_config, new_config) for key in V3_KEYS):
        return "none"
    roles = _kit_roles()
    in_flight, unreadable = roles.binding_switch_in_flight(repo, old_config, new_config)
    posts = [change["post"] for change in roles.hub_changes(old_config, new_config)]
    turns, turns_unreadable = roles.hub_running_turns(repo, posts)
    if not in_flight and not unreadable and not turns and not turns_unreadable:
        return "none"
    if not confirm:
        if in_flight:
            raise ConfigError("有 attempt 在运行，这次写入会改变 execution 或 contract 的生效绑定：%s。"
                              "运行中的 attempt 不受影响（执行模型已固定）；确认要切换就加 --yes" % "、".join(in_flight))
        if unreadable:  # 列不出来就判断不了有没有在运行的：不当作“没有”（闸二第 2 片 S4）
            raise ConfigError("这次写入会改变 execution 或 contract 的生效绑定，但无法确认有没有在运行的 attempt（列不出来：%s）；"
                              "确认要切换就加 --yes" % "、".join(unreadable))
        if turns:
            raise ConfigError("这次写入会改变有回合在跑的岗位的绑定：%s。在跑的回合照旧用原来的绑定，下一个回合起用新的；"
                              "确认要切换就加 --yes" % "；".join(turns))
        raise ConfigError("这次写入会改变岗位的绑定，但无法确认有没有在跑的回合（列不出来：%s）；确认要切换就加 --yes"
                          % "、".join(turns_unreadable))
    return "flag"


#: 预览里生效绑定的字段，就是 D8 比较的元组（kit_roles.binding_tuple）：只有名字，没有凭据的取值
BINDING_FIELDS = ("mode", "profile", "runtime", "adapter", "provider", "model", "thinking")


def _switch_preview(repo: Any, old_config: Dict[str, Any], new_config: Dict[str, Any]) -> Dict[str, Any]:
    """预览里的运行中切换（与 D8 同一个判定，只扫描、不拒绝），各角色与七端各岗位生效绑定的前后（岗位：r3 第 162 轮），
    以及改到的岗位此刻在跑的回合（r3 第 163 轮）。"""
    if not any(key in config for config in (old_config, new_config) for key in V3_KEYS):
        return {"binding_changes": [], "hub_changes": [], "running_attempts": [], "running_turns": [], "unreadable": []}
    roles = _kit_roles()
    changes = []
    for role in roles.ROLES:
        before, after = roles.binding_tuple(old_config, role), roles.binding_tuple(new_config, role)
        if before != after:
            changes.append({"role": role, "before": dict(zip(BINDING_FIELDS, before)) if before else None,
                            "after": dict(zip(BINDING_FIELDS, after)) if after else None})
    in_flight, unreadable = roles.binding_switch_in_flight(repo, old_config, new_config)
    hub = roles.hub_changes(old_config, new_config)
    turns, turns_unreadable = roles.hub_running_turns(repo, [change["post"] for change in hub])
    return {"binding_changes": changes, "hub_changes": hub, "running_attempts": in_flight, "running_turns": turns,
            "unreadable": unreadable + turns_unreadable}


#: 配置 v3 的五个键（3.0 第二轮 D1）：与 kit_roles 共用 PD 的这一份（本模块不在导入时依赖 kit_roles，D12）。
V3_KEYS: Tuple[str, ...] = pd.V3_CONFIG_KEYS


def _roles_command(name: str) -> Callable[[argparse.Namespace], int]:
    """角色绑定的子命令转交 kit_roles（用到时才导入，D12）：缺 kit_roles.py 时报一行 ERROR、退出 2，不冒堆栈。"""
    def run(args: argparse.Namespace) -> int:
        return int(getattr(_kit_roles(), name)(args))
    return run


def cmd_hub_reply(args: argparse.Namespace) -> int:
    """config hub reply（r3 第 231 轮）：站主回信，由 kit_roles 办。它的预览与令牌比的是信箱里的事实、拿的是信箱的状态锁，
    不走 run_in_write_mode（那一套比对的是配置文件、拿的是配置锁），--json 也不必与 --dry-run 一起用。"""
    return int(_kit_roles().cmd_hub_reply(args))


def cmd_hub_stop(args: argparse.Namespace) -> int:
    """config hub stop（r3 第 234 轮）：站主停止一个主任务，由 kit_roles 办；同 hub reply 不走 run_in_write_mode。"""
    return int(_kit_roles().cmd_hub_stop(args))


def cmd_hub_budget(args: argparse.Namespace) -> int:
    """config hub budget（r3 第 234 轮）：站主追加主任务的 attempt 预算，由 kit_roles 办；同 hub reply 不走 run_in_write_mode。"""
    return int(_kit_roles().cmd_hub_budget(args))


def cmd_hub_recheck(args: argparse.Namespace) -> int:
    """config hub recheck（r3 第 239 轮）：站主对主任务最近一次 attempt 重新核验（同 kit_hub.py exec-recheck），由 kit_roles 办；不走 run_in_write_mode。"""
    return int(_kit_roles().cmd_hub_recheck(args))


def cmd_hub_sweep(args: argparse.Namespace) -> int:
    """config hub sweep（r3 第 239 轮）：站主手动触发一次站主回归（标记设成待跑，supervisor 照常起），由 kit_roles 办；不走 run_in_write_mode。"""
    return int(_kit_roles().cmd_hub_sweep(args))


#: 站主经界面改信箱与主任务的命令（第 231、234 轮）：令牌比的是信箱与合同里的事实、拿的是信箱的锁，main 不交给 run_in_write_mode
HUB_OWNER_COMMANDS = (cmd_hub_reply, cmd_hub_stop, cmd_hub_budget)
#: 第 239 轮：重新核验与手动触发站主回归同样（令牌比的是主任务、attempt 与站主回归的标记）
HUB_OWNER_COMMANDS = HUB_OWNER_COMMANDS + (cmd_hub_recheck, cmd_hub_sweep)


def _kit_roles() -> Any:
    """惰性导入 scripts/kit_roles.py：只有配置里有 v3 键时才需要它（D12）。"""
    try:
        import kit_roles  # noqa: PLC0415
    except ModuleNotFoundError:
        raise ConfigError("配置里有角色绑定的键，但 scripts/kit_roles.py 不在本工具旁边", EXIT_USAGE)
    return kit_roles


def write_config(repo: Any, config: Dict[str, Any]) -> Path:
    """经写入事务整份校验后写入（3.0 第二轮起没有绕过历史与审计的写法）；返回配置路径。"""
    with config_transaction(repo, "config.write") as txn:
        txn.publish(config)
    return config_path(repo)


def parse_value(text: str) -> Any:
    try:
        return json.loads(text)
    except ValueError:
        return text


def split_path(key_path: str) -> List[str]:
    """``键`` 或 ``键.子键``；只在第一个点处分开（2.8.0）：子键可以含点，例如 ``pricing.openai/gpt-4.1``。"""
    parts = key_path.split(".", 1)
    if any(not part for part in parts) or parts[0] not in KEYS:
        raise ConfigError("键路径必须是已知键，最多两层（例如 decisions.mode）：%r；已知键：%s" % (key_path, ", ".join(KEYS)), EXIT_USAGE)
    return parts


# ---------------------------------------------------------------------------
# 命令
# ---------------------------------------------------------------------------

def _effective(config: Dict[str, Any], repo: Any) -> List[Dict[str, Any]]:
    rows = []
    for key, (desc, default, _check) in KEYS.items():
        if key in config:
            # 疑似凭据的取值不显示（D9）：show 与 show --json 都只说明它在哪个键下
            value = SECRET_SHOWN if pd.secret_config_error(config, key) else config[key]
            source = "config"
        elif key == "worktree_root" and os.environ.get("PI_DISPATCH_WORKTREE_ROOT"):
            value, source = os.environ["PI_DISPATCH_WORKTREE_ROOT"], "env:PI_DISPATCH_WORKTREE_ROOT"
        else:
            value, source = None, "default"
        rows.append({"key": key, "value": value, "source": source, "default": default, "description": desc})
    return rows


def _decisions_summary(config: Dict[str, Any], repo: Any) -> Dict[str, Any]:
    """config show 的决策摘要；配置无效时 {"error": 原因}。

    摘要里的模型、端点与变量名都取自 decisions：其中有疑似凭据时不解析，只报位置（闸二第 2 片第 3 轮 B1，D9）。
    """
    secret = pd.secret_config_error(config, "decisions")
    if secret is not None:
        return {"error": secret}
    try:
        settings = _decisions.settings_from_config(config, repo.agent_dir, pd.DECISIONS_PLUGIN_DIR)
        described = pd.describe_decisions(_decisions, settings)  # 问题清单经过链接时不读（battery_lock 记 link）
        return {"mode": described["mode"], "configured_mode": described["configured_mode"],
                "reason": described["reason"], "marker_present": described["marker_present"],
                "model": described["model"], "base_url": described["base_url"],
                "points": described["points"], "env_var_name": settings.api_key_env,
                "battery_lock": described.get("battery_lock"),
                "secret": _store.describe(settings.api_key_env)}
    except _decisions.DecisionError as exc:
        return {"error": exc.detail}


def cmd_show(args: argparse.Namespace) -> int:
    repo = _repo(args.repo)
    config = load_config(repo)
    errors = validate_config(config, repo)
    rows = _effective(config, repo)
    facts: Dict[str, Any] = {"config_path": str(config_path(repo)), "exists": config_path(repo).exists(),
                             "errors": errors, "keys": rows, "decisions": _decisions_summary(config, repo)}
    if args.json:
        print(json.dumps(facts, ensure_ascii=False, indent=2))
        return EXIT_OK if not errors else EXIT_FAIL
    print("配置文件：%s%s" % (facts["config_path"], "" if facts["exists"] else "（不存在，全部缺省）"))
    for row in rows:
        shown = json.dumps(row["value"], ensure_ascii=False) if row["source"] != "default" else "缺省（%s）" % row["default"]
        print("  %-24s %s  [%s]" % (row["key"], shown, row["source"]))
        print("  %-24s   %s" % ("", row["description"]))
    decisions = facts["decisions"]
    if "error" in decisions:
        print("决策模型：配置无效——%s" % decisions["error"])
    else:
        secret = decisions["secret"]
        print("决策模型：生效 %s（配置 %s，原因 %s）· 模型 %s · 标记文件 %s" % (
            decisions["mode"], decisions["configured_mode"], decisions["reason"], decisions["model"],
            "存在" if decisions["marker_present"] else "无"))
        print("  凭据 %s：%s（凭据库模式 %s，系统后端 %s）" % (
            decisions["env_var_name"], {"env": "环境变量已设置", "credential_store": "在系统凭据库里",
                                        "file": "在 0600 文件里", "none": "没有"}[secret["source"]],
            secret["store_mode"], secret["system_backend"] or "无"))
    for error in errors:
        print("ERROR %s" % error)
    return EXIT_OK if not errors else EXIT_FAIL


def cmd_validate(args: argparse.Namespace) -> int:
    repo = _repo(args.repo)
    errors = validate_config(load_config(repo), repo)
    if getattr(args, "json", False):  # 3.0 桌面端 D13：本机服务用它
        print(json.dumps({"valid": not errors, "errors": errors, "config_path": str(config_path(repo))},
                         ensure_ascii=False, indent=2))
        return EXIT_OK if not errors else EXIT_FAIL
    for error in errors:
        print("ERROR %s" % error)
    print("配置%s：%s" % ("有效" if not errors else "无效（%d 个错误）" % len(errors), config_path(repo)))
    return EXIT_OK if not errors else EXIT_FAIL


def write_checked(repo: Any, config: Dict[str, Any], *, action: str = "config.write", target: Optional[str] = None,
                  confirm: bool = False) -> bool:
    """整份校验后经写入事务写入，有错一个字节都不写；返回是否有变化（3.0 第一轮起公开）。

    调用方在锁外读出、改好再交进来，与锁内的读改写之间仍可能丢更新；本仓库的入口都改用 config_transaction。
    """
    with config_transaction(repo, action, target, confirm=confirm) as txn:
        return txn.publish(config)


_write_checked = write_checked  # 旧名保留


def _confirm_flag(args: argparse.Namespace) -> bool:
    return bool(getattr(args, "yes", False))


def cmd_set(args: argparse.Namespace) -> int:
    repo = _repo(args.repo)
    parts = split_path(args.key)
    value = parse_value(args.value)
    with config_transaction(repo, "config.set", args.key, confirm=_confirm_flag(args)) as txn:
        config = txn.config
        if len(parts) == 1:
            config[parts[0]] = value
        else:
            section = config.get(parts[0])
            if section is None:
                section = config[parts[0]] = {}
            if not isinstance(section, dict):
                raise ConfigError("%s 不是对象，不能设置 %s" % (parts[0], args.key))
            section[parts[1]] = value
        changed = txn.publish(config)
    print("%s %s：%s = %s" % ("已写入" if changed else "没有变化", config_path(repo), args.key,
                             json.dumps(value, ensure_ascii=False)))
    return EXIT_OK


def cmd_unset(args: argparse.Namespace) -> int:
    repo = _repo(args.repo)
    parts = split_path(args.key)
    with config_transaction(repo, "config.unset", args.key, confirm=_confirm_flag(args)) as txn:
        config = txn.config
        if len(parts) == 1:
            if parts[0] not in config:
                raise ConfigError("%s 本来就没有设置" % args.key)
            del config[parts[0]]
        else:
            section = config.get(parts[0])
            if not isinstance(section, dict) or parts[1] not in section:
                raise ConfigError("%s 本来就没有设置" % args.key)
            del section[parts[1]]
            if not section:
                del config[parts[0]]
        txn.publish(config)
    print("已删除 %s（%s）" % (args.key, config_path(repo)))
    return EXIT_OK


def cmd_init(args: argparse.Namespace) -> int:
    repo = _repo(args.repo)
    target = config_path(repo)
    example = pd.KIT_ROOT / ".agent" / EXAMPLE_NAME
    with config_transaction(repo, "config.init") as txn:
        if txn.before is not None:
            raise ConfigError("已存在：%s（用 set 修改，或先删除它）" % target)
        if not example.is_file():
            raise ConfigError("kit 里没有 %s" % example)
        config = json.loads(example.read_text(encoding="utf-8"))
        errors = validate_config(config, repo)
        if errors:
            raise ConfigError("示例配置在本仓库上无效：" + "；".join(errors))
        txn.publish(config)
    print("已生成 %s（来自 kit 的 %s）；用 show 查看、set 修改" % (target, EXAMPLE_NAME))
    return EXIT_OK


def cmd_decisions(args: argparse.Namespace) -> int:
    repo = _repo(args.repo)
    if args.what == "marker":
        marker = repo.agent_dir / _decisions.OFF_MARKER
        if args.state == "on":
            marker.parent.mkdir(parents=True, exist_ok=True)
            marker.write_text("decisions are off while this file exists\n", encoding="utf-8")
            print("已创建 %s：决策功能一票否决为 off" % marker)
        else:
            if marker.exists():
                marker.unlink()
                print("已删除 %s：决策功能按配置生效" % marker)
            else:
                print("%s 本来就不存在" % marker)
        return EXIT_OK
    with config_transaction(repo, "config.decisions", "decisions.mode") as txn:
        config = txn.config
        section = config.get("decisions")
        if section is None:
            section = config["decisions"] = {}
        if not isinstance(section, dict):
            raise ConfigError("decisions 不是对象")
        section["mode"] = args.what
        txn.publish(config)
    settings = _decisions.settings_from_config(config, repo.agent_dir, pd.DECISIONS_PLUGIN_DIR)
    print("已写入 decisions.mode = %s；实际生效 %s（%s）" % (args.what, settings.mode, settings.reason))
    return EXIT_OK


# ---------------------------------------------------------------------------
# 历史与回滚（D7）
# ---------------------------------------------------------------------------

STATE_WORDS = {"published": "已发布", "aborted": "未发布", "unknown": "未知", None: "进行中或已中断"}


def _shown_target(target: Any) -> Any:
    """审计 intent 的 target 显示之前按现在的规则再查一次：规则变严之前记下的令牌形状不显示，原日志不动
    （闸二第 2 片第 5 轮 S1 的补充；写入时的遮蔽见 ConfigTransaction.publish）。"""
    return SECRET_SHOWN if isinstance(target, str) and pd.secret_like_paths(target) else target


def history_entries(repo: Any) -> Tuple[List[Dict[str, Any]], List[int], int]:
    """按 intent 在日志中的顺序编号（两种资源共用一套编号），每条带终结状态；返回（条目, 损坏行, 第 1 条之前的
    外部改动次数）。observed 记录记在它前面那一条上：那条之后、下一次写入之前，有人在配置中心之外改过。

    只读：不持锁、不补判，没有终结记录的标“进行中或已中断”。
    """
    records, broken = read_audit(repo)
    entries: List[Dict[str, Any]] = []
    by_txn: Dict[Tuple[str, str], Dict[str, Any]] = {}
    leading_external = 0
    for record in records:
        phase, resource = record.get("phase"), record.get("resource")
        if phase == "intent" and isinstance(record.get("txn"), str):
            entry = {"number": len(entries) + 1, "resource": resource, "txn": record["txn"], "at": record.get("at"),
                     "action": record.get("action"), "target": _shown_target(record.get("target")),
                     "actor": record.get("actor"),
                     "confirmation": record.get("confirmation"), "before_ref": record.get("before_ref"),
                     "after_ref": record.get("after_ref"), "state": None, "resolved": False, "external_after": 0}
            entries.append(entry)
            by_txn[(str(resource), record["txn"])] = entry
        elif phase in ("commit", "resolve"):
            entry = by_txn.get((str(resource), str(record.get("txn"))))
            if entry is not None and entry["state"] is None:
                entry["state"] = record.get("result")
                entry["resolved"] = phase == "resolve"
        elif phase == "observed":
            if entries:
                entries[-1]["external_after"] += 1
            else:
                leading_external += 1
    return entries, broken, leading_external


def _stored_snapshot(repo: Any, ref: Optional[Dict[str, Any]]) -> Optional[bytes]:
    """快照文件的字节（引用说已存、文件在、哈希相符）；否则 None。不做凭据检查，只给 _snapshot_bytes 与说明用。"""
    if not ref or not ref.get("stored") or not isinstance(ref.get("sha256"), str):
        return None
    path = repo.agent_dir / HISTORY_DIR / ("%s.json" % ref["sha256"])
    try:
        data = path.read_bytes()
    except OSError:
        return None
    return data if _sha(data) == ref["sha256"] else None


def _snapshot_bytes(repo: Any, ref: Optional[Dict[str, Any]]) -> Optional[bytes]:
    """可以显示、可以回滚的快照字节。存的时候查过凭据；这里按现在的规则再查一次，规则变严之前存下的快照
    照样不显示、不回滚，原文件不动（闸二第 2 片第 4 轮 S1）。"""
    data = _stored_snapshot(repo, ref)
    return data if data is not None and _secret_reason(data) is None else None


def _flatten(value: Any, prefix: str = "") -> Dict[str, Any]:
    """{键路径: 值}；非空对象逐级展开，空对象与其他值是叶子。顶层是空对象时没有任何键。"""
    if isinstance(value, dict) and (value or not prefix):
        flat: Dict[str, Any] = {}
        for key, item in value.items():
            flat.update(_flatten(item, "%s.%s" % (prefix, key) if prefix else str(key)))
        return flat
    return {prefix or "（顶层）": value}


def key_diff(before: Optional[bytes], after: Optional[bytes]) -> Optional[List[Tuple[str, Any, Any]]]:
    """逐键差异（键路径、旧值、新值）；缺省的键记 None。

    任一份内容不可用（快照没存、缺失或哈希不符）时返回 None，不当作空配置比较（闸二第 1 片 B1）。资源原本不存在时，
    调用方传 b"{}"。
    """
    if before is None or after is None:
        return None
    try:
        old = json.loads(before.decode("utf-8"))
        new = json.loads(after.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        return None
    old_flat, new_flat = _flatten(old), _flatten(new)
    return [(key, old_flat.get(key), new_flat.get(key)) for key in sorted(set(old_flat) | set(new_flat))
            if old_flat.get(key, KeyError) != new_flat.get(key, KeyError)]


def _content_note(resource: Any, ref: Optional[Dict[str, Any]], repo: Any = None) -> Optional[str]:
    if ref is None:
        return None
    if not ref.get("stored"):
        return "本机配置只存哈希" if resource == "local" else "疑似凭据，未存内容"
    data = _stored_snapshot(repo, ref) if repo is not None else None
    return "疑似凭据，不显示" if data is not None and _secret_reason(data) is not None else None


def cmd_history(args: argparse.Namespace) -> int:
    repo = _repo(args.repo)
    entries, broken, leading_external = history_entries(repo)
    if getattr(args, "number", None) is not None:
        return _history_show(repo, entries, args.number, args.json)
    rows = []
    for entry in entries:
        before = _snapshot_bytes(repo, entry["before_ref"]) if entry["before_ref"] else b"{}"
        after = _snapshot_bytes(repo, entry["after_ref"])
        diff = key_diff(before, after) if entry["resource"] == "config" else None
        rows.append({"number": entry["number"], "resource": entry["resource"], "at": entry["at"],
                     "action": entry["action"], "target": entry["target"], "actor": entry["actor"],
                     "confirmation": entry["confirmation"], "state": entry["state"], "resolved": entry["resolved"],
                     "changed_keys": [item[0] for item in diff] if diff is not None else None,
                     "note": _content_note(entry["resource"], entry["after_ref"], repo),
                     "external_changes": entry["external_after"]})
    if args.json:
        print(json.dumps({"entries": rows, "broken_lines": broken, "external_before_first": leading_external},
                         ensure_ascii=False, indent=2))
        return EXIT_OK
    if not rows:
        print("还没有写入记录：%s" % audit_path(repo))
    if leading_external:
        print("第 1 条之前：配置中心之外已有的内容（记为基线，observed %d 次）" % leading_external)
    for row in rows:
        state = STATE_WORDS.get(row["state"], str(row["state"])) + ("（补判）" if row["resolved"] else "")
        keys = "、".join(row["changed_keys"]) if row["changed_keys"] else (row["note"] or "—")
        print("%4d  %s  %-6s %-18s %-24s %s · %s · 确认 %s  [%s]" % (
            row["number"], row["at"], row["resource"], row["action"], row["target"] or "—", state, row["actor"],
            row["confirmation"], keys))
        if row["external_changes"]:
            print("      之后发现 %d 次在配置中心之外的改动（observed）" % row["external_changes"])
    if broken:
        print("损坏的记录：第 %s 行" % "、".join(str(number) for number in broken))
    return EXIT_OK


def _entry(entries: List[Dict[str, Any]], number: int) -> Dict[str, Any]:
    for entry in entries:
        if entry["number"] == number:
            return entry
    raise ConfigError("没有第 %d 条写入记录（用 config history 查看编号）" % number, EXIT_USAGE)


def _history_show(repo: Any, entries: List[Dict[str, Any]], number: int, as_json: bool) -> int:
    entry = _entry(entries, number)
    if entry["resource"] != "config":
        facts = {"number": number, "resource": entry["resource"], "state": entry["state"],
                 "before_sha256": (entry["before_ref"] or {}).get("sha256"),
                 "after_sha256": (entry["after_ref"] or {}).get("sha256"), "note": "本机配置只存哈希"}
        print(json.dumps(facts, ensure_ascii=False, indent=2) if as_json else
              "第 %d 条（%s）：%s → %s；本机配置只存哈希，没有逐键差异" % (
                  number, entry["resource"], facts["before_sha256"], facts["after_sha256"]))
        return EXIT_OK
    before = _snapshot_bytes(repo, entry["before_ref"]) if entry["before_ref"] else b"{}"
    after = _snapshot_bytes(repo, entry["after_ref"])
    diff = key_diff(before, after)
    note = None
    if diff is None:
        note = _content_note("config", entry["after_ref"] if after is None else entry["before_ref"], repo) or "快照缺失"
    if as_json:
        print(json.dumps({"number": number, "state": entry["state"], "note": note,
                          "diff": None if diff is None else [{"key": k, "old": o, "new": n} for k, o, n in diff]},
                         ensure_ascii=False, indent=2))
        return EXIT_OK
    if diff is None:
        print("第 %d 条：%s，没有逐键差异" % (number, note))
        return EXIT_OK
    print("第 %d 条：%s %s（%s）" % (number, entry["action"], entry["target"] or "", STATE_WORDS.get(entry["state"])))
    for key, old, new in diff:
        print("  %s: %s → %s" % (key, "未设置" if old is None else json.dumps(old, ensure_ascii=False),
                                  "未设置" if new is None else json.dumps(new, ensure_ascii=False)))
    return EXIT_OK


def cmd_rollback(args: argparse.Namespace) -> int:
    """回到某条已发布写入之后的配置：原样写回那份快照的字节，本身也是一个新的事务（action config.rollback）。"""
    repo = _repo(args.repo)
    with config_transaction(repo, "config.rollback", str(args.number), confirm=_confirm_flag(args)) as txn:
        entries, _broken, _leading = history_entries(repo)
        entry = _entry(entries, args.number)
        if entry["resource"] != "config":
            raise ConfigError("第 %d 条是本机文件的写入：rollback 只接受配置文件的记录" % args.number, EXIT_USAGE)
        if entry["state"] != "published":
            raise ConfigError("第 %d 条没有发布（%s），不能回滚到它" % (
                args.number, STATE_WORDS.get(entry["state"], entry["state"])), EXIT_USAGE)
        data = _snapshot_bytes(repo, entry["after_ref"])
        if data is None:
            raise ConfigError("第 %d 条的快照没有存内容或已缺失（%s），不能回滚" % (
                args.number, _content_note("config", entry["after_ref"], repo) or "快照文件缺失"))
        target = _parse_object(repo.agent_dir / HISTORY_DIR / ("%s.json" % entry["after_ref"]["sha256"]), data)
        changed = txn.publish(target, raw_text=data.decode("utf-8"))
    print("%s：%s 回到第 %d 条之后的内容" % ("已回滚" if changed else "没有变化", config_path(repo), args.number))
    return EXIT_OK


# ---------------------------------------------------------------------------
# 凭据：一次性本机网页与隐藏输入
# ---------------------------------------------------------------------------

_PAGE = """<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Code-Kit 凭据</title>
<meta name="referrer" content="no-referrer">
<style>
:root{color-scheme:light dark;--bg:#f6f5f1;--fg:#17181a;--mut:#5d6067;--card:#fff;--line:#d9d7d0;--acc:#1d5fd1;--on:#fff;--ok:#19794a;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#121315;--fg:#ecebe7;--mut:#a2a5ac;--card:#1b1d20;--line:#2e3136;--acc:#7aa7ff;--on:#0b1220;--ok:#5fd39a;--bad:#ff8a80}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;display:grid;place-items:center;min-height:100vh;padding:16px}
main{width:100%;max-width:460px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:28px}
h1{font-size:1.3rem;margin:0 0 6px}p{margin:0 0 14px;color:var(--mut)}code{font-size:.95em}
label{display:block;font-weight:600;margin:18px 0 6px}
input{width:100%;padding:12px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--fg);font:inherit}
button{margin-top:16px;width:100%;padding:12px;border:0;border-radius:9px;background:var(--acc);color:var(--on);font:600 1rem system-ui;cursor:pointer}
.note{font-size:.86rem;margin-top:18px}.ok{color:var(--ok)}.bad{color:var(--bad)}
</style></head><body><main>__BODY__</main></body></html>"""

_FORM = """<h1>存入凭据 <code>__NAME__</code></h1>
<p>把值粘贴到下面。它从这个页面直接进入这台电脑的凭据库（__WHERE__）；运行这条命令的 AI 代理看不到它。</p>
__ERROR__
<form method="post" autocomplete="off">
<label for="k">__NAME__ 的值</label>
<input id="k" name="value" type="password" required autofocus autocomplete="off" spellcheck="false">
<button type="submit">保存</button></form>
<p class="note">这一页只能用一次，十分钟后关闭；不要把值粘贴到对话里。</p>"""

_DONE = """<h1 class="ok">已保存</h1><p>凭据 <code>__NAME__</code> 已存入 __WHERE__。可以关闭这一页。</p>"""


def _render(body: str) -> bytes:
    return _PAGE.replace("__BODY__", body).encode("utf-8")


def run_page(name: str, *, host: str = "127.0.0.1", port: int = 0, timeout: float = PAGE_TIMEOUT,
             open_browser: bool = True, announce: Optional[Callable[[str], None]] = None) -> Dict[str, Any]:
    """一次性本机网页：随机令牌路径、拒绝外来 Host、只接受一次 POST、到时关闭。返回 {"stored", "backend"|"error"}。"""
    token = _secrets.token_urlsafe(24)
    where = (_store.system_backend().name if _store.store_mode() == "system" and _store.system_backend() else "file")
    state: Dict[str, Any] = {"stored": False, "backend": None, "error": None}
    done = threading.Event()

    def form(error: str = "") -> bytes:
        message = '<p class="bad">%s</p>' % html.escape(error) if error else ""
        return _render(_FORM.replace("__NAME__", html.escape(name)).replace("__WHERE__", html.escape(where))
                       .replace("__ERROR__", message))

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args: Any) -> None:  # 不记请求行，不记正文
            pass

        def _send(self, status: int, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(body)

        def _allowed(self) -> bool:
            if self.path.split("?", 1)[0] != "/" + token:
                return False
            host_header = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
            return host_header in ("127.0.0.1", "localhost", "::1")

        def do_GET(self) -> None:  # noqa: N802
            if not self._allowed():
                self._send(404, _render("<h1>404</h1>"))
                return
            self._send(200, form())

        def do_POST(self) -> None:  # noqa: N802
            if not self._allowed():
                self._send(404, _render("<h1>404</h1>"))
                return
            if done.is_set():
                self._send(410, _render("<h1 class='bad'>这一页已经用过了</h1>"))
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                self._send(413, form("内容过长"))
                return
            raw = self.rfile.read(length).decode("utf-8", "replace")
            value = (parse_qs(raw).get("value") or [""])[0]
            if not _store.looks_like_secret(value):
                self._send(400, form("看起来不像凭据：8 到 %d 个可打印字符，不含空白" % _store.MAX_SECRET_CHARS))
                return
            try:
                state["backend"] = _store.store(name, value)
            except _store.SecretError as exc:
                state["error"] = exc.code
                self._send(500, form("没有存进去：%s" % exc.detail))
                done.set()
                return
            state["stored"] = True
            done.set()
            self._send(200, _render(_DONE.replace("__NAME__", html.escape(name)).replace("__WHERE__", html.escape(where))))

    server = ThreadingHTTPServer((host, port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = "http://%s:%d/%s" % (host, server.server_address[1], token)
    if announce:
        announce(url)
    if open_browser:
        try:
            webbrowser.open(url)
        except Exception:  # noqa: BLE001 - a headless box; the url was announced
            pass
    finished = done.wait(timeout)
    server.shutdown()
    server.server_close()
    if not finished:
        state["error"] = "timeout"
    return state


def cmd_secret(args: argparse.Namespace) -> int:
    name = args.name
    try:
        _store._check_name(name)
    except _store.SecretError as exc:
        raise ConfigError(exc.detail, EXIT_USAGE)
    if args.action == "check":
        print(json.dumps(_store.describe(name), ensure_ascii=False))
        return EXIT_OK
    if args.action == "remove":
        removed = _store.remove(name)
        print(json.dumps({"name": name, "removed_from": removed}, ensure_ascii=False))
        return EXIT_OK
    if _store.store_mode() == "off":
        raise ConfigError("%s=off：现在什么也存不了" % _store.STORE_ENV)
    if args.tty:
        if not sys.stdin.isatty():
            raise ConfigError("--tty 需要一个终端；在 AI 代理的会话里用网页方式（去掉 --tty）", EXIT_USAGE)
        value = getpass.getpass("%s 的值（不回显）：" % name)
        try:
            backend = _store.store(name, value)
        except _store.SecretError as exc:
            raise ConfigError("没有存进去：%s" % exc.detail)
        result: Dict[str, Any] = {"name": name, "stored": True, "backend": backend}
    else:
        state = run_page(name, timeout=args.timeout, open_browser=not args.no_browser,
                         announce=lambda url: print(json.dumps({"url": url, "note": "在这台电脑的浏览器里打开，粘贴后保存；只能用一次"},
                                                              ensure_ascii=False), file=sys.stderr, flush=True))
        result = {"name": name, "stored": state["stored"], "backend": state["backend"]}
        if state["error"]:
            result["error"] = state["error"]
    if result["stored"] and args.verify:
        result.update(_verify_stored(_repo(args.repo), name))
    else:
        result["verified"] = None
    print(json.dumps(result, ensure_ascii=False))
    return EXIT_OK if result["stored"] else EXIT_FAIL


def _verify_stored(repo: Any, name: str) -> Dict[str, Any]:
    """secret set --verify：按 decisions 的配置探测一次刚存进去的凭据，返回要并进结果的字段。

    decisions 里有疑似凭据时不解析、不探测，只报位置（闸二第 2 片第 3 轮 B1，D9）：verify_note 会写出配置里的变量名。
    """
    config = load_config(repo)
    secret = pd.secret_config_error(config, "decisions")
    if secret is not None:
        return {"verified": None, "verify_note": "%s；没有探测" % secret}
    settings = _decisions.settings_from_config(config, repo.agent_dir, pd.DECISIONS_PLUGIN_DIR)
    if settings.api_key_env != name:
        return {"verified": None,
                "verify_note": "decisions.api_key_env 是 %s，不是 %s；没有探测" % (settings.api_key_env, name)}
    probe = _decisions.probe(settings)
    fields: Dict[str, Any] = {"verified": probe["ok"]}
    if not probe["ok"]:
        fields["verify_error"] = probe["reason"]
    return fields


# ---------------------------------------------------------------------------
# 入口
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="kit_config.py", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", help="仓库路径（默认当前目录）")
    parser.add_argument("--version", action="version", version="kit_config %s" % TOOL_VERSION)
    sub = parser.add_subparsers(dest="command")

    p = sub.add_parser("show", help="每个键的生效值与来源、决策模式、凭据来源")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_show)

    p = sub.add_parser("validate", help="整份校验，有错退出 1")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_validate)

    p = sub.add_parser("set", help="设置一个键（先 JSON 解析，解析不了按字符串）")
    p.add_argument("key", help="键路径，最多两层，例如 decisions.mode")
    p.add_argument("value")
    p.add_argument("--yes", action="store_true", help="有 attempt 在运行时，确认要改变执行端或合同端的生效绑定")
    p.set_defaults(func=cmd_set)

    p = sub.add_parser("unset", help="删除一个键")
    p.add_argument("key")
    p.add_argument("--yes", action="store_true", help="有 attempt 在运行时，确认要改变执行端或合同端的生效绑定")
    p.set_defaults(func=cmd_unset)

    p = sub.add_parser("history", help="写入历史：编号、动作、执行者、变化的键；history show <编号> 看逐键差异")
    p.add_argument("show", nargs="?", choices=("show",))
    p.add_argument("number", nargs="?", type=int)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_history)

    p = sub.add_parser("rollback", help="回到第 N 条已发布写入之后的配置（原样写回快照的字节，本身也记一条历史）")
    p.add_argument("number", type=int)
    p.add_argument("--yes", action="store_true", help="有 attempt 在运行时，确认要改变执行端或合同端的生效绑定")
    _preview_options(p)
    p.set_defaults(func=cmd_rollback)

    p = sub.add_parser("init", help="从 kit 的示例生成配置文件（已存在则拒绝）")
    p.set_defaults(func=cmd_init)

    p = sub.add_parser("decisions", help="决策模式：off | shadow | on，或 marker on|off")
    p.add_argument("what", choices=("off", "shadow", "on", "marker"))
    p.add_argument("state", nargs="?", choices=("on", "off"), help="marker 的开关")
    p.set_defaults(func=cmd_decisions)

    # 3.0 第二轮：角色绑定的配置中心（设计 4.1）。实现在 kit_roles，用到时才导入（D12）
    yes = {"action": "store_true", "help": "有 attempt 在运行时，确认要改变执行端或合同端的生效绑定"}
    p = sub.add_parser("runtime", help="已登记的 CLI：list、scan [--add]、add、remove、probe")
    actions = p.add_subparsers(dest="runtime_action", required=True)
    q = actions.add_parser("list", help="已登记的 runtime、适配器与命令的来源")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("scan", help="在 PATH 上找 pi、claude、codex、opencode、quizs，只运行 --version（quizs 跑 providers list）；"
                                        "--add 登记找到的")
    q.add_argument("--add", action="store_true")
    q.add_argument("--json", action="store_true")
    q.add_argument("--yes", **yes)
    q = actions.add_parser("add", help="登记 runtime；--command 只写本机文件 .agent/dispatch.local.json")
    q.add_argument("runtime_id")
    q.add_argument("--adapter", required=True, help="pi、claude-code、codex、opencode 或 quizs")
    q.add_argument("--command", help='JSON 字符串数组，路径写绝对路径，例如 ["/usr/local/bin/pi"]')
    q.add_argument("--force", action="store_true", help="改已登记 runtime 的 adapter")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    q = actions.add_parser("remove", help="删除 runtime（有 profile 引用时拒绝），连同本机文件里的命令")
    q.add_argument("runtime_id")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    q = actions.add_parser("probe", help="运行 --version；pi 另加 --help，报缺少的参数")
    q.add_argument("runtime_id")
    q.add_argument("--json", action="store_true")
    p.set_defaults(func=_roles_command("cmd_runtime"))

    p = sub.add_parser("models", help="pi：列出 --list-models 的表格并标出允许列表；其他适配器退出 1")
    p.add_argument("runtime")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=_roles_command("cmd_models"))

    p = sub.add_parser("profile", help="profile：show、add、edit、remove")
    actions = p.add_subparsers(dest="profile_action", required=True)
    q = actions.add_parser("show")
    q.add_argument("profile_id", nargs="?")
    q.add_argument("--json", action="store_true")
    for name in ("add", "edit"):
        q = actions.add_parser(name, help="不运行任何 CLI" if name == "add" else "只改给出的项")
        q.add_argument("profile_id")
        q.add_argument("--runtime", required=name == "add")
        q.add_argument("--model", required=name == "add", help="<provider>/<模型 ID>")
        q.add_argument("--thinking", help="pi 的思考级别，缺省 high")
        q.add_argument("--credential-env", action="append", dest="credential_env", metavar="NAME",
                       help="凭据所在的环境变量名，可重复；只写名字，不写值")
        q.add_argument("--yes", **yes)
        _preview_options(q)
    q = actions.add_parser("remove", help="有角色或方案引用时拒绝")
    q.add_argument("profile_id")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    p.set_defaults(func=_roles_command("cmd_profile"))

    p = sub.add_parser("role", help="角色绑定：show、set")
    actions = p.add_subparsers(dest="role_action", required=True)
    q = actions.add_parser("show")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("set", help="<角色> <profile>|manual|disabled|interactive_host；未接通、不在允许列表时打 WARN")
    q.add_argument("role")
    q.add_argument("target")
    q.add_argument("--host", help="interactive_host 的宿主：claude-code 或 codex")
    q.add_argument("--cadence-seconds", type=int, dest="cadence_seconds", help="scheduler_agent 的 headless 周期（至少 60）")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    p.set_defaults(func=_roles_command("cmd_role"))

    p = sub.add_parser("hub", help="七端各岗位的绑定：show、set、unset；status 读 hub 的主任务与未读，letters 读一个主任务或一个收件人的信，"
                                   "metrics 读各工人、各主任务的回合用量，turns 读一个主任务的逐回合记录，reports 读一个主任务的阶段报告与门禁证据；"
                                   "reply 是站主回一封站主收件箱里的信，"
                                   "stop 停止一个主任务，"
                                   "budget 追加主任务的 attempt 预算，recheck 对主任务最近一次 attempt 重新核验，sweep 手动触发一次站主回归")
    actions = p.add_subparsers(dest="hub_action", required=True)
    q = actions.add_parser("show")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("status", help="hub 的主任务、九个阶段的状态与各收件人的未读（r3 第 218 轮）：只读信箱的 state.json 与 new/，"
                                          "不读配置")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("letters", help="信件往来（r3 第 222、227 轮）：--task 给一个主任务的，--to 给一个收件人的，两个都给取交集；"
                                           "只读各收件人的 new/ 与 cur/，不读配置、不移动信")
    q.add_argument("--task", help="主任务号：T 加 3 到 6 位数字，例如 T072（也给 T072-5-exec 这样的子任务的信）")
    q.add_argument("--to", metavar="NAME", help="收件人：hub 名册里的一个或站主（同 hub status 列未读的名单），只读它自己的 new/ 与 cur/")
    q.add_argument("--unread", action="store_true", help="只要未读的（new/ 里的）；要和 --to 一起用")
    q.add_argument("--last", metavar="N", help="只要最后 N 封（1 到 1000，最新的 N 封，仍按时间先后）；要和 --to 一起用")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("metrics", help="各工人、各主任务的回合数、用时、花费与 token，执行端的 attempt（r3 第 228 轮）：--json 只交"
                                           "汇总（hub-metrics.v1），文字同 kit_hub.py metrics 的表；只读回合记录与账本，不读配置")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("turns", help="一个主任务的逐回合记录（r3 第 236 轮）：每回合的阶段、工人、起止、用时、退出码、交没交上、越权、"
                                         "花费与 token（数同 config hub metrics），载体照回合记录；--json 交 hub-turns.v1；只读回合记录与账本，不读配置")
    q.add_argument("--task", required=True, help="主任务号：T 加 3 到 6 位数字，连同它九个阶段的回合；也可以给一个阶段，例如 T087-3-gate-pre")
    q.add_argument("--last", metavar="N", help="只要最后 N 个回合（1 到 1000，仍按时间先后）；合计照旧数全部")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("reports", help="一个主任务的门禁与审核材料（r3 第 240 轮）：各版基准测试、协调人与九个阶段的报告与断点（每份最多 "
                                           "200 KB）、历史报告的份数、证据文件清单与最近一次变异的摘要；--json 交 hub-reports.v1；只读信箱的 "
                                           "tasks/ 与 git 的 ref，不读配置")
    q.add_argument("--task", required=True, help="主任务号：T 加 3 到 6 位数字，例如 T094")
    q.add_argument("--stage", help="只要一个阶段：写全名，例如 T094-6-gate-post（这时不交协调人）")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("reply", help="站主回一封站主收件箱里的信（r3 第 231 轮）：校验与落信同 kit_hub.py send --type 回复，正文经 "
                                         "--body-b64 交；--dry-run --json 预览，--expect-state 带预览给的令牌执行；落信后记审计 .agent/audit/hub.jsonl")
    q.add_argument("--task", required=True, help="主任务号：T 加 3 到 6 位数字")
    q.add_argument("--reply-to", required=True, dest="reply_to", metavar="MSG",
                   help="被回的信的 msg-id：站主收件箱（inbox/站主 的 new/ 或 cur/）里的一封，它的 task-id 是这个主任务或它的阶段")
    marking = q.add_mutually_exclusive_group()
    marking.add_argument("--decision", action="store_true",
                         help="记为站主决定：之后合同端交的合同末尾附上原文。合同写出来之前答复“提问”时默认就记")
    marking.add_argument("--no-decision", action="store_true", dest="no_decision", help="不记为站主决定")
    q.add_argument("--rework", help="同时要某一阶段返工（阶段后缀，例如 2-contract；JEV 不用返工）")
    q.add_argument("--carry", help="随 --rework 2-contract 指名合同重写之后执行端接着哪个 attempt 的候选改（例如 attempt-001）")
    q.add_argument("--facts-checked", action="store_true", dest="facts_checked",
                   help="站主已核实规划依赖的仓库外事实（正文里写每条的结果），放行合同端开工")
    q.add_argument("--body-b64", required=True, dest="body_b64", metavar="B64",
                   help="正文：UTF-8 的标准 base64（不用命令行传原文，避开引号与换行），去掉首尾空白后 1 到 2000 字")
    q.add_argument("--dry-run", action="store_true", dest="dry_run",
                   help="只预览，不落信、不改状态（要与 --json 一起用）：信头、生效的决定与 state 令牌")
    q.add_argument("--expect-state", dest="expect_state", metavar="STATE",
                   help="预览给的 state：在信箱的状态锁里重算，主任务、被回的信或站主对它的回信在预览之后变了就退出 4、不落信")
    q.add_argument("--json", action="store_true", help="交一份 JSON：预览，或落下的 msg-id、生效的决定与审计编号")
    q.set_defaults(func=cmd_hub_reply)
    q = actions.add_parser("stop", help="站主停止一个主任务（r3 第 234 轮）：给协调人发“停止”信，校验与落信同 kit_hub.py send --type 停止，"
                                        "正文经 --body-b64 交；没登记、已结项、已停止的拒收；--dry-run --json 预览，--expect-state 带预览给的令牌"
                                        "执行；落信后记审计 .agent/audit/hub.jsonl")
    q.add_argument("--task", required=True, help="主任务号：T 加 3 到 6 位数字")
    q.add_argument("--body-b64", required=True, dest="body_b64", metavar="B64",
                   help="正文（为什么停）：UTF-8 的标准 base64（不用命令行传原文，避开引号与换行），去掉首尾空白后 1 到 2000 字")
    q.add_argument("--dry-run", action="store_true", dest="dry_run",
                   help="只预览，不落信、不改状态（要与 --json 一起用）：信头与 state 令牌")
    q.add_argument("--expect-state", dest="expect_state", metavar="STATE",
                   help="预览给的 state：在信箱的状态锁里重算，主任务的状态在预览之后变了就退出 4、不落信")
    q.add_argument("--json", action="store_true", help="交一份 JSON：预览，或落下的 msg-id 与审计编号")
    q.set_defaults(func=cmd_hub_stop)
    q = actions.add_parser("budget", help="站主追加主任务的 attempt 预算（r3 第 234 轮）：同 kit_hub.py task budget（合同出下一版，"
                                          "max_attempts_total 改成 N），理由经 --reason-b64 交；--dry-run --json 预览，--expect-state 带预览给的令牌"
                                          "执行；执行端正在办、runner 正在办手上这一步都不等、拒绝；追加后记审计 .agent/audit/hub.jsonl")
    q.add_argument("--task", required=True, help="主任务号：T 加 3 到 6 位数字")
    q.add_argument("--attempts", type=int, required=True,
                   help="新的 max_attempts_total（各版本累计）：大于现在的、不超过 20，至少是已用掉的加 2")
    q.add_argument("--reason-b64", required=True, dest="reason_b64", metavar="B64",
                   help="为什么追加（记进事件）：UTF-8 的标准 base64，去掉首尾空白不空")
    q.add_argument("--dry-run", action="store_true", dest="dry_run",
                   help="只预览，不改合同与状态（要与 --json 一起用）：合同版本、已用与追加前后的上限、state 令牌")
    q.add_argument("--expect-state", dest="expect_state", metavar="STATE",
                   help="预览给的 state：主任务的状态、合同或它的 Budget 在预览之后变了就退出 4、什么也不改")
    q.add_argument("--json", action="store_true", help="交一份 JSON：预览，或追加之后的合同、上限与审计编号")
    q.set_defaults(func=cmd_hub_budget)
    q = actions.add_parser("recheck", help="站主对主任务最近一次 attempt 重新核验（r3 第 239 轮）：同 kit_hub.py exec-recheck，不重跑执行端、"
                                           "不占 attempt，check --fresh 在重活车道里跑；--dry-run --json 预览，--expect-state 带预览给的令牌执行；"
                                           "执行端正在办、runner 正在办手上这一步都不等、拒绝；核验之后记审计 .agent/audit/hub.jsonl")
    q.add_argument("--task", required=True, help="主任务号：T 加 3 到 6 位数字")
    q.add_argument("--attempt", metavar="attempt-NNN",
                   help="要核验的 attempt 的目录名；只能是 exec-recheck 会选的那一个（执行阶段判失败的最近一次，或被打断的那一次），不对就拒绝")
    q.add_argument("--dry-run", action="store_true", dest="dry_run",
                   help="只预览，不核验、不改状态（要与 --json 一起用）：要核验的 attempt、它的状态、上次核验的结论、车道与 state 令牌")
    q.add_argument("--expect-state", dest="expect_state", metavar="STATE",
                   help="预览给的 state：主任务的状态或要核验的 attempt 在预览之后变了就退出 4、不核验")
    q.add_argument("--json", action="store_true", help="交一份 JSON：预览，或核验的结论与审计编号（没过照 exec-recheck 退出 1）")
    q.set_defaults(func=cmd_hub_recheck)
    q = actions.add_parser("sweep", help="站主手动触发一次站主回归（r3 第 239 轮）：owner-sweep.json 的标记设成待跑、指向当前末端，supervisor "
                                         "下一轮照常起回归（命令里不跑）；已有一份在跑或待跑的拒绝；--dry-run --json 预览，--expect-state 带预览"
                                         "给的令牌执行；标好之后记审计 .agent/audit/hub.jsonl")
    q.add_argument("--dry-run", action="store_true", dest="dry_run",
                   help="只预览，不改标记（要与 --json 一起用）：当前末端、上一次回归的时刻、结论与末端、有没有在跑或待跑的，与 state 令牌")
    q.add_argument("--expect-state", dest="expect_state", metavar="STATE",
                   help="预览给的 state：末端、标记或在跑的回归在预览之后变了就退出 4、不改标记")
    q.add_argument("--json", action="store_true", help="交一份 JSON：预览，或标好的末端、since 与审计编号")
    q.set_defaults(func=cmd_hub_sweep)
    q = actions.add_parser("set", help="<岗位> <profile>；适配器要在这个岗位允许的范围里")
    q.add_argument("post")
    q.add_argument("profile")
    q.add_argument("--fallback", help="quizs 上的岗位起不了时这一回合退回的 profile")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    q = actions.add_parser("unset", help="<岗位>：回到 hub 内核里的缺省")
    q.add_argument("post")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    p.set_defaults(func=_roles_command("cmd_hub"))

    p = sub.add_parser("quizs", help="Quizs 的只读事实（r3 第 165 轮）：providers、live；只跑本机 Quizs 的只读命令")
    actions = p.add_subparsers(dest="quizs_action", required=True)
    q = actions.add_parser("providers", help="quizs providers list：已批准的路线（提供方、档案、模型、思考档位、上限、计费）")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("live", help="信箱 quizs-live/ 下的每一套与环境变量给的那一套各跑 quizs live status："
                                        "ready、expired、build_mismatch、invalid、missing")
    q.add_argument("--json", action="store_true")
    p.set_defaults(func=_roles_command("cmd_quizs"))

    p = sub.add_parser("preset", help="方案：list、show、save、use、diff、remove")
    actions = p.add_subparsers(dest="preset_action", required=True)
    q = actions.add_parser("list")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("show")
    q.add_argument("name")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("save", help="把当前 roles 里的角色存为方案（缺省全部已写出的角色）")
    q.add_argument("name")
    q.add_argument("--description")
    q.add_argument("--roles", help="逗号分隔的角色")
    q.add_argument("--force", action="store_true", help="覆盖同名方案")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    q = actions.add_parser("use", help="只覆盖方案里列出的角色，并记为当前方案")
    q.add_argument("name")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    q = actions.add_parser("diff", help="逐个角色比较两个方案")
    q.add_argument("a")
    q.add_argument("b")
    q.add_argument("--json", action="store_true")
    q = actions.add_parser("remove", help="不能删当前在用的方案")
    q.add_argument("name")
    q.add_argument("--yes", **yes)
    _preview_options(q)
    p.set_defaults(func=_roles_command("cmd_preset"))

    p = sub.add_parser("doctor", help="每个角色的就绪总览：命令、版本、模型、登录、思考级别、允许列表、凭据（不调用模型）")
    p.add_argument("--record", metavar="TASK.vN", help="改为核验这个合同版本的执行模型记录（与 run 用同一条命令）")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=_roles_command("cmd_doctor"))

    p = sub.add_parser("secret", help="凭据：set（网页或 --tty）、check、remove；从不打印值")
    p.add_argument("action", choices=("set", "check", "remove"))
    p.add_argument("name", help="环境变量名，例如 TYPESAFE_API_KEY")
    p.add_argument("--tty", action="store_true", help="在终端隐藏输入，不开网页")
    p.add_argument("--no-browser", action="store_true", help="不自动打开浏览器，只打印网址")
    p.add_argument("--timeout", type=float, default=PAGE_TIMEOUT, help="网页等待秒数（默认 600）")
    p.add_argument("--verify", action="store_true", help="存完向决策模型发一次最小请求（会联网、会花钱）")
    p.set_defaults(func=cmd_secret)
    return pd.no_abbrev(parser)  # 长选项不接受缩写（与调度器相同，3.0 第二轮）


def run_in_write_mode(args: argparse.Namespace, text_dry_run: bool = False) -> int:
    """带 --dry-run 或 --expect-state 的写命令（桌面端 D6、D13）。--dry-run --json 收起 handler 的文字输出，只把 WARN 行
    放进预览：stdout 只有一份 JSON。text_dry_run 为真时（plugins 原有的文字预览，设计 §8 不变）--dry-run 可以不带
    --json：照样是预览、什么也不写，stdout 只有 handler 自己的文字。"""
    if args.json and not args.dry_run:
        raise ConfigError("--json 只与 --dry-run 一起用", EXIT_USAGE)
    if args.dry_run and args.expect_state is not None:
        raise ConfigError("--dry-run 与 --expect-state 不能一起用", EXIT_USAGE)
    if args.dry_run and not args.json and not text_dry_run:
        raise ConfigError("--dry-run 只输出 JSON：加 --json", EXIT_USAGE)
    mode = WriteMode(args.dry_run, args.expect_state)
    token = _WRITE_MODE.set(mode)
    text = io.StringIO()
    try:
        if not args.json:
            return int(args.func(args))
        with contextlib.redirect_stdout(text):
            args.func(args)
    finally:
        _WRITE_MODE.reset(token)  # 同一进程里接着跑的写入不能还是预览（themistally-15）
    print(json.dumps(_preview_payload(mode, text.getvalue()), ensure_ascii=False, indent=2))
    return EXIT_OK


def _preview_payload(mode: WriteMode, text: str) -> Dict[str, Any]:
    if not mode.entered:
        raise ConfigError("内部错误：这条命令没有进写入事务，给不出预览")
    entries = mode.preview
    running = [name for entry in entries for name in entry.get("running_attempts", [])]
    turns = [line for entry in entries for line in entry.get("running_turns", [])]
    unreadable = [where for entry in entries for where in entry.get("unreadable", [])]
    return {"dry_run": True, "action": mode.action, "changed": any(entry["changed"] for entry in entries),
            "resources": [{key: entry[key] for key in ("resource", "changed", "changed_keys") if key in entry}
                          for entry in entries],
            "binding_changes": [change for entry in entries for change in entry.get("binding_changes", [])],
            "hub_changes": [change for entry in entries for change in entry.get("hub_changes", [])],
            "running_attempts": running, "running_turns": turns, "unreadable": unreadable,
            "needs_yes": bool(running or turns or unreadable),
            "warnings": [line[len("WARN  "):] for line in text.splitlines() if line.startswith("WARN  ")],
            "notes": mode.notes, "state": state_token(mode.snapshot)}


def _preview_options(parser: argparse.ArgumentParser) -> None:
    """界面用到的写命令（桌面端 D6、D13）：预览与带令牌的执行。"""
    parser.add_argument("--dry-run", action="store_true", dest="dry_run",
                        help="只预览，不写任何文件（要与 --json 一起用）：变化、在运行的 attempt、是否要 --yes、state 令牌")
    parser.add_argument("--json", action="store_true", help="与 --dry-run 一起用")
    parser.add_argument("--expect-state", dest="expect_state", metavar="STATE",
                        help="预览给的 state：在配置锁里比对，配置在预览之后变了就退出 4、什么也不写")


def check_parsed(parser: argparse.ArgumentParser, args: argparse.Namespace) -> None:
    """argparse 管不了的两条组合检查。选择文件的 config 是 ts 时，pi_dispatch 转交之前同样先过：用法错误由 Python 回答
    （迁移计划第 ③ 步）。按处理函数认命令：runtime add 的 --command 在 Namespace 里压掉了 command，以前按 command
    认，`runtime add … --command decisions` 会撞上 AttributeError（themistally-15 复核 ③-切换时查出）。"""
    if args.func is cmd_decisions and (args.what == "marker") != (args.state is not None):
        parser.error("decisions marker 需要 on 或 off；其它模式不带第二个参数")
    if args.func is cmd_history and (args.show is None) != (args.number is None):
        parser.error("history show 需要编号；只看列表时不带参数")


def main(argv: Optional[Sequence[str]] = None, repo: Optional[str] = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
        except (AttributeError, ValueError):
            pass
    parser = build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)
    if repo is not None and not args.repo:
        args.repo = repo
    if not getattr(args, "func", None):
        parser.print_help()
        return EXIT_USAGE
    check_parsed(parser, args)
    try:
        if args.func not in HUB_OWNER_COMMANDS and hasattr(args, "dry_run") and (args.dry_run or args.json or args.expect_state is not None):
            return run_in_write_mode(args)
        return int(args.func(args))
    except ConfigError as exc:
        print("ERROR: %s" % pd.redact_tokens(str(exc)), file=sys.stderr)  # 共用检查之外再挡一层（D9）
        return exc.code
    except KeyboardInterrupt:
        print("已取消。", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
