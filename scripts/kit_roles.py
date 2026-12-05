#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""kit_roles —— 角色绑定与配置中心（3.0 第二轮，docs/themis-tally-3.0-r2-角色绑定与配置中心.md）。

配置 v3 的五个键（runtimes、profiles、roles、presets、active_preset）的解析与校验（D1）、适配器登记表（D2）、
给调度器解析角色绑定的接口（D5），以及运行中切换的判定（D8）。由 kit_config 与 pi_dispatch 惰性导入：配置里没有
这五个键、合同也不是按角色写的时候，两边都不导入本模块（D12）。

给调度器的函数不抛异常，返回（值, 错误），错误是 None 或 {"message", "code"}：调度器以脚本方式运行时模块名是
__main__，这里的 `import pi_dispatch` 载入的是另一份模块，两边的 DispatchError 不是同一个类。只依赖标准库。
"""
from __future__ import annotations

import argparse
import base64
import binascii
import hashlib
import json
import os
import re
import shutil
import stat
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import pi_dispatch as pd  # noqa: E402

V3_KEYS = pd.V3_CONFIG_KEYS
ROLES = ("planning_review", "contract", "execution", "scheduler_agent")
#: 每个角色允许的模式（上位设计 6.3）
ROLE_MODES = {
    "planning_review": ("interactive_host", "headless"),
    "contract": ("manual", "headless"),
    "execution": ("headless",),
    "scheduler_agent": ("disabled", "headless"),
}
#: 没写的角色取的默认值；execution 没写时由合同决定（2.10 的兼容预设，上位设计 11 节）
DEFAULT_ROLES: Dict[str, Optional[Dict[str, Any]]] = {
    "planning_review": {"mode": "interactive_host"},
    "contract": {"mode": "manual"},
    "execution": None,
    "scheduler_agent": {"mode": "disabled"},
}
#: 适配器登记表（D2）：静态表，不是插件。接入一个 CLI 要先实测（上位设计 7.3）。
ADAPTERS: Dict[str, Dict[str, Any]] = {
    "pi": {"program": "pi", "headless_roles": ("execution", "contract"), "host": False, "list_models": True,
           "auth": True, "options": ("thinking",)},
    # r3 第 154 轮：七端的规划端在 claude 上无头运行，档位写在 options.thinking（hub 传给 claude 的 --effort）
    "claude-code": {"program": "claude", "headless_roles": (), "host": True, "list_models": False, "auth": False,
                    "options": ("thinking",)},
    "codex": {"program": "codex", "headless_roles": (), "host": True, "list_models": False, "auth": False,
              "options": ()},
    "opencode": {"program": "opencode", "headless_roles": (), "host": False, "list_models": False, "auth": False,
                 "options": ()},
    # r3 第 154 轮起 quizs 承载七端的岗位（hub_roles）；第 214 轮（执行端迁 Quizs 阶段 D6）接通 execution：按角色写的合同绑到
    # quizs 时 run 走 Quizs 分支（第 212、213 轮）。contract 仍只给 pi；hub 的执行岗第 216 轮（阶段 F1）起也许 quizs（HUB_POST_ADAPTERS）
    "quizs": {"program": "quizs", "headless_roles": ("execution",), "host": False, "list_models": False, "auth": False,
              "options": ("thinking",)},
}
HOST_ADAPTERS = tuple(name for name, spec in ADAPTERS.items() if spec["host"])
RUNTIME_KEYS = ("adapter",)
PROFILE_KEYS = ("runtime", "model", "options", "credential_env")
PRESET_KEYS = ("description", "roles")
#: 写进生效绑定元组的字段（D8 的比较、D5 的记录）
BINDING_FIELDS = ("mode", "profile", "runtime", "adapter", "provider", "model", "thinking")
#: 七端的岗位（模型配置，r3 第 154 轮）：键是岗位，值是这个岗位现在允许的适配器。岗位的工具、时限、工作目录留在 hub 的
#: 名册里（那是安全边界），这里只管“用哪个运行时、哪个模型、什么档位”。名册里的工具名是按载体写的：一个岗位换载体之前
#: 要先有那个载体的工具映射并实测过，所以每个岗位只列已经跑过的载体。r3 第 156 轮：合同端、审核端加 quizs（MiniMax、仓库视图）：工具映射在假提供方上跑过；真实模型的重放（模型配置 M5）跑完之前不绑，绑定照样要站主同意。
#: r3 第 200 轮：门禁端加 quizs（GLM、工作区模式）：第 198 轮接好内核的工作区模式，M12 用真 GLM 重放三个门禁回合 3/3 交上
#: （只新增门禁文件、collect 都过），绑定照样要站主同意。
#: r3 第 216 轮（执行端迁 Quizs 阶段 F1）：执行端加 quizs：阶段 E 的第一份真合同已在 Quizs 上跑完。绑到 quizs 上时 hub 写的合同按角色写
#: （role:execution），派遣时取 config role 的 execution，hub 的合同核对要它与执行岗绑同一个 profile。
HUB_POST_ADAPTERS: Dict[str, Tuple[str, ...]] = {
    "coordinator": ("quizs", "pi"),
    "planner": ("claude-code",),
    "contract": ("pi", "quizs"),
    "gate": ("pi", "quizs"),
    "audit": ("pi", "quizs"),
    "exec": ("pi", "quizs"),
}
HUB_POSTS = tuple(HUB_POST_ADAPTERS)
HUB_BINDING_KEYS = ("profile", "fallback")
#: 预览里岗位一侧的字段（模型配置 §3.4，r3 第 162 轮）：与 config hub show 一行里的同名字段相同，另加 source 与替补
HUB_SIDE_FIELDS = ("profile", "runtime", "adapter", "provider", "model", "thinking")
#: 各岗位没配时 hub 用的缺省（与 kit_hub.ROSTER 的同名字段逐项相同，tests/test_kit_hub.py 有一条核对）：config hub show
#: 要在没装 kit_hub.py 的仓库里也能显示，所以这里另放一份
HUB_DEFAULTS: Dict[str, Dict[str, Any]] = {
    "coordinator": {"adapter": "quizs", "provider": "deepseek", "model": "deepseek-flash", "thinking": "high",
                    "fallback": {"adapter": "pi", "provider": "dsf", "model": "deepseek-flash", "thinking": "high"}},
    "planner": {"adapter": "claude-code", "provider": None, "model": "claude-opus-5-5", "thinking": "max", "fallback": None},
    "contract": {"adapter": "pi", "provider": "minimax", "model": "MiniMax-M3.1-Flash", "thinking": "high", "fallback": None},
    "gate": {"adapter": "pi", "provider": "cc-switch-zhipu-glm", "model": "glm-5.3", "thinking": "high", "fallback": None},
    "audit": {"adapter": "pi", "provider": "minimax", "model": "MiniMax-M3.1-Flash", "thinking": "max", "fallback": None},
    "exec": {"adapter": "pi", "provider": "cc-switch-step-fun", "model": "step-5-preview", "thinking": "high", "fallback": None},
}
#: 岗位在 hub 名册里的工人与中文名（工人名与 kit_hub.ROSTER 里这个 role 的工人相同，tests/test_kit_hub.py 有一条核对）：
#: 改岗位绑定时查这个岗位此刻有没有回合在跑（模型配置 §3.3，r3 第 163 轮）。执行端不列：执行模型在合同写出时就定下了，
#: 改岗位影响不到在途的合同（§3.3 的执行端例外）
HUB_POST_AGENTS: Dict[str, Tuple[str, str]] = {
    "coordinator": ("womovie-c8", "协调人"),
    "planner": ("planner-opus", "规划端"),
    "contract": ("contract-glm", "合同端"),
    "gate": ("gate-sonnet", "门禁端"),
    "audit": ("audit-sonnet", "审核端"),
}
#: 岗位一回合拿到的时限（秒）与工具面（模型配置 §6 第二条，r3 第 168 轮）：抄 hub 名册（kit_hub.ROSTER）的 timeout 与 tools，名册的
#: allowed_rules 换掉同名的工具（规划端的 Bash 只许 npm view）。与 HUB_DEFAULTS 一样另放一份，tests/test_kit_hub.py 有一条核对。
#: 执行端的时限与工具由合同与调度器定，不列
HUB_TURN_LIMITS: Dict[str, Tuple[int, Tuple[str, ...]]] = {
    "coordinator": (600, ("read", "grep", "find", "ls")),
    "planner": (2400, ("Read", "Grep", "Glob", "Bash(npm view:*)")),
    "contract": (2400, ("read", "grep", "find", "ls")),
    "gate": (2400, ("read", "grep", "find", "ls", "edit", "write", "bash")),
    "audit": (2400, ("read", "grep", "find", "ls")),
}
#: 绑在 quizs 上的岗位每回合的预算（抄 kit_hub 的 QUIZS_TURN_BUDGETS、QUIZS_VIEW_BUDGETS 与 QUIZS_REPO_VIEW_ROLES，同一条测试核对）：
#: 读整棵仓库的合同端、审核端用大的一份
QUIZS_TURN_BUDGETS: Dict[str, int] = {"max_requests": 32, "max_tool_calls": 48, "max_input_bytes": 2097152,
                                      "max_response_bytes": 8388608, "max_object_bytes": 8388608}
QUIZS_VIEW_BUDGETS: Dict[str, int] = dict(QUIZS_TURN_BUDGETS, max_requests=128, max_tool_calls=128)
QUIZS_VIEW_POSTS = ("contract", "audit")
#: r3 第 200 轮：在工作区里写门禁的门禁端用工作区模式那一份（抄 kit_hub 的 QUIZS_WORKTREE_BUDGETS 与 QUIZS_WORKTREE_ROLES，同一条测试核对）
QUIZS_WORKTREE_BUDGETS: Dict[str, int] = dict(QUIZS_TURN_BUDGETS, max_requests=160, max_tool_calls=128)
QUIZS_WORKTREE_POSTS = ("gate",)
#: 第 241 轮：有原生组件时走工作区模式、另给这几样工具的岗位（抄 kit_hub 的 QUIZS_DRAFT_TOOLS）：合同端在 quizs 上另有 edit、write，只写合同草稿；
#: 预算照旧用读仓库的那一份
QUIZS_DRAFT_TOOLS: Dict[str, Tuple[str, ...]] = {"contract": ("edit", "write")}
#: claude 的 --effort 取值（claude --help，2026-11-12 核对）
CLAUDE_EFFORTS = ("low", "medium", "high", "xhigh", "max")


def has_v3_keys(config: Any) -> bool:
    return isinstance(config, dict) and any(key in config for key in V3_KEYS)


# ---------------------------------------------------------------------------
# 校验（D1）
# ---------------------------------------------------------------------------

def _id_ok(value: Any) -> bool:
    return isinstance(value, str) and bool(pd.TASK_ID_RE.match(value))


def _extra_keys(obj: Dict[str, Any], allowed: Tuple[str, ...]) -> List[str]:
    return sorted(str(key) for key in obj if not str(key).startswith("_") and key not in allowed)


def _entries(mapping: Dict[str, Any]) -> List[Tuple[str, Any]]:
    """{ID: 对象} 这一层的条目；下划线开头的是说明键，不是条目（与每个对象里的说明键同一规则）。"""
    return [(str(key), value) for key, value in mapping.items() if not str(key).startswith("_")]


def _shown(value: Any) -> str:
    """错误里要提到的值：只有像 ID、又不像凭据的字符串才原样显示，其余一律隐去（D9：不输出凭据值，闸二第 2 片 B1）。"""
    if isinstance(value, str) and pd.TASK_ID_RE.match(value) and not pd.secret_like_paths({"v": value}):
        return repr(value)
    return "（值不显示）"


def _model_errors(where: str, model: Any) -> List[str]:
    if not isinstance(model, dict):
        return ["%s.model 必须是 {provider, id}" % where]
    errors = ["%s.model 有未知键：%s" % (where, "、".join(_extra_keys(model, ("provider", "id"))))] \
        if _extra_keys(model, ("provider", "id")) else []
    for field in ("provider", "id"):
        value = model.get(field)
        if not isinstance(value, str) or not pd.MODEL_TOKEN_RE.match(value) or pd.PLACEHOLDER_RE.search(value):
            errors.append("%s.model.%s 必须是精确的 ID" % (where, field))
    return errors


def _adapter_of(config: Dict[str, Any], runtime_id: Any) -> Optional[str]:
    runtimes = config.get("runtimes")
    if not isinstance(runtime_id, str) or runtime_id.startswith("_") or not isinstance(runtimes, dict) \
            or not isinstance(runtimes.get(runtime_id), dict):
        return None
    adapter = runtimes[runtime_id].get("adapter")
    return adapter if isinstance(adapter, str) and adapter in ADAPTERS else None


def _check_runtimes(config: Dict[str, Any]) -> List[str]:
    runtimes = config.get("runtimes")
    if not isinstance(runtimes, dict):
        return ["runtimes 必须是对象 {ID: {adapter}}"]
    errors: List[str] = []
    for runtime_id, spec in _entries(runtimes):
        where = "runtimes.%s" % runtime_id
        if not _id_ok(runtime_id):
            errors.append("%s：ID 不合法" % where)
        if not isinstance(spec, dict):
            errors.append("%s 必须是对象" % where)
            continue
        extra = _extra_keys(spec, RUNTIME_KEYS)
        if extra:
            errors.append("%s 只接受 adapter，不能写 %s（命令路径放 .agent/dispatch.local.json）" % (where, "、".join(extra)))
        adapter = spec.get("adapter")
        if not isinstance(adapter, str) or adapter not in ADAPTERS:
            errors.append("%s.adapter 必须是 %s 之一" % (where, "、".join(ADAPTERS)))
    return errors


def _check_profiles(config: Dict[str, Any]) -> List[str]:
    profiles = config.get("profiles")
    if not isinstance(profiles, dict):
        return ["profiles 必须是对象 {ID: {runtime, model, options, credential_env}}"]
    errors: List[str] = []
    for profile_id, spec in _entries(profiles):
        where = "profiles.%s" % profile_id
        if not _id_ok(profile_id):
            errors.append("%s：ID 不合法" % where)
        if not isinstance(spec, dict):
            errors.append("%s 必须是对象" % where)
            continue
        extra = _extra_keys(spec, PROFILE_KEYS)
        if extra:
            errors.append("%s 有未知键：%s" % (where, "、".join(extra)))
        adapter = _adapter_of(config, spec.get("runtime"))
        if adapter is None:
            errors.append("%s.runtime %s 没有登记（或它的 adapter 无效）" % (where, _shown(spec.get("runtime"))))
        errors += _model_errors(where, spec.get("model"))
        options = spec.get("options", {})
        if not isinstance(options, dict):
            errors.append("%s.options 必须是对象" % where)
        elif adapter is not None:
            allowed = ADAPTERS[adapter]["options"]
            extra = _extra_keys(options, allowed)
            if extra:
                errors.append("%s.options 有 %s 不接受的键：%s" % (where, adapter, "、".join(extra)))
            levels = CLAUDE_EFFORTS if adapter == "claude-code" else pd.FALLBACK_THINKING_LEVELS
            if "thinking" in options and options["thinking"] not in levels:
                errors.append("%s.options.thinking 必须是 %s 之一" % (where, "、".join(levels)))
        names = spec.get("credential_env", [])
        if not isinstance(names, list) or any(not isinstance(name, str) or not pd.ENV_NAME_RE.match(name)
                                              for name in names):
            errors.append("%s.credential_env 必须是环境变量名的数组" % where)
    return errors


def _binding_errors(config: Dict[str, Any], where: str, role: str, binding: Any) -> List[str]:
    if not isinstance(binding, dict):
        return ["%s 必须是对象 {mode, …}" % where]
    mode = binding.get("mode")
    if not isinstance(mode, str) or mode not in ROLE_MODES[role]:
        return ["%s.mode 必须是 %s 之一（当前 %s）" % (where, "、".join(ROLE_MODES[role]), _shown(mode))]
    allowed = {"interactive_host": ("mode", "host"), "headless": ("mode", "profile") + (
        ("cadence_seconds",) if role == "scheduler_agent" else ()), "manual": ("mode",), "disabled": ("mode",)}[mode]
    errors = ["%s 有未知键：%s" % (where, "、".join(_extra_keys(binding, allowed)))] \
        if _extra_keys(binding, allowed) else []
    if mode == "interactive_host" and "host" in binding and (
            not isinstance(binding["host"], str) or binding["host"] not in HOST_ADAPTERS):
        errors.append("%s.host 必须是 %s 之一" % (where, "、".join(HOST_ADAPTERS)))
    if mode == "headless":
        profiles = config.get("profiles") if isinstance(config.get("profiles"), dict) else {}
        profile = binding.get("profile")
        if not isinstance(profile, str) or profile.startswith("_") or profile not in profiles:
            errors.append("%s.profile %s 没有登记" % (where, _shown(profile)))
        if "cadence_seconds" in binding:  # 写了就必须合法，null 也不行（闸二第 2 片 S3）
            cadence = binding["cadence_seconds"]
            if isinstance(cadence, bool) or not isinstance(cadence, int) or cadence < 60:
                errors.append("%s.cadence_seconds 必须是至少 60 的整数" % where)
    return errors


def _check_roles(config: Dict[str, Any]) -> List[str]:
    roles = config.get("roles")
    if not isinstance(roles, dict):
        return ["roles 必须是对象 {角色: {mode, …}}"]
    errors = ["roles 有未知角色：%s（只有 %s）" % ("、".join(_extra_keys(roles, ROLES)), "、".join(ROLES))] \
        if _extra_keys(roles, ROLES) else []
    for role in ROLES:
        if role in roles:
            errors += _binding_errors(config, "roles.%s" % role, role, roles[role])
    return errors


def _check_presets(config: Dict[str, Any]) -> List[str]:
    presets = config.get("presets")
    if not isinstance(presets, dict):
        return ["presets 必须是对象 {名: {description, roles}}"]
    errors: List[str] = []
    for name, spec in _entries(presets):
        where = "presets.%s" % name
        if not _id_ok(name):
            errors.append("%s：名字不合法" % where)
        if not isinstance(spec, dict):
            errors.append("%s 必须是对象" % where)
            continue
        extra = _extra_keys(spec, PRESET_KEYS)
        if extra:
            errors.append("%s 有未知键：%s" % (where, "、".join(extra)))
        if "description" in spec and not isinstance(spec["description"], str):
            errors.append("%s.description 必须是字符串" % where)
        roles = spec.get("roles")
        if not isinstance(roles, dict) or not [role for role in roles if not str(role).startswith("_")]:
            errors.append("%s.roles 至少写一个角色" % where)
            continue
        if _extra_keys(roles, ROLES):
            errors.append("%s.roles 有未知角色：%s" % (where, "、".join(_extra_keys(roles, ROLES))))
        for role in ROLES:
            if role in roles:
                errors += _binding_errors(config, "%s.roles.%s" % (where, role), role, roles[role])
    return errors


def _check_active_preset(config: Dict[str, Any]) -> List[str]:
    name = config.get("active_preset")
    presets = config.get("presets") if isinstance(config.get("presets"), dict) else {}
    if not isinstance(name, str) or name.startswith("_") or name not in presets:
        return ["active_preset %s 不是已有的方案" % _shown(name)]
    return []


def _check_hub_roles(config: Dict[str, Any]) -> List[str]:
    """七端的岗位绑定：{岗位: {profile, fallback}}。fallback 只用于 quizs 上的岗位（证书过期等起不了时这一回合退回它），
    替补自己不能再是 quizs。"""
    hub_roles = config.get("hub_roles")
    if not isinstance(hub_roles, dict):
        return ["hub_roles 必须是对象 {岗位: {profile, fallback}}"]
    extra = _extra_keys(hub_roles, HUB_POSTS)
    errors = ["hub_roles 有未知岗位：%s（只有 %s）" % ("、".join(extra), "、".join(HUB_POSTS))] if extra else []
    profiles = config.get("profiles") if isinstance(config.get("profiles"), dict) else {}
    for post in HUB_POSTS:
        if post not in hub_roles:
            continue
        where, binding = "hub_roles.%s" % post, hub_roles[post]
        if not isinstance(binding, dict):
            errors.append("%s 必须是对象 {profile, fallback}" % where)
            continue
        if _extra_keys(binding, HUB_BINDING_KEYS):
            errors.append("%s 有未知键：%s" % (where, "、".join(_extra_keys(binding, HUB_BINDING_KEYS))))
        adapters: Dict[str, Optional[str]] = {}
        for field in HUB_BINDING_KEYS:
            if field == "fallback" and field not in binding:
                continue
            profile = binding.get(field)
            if not isinstance(profile, str) or profile.startswith("_") or not isinstance(profiles.get(profile), dict):
                errors.append("%s.%s %s 没有登记" % (where, field, _shown(profile)))
                continue
            adapters[field] = _adapter_of(config, profiles[profile].get("runtime"))
            if adapters[field] is not None and adapters[field] not in HUB_POST_ADAPTERS[post]:
                errors.append("%s.%s 的适配器 %s 不能用在 %s 岗位（允许：%s）"
                              % (where, field, adapters[field], post, "、".join(HUB_POST_ADAPTERS[post])))
        if "fallback" in adapters and (adapters.get("profile") != "quizs" or adapters["fallback"] == "quizs"):
            errors.append("%s.fallback 只用于 quizs 上的岗位，替补自己不能是 quizs" % where)
    return errors


CHECKS = {"runtimes": _check_runtimes, "profiles": _check_profiles, "roles": _check_roles,
          "presets": _check_presets, "active_preset": _check_active_preset, "hub_roles": _check_hub_roles}


def check_key(config: Dict[str, Any], key: str) -> List[str]:
    """kit_config 的 KEYS 检查：key 缺省时不调用这里。

    先查这个键之下疑似凭据的位置：有就只报这一条（只含键路径），不再报其他会提到取值的错误（闸二第 2 片 B1）。
    """
    secret = pd.secret_config_error(config, key)
    if secret is not None:  # kit_config.validate_config 已经先查过；这里再挡一次，直接调用时同样不回显取值
        return [secret]
    return CHECKS[key](config)


def config_errors(config: Dict[str, Any]) -> List[str]:
    """配置里出现的 v3 键逐个校验（check_key，先过共用的凭据检查）的错误；都合法或都没写时为空。

    调度器解析绑定、比较写死合同之前先过这里（D9）：取值不合法或含疑似凭据时不进版本记录与提示。
    """
    errors: List[str] = []
    for key in V3_KEYS:
        if key in config:
            errors.extend(check_key(config, key))
    return errors


# ---------------------------------------------------------------------------
# 生效绑定（D5、D8）
# ---------------------------------------------------------------------------

def effective_binding(config: Dict[str, Any], role: str) -> Optional[Dict[str, Any]]:
    """某个角色的生效绑定；execution 没写时是 None（由合同决定）。"""
    roles = config.get("roles") if isinstance(config.get("roles"), dict) else {}
    binding = roles.get(role, DEFAULT_ROLES[role])
    return dict(binding) if isinstance(binding, dict) else None


def binding_tuple(config: Dict[str, Any], role: str) -> Optional[Tuple[Any, ...]]:
    """D8 比较的元组（mode, profile, runtime, adapter, provider, model, thinking）；没有绑定时 None。

    写入前的配置可能是手改坏的：任何字段类型不对都按“没有这一项”处理，这里不抛异常。
    """
    binding = effective_binding(config, role)
    if binding is None:
        return None

    def text(value: Any) -> Optional[str]:
        return value if isinstance(value, str) else None

    profile_id = text(binding.get("profile"))
    profiles = config.get("profiles") if isinstance(config.get("profiles"), dict) else {}
    profile = profiles.get(profile_id) if profile_id is not None and isinstance(profiles.get(profile_id), dict) else {}
    model = profile.get("model") if isinstance(profile.get("model"), dict) else {}
    options = profile.get("options") if isinstance(profile.get("options"), dict) else {}
    runtime = text(profile.get("runtime"))
    return (text(binding.get("mode")), profile_id, runtime, _adapter_of(config, runtime), text(model.get("provider")),
            text(model.get("id")), text(options.get("thinking", pd.DEFAULT_THINKING)) if profile else None)


def hub_binding(config: Dict[str, Any], post: str) -> Optional[Dict[str, Any]]:
    """七端某个岗位在配置里的绑定，解析成 hub 要的字段（profile、runtime、adapter、provider、model、thinking、fallback）；
    没写这个岗位时 None（hub 用内核里的缺省）。调用之前先整份校验；字段类型不对照“没有这一项”处理，这里不抛异常。"""
    hub_roles = config.get("hub_roles") if isinstance(config.get("hub_roles"), dict) else {}
    binding = hub_roles.get(post)
    if not isinstance(binding, dict):
        return None
    profiles = config.get("profiles") if isinstance(config.get("profiles"), dict) else {}

    def resolved(profile_id: Any) -> Optional[Dict[str, Any]]:
        profile = profiles.get(profile_id) if isinstance(profile_id, str) else None
        if not isinstance(profile, dict):
            return None
        model = profile.get("model") if isinstance(profile.get("model"), dict) else {}
        options = profile.get("options") if isinstance(profile.get("options"), dict) else {}
        runtime = profile.get("runtime") if isinstance(profile.get("runtime"), str) else None
        return {"profile": profile_id, "runtime": runtime, "adapter": _adapter_of(config, runtime),
                "provider": model.get("provider"), "model": model.get("id"),
                "thinking": options.get("thinking", pd.DEFAULT_THINKING)}

    primary = resolved(binding.get("profile"))
    if primary is None:
        return None
    primary["fallback"] = resolved(binding.get("fallback")) if "fallback" in binding else None
    return primary


def hub_side(config: Dict[str, Any], post: str) -> Dict[str, Any]:
    """预览里一个岗位生效绑定的一侧：source（config 或 default）、六个字段与替补（同样六个字段；没有替补时 None）。
    没配这个岗位时取内核缺省，与 config hub show 的一行一致。"""
    binding = hub_binding(config, post)
    spec = dict(HUB_DEFAULTS[post], profile=None, runtime=None) if binding is None else binding
    fallback = spec.get("fallback")
    side: Dict[str, Any] = {"source": "default" if binding is None else "config"}
    side.update((field, spec.get(field)) for field in HUB_SIDE_FIELDS)
    side["fallback"] = {field: fallback.get(field) for field in HUB_SIDE_FIELDS} if isinstance(fallback, dict) else None
    return side


def hub_changes(old_config: Dict[str, Any], new_config: Dict[str, Any]) -> List[Dict[str, Any]]:
    """这次写入改变了哪些岗位的生效绑定（模型配置 §3.4）：前后不同的岗位各一项 {post, before, after}。不只 hub set、
    hub unset：改了岗位绑着的 profile，那个岗位也在这里。"""
    changes = []
    for post in HUB_POSTS:
        before, after = hub_side(old_config, post), hub_side(new_config, post)
        if before != after:
            changes.append({"post": post, "before": before, "after": after})
    return changes


def resolve_role_executor(config: Dict[str, Any], role: str) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """按角色写的合同第一次建立版本记录时用的执行模型（D4、D5）：返回（值, 错误），不抛异常（D12）。

    值含 role、profile、runtime、adapter、active_preset、provider、model、thinking。错误码：没有绑定、模式不对、
    与 manual 冲突是 EXIT_USAGE；适配器本轮没有接通这个角色是 EXIT_BLOCKED（D6）。
    """
    try:
        if role not in ("execution", "contract"):
            return None, {"message": "executor.role 只能是 execution 或 contract：%s" % _shown(role), "code": pd.EXIT_USAGE}
        errors = config_errors(config)
        if errors:  # 先整份校验 v3 键（D9）：错误只含位置与像 ID 的值
            return None, {"message": "角色绑定的配置无效：%s；先修好配置（config validate）" % "；".join(errors[:3]),
                          "code": pd.EXIT_USAGE}
        binding = effective_binding(config, role)
        if binding is None or binding.get("mode") != "headless":
            if role == "contract" and binding is not None and binding.get("mode") == "manual":
                return None, {"message": "contract 角色是 manual（规划审核端手写合同），合同却写了 role:contract："
                                         "改绑定（config role set contract <profile>）或改合同", "code": pd.EXIT_USAGE}
            return None, {"message": "按角色写的合同需要 %s 角色的 headless 绑定：config role set %s <profile>"
                                     % (role, role), "code": pd.EXIT_USAGE}
        mode, profile_id, runtime, adapter, provider, model, thinking = binding_tuple(config, role)
        if adapter is None or not provider or not model:
            return None, {"message": "%s 角色绑定的 profile %s 无效：先修好配置（config validate）" % (role, _shown(profile_id)),
                          "code": pd.EXIT_USAGE}
        if role not in ADAPTERS[adapter]["headless_roles"]:
            return None, {"message": "%s 角色绑定到 %s（runtime %s）：这个适配器本轮没有接通 %s，不派遣"
                                     % (role, adapter, runtime, role), "code": pd.EXIT_BLOCKED}
        preset = config.get("active_preset") if isinstance(config.get("active_preset"), str) else None
        return {"role": role, "profile": profile_id, "runtime": runtime, "adapter": adapter, "active_preset": preset,
                "provider": provider, "model": model, "thinking": thinking}, None
    except (pd.DispatchError, OSError, ValueError, TypeError) as exc:  # 这份模块的 DispatchError 穿不过边界
        return None, {"message": "解析角色绑定失败：%s" % exc, "code": getattr(exc, "code", pd.EXIT_USAGE)}


def in_flight_attempts(repo: Any) -> Tuple[List[str], List[str]]:
    """正在运行的 attempt（task/attempt-NNN）与扫描中列不出来的位置。判定与 collect --recover 相同
    （pd.state_in_flight）；task 与 attempt 目录不跟随链接。列不出来的不当作“没有在运行”（闸二第 2 片 S4）：
    每一处都用 _lstat 探测，只有“不存在”才算没有（闸二第 2 片第 3 轮之后）。"""
    found: List[str] = []
    problems: List[str] = []
    runs = repo.runs_dir
    try:
        if _lstat(runs) is None:
            return found, problems
        tasks = sorted(entry for entry in runs.iterdir() if pd.TASK_ID_RE.match(entry.name))
    except OSError as exc:
        return found, [_unreadable(runs, exc)]
    for task in tasks:
        try:
            if not _plain_dir(task):
                continue
            attempts = sorted(entry for entry in task.iterdir() if pd.ATTEMPT_DIR_RE.match(entry.name))
        except OSError as exc:
            problems.append(_unreadable(task, exc))
            continue
        for attempt in attempts:
            try:
                plain = _plain_dir(attempt)
            except OSError as exc:
                problems.append(_unreadable(attempt, exc))
                continue
            if not plain:
                continue
            running, unreadable = _attempt_status(attempt)
            if unreadable is not None:  # 状态读不出来：不能当作“没有在运行”（闸二第 2 片第 2 轮 S4）
                problems.append(unreadable)
            elif running:
                found.append("%s/%s" % (task.name, attempt.name))
    return found, problems


def _lstat(path: Path) -> Optional[os.stat_result]:
    """不跟随链接的 stat；不存在（FileNotFoundError、NotADirectoryError）时 None，其余 OSError 原样抛出。

    os.path.lexists 与新版的 Path.is_dir 会把“看不了”（例如拒绝访问）当成“不存在”；运行中切换的扫描要把它们
    记为列不出来，所以这里自己探测（闸二第 2 片第 3 轮之后）。
    """
    try:
        return os.lstat(str(path))
    except (FileNotFoundError, NotADirectoryError):
        return None


def _plain_dir(path: Path) -> bool:
    """是目录、而且不是链接或 junction；不存在时 False，看不了时抛 OSError。"""
    status = _lstat(path)
    return status is not None and stat.S_ISDIR(status.st_mode) and not pd.is_link_or_junction(path)


def _unreadable(path: Path, exc: OSError) -> str:
    return "%s（%s）" % (path, exc.strerror or type(exc).__name__)


def _attempt_status(run_dir: Path) -> Tuple[bool, Optional[str]]:
    """（是否在运行, 读不出来的说明）。state.json 只读一次，可读性与是否在运行都按这一次读到的对象判断
    （闸二第 2 片第 3 轮 S4）；不存在（还没准备完）时不算在运行，存在却看不了、读不出或不是对象时给出说明。
    已领取的 PREPARED 才看 claim/，同样用 _lstat：看不了就判断不了。"""
    path = run_dir / "state.json"
    try:
        if _lstat(path) is None:
            return False, None
        data = json.loads(path.read_bytes().decode("utf-8"))
    except (OSError, ValueError) as exc:
        return False, "%s（%s）" % (path, getattr(exc, "strerror", None) or type(exc).__name__)
    if not isinstance(data, dict):
        return False, "%s（不是对象）" % path
    state = str(data.get("state", "UNKNOWN"))
    if state != "PREPARED":
        return pd.state_in_flight(state, False), None
    claim = run_dir / "claim"
    try:
        status = _lstat(claim)
    except OSError as exc:
        return False, _unreadable(claim, exc)
    return pd.state_in_flight(state, status is not None and stat.S_ISDIR(status.st_mode)), None


def binding_switch_in_flight(repo: Any, old_config: Dict[str, Any],
                             new_config: Dict[str, Any]) -> Tuple[List[str], List[str]]:
    """D8：这次写入改变了 execution 或 contract 的生效绑定时，返回（在运行的 attempt, 扫描时列不出来的位置）；
    绑定没变时两个都是空。"""
    if all(binding_tuple(old_config, role) == binding_tuple(new_config, role) for role in ("execution", "contract")):
        return [], []
    return in_flight_attempts(repo)


def hub_running_turns(repo: Any, posts: List[str]) -> Tuple[List[str], List[str]]:
    """改到的这些岗位此刻在跑的回合（模型配置 §3.3，r3 第 163 轮）：返回（每个有回合在跑的岗位一句, 列不出来的位置）。
    信箱的回合目录 .agent/mailbox/turns/<工人>/<回合>/ 开始时写 inputs.json、结束时写 result.json，没有 result.json 的
    就是在跑（2026-11-14 量过 1054 个回合目录：中途死掉的回合不留下空目录）。没有信箱的仓库没有这个目录，也就没有在跑的；
    执行端不在 HUB_POST_AGENTS 里，不算。列不出来的照 D8 不当作“没有”。"""
    found: List[str] = []
    problems: List[str] = []
    for post in posts:
        if post not in HUB_POST_AGENTS:
            continue
        agent, label = HUB_POST_AGENTS[post]
        where = repo.agent_dir / "mailbox" / "turns" / agent
        try:
            if not _plain_dir(where):
                continue
            turns = sorted(where.iterdir())
        except OSError as exc:
            problems.append(_unreadable(where, exc))
            continue
        running = 0
        for turn in turns:
            try:
                if _plain_dir(turn) and _lstat(turn / "result.json") is None:
                    running += 1
            except OSError as exc:
                problems.append(_unreadable(turn, exc))
        if running:
            found.append("%s（%s）：%d 个回合在跑" % (label, post, running))
    return found, problems


# ---------------------------------------------------------------------------
# 本机文件（D3）
# ---------------------------------------------------------------------------

LOCAL_NAME = "dispatch.local.json"
LOCAL_REL = ".agent/" + LOCAL_NAME
LOCAL_SHAPE = '只接受 {"runtimes": {"<id>": {"command": ["<程序>", "<参数>", …]}}}'


def check_local(repo: Any) -> List[str]:
    """本机文件能不能用（D3）：从仓库根到它的每一级都不是链接、不被 Git 跟踪、已被忽略。返回问题，空表示可用。

    把本机文件强行提交进仓库也不会让它生效（闸一第 1 轮 B1）。经过链接时不再对它运行 git。
    """
    try:
        link = pd.first_link_component(repo.root, LOCAL_REL)
        if link is not None:
            return ["%s 经过链接或 junction（%s），不使用" % (LOCAL_REL, link)]
        problems: List[str] = []
        if pd.git(["ls-files", "--error-unmatch", "--", LOCAL_REL], repo.root, check=False).returncode == 0:
            problems.append("%s 被 Git 跟踪，不使用：本机文件不进提交（git rm --cached %s）" % (LOCAL_REL, LOCAL_REL))
        if pd.git(["check-ignore", "-q", "--", LOCAL_REL], repo.root, check=False).returncode != 0:
            problems.append("%s 没有被 .gitignore 忽略，不使用：运行 kit_install update 补上 kit 的忽略规则" % LOCAL_REL)
        return problems
    except (pd.DispatchError, OSError, ValueError) as exc:  # 这份模块的 DispatchError 穿不过边界（D12）
        return ["%s 无法核对（%s），不使用" % (LOCAL_REL, exc)]


def read_local(repo: Any, config: Dict[str, Any]) -> Tuple[Optional[Dict[str, List[str]]], List[str], List[str]]:
    """读本机文件：（{runtime ID: 命令}, 错误, 警告）。不存在时（{}, [], []）；有错误时命令表为 None，整份不使用（D3）。

    疑似凭据同样是错误，只报位置（D9）；提交的配置里没有登记的 runtime ID 是警告。只读，不运行任何命令。
    """
    path = repo.agent_dir / LOCAL_NAME
    try:
        if _lstat(path) is None:
            return {}, [], []
    except OSError as exc:  # 看不了不当作“没有本机文件”（闸二第 3 片 S3）
        return None, ["%s 看不了（%s），不使用" % (LOCAL_REL, exc.strerror or type(exc).__name__)], []
    errors = check_local(repo)
    if errors:
        return None, errors, []
    try:
        data = json.loads(path.read_bytes().decode("utf-8"))
    except (OSError, ValueError, RecursionError) as exc:
        return None, ["%s 读不出来（%s），不使用" % (LOCAL_REL, type(exc).__name__)], []
    errors = _local_errors(data)
    if errors:
        return None, errors, []
    commands = {runtime_id: list(spec["command"]) for runtime_id, spec in _entries(data.get("runtimes", {}))}
    registered = config.get("runtimes") if isinstance(config.get("runtimes"), dict) else {}
    warnings = ["%s 的 runtime %s 没有在配置的 runtimes 里登记" % (LOCAL_REL, _shown(runtime_id))
                for runtime_id in commands if runtime_id not in registered]
    return commands, [], warnings


def _local_errors(data: Any) -> List[str]:
    """本机文件内容的问题：疑似凭据（D9，只报位置）与形状（D3）；空表示可用。读与写（runtime add --command）共用。"""
    secret = pd.secret_like_paths(data)
    if secret:
        return ["%s 里有疑似凭据（%s），不使用" % (LOCAL_REL, "、".join(secret[:5]))]
    if not isinstance(data, dict) or _extra_keys(data, ("runtimes",)) or not isinstance(data.get("runtimes", {}), dict):
        return ["%s %s，不使用" % (LOCAL_REL, LOCAL_SHAPE)]
    errors: List[str] = []
    for runtime_id, spec in _entries(data.get("runtimes", {})):
        command = spec.get("command") if isinstance(spec, dict) else None
        if not _id_ok(runtime_id) or not isinstance(spec, dict) or _extra_keys(spec, ("command",)) \
                or not isinstance(command, list) or not command or not all(isinstance(part, str) and part for part in command):
            errors.append("%s 的 runtimes.%s 不合法（%s）" % (LOCAL_REL, _shown(runtime_id), LOCAL_SHAPE))
    return errors


def local_command(repo: Any, config: Dict[str, Any], runtime: str) -> Tuple[Optional[List[str]], List[str]]:
    """runtime 在本机文件里的命令与要打印的提示行（“ERROR …”“WARN …”）。没有这一项、或本机文件不可用时命令为 None，
    调用方接着按 PATH 找（D3 的解析顺序）。"""
    commands, errors, warnings = read_local(repo, config)
    lines = ["ERROR %s" % message for message in errors] + ["WARN  %s" % message for message in warnings]
    return (commands or {}).get(runtime), lines


# ---------------------------------------------------------------------------
# 配置中心的命令（设计 4.1；D3、D8、D10）。kit_config 的解析器登记这些子命令，惰性转交到这里（D12）。
# 写入都经过 kit_config.config_transaction：配置锁、整份校验、运行中切换的确认、历史与审计（D7、D8）。
# 显示取值之前先过共用的凭据检查（D9）；探测只运行 --version、--help、--list-models 与 auth check（第 214 轮起 quizs 的
# providers list 与 live status），不调用模型。
# ---------------------------------------------------------------------------

EXIT_OK, EXIT_FAIL, EXIT_USAGE = 0, 1, 2
MODE_WORDS = ("manual", "disabled", "interactive_host")


def _kc() -> Any:
    import kit_config  # noqa: PLC0415  # 由 kit_config 转交过来，这时它已经载入
    return kit_config


def _error(message: str, code: int = EXIT_FAIL) -> Exception:
    return _kc().ConfigError(message, code)


def _run(handler: Any, args: Any) -> int:
    """调度器的错误（找不到 pi、批处理参数不安全等）转成配置中心的错误：一行 ERROR，不冒堆栈。"""
    try:
        return int(handler(args))
    except pd.DispatchError as exc:
        raise _error(str(exc), exc.code if exc.code in (EXIT_FAIL, EXIT_USAGE) else EXIT_FAIL)


def _open(args: Any) -> Tuple[Any, Any, Dict[str, Any]]:
    """读命令（含会运行只读探测的命令）的开头：整份校验配置（validate_config，含共用的凭据检查，D9）。不合法就只报错误、
    退出 1，不显示取值、不运行任何 CLI：坏形状不会冒堆栈，配置里的取值也到不了命令参数里（闸二第 4 片 B1、S3）。"""
    kc = _kc()
    repo = kc._repo(args.repo)
    config = kc.load_config(repo)
    errors = kc.validate_config(config, repo)
    if errors:
        raise _error("配置无效，先修好（config validate）：%s" % "；".join(errors[:5]))
    return kc, repo, config


def _mapping(config: Dict[str, Any], key: str) -> Dict[str, Any]:
    value = config.get(key)
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise _error("%s 不是对象：先修好配置（config validate）" % key)
    return value


def _print_json(payload: Any) -> None:
    print(json.dumps(payload, ensure_ascii=False, indent=2))


def _shown_command(command: Optional[List[str]]) -> Optional[List[str]]:
    return [pd.redact_secrets(part) for part in command] if command else None


def cwd_relative_parts(command: List[str]) -> List[str]:
    """命令里不是绝对路径、却在当前目录下存在的部分。run 在 attempt 的 worktree 里运行命令，配置中心的探测在当前目录
    运行：这样的部分两边可能指向不同的文件，探测的结果代表不了 run（闸二总复核第 3 轮 S1）。

    第一项不带路径分隔符时是程序名，按 PATH 找，不算（第 4 轮 S2）。只查得出直接写在命令里的路径：`python -m <模块>`
    这类依赖当前目录的启动方式查不出，没有报出不等于与 run 等价（第 4 轮 S1，知情接受）。
    """
    return [part for index, part in enumerate(command)
            if not os.path.isabs(part) and os.path.exists(part) and (index > 0 or os.path.dirname(part))]


def runtime_command(repo: Any, config: Dict[str, Any], runtime_id: str,
                    adapter: Optional[str] = None) -> Tuple[Optional[List[str]], str, List[str]]:
    """runtime 的命令、来源与提示行，按 D3 的解析顺序：PI_DISPATCH_PI_CMD（只对 pi 适配器）→ 本机文件 → PATH。

    来源是 env、local、path 或 missing。只读，不运行命令。调度器对按角色写的合同用 resolve_pi_command 解析 pi，
    顺序与这里相同（M2 的测试两边一起核对）。adapter 给出时按它解析、不要求 runtime 仍在配置里登记：版本记录里的
    runtime 在 run 时也是这样解析的（config doctor --record，闸二总复核第 2 轮 S4）。

    第 214 轮：quizs 适配器照 run 的 _quizs_exec_command：QUIZS_CMD（照 resolve_quizs_command 解析）→ 本机文件 → PATH。
    """
    adapter = adapter if adapter in ADAPTERS else _adapter_of(config, runtime_id)
    if adapter is None:
        return None, "missing", ["ERROR runtime %s 没有登记（或它的 adapter 无效）" % _shown(runtime_id)]
    lines: List[str] = []
    try:
        if adapter == "pi" and os.environ.get("PI_DISPATCH_PI_CMD"):
            return pd.resolve_pi_command(), "env", lines
        if adapter == "quizs" and os.environ.get("QUIZS_CMD"):
            try:
                return pd.resolve_quizs_command(), "env", lines
            except ValueError as exc:  # 不是 JSON：run 在这里抛 JSONDecodeError，这里照它的说法记一行，不崩
                return None, "missing", lines + ["ERROR %s" % exc]
        command, lines = local_command(repo, config, runtime_id)
        if command is not None:
            return command, "local", lines
        if adapter == "pi":
            return pd.resolve_pi_command(), "path", lines
    except pd.DispatchError as exc:  # PI_DISPATCH_PI_CMD 写错、PATH 上没有 pi；QUIZS_CMD 不是字符串数组（第 214 轮）
        return None, "missing", lines + ["ERROR %s" % exc]
    found = shutil.which(ADAPTERS[adapter]["program"])  # D3 的既有残余：与 doctor 的查找相同
    return ([found] if found else None), ("path" if found else "missing"), lines


def _probe_version(command: List[str], env: Dict[str, str]) -> Tuple[int, str]:
    pd.ensure_argv_safe(command)  # 本机文件给出的批处理包装：参数含特殊字符时不运行（D3）
    code, out, err = pd.run_capture(list(command) + ["--version"], env=env, timeout=30)
    first = pd.redact_secrets((out or err).strip()).splitlines()  # CLI 的输出照 doctor 脱敏（闸二第 4 片 B2）
    return code, first[0] if first else ""


def _probe_help(command: List[str], env: Dict[str, str]) -> Dict[str, Any]:
    code, out, err = pd.run_capture(list(command) + pd.RESOURCE_FLAGS + ["--help"], env=env, timeout=90)
    info = pd.parse_help(out + err)
    return {"exit_code": code, "thinking_levels": info["thinking_levels"],
            "missing_flags": [flag for flag in pd.REQUIRED_PI_FLAGS + ["--no-context-files"] if flag not in info["flags"]]}


# --- runtime ---------------------------------------------------------------

def cmd_runtime(args: Any) -> int:
    return _run({"list": _runtime_list, "scan": _runtime_scan, "add": _runtime_add, "remove": _runtime_remove,
                 "probe": _runtime_probe}[args.runtime_action], args)


def _runtime_list(args: Any) -> int:
    _kc_, repo, config = _open(args)
    rows = []
    for runtime_id, spec in _entries(_mapping(config, "runtimes")):
        command, source, lines = runtime_command(repo, config, runtime_id)
        rows.append({"id": runtime_id, "adapter": spec.get("adapter") if isinstance(spec, dict) else None,
                     "source": source, "command": _shown_command(command), "notes": lines})
    if args.json:
        _print_json({"runtimes": rows})
        return EXIT_OK
    if not rows:
        print("还没有登记 runtime：config runtime scan --add，或 config runtime add <id> --adapter <适配器>")
    for row in rows:
        print("%-16s %-12s %-8s %s" % (row["id"], row["adapter"], row["source"],
                                       " ".join(row["command"]) if row["command"] else "（找不到命令）"))
        for line in row["notes"]:
            print("  %s" % line)
    return EXIT_OK


def _runtime_scan(args: Any) -> int:
    kc, repo, config = _open(args)
    env, _removed = pd.child_env(config)
    found: List[Dict[str, Any]] = []
    for adapter, spec in ADAPTERS.items():
        path = shutil.which(spec["program"])  # D3 的既有残余：与 doctor 的查找相同
        row: Dict[str, Any] = {"adapter": adapter, "program": spec["program"], "path": path, "version": None,
                               "exit_code": None}
        if path and adapter == "quizs":  # 第 214 轮：quizs 不认 --version，版本取 providers list 的 build_id
            row["exit_code"], row["version"], _problem = _quizs_version([path], env)
        elif path:
            row["exit_code"], row["version"] = _probe_version([path], env)  # 只运行 --version（M1）
        found.append(row)
    added: List[str] = []
    if args.add:
        with kc.config_transaction(repo, "runtime.scan", None, confirm=args.yes) as txn:
            current = txn.config
            runtimes = dict(_mapping(current, "runtimes"))
            for row in found:
                if row["path"] and row["adapter"] not in runtimes:
                    runtimes[row["adapter"]] = {"adapter": row["adapter"]}
                    added.append(row["adapter"])
            if added:
                current["runtimes"] = runtimes
                txn.publish(current)
    if args.json:
        _print_json({"found": found, "added": added})
        return EXIT_OK
    for row in found:
        print("%-10s %s" % (row["program"], "%s（%s）" % (row["path"], row["version"] or "版本未知")
                            if row["path"] else "PATH 上没有"))
    if args.add:
        print("已登记：%s" % ("、".join(added) if added else "没有新的"))
    return EXIT_OK


def _parse_command(text: str) -> List[str]:
    try:
        value = json.loads(text)
    except ValueError:
        value = None
    if not isinstance(value, list) or not value or not all(isinstance(part, str) and part for part in value):
        raise _error('--command 必须是非空的 JSON 字符串数组，例如 ["/usr/local/bin/pi"]', EXIT_USAGE)
    if pd.secret_like_paths(value):
        raise _error("--command 里有疑似凭据：命令里不写凭据，凭据用 config secret set 存", EXIT_USAGE)
    return value


def _write_local(repo: Any, transaction: Any, runtime_id: str, command: Optional[List[str]]) -> bool:
    """写（command 为 None 时删）本机文件里 runtime 的命令（D3、M2）：写之前做同样的三项检查，形状与凭据前后各查一次；
    经写入事务（resource local，历史只存哈希）。transaction 由调用方在持有配置锁时给出：与配置那一步在同一把锁里，
    中间不放锁，别的写入插不进来（闸二第 4 片 S1）。返回是否有变化。"""
    problems = check_local(repo)
    if problems:
        raise _error("；".join(problems))
    txn = transaction("local")
    data = txn.config
    errors = _local_errors(data) if data else []
    if errors:
        raise _error("；".join(errors) + "：先修好本机文件")
    runtimes = dict(data.get("runtimes", {}))
    if command is None:
        if runtime_id not in runtimes:
            return False
        del runtimes[runtime_id]
    else:
        runtimes[runtime_id] = {"command": list(command)}
    data = dict(data, runtimes=runtimes)
    errors = _local_errors(data)
    if errors:
        raise _error("；".join(errors))
    return bool(txn.publish(data))


def _runtime_add(args: Any) -> int:
    kc = _kc()
    repo = kc._repo(args.repo)
    if not _id_ok(args.runtime_id):
        raise _error("runtime ID 不合法（小写字母、数字与连字符）：%s" % _shown(args.runtime_id), EXIT_USAGE)
    if args.adapter not in ADAPTERS:
        raise _error("--adapter 必须是 %s 之一" % "、".join(ADAPTERS), EXIT_USAGE)
    command = _parse_command(args.command) if args.command is not None else None
    with kc.config_transactions(repo, "runtime.add", args.runtime_id, confirm=args.yes,
                                resources=("config", "local") if command is not None else ("config",)) as transaction:
        txn = transaction("config")
        config = txn.config
        runtimes = dict(_mapping(config, "runtimes"))
        current = runtimes.get(args.runtime_id)
        if isinstance(current, dict) and current.get("adapter") != args.adapter and not args.force:
            raise _error("runtime %s 已登记为 %s；改 adapter 要加 --force" % (args.runtime_id, _shown(current.get("adapter"))))
        notes = {key: value for key, value in current.items() if str(key).startswith("_")} \
            if isinstance(current, dict) else {}
        runtimes[args.runtime_id] = dict(notes, adapter=args.adapter)
        config["runtimes"] = runtimes
        changed = txn.publish(config)
        print("%s runtime %s（adapter %s）" % ("已登记" if changed else "没有变化：", args.runtime_id, args.adapter))
        if command is not None:
            _write_local(repo, transaction, args.runtime_id, command)
            print("命令写进了 %s（本机文件，不进提交）" % LOCAL_REL)
    return EXIT_OK


def _runtime_remove(args: Any) -> int:
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transactions(repo, "runtime.remove", args.runtime_id, confirm=args.yes) as transaction:
        txn = transaction("config")
        config = txn.config
        runtimes = dict(_mapping(config, "runtimes"))
        if args.runtime_id not in runtimes or str(args.runtime_id).startswith("_"):
            raise _error("没有登记 runtime %s" % _shown(args.runtime_id))
        users = [profile_id for profile_id, spec in _entries(_mapping(config, "profiles"))
                 if isinstance(spec, dict) and spec.get("runtime") == args.runtime_id]
        if users:
            raise _error("runtime %s 被 profile %s 引用：先改或删这些 profile" % (args.runtime_id, "、".join(users)))
        del runtimes[args.runtime_id]
        if runtimes:
            config["runtimes"] = runtimes
        else:
            config.pop("runtimes", None)
        txn.publish(config)
        print("已删除 runtime %s" % args.runtime_id)
        try:
            exists = _lstat(repo.agent_dir / LOCAL_NAME) is not None
        except OSError as exc:
            raise _error("%s 看不了（%s）：其中 %s 的命令没有删" % (LOCAL_REL, exc.strerror or type(exc).__name__,
                                                                 args.runtime_id))
        if exists:
            commands, errors, _warnings = read_local(repo, config)
            if errors:
                raise _error("；".join(errors) + "：其中 %s 的命令没有删" % args.runtime_id)
            if commands and args.runtime_id in commands and _write_local(repo, transaction, args.runtime_id, None):
                print("也删去了 %s 里的命令" % LOCAL_REL)
    return EXIT_OK


def _runtime_probe(args: Any) -> int:
    _kc_, repo, config = _open(args)
    adapter = _adapter_of(config, args.runtime_id)
    if adapter is None:
        raise _error("没有登记 runtime %s（或它的 adapter 无效）" % _shown(args.runtime_id))
    command, source, lines = runtime_command(repo, config, args.runtime_id)
    for line in lines:
        print(line, file=sys.stderr)
    if command is None:
        raise _error("找不到 runtime %s 的命令" % args.runtime_id)
    env, _removed = pd.child_env(config)
    problem = None
    if adapter == "quizs":  # 第 214 轮：quizs 不认 --version，版本取 providers list 的 build_id，读不出另记问题
        code, version, problem = _quizs_version(command, env)
    else:
        code, version = _probe_version(command, env)
    result: Dict[str, Any] = {"runtime": args.runtime_id, "adapter": adapter, "source": source,
                              "command": _shown_command(command), "version_exit_code": code, "version": version}
    if adapter == "pi":  # pi 另加 --help，报缺少的参数（M3）
        result["help"] = _probe_help(command, env)
    if adapter == "quizs":
        result["version_problem"] = problem
    ok = code == 0 and problem is None and (adapter != "pi" or (result["help"]["exit_code"] == 0
                                                               and not result["help"]["missing_flags"]))
    if args.json:
        _print_json(dict(result, ok=ok))
    else:
        print("%s（%s，来源 %s）：%s" % (args.runtime_id, adapter, source, version or "版本未知"))
        if problem is not None:
            print("  %s" % problem)
        if adapter == "pi":
            missing = result["help"]["missing_flags"]
            print("  缺少的参数：%s" % ("、".join(missing) if missing else "无"))
            print("  思考级别：%s" % "、".join(result["help"]["thinking_levels"]))
    return EXIT_OK if ok else EXIT_FAIL


# --- models ----------------------------------------------------------------

def cmd_models(args: Any) -> int:
    return _run(_models, args)


def _models(args: Any) -> int:
    _kc_, repo, config = _open(args)
    adapter = _adapter_of(config, args.runtime)
    if adapter is None:
        raise _error("没有登记 runtime %s（或它的 adapter 无效）" % _shown(args.runtime))
    if not ADAPTERS[adapter]["list_models"]:
        raise _error("%s 适配器列不出模型（本轮只有 pi 支持 --list-models）" % adapter)
    command, _source, lines = runtime_command(repo, config, args.runtime)
    for line in lines:
        print(line, file=sys.stderr)
    if command is None:
        raise _error("找不到 runtime %s 的命令" % args.runtime)
    pd.ensure_argv_safe(command)
    env, _removed = pd.child_env(config)
    code, out, err = pd.run_capture(list(command) + pd.RESOURCE_FLAGS + ["--list-models"], env=env, timeout=90)
    if code != 0:
        raise _error("%s --list-models 退出码 %s：%s" % (args.runtime, code, pd.redact_secrets((err or out).strip())[:200]))
    allowed = [entry for entry in config.get("allowed_executors") or [] if isinstance(entry, dict)] \
        if isinstance(config.get("allowed_executors"), list) else []
    # CLI 的输出按整行判断疑似凭据，跨列的写法也算：有就整行遮掉；允许列表仍按原值比较（闸二第 4 片 B2）
    rows = [{"provider": "<redacted>" if secret else provider, "model": "<redacted>" if secret else model,
             "allowed": any(entry.get("provider") == provider and entry.get("model") == model for entry in allowed)
             if allowed else None} for provider, model, secret in pd.list_models_lines(out)]
    if args.json:
        _print_json({"runtime": args.runtime, "models": rows, "allowed_executors_set": bool(allowed)})
        return EXIT_OK
    if not rows:
        print("没有可用的模型（%s）" % (pd.list_models_empty_reason(out) or "输出里没有表格"))
    for row in rows:
        mark = "不限制" if row["allowed"] is None else ("在允许列表" if row["allowed"] else "不在允许列表")
        print("%-20s %-36s %s" % (row["provider"], row["model"], mark))
    return EXIT_OK


# --- profile ---------------------------------------------------------------

def cmd_profile(args: Any) -> int:
    return _run({"show": _profile_show, "add": _profile_add, "edit": _profile_edit,
                 "remove": _profile_remove}[args.profile_action], args)


def _split_model(text: str) -> Tuple[str, str]:
    provider, _slash, model = str(text).partition("/")
    if not provider or not model:
        raise _error("--model 写成 <provider>/<模型 ID>：%s" % _shown(text), EXIT_USAGE)
    return provider, model


def _profile_show(args: Any) -> int:
    _kc_, _repo_, config = _open(args)
    items = [(profile_id, spec) for profile_id, spec in _entries(_mapping(config, "profiles"))
             if args.profile_id is None or profile_id == args.profile_id]
    if args.profile_id is not None and not items:
        raise _error("没有 profile %s" % _shown(args.profile_id))
    rows = []
    for profile_id, spec in items:
        spec = spec if isinstance(spec, dict) else {}
        model = spec.get("model") if isinstance(spec.get("model"), dict) else {}
        options = spec.get("options") if isinstance(spec.get("options"), dict) else {}
        rows.append({"id": profile_id, "runtime": spec.get("runtime"), "adapter": _adapter_of(config, spec.get("runtime")),
                     "provider": model.get("provider"), "model": model.get("id"), "options": options,
                     "credential_env": spec.get("credential_env", [])})
    if args.json:
        _print_json({"profiles": rows})
        return EXIT_OK
    if not rows:
        print("还没有 profile：config profile add <id> --runtime <r> --model <provider/模型>")
    for row in rows:
        thinking = row["options"].get("thinking", pd.DEFAULT_THINKING if row["adapter"] == "pi" else None)
        print("%-16s runtime %s（%s）  %s/%s%s  凭据变量 %s" % (
            row["id"], row["runtime"], row["adapter"] or "未登记", row["provider"], row["model"],
            " · thinking %s" % thinking if thinking else "", "、".join(row["credential_env"]) or "无"))
    return EXIT_OK


def _profile_add(args: Any) -> int:
    kc = _kc()
    repo = kc._repo(args.repo)
    if not _id_ok(args.profile_id):
        raise _error("profile ID 不合法（小写字母、数字与连字符）：%s" % _shown(args.profile_id), EXIT_USAGE)
    provider, model = _split_model(args.model)
    with kc.config_transaction(repo, "profile.add", args.profile_id, confirm=args.yes) as txn:
        config = txn.config
        profiles = dict(_mapping(config, "profiles"))
        if args.profile_id in profiles:
            raise _error("profile %s 已存在：改用 config profile edit" % args.profile_id)
        spec: Dict[str, Any] = {"runtime": args.runtime, "model": {"provider": provider, "id": model}}
        if args.thinking is not None:
            spec["options"] = {"thinking": args.thinking}
        if args.credential_env:
            spec["credential_env"] = list(args.credential_env)
        profiles[args.profile_id] = spec
        config["profiles"] = profiles
        txn.publish(config)  # 整份校验（D1）；不运行任何 CLI（M9）
    print("已添加 profile %s" % args.profile_id)
    return EXIT_OK


def _profile_edit(args: Any) -> int:
    if args.model is None and args.thinking is None and args.credential_env is None and args.runtime is None:
        raise _error("profile edit 至少给一项：--model、--thinking、--credential-env 或 --runtime", EXIT_USAGE)
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transaction(repo, "profile.edit", args.profile_id, confirm=args.yes) as txn:
        config = txn.config
        profiles = dict(_mapping(config, "profiles"))
        spec = profiles.get(args.profile_id)
        if not isinstance(spec, dict) or str(args.profile_id).startswith("_"):
            raise _error("没有 profile %s" % _shown(args.profile_id))
        spec = json.loads(json.dumps(spec))
        if args.runtime is not None:
            spec["runtime"] = args.runtime
        if args.model is not None:
            provider, model = _split_model(args.model)
            spec["model"] = {"provider": provider, "id": model}
        if args.thinking is not None:
            options = spec.get("options") if isinstance(spec.get("options"), dict) else {}
            spec["options"] = dict(options, thinking=args.thinking)
        if args.credential_env is not None:
            spec["credential_env"] = list(args.credential_env)
        profiles[args.profile_id] = spec
        config["profiles"] = profiles
        changed = txn.publish(config)  # 非法的修改整份校验不过，不写（M4）；改变生效绑定时按 D8 要确认
    print("%s profile %s" % ("已修改" if changed else "没有变化：", args.profile_id))
    return EXIT_OK


def _profile_users(config: Dict[str, Any], profile_id: str) -> List[str]:
    users = ["roles.%s" % role for role, binding in _entries(_mapping(config, "roles"))
             if isinstance(binding, dict) and binding.get("profile") == profile_id]
    users += ["hub_roles.%s.%s" % (post, field) for post, binding in _entries(_mapping(config, "hub_roles"))
              for field in HUB_BINDING_KEYS if isinstance(binding, dict) and binding.get(field) == profile_id]
    for name, spec in _entries(_mapping(config, "presets")):
        roles = spec.get("roles") if isinstance(spec, dict) and isinstance(spec.get("roles"), dict) else {}
        users += ["presets.%s.roles.%s" % (name, role) for role, binding in _entries(roles)
                  if isinstance(binding, dict) and binding.get("profile") == profile_id]
    return users


def _profile_remove(args: Any) -> int:
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transaction(repo, "profile.remove", args.profile_id, confirm=args.yes) as txn:
        config = txn.config
        profiles = dict(_mapping(config, "profiles"))
        if args.profile_id not in profiles or str(args.profile_id).startswith("_"):
            raise _error("没有 profile %s" % _shown(args.profile_id))
        users = _profile_users(config, args.profile_id)
        if users:
            raise _error("profile %s 被 %s 引用：先改这些绑定或方案" % (args.profile_id, "、".join(users)))
        del profiles[args.profile_id]
        if profiles:
            config["profiles"] = profiles
        else:
            config.pop("profiles", None)
        txn.publish(config)
    print("已删除 profile %s" % args.profile_id)
    return EXIT_OK


# --- role ------------------------------------------------------------------

def cmd_role(args: Any) -> int:
    return _run({"show": _role_show, "set": _role_set}[args.role_action], args)


def _role_rows(config: Dict[str, Any]) -> List[Dict[str, Any]]:
    explicit = _mapping(config, "roles")
    active = config.get("active_preset") if isinstance(config.get("active_preset"), str) else None
    presets = _mapping(config, "presets")
    preset_roles = presets.get(active, {}).get("roles", {}) if active and isinstance(presets.get(active), dict) else {}
    preset_roles = preset_roles if isinstance(preset_roles, dict) else {}
    rows = []
    for role in ROLES:
        binding = effective_binding(config, role)
        row: Dict[str, Any] = {"role": role, "explicit": role in explicit, "binding": binding,
                               "differs_from_preset": role in preset_roles and preset_roles.get(role) != explicit.get(role)}
        if binding is not None and binding.get("mode") == "headless":
            _mode, profile_id, runtime, adapter, provider, model, thinking = binding_tuple(config, role)
            row.update(profile=profile_id, runtime=runtime, adapter=adapter, provider=provider, model=model,
                       thinking=thinking, connected=adapter is not None and role in ADAPTERS[adapter]["headless_roles"])
        rows.append(row)
    return rows


def _role_text(row: Dict[str, Any]) -> str:
    binding = row["binding"]
    if binding is None:
        return "由合同决定（没有写 roles.%s）" % row["role"]
    mode = binding.get("mode")
    if mode == "headless":
        return "headless · profile %s（runtime %s，%s）%s/%s · thinking %s%s" % (
            row.get("profile"), row.get("runtime"), row.get("adapter") or "未登记", row.get("provider"),
            row.get("model"), row.get("thinking"), "" if row.get("connected") else " · 本轮未接通")
    if mode == "interactive_host":
        return "interactive_host%s（交互宿主的模型不由 Themis 切换）" % (" · %s" % binding["host"] if binding.get("host") else "")
    return str(mode)


def _role_show(args: Any) -> int:
    _kc_, _repo_, config = _open(args)
    rows = _role_rows(config)
    active = config.get("active_preset") if isinstance(config.get("active_preset"), str) else None
    if args.json:
        _print_json({"active_preset": active, "roles": rows})
        return EXIT_OK
    print("当前方案：%s" % (active or "无"))
    for row in rows:
        print("%-16s %s%s" % (row["role"], _role_text(row), "  ← 与方案 %s 不一致" % active if row["differs_from_preset"] else ""))
    return EXIT_OK


def _binding_warnings(config: Dict[str, Any], role: str) -> List[str]:
    """role set 之后的提示（不阻止写入）：适配器本轮没有接通这个角色；执行模型不在 allowed_executors 里。"""
    binding = effective_binding(config, role)
    if binding is None or binding.get("mode") != "headless":
        return []
    _mode, profile_id, _runtime, adapter, provider, model, thinking = binding_tuple(config, role)
    warnings = []
    if adapter is None or role not in ADAPTERS[adapter]["headless_roles"]:
        warnings.append("%s 绑定到 %s：这个适配器本轮没有接通 %s，按角色写的合同不会派遣" % (role, adapter or "未登记的 runtime", role))
    problem = pd.allowed_executor_check(config, provider, model, thinking) if role in ("execution", "contract") else None
    if problem is not None and problem[0] == "missing":  # 与内核同一个判定（闸二总复核 S3）
        warnings.append("profile %s 的 %s/%s 不在 allowed_executors 里，prepare 会拒绝" % (profile_id, provider, model))
    elif problem is not None:
        warnings.append("allowed_executors 把 %s/%s 的思考级别固定为 %s，profile %s 是 %s，prepare 会拒绝"
                        % (provider, model, problem[1], profile_id, thinking))
    return warnings


def _role_set(args: Any) -> int:
    if args.role not in ROLES:
        raise _error("角色只能是 %s 之一" % "、".join(ROLES), EXIT_USAGE)
    if args.target in MODE_WORDS:
        binding: Dict[str, Any] = {"mode": args.target}
        if args.host is not None:
            if args.target != "interactive_host":
                raise _error("--host 只用于 interactive_host", EXIT_USAGE)
            binding["host"] = args.host
        if args.cadence_seconds is not None:
            raise _error("--cadence-seconds 只用于 scheduler_agent 的 headless 绑定", EXIT_USAGE)
    else:
        if args.host is not None:
            raise _error("--host 只用于 interactive_host", EXIT_USAGE)
        binding = {"mode": "headless", "profile": args.target}
        if args.cadence_seconds is not None:
            if args.role != "scheduler_agent":
                raise _error("--cadence-seconds 只用于 scheduler_agent", EXIT_USAGE)
            binding["cadence_seconds"] = args.cadence_seconds
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transaction(repo, "role.set", args.role, confirm=args.yes) as txn:
        config = txn.config
        roles = dict(_mapping(config, "roles"))
        roles[args.role] = binding
        config["roles"] = roles
        changed = txn.publish(config)  # 模式与角色是否相配、profile 是否登记都在整份校验里（D1）
    print("%s roles.%s = %s" % ("已设置" if changed else "没有变化：", args.role, json.dumps(binding, ensure_ascii=False)))
    for warning in _binding_warnings(config, args.role):
        print("WARN  %s" % warning)
    return EXIT_OK


# --- hub（七端的岗位绑定，r3 第 154 轮）-----------------------------------------

def cmd_hub(args: Any) -> int:
    return _run({"show": _hub_show, "set": _hub_set, "unset": _hub_unset, "status": _hub_status,
                 "letters": _hub_letter_list, "metrics": _hub_metrics, "turns": _hub_turns,
                 "reports": _hub_reports}[args.hub_action], args)


def _hub_rows(config: Dict[str, Any], agent_dir: Path) -> List[Dict[str, Any]]:
    rows = []
    for post in HUB_POSTS:
        binding = hub_binding(config, post)
        row: Dict[str, Any] = {"post": post, "source": "default" if binding is None else "config",
                               "allowed_adapters": list(HUB_POST_ADAPTERS[post])}
        row.update(dict(HUB_DEFAULTS[post], profile=None, runtime=None) if binding is None else binding)
        row["turn"] = _hub_turn(post, row["adapter"])
        row["last_turn"] = _hub_last_turn(agent_dir, post)
        rows.append(row)
    return rows


def _hub_turn(post: str, adapter: Any) -> Optional[Dict[str, Any]]:
    """这个岗位一回合拿到的（模型配置 §6 第二条，r3 第 168 轮）：时限、工具面，绑在 quizs 上时还有每回合的预算。执行端是 None。"""
    if post not in HUB_TURN_LIMITS:
        return None
    timeout, tools = HUB_TURN_LIMITS[post]
    budgets = None
    if adapter == "quizs":
        budgets = dict(QUIZS_VIEW_BUDGETS if post in QUIZS_VIEW_POSTS else QUIZS_TURN_BUDGETS)
        if post in QUIZS_WORKTREE_POSTS:  # r3 第 200 轮：门禁端在 quizs 上走工作区模式
            budgets = dict(QUIZS_WORKTREE_BUDGETS)
        tools = tuple(tools) + QUIZS_DRAFT_TOOLS.get(post, ())  # 第 241 轮：合同端在 quizs 上另有 edit、write
    return {"timeout_seconds": timeout, "tools": list(tools), "budgets": budgets}


def _hub_last_turn(agent_dir: Path, post: str) -> Optional[Dict[str, Any]]:
    """这个岗位最近一个跑完的回合实际拿到了什么（r3 第 168 轮）：信箱的回合目录名以开始时刻开头，倒着找第一个有 result.json 的。
    档位三值照 Quizs 的写法：要求、映射（只有 quizs 回报）、生效（pi 与 claude 回报的；quizs 要提供方回报了才有）。
    第 168 轮之前的记录没有 adapter 与 effort_mapped，两项是 None。没有信箱、没跑完过、读不出时整项是 None；执行端不看"""
    if post not in HUB_POST_AGENTS:
        return None
    where = agent_dir / "mailbox" / "turns" / HUB_POST_AGENTS[post][0]
    try:
        if not _plain_dir(where):
            return None
        done = next((turn / "result.json" for turn in sorted(where.iterdir(), reverse=True)
                     if _lstat(turn / "result.json") is not None), None)
        record = None if done is None else json.loads(done.read_bytes().decode("utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(record, dict):
        return None
    adapter = record.get("adapter")
    return {"at": record.get("finished_at"), "adapter": "claude-code" if adapter == "claude" else adapter,
            "models": record.get("models"), "profile": record.get("binding_profile"),
            "thinking": {"requested": record.get("effort_requested"), "mapped": record.get("effort_mapped"),
                         "effective": record.get("effort_effective")},
            "fallback": record.get("quizs_fallback")}


def _hub_text(row: Dict[str, Any]) -> str:
    def one(spec: Dict[str, Any]) -> str:
        model = "%s/%s" % (spec.get("provider"), spec.get("model")) if spec.get("provider") else str(spec.get("model"))
        named = "profile %s，" % spec["profile"] if spec.get("profile") else ""
        return "%s%s %s · thinking %s" % (named, spec.get("adapter") or "未登记", model, spec.get("thinking"))
    text = one(row) + ("；替补 " + one(row["fallback"]) if row.get("fallback") else "")
    return text + ("" if row["source"] == "config" else "（内核缺省）")


def _hub_show(args: Any) -> int:
    _kc_, repo, config = _open(args)
    rows = _hub_rows(config, repo.agent_dir)
    if args.json:
        _print_json({"posts": rows})
        return EXIT_OK
    for row in rows:
        print("%-12s %s" % (row["post"], _hub_text(row)))
    return EXIT_OK


def _hub_post(args: Any) -> str:
    if args.post not in HUB_POSTS:
        raise _error("岗位只能是 %s 之一" % "、".join(HUB_POSTS), EXIT_USAGE)
    return args.post


def _hub_warnings(config: Dict[str, Any], post: str) -> List[str]:
    """合同端与审核端用同一个模型时给一条警告，不拦（模型配置第 8 节第 2 条）；只在改的是这两个岗位之一时说。"""
    if post not in ("contract", "audit"):
        return []
    contract, audit = hub_side(config, "contract"), hub_side(config, "audit")
    if (contract["provider"], contract["model"]) != (audit["provider"], audit["model"]):
        return []
    return ["合同端与审核端用的是同一个模型（%s/%s）：审核少一层独立性；照样生效" % (contract["provider"], contract["model"])]


def _hub_set(args: Any) -> int:
    post = _hub_post(args)
    binding: Dict[str, Any] = {"profile": args.profile}
    if args.fallback is not None:
        binding["fallback"] = args.fallback
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transaction(repo, "hub.set", post, confirm=args.yes) as txn:
        config = txn.config
        hub_roles = dict(_mapping(config, "hub_roles"))
        hub_roles[post] = binding
        config["hub_roles"] = hub_roles
        changed = txn.publish(config)  # profile 是否登记、适配器许不许、替补合不合规都在整份校验里
    print("%s hub_roles.%s = %s" % ("已设置" if changed else "没有变化：", post, json.dumps(binding, ensure_ascii=False)))
    for warning in _hub_warnings(config, post):
        print("WARN  %s" % warning)
    return EXIT_OK


def _hub_unset(args: Any) -> int:
    post = _hub_post(args)
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transaction(repo, "hub.unset", post, confirm=args.yes) as txn:
        config = txn.config
        hub_roles = dict(_mapping(config, "hub_roles"))
        hub_roles.pop(post, None)
        if hub_roles:
            config["hub_roles"] = hub_roles
        else:
            config.pop("hub_roles", None)
        changed = txn.publish(config)
    print("%s：hub_roles.%s 回到内核缺省" % ("已取消" if changed else "没有变化", post))
    for warning in _hub_warnings(config, post):
        print("WARN  %s" % warning)
    return EXIT_OK


# --- hub status（hub 的主任务与未读，r3 第 218 轮）---------------------------------

#: 与 kit_hub 的 STAGES（阶段 → 工人）相同；HUB_RECIPIENTS 是 kit_hub 的 ROSTER 依次加上 OWNER（tests/test_kit_hub.py 有一条核对）。
#: config hub status 要在没装 kit_hub.py 的仓库里也能用，所以这里另放一份
HUB_STAGES = (("1-plan", "planner-opus"), ("2-contract", "contract-glm"), ("3-gate-pre", "gate-sonnet"), ("3j-jev", "jev-judge"),
              ("4-audit-pre", "audit-sonnet"), ("5-exec", "exec-step"), ("6-gate-post", "gate-sonnet"), ("6j-jev", "jev-judge"),
              ("7-audit-post", "audit-sonnet"))
HUB_RECIPIENTS = ("womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主")
HUB_STATUS_SCHEMA = "hub-status.v1"
#: 主任务的键：T 加 3 到 6 位 ASCII 数字、整串匹配，与 TS 的正则相同（kit_hub 的 MAIN_TASK_RE 还认别的 Unicode 数字、放过末尾的换行）
HUB_TASK_RE = re.compile("T[0-9]{3,6}")
#: 只给内核写的这几个短字段：阶段的 note、fields、owner_text 与主任务的 contract、notes、workspaces 等里有自由文本与路径
HUB_TASK_FIELDS = ("task", "slug", "title", "status", "created_at")
HUB_STAGE_FIELDS = ("status", "last_letter", "assigned_at", "delivered_at", "paused_at")


def _hub_status(args: Any) -> int:
    """hub 的主任务、各阶段与各收件人的未读：只读信箱的 state.json 与各 new/ 目录，不读配置、不拿锁。"""
    mailbox = _kc()._repo(args.repo).agent_dir / "mailbox"
    tasks, unread = _hub_tasks(mailbox), _hub_unread(mailbox)
    if args.json:
        _print_json({"schema_version": HUB_STATUS_SCHEMA, "tasks": tasks, "unread": unread})
        return EXIT_OK
    for task in tasks:
        print(_hub_task_line(task))
    print("未读：" + ("、".join("%s %d" % (name, count) for name, count in unread.items() if count) or "无"))
    return EXIT_OK


def _hub_tasks(mailbox: Path) -> List[Dict[str, Any]]:
    """state.json 里键合 HUB_TASK_RE 的主任务，按 T 后面的数排（一样大时按键名）。信箱、ledger 不是普通目录，state.json 不在或是
    链接时没有主任务；在却读不出、不是 JSON 对象、tasks 不是对象时报错，不当成没有（那样会把 hub 的毛病藏起来）。"""
    path = mailbox / "ledger" / "state.json"
    try:
        if not (_plain_dir(mailbox) and _plain_dir(path.parent)) or _lstat(path) is None or pd.is_link_or_junction(path):
            return []
        data = json.loads(path.read_bytes().decode("utf-8"))
    except OSError as exc:
        raise _error("读不出 hub 的状态文件：%s" % _unreadable(path, exc))
    except (ValueError, RecursionError):
        data = None
    if not isinstance(data, dict):
        raise _error("hub 的状态文件不是合法的 JSON 对象：%s" % path)
    tasks = data.get("tasks", {})
    if not isinstance(tasks, dict):
        raise _error("hub 的状态文件里的 tasks 不是对象：%s" % path)
    keys = sorted((key for key in tasks if HUB_TASK_RE.fullmatch(key)), key=lambda key: (int(key[1:]), key))
    return [_hub_task_row(_object(tasks[key])) for key in keys]


def _object(value: Any) -> Dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _str_or_none(value: Any) -> Optional[str]:
    return value if isinstance(value, str) else None


def _hub_task_row(task: Dict[str, Any]) -> Dict[str, Any]:
    """一个主任务：HUB_TASK_FIELDS 与九个阶段（照 HUB_STAGES 的次序）。不是字符串的值、缺的阶段与字段都给 None。"""
    stages = _object(task.get("stages"))
    row: Dict[str, Any] = {field: _str_or_none(task.get(field)) for field in HUB_TASK_FIELDS}
    row["stages"] = [{"stage": stage, "worker": worker,
                      **{field: _str_or_none(_object(stages.get(stage)).get(field)) for field in HUB_STAGE_FIELDS}}
                     for stage, worker in HUB_STAGES]
    return row


def _hub_task_line(task: Dict[str, Any]) -> str:
    """文字输出的一行：“T071 <slug>（<status>）”接九个阶段的“阶段名 状态”，都用“ · ”隔开，None 写成 -。"""
    def shown(value: Optional[str]) -> str:
        return "-" if value is None else value
    head = "%s %s（%s）" % (shown(task["task"]), shown(task["slug"]), shown(task["status"]))
    return " · ".join([head] + ["%s %s" % (stage["stage"], shown(stage["status"])) for stage in task["stages"]])


def _hub_unread(mailbox: Path) -> Dict[str, int]:
    """各收件人 new/ 里的信，次序照 HUB_RECIPIENTS。只数 new/：收信（take）把信移到 cur/，留在 new/ 的才是未读。"""
    return {name: _hub_letters(mailbox, name) for name in HUB_RECIPIENTS}


def _hub_letters(mailbox: Path, name: str) -> int:
    """名字以 .md 结尾、不以点开头的普通文件（lstat 看）。信箱到 new/ 的每一级都要是普通目录（不是链接或 junction），不是的、
    看不了的记 0。"""
    inbox = mailbox / "inbox"
    box = inbox / name / "new"
    try:
        if not all(_plain_dir(folder) for folder in (mailbox, inbox, inbox / name, box)):
            return 0
        return sum(1 for entry in box.iterdir() if entry.name.endswith(".md") and not entry.name.startswith(".")
                   and _regular_file(entry))
    except OSError:
        return 0


def _regular_file(path: Path) -> bool:
    status = _lstat(path)
    return status is not None and stat.S_ISREG(status.st_mode)


# --- hub letters（一个主任务的信件往来，r3 第 222 轮；一个收件人的信，第 227 轮）--------------

HUB_LETTERS_SCHEMA = "hub-letters.v1"
#: 给了 --to 时的输出（r3 第 227 轮，站主收件箱）。只给 --task 的照旧是 HUB_LETTERS_SCHEMA、一个键不加：本机服务对 /hub/letters
#: 逐字段放行
HUB_INBOX_SCHEMA = "hub-inbox.v1"
#: --last 最多要的封数；值要整串是 ASCII 十进制数字（int() 还认首尾空白、正负号、下划线与别的 Unicode 数字，这里都不算）
HUB_LAST_MAX = 1000
HUB_LAST_RE = re.compile("[0-9]+")
#: 正文最多交出的码点数（Python 的 str 下标）；TS 那份在 roles-binding.ts，roles-commands 契约比对
BODY_LIMIT = 16000
#: 收信（take）把信从 new/ 移到 cur/：new/ 里的是未读
HUB_LETTER_BOXES = ("new", "cur")
#: 交出的键与它在头部的键（kit_hub.render_letter 写的六行；头部的 msg-id 不交，msg_id 用文件名）
HUB_LETTER_HEAD = (("from", "from"), ("to", "to"), ("task_id", "task-id"), ("in_reply_to", "in-reply-to"), ("type", "type"))
#: msg-id 以投递时刻开头（kit_hub.utc_compact：%Y%m%dT%H%M%S%fZ）
HUB_LETTER_AT_RE = re.compile("([0-9]{8})T([0-9]{6})")


def _hub_letter_list(args: Any) -> int:
    """信件往来：--task 给一个主任务的（r3 第 222 轮），--to 给一个收件人的（第 227 轮），两个都给取交集。只读各收件人的 new/ 与
    cur/，不读配置、不拿锁、不移动信。"""
    task, to, last = _hub_letters_args(args)
    mailbox = _kc()._repo(args.repo).agent_dir / "mailbox"
    if to is not None:
        return _hub_inbox(args, mailbox, to, task, last)
    letters = _hub_task_letters(mailbox, HUB_RECIPIENTS, task)
    if args.json:
        _print_json({"schema_version": HUB_LETTERS_SCHEMA, "task": task, "letters": letters})
        return EXIT_OK
    for letter in letters:
        print(_hub_letter_line(letter))
    if not letters:
        print("没有 %s 的信" % task)
    return EXIT_OK


def _hub_inbox(args: Any, mailbox: Path, to: str, task: Optional[str], last: Optional[int]) -> int:
    """--to（r3 第 227 轮，站主收件箱）：这个收件人 new/ 与 cur/ 里解析得出的信（给了 --task 再照同一条规则筛）是匹配的信，total 与
    unread 数的是它们；--unread 再只留未读，--last 再只留最后 N 封（最新的 N 封，仍按时间先后交出）。"""
    matched = _hub_task_letters(mailbox, (to,), task)
    unread = sum(1 for letter in matched if letter["unread"])
    letters = [letter for letter in matched if letter["unread"] or not args.unread]
    if last is not None:
        letters = letters[-last:]
    if args.json:
        _print_json({"schema_version": HUB_INBOX_SCHEMA, "to": to, "task": task, "unread_only": args.unread, "last": last,
                     "total": len(matched), "unread": unread, "letters": letters})
        return EXIT_OK
    for letter in letters:
        print(_hub_letter_line(letter))
    print("%s：共 %d 封，未读 %d 封" % (to, len(matched), unread))
    return EXIT_OK


def _hub_letters_args(args: Any) -> Tuple[Optional[str], Optional[str], Optional[int]]:
    """（任务号, 收件人, 封数）：先核组合（--task、--to 至少给一个；--unread、--last 要和 --to 一起用），再依次核任务号、收件人、
    封数，都在找仓库之前。"""
    if args.task is None and args.to is None:
        raise _error("要给 --task 或 --to（两个都给就取交集）", EXIT_USAGE)
    if args.to is None and (args.unread or args.last is not None):
        raise _error("--unread、--last 只能和 --to 一起用", EXIT_USAGE)
    task = None if args.task is None else _hub_task_arg(args.task)
    to = None if args.to is None else _hub_to_arg(args.to)
    return task, to, None if args.last is None else _hub_last_arg(args.last)


def _hub_task_arg(value: str) -> str:
    """--task 照 hub status 挑主任务的键：T 加 3 到 6 位 ASCII 数字、整串匹配（末尾带换行也不过）。"""
    if not HUB_TASK_RE.fullmatch(value):
        raise _error("任务号要是 T 加 3 到 6 位数字：%s" % value, EXIT_USAGE)
    return value


def _hub_to_arg(value: str) -> str:
    """--to 逐字是 HUB_RECIPIENTS 里的一个（hub status 数未读用的同一份名单）。"""
    if value not in HUB_RECIPIENTS:
        raise _error("收件人只能是 %s 之一：%s" % ("、".join(HUB_RECIPIENTS), value), EXIT_USAGE)
    return value


def _hub_last_arg(value: str) -> int:
    """--last：整串是 ASCII 十进制数字（前导 0 照算），值在 1 到 HUB_LAST_MAX 之间。去掉前导 0 还比 HUB_LAST_MAX 位数多的不交给
    int()：Python 3.11 起超过 4300 位的数字串 int() 报 ValueError，这样的值照样是用法错误。"""
    digits = value.lstrip("0")
    count = int(digits or "0") if HUB_LAST_RE.fullmatch(value) and len(digits) <= len(str(HUB_LAST_MAX)) else 0
    if not 1 <= count <= HUB_LAST_MAX:
        raise _error("--last 要是 1 到 %d 的整数（只写 ASCII 数字）：%s" % (HUB_LAST_MAX, value), EXIT_USAGE)
    return count


def _hub_task_letters(mailbox: Path, names: Tuple[str, ...], task: Optional[str]) -> List[Dict[str, Any]]:
    """names 里各收件人解析得出的信，次序照 _hub_letter_files。给了 task 时只留头部的 task-id 是这个主任务（T072）或以它加 - 开头
    （T072-5-exec）的，T0721、T07 不算；task 是 None（只给了 --to）时不筛。"""
    found = []
    for path, unread in _hub_letter_files(mailbox, names):
        letter = _hub_letter(path, unread)
        if letter is None:
            continue
        if task is None or _hub_of_task(letter["task_id"], task):
            found.append(letter)
    return found


def _hub_of_task(task_id: Optional[str], task: str) -> bool:
    """头部的 task-id 是这个主任务（T072）或以它加 - 开头（T072-5-exec）：T0721、T07 不算（config hub letters 的 --task、config hub reply
    的 --reply-to 共用）。"""
    return task_id is not None and (task_id == task or task_id.startswith(task + "-"))


def _hub_letter_files(mailbox: Path, names: Tuple[str, ...]) -> List[Tuple[Path, bool]]:
    """（信, 未读）：names 里各收件人 new/ 与 cur/ 里的信，按（文件名，收件人在 names 里的次序，new 在 cur 前）排。文件名是
    msg-id 加 .md，msg-id 以投递时刻开头，所以是时间先后。"""
    found = []
    for rank, name in enumerate(names):
        for order, box in enumerate(HUB_LETTER_BOXES):
            found.extend((entry.name, rank, order, entry) for entry in _hub_box_files(mailbox, name, box))
    found.sort(key=lambda item: (item[0], item[1], item[2]))
    return [(entry, order == 0) for _name, _rank, order, entry in found]


def _hub_box_files(mailbox: Path, name: str, box: str) -> List[Path]:
    """一个收件人的 new/ 或 cur/ 里的信，规矩同 _hub_letters：信箱、inbox、收件人目录与这一级都要是普通目录（不是链接或
    junction），信是名字以小写 .md 结尾、不以点开头的普通文件（lstat 看）。不满足的、看不了的当作没有。"""
    inbox = mailbox / "inbox"
    folder = inbox / name / box
    try:
        if not all(_plain_dir(level) for level in (mailbox, inbox, folder.parent, folder)):
            return []
        return [entry for entry in folder.iterdir()
                if not entry.name.startswith(".") and entry.name.endswith(".md") and _regular_file(entry)]
    except OSError:
        return []


def _hub_letter(path: Path, unread: bool) -> Optional[Dict[str, Any]]:
    """一封信交出的十个键。字节按 UTF-8 严格解码、CRLF 换成 LF；读不出、解码失败、第一行去掉首尾空白不是 ---、后面没有另一行
    --- 的交回 None（跳过）。头部照 kit_hub.parse_letter：两条 --- 之间含冒号的行在第一个冒号处切开，键和值各去首尾空白，
    缺的键给 None。正文是第二条 --- 之后的各行，去掉末尾只有空白的行，按码点截到 BODY_LIMIT。"""
    try:
        raw = path.read_bytes().decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    lines = raw.replace(chr(13) + chr(10), chr(10)).split(chr(10))
    end = next((index for index in range(1, len(lines)) if lines[index].strip() == "---"), None)
    if lines[0].strip() != "---" or end is None:
        return None
    meta: Dict[str, str] = {}
    for line in lines[1:end]:
        if ":" in line:
            key, value = line.split(":", 1)
            meta[key.strip()] = value.strip()
    body = lines[end + 1:]
    while body and not body[-1].strip():
        body.pop()
    text = chr(10).join(body)
    msg_id = path.name[:-3]
    return {"msg_id": msg_id, "at": _hub_letter_at(msg_id), **{field: meta.get(key) for field, key in HUB_LETTER_HEAD},
            "unread": unread, "body": text[:BODY_LIMIT], "body_truncated": len(text) > BODY_LIMIT}


def _hub_letter_at(msg_id: str) -> Optional[str]:
    """msg-id 开头的投递时刻写成 YYYY-MM-DDTHH:MM:SSZ（不核日历）；开头不是 8 位数字、T、6 位数字的给 None。"""
    match = HUB_LETTER_AT_RE.match(msg_id)
    if match is None:
        return None
    day, clock = match.groups()
    return "%s-%s-%sT%s:%s:%sZ" % (day[:4], day[4:6], day[6:], clock[:2], clock[2:4], clock[4:])


def _hub_letter_line(letter: Dict[str, Any]) -> str:
    """文字输出的一行：“<at，没有就 msg_id> <from> → <to> <type> <task_id>”，None 写成 -，未读的末尾加“（未读）”。"""
    def shown(value: Optional[str]) -> str:
        return "-" if value is None else value
    line = "%s %s → %s %s %s" % (letter["at"] or letter["msg_id"], shown(letter["from"]), shown(letter["to"]), shown(letter["type"]),
                                 shown(letter["task_id"]))
    return line + ("（未读）" if letter["unread"] else "")


# --- hub metrics（各工人、各主任务的回合用量，r3 第 228 轮）-------------------------

def _hub_metrics(args: Any) -> int:
    """hub 各工人、各主任务的回合数、用时、花费与 token，以及执行端的 attempt（界面的“用量按工人”）。统计用 kit_hub 的
    turn_metrics、exec_metrics，--json 交 kit_hub.hub_metrics 的汇总，文字照 kit_hub.print_metrics 的表（与 kit_hub.py metrics
    逐字相同），不另写一份。只读回合记录与账本，不读配置、不拿锁。"""
    repo = _kc()._repo(args.repo)
    kh = _kit_hub()
    hub = kh.Hub(repo.root)
    rows, executions = kh.turn_metrics(hub), kh.exec_metrics(hub)
    if args.json:
        _print_json(kh.hub_metrics(rows, executions))
    else:
        kh.print_metrics(rows, executions)
    return EXIT_OK


def _kit_hub(command: str = "config hub metrics") -> Any:
    """scripts/kit_hub.py（惰性导入：别的 config 命令不加载它）。kit 装进别的仓库时不带它（kit_install 发放的文件里没有）。"""
    try:
        import kit_hub  # noqa: PLC0415
    except ModuleNotFoundError:
        raise _error("%s 要用 hub 的内核（scripts/kit_hub.py），这个 kit 里没有" % command)
    return kit_hub


# --- hub reply（站主回一封站主收件箱里的信，r3 第 231 轮）------------------------------------

HUB_REPLY_ACTION = "hub.reply"
#: 预览给的令牌：v1;letter=…;replies=…;task=…，每项是 64 位十六进制的 sha256 或 absent（同 kit_config 令牌的写法）。letter 是被回的信的
#: 字节，replies 是站主回它的信（msg-id 按账本的次序、各占一行），task 是主任务的状态（_hub_reply_task）
HUB_REPLY_STATE_RE = re.compile("v1;letter=(?:[0-9a-f]{64}|absent);replies=(?:[0-9a-f]{64}|absent);task=(?:[0-9a-f]{64}|absent)")
#: 令牌的三项在过期提示里怎么说（次序同令牌）
HUB_REPLY_FACTS = (("letter", "被回的信 %(msg)s"), ("replies", "站主对 %(msg)s 的回信"), ("task", "主任务 %(task)s 的状态"))


def cmd_hub_reply(args: Any) -> int:
    """config hub reply（r3 第 231 轮，界面“回信”的内核一半）：站主回一封站主收件箱里的信。校验与落信是 kit_hub 的 owner_letter、
    owner_send（kit_hub.py send --type 回复 用的同一份），这里多的是：正文从 --body-b64 解码；--reply-to 要是站主收件箱里 task-id 属于
    --task 的一封；--dry-run --json 核对完交预览与令牌；--expect-state 在信箱的状态锁里先重算令牌；落信之后记审计。用法错误依次是预览与
    令牌的组合、任务号、正文、owner_letter 的那几条，都在找仓库之前；被回的信在锁里核（带令牌时先比令牌）。"""
    return _run(_hub_reply, args)


def _hub_reply(args: Any) -> int:
    _hub_reply_mode(args)
    task = _hub_task_arg(args.task)
    text = _hub_reply_text(args.body_b64)
    kh = _kit_hub("config hub reply")
    request = argparse.Namespace(task=task, type="回复", reply_to=args.reply_to, rework=args.rework, carry=args.carry,
                                 facts_checked=args.facts_checked, decision=args.decision, no_decision=args.no_decision)
    seen: Dict[str, Any] = {}
    try:
        meta, fields = kh.owner_letter(request, text)
        repo = _kc()._repo(args.repo)
        hub = kh.Hub(repo.root)

        def check(_state: Any, ts: Any) -> None:
            found = _hub_named_letter(_hub_letter_index(hub.root, kh.OWNER), args.reply_to + ".md")
            seen["state"] = token = _hub_reply_state(kh, hub, ts, found, args.reply_to)
            _hub_reply_stale(token, args.expect_state, task, args.reply_to)
            _hub_reply_target(found, args.reply_to, task)

        def after(msg: str, decision: bool) -> None:
            body = fields["摘要"]
            seen["audit"] = _kc().append_hub_audit(repo, HUB_REPLY_ACTION, {
                "task": task, "in_reply_to": args.reply_to, "decision": decision, "delivered": msg, "expect_state": args.expect_state,
                "flags": {"decision": args.decision, "no_decision": args.no_decision, "rework": args.rework, "carry": args.carry,
                          "facts_checked": args.facts_checked},
                "chars": len(body), "sha256": hashlib.sha256(body.encode("utf-8")).hexdigest()})

        msg, decision, deferred = kh.owner_send(hub, request, meta, fields, dry_run=args.dry_run, check=check, after=after)
    except kh.HubError as exc:
        raise _error(str(exc), exc.code)
    notes = [kh.carry_note(args.carry, deferred)] if deferred else []
    if args.dry_run:
        _print_json({"dry_run": True, "action": HUB_REPLY_ACTION, "preview": _hub_reply_preview(meta, fields, request, decision),
                     "needs_yes": False, "notes": notes, "state": seen["state"]})
    elif args.json:
        _print_json({"delivered": msg, "decision": decision, "audit": seen["audit"], "notes": notes})
    else:
        kh.owner_sent(msg, decision, args.carry, deferred)
    return EXIT_OK


def _hub_reply_mode(args: Any, state_re: Any = HUB_REPLY_STATE_RE) -> None:
    """预览与令牌的组合（同 kit_config.run_in_write_mode 的两条；--json 不预览时交执行的结果），令牌要是预览给的形状（hub reply、stop、
    budget 各有各的 state_re）。"""
    if args.dry_run and args.expect_state is not None:
        raise _error("--dry-run 与 --expect-state 不能一起用", EXIT_USAGE)
    if args.dry_run and not args.json:
        raise _error("--dry-run 只输出 JSON：加 --json", EXIT_USAGE)
    if args.expect_state is not None and not state_re.fullmatch(args.expect_state):
        raise _error("--expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state", EXIT_USAGE)


def _hub_reply_text(value: str, option: str = "--body-b64", label: str = "正文") -> str:
    """--body-b64 的正文（hub budget 的 --reason-b64 同样解）：严格的标准 base64（解出来再编码要逐字还原：字母表只有 A–Z、a–z、0–9、+、/，
    = 只在末尾补齐到 4 的倍数），解出来是 UTF-8（strict）、去掉首尾空白不空。换行照 cmd_send 读文件的通用换行：CRLF 与单独的 CR 都换成
    LF。超过 2000 字由 owner_letter 照 cmd_send 报。"""
    try:
        data: Optional[bytes] = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        data = None
    if data is None or base64.b64encode(data).decode("ascii") != value:
        raise _error("%s 不是标准的 base64（字母表 A–Z、a–z、0–9、+、/，末尾用 = 补齐到 4 的倍数）" % option, EXIT_USAGE)
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise _error("%s 解出来不是 UTF-8" % option, EXIT_USAGE)
    text = text.replace(chr(13) + chr(10), chr(10)).replace(chr(13), chr(10))
    if not text.strip():
        raise _error("%s是空的：%s 解出来去掉首尾空白之后一个字也没有" % (label, option), EXIT_USAGE)
    return text


def _hub_letter_index(mailbox: Path, name: str) -> Dict[str, Tuple[Path, bool]]:
    """一个收件人 new/ 与 cur/ 里的信：文件名 → (路径, 未读)，规矩同 config hub letters（_hub_letter_files），同名的 new 在 cur 前。"""
    index: Dict[str, Tuple[Path, bool]] = {}
    for path, unread in _hub_letter_files(mailbox, (name,)):
        index.setdefault(path.name, (path, unread))
    return index


def _hub_named_letter(index: Dict[str, Tuple[Path, bool]], file_name: str) -> Optional[Tuple[Path, Dict[str, Any]]]:
    """index 里这个文件名的信与它解析出的十个键（_hub_letter）；没有、解析不出的 None。"""
    if file_name not in index:
        return None
    path, unread = index[file_name]
    letter = _hub_letter(path, unread)
    return None if letter is None else (path, letter)


def _hub_reply_state(kh: Any, hub: Any, ts: Any, found: Optional[Tuple[Path, Dict[str, Any]]], msg_id: str) -> str:
    """预览给、--expect-state 比的令牌：被回的信的字节、站主回它的信、主任务的状态，各取 sha256（没有的写 absent）。"""
    letter = hashlib.sha256(found[0].read_bytes()).hexdigest() if found is not None else "absent"
    replies = _hub_replies(kh, hub, msg_id)
    sent = hashlib.sha256(chr(10).join(replies).encode("utf-8")).hexdigest() if replies else "absent"
    return "v1;letter=%s;replies=%s;task=%s" % (letter, sent, _hub_reply_task(kh, ts))


def _hub_replies(kh: Any, hub: Any, msg_id: str) -> List[str]:
    """站主回 msg_id 的信：账本里站主发出的信（letter.delivered 的 sender 是站主），在收信人的 new/ 或 cur/ 里、头部 in-reply-to 是 msg_id
    的那些的 msg-id，按账本的次序。账本不记 in-reply-to，只读站主发出的那几封信本身。"""
    indexes: Dict[str, Dict[str, Tuple[Path, bool]]] = {}
    found = []
    for event in kh.ledger_events(hub):
        if not (isinstance(event, dict) and event.get("event") == "letter.delivered" and event.get("sender") == kh.OWNER):
            continue
        to = str(event.get("to"))
        if to not in indexes:
            indexes[to] = _hub_letter_index(hub.root, to)
        sent = _hub_named_letter(indexes[to], "%s.md" % event.get("msg_id"))
        if sent is not None and sent[1]["in_reply_to"] == msg_id:
            found.append(sent[1]["msg_id"])
    return found


def _hub_reply_task(kh: Any, ts: Any) -> str:
    """令牌的 task 一项：主任务的 status、九个阶段各自的 status、待用的 owner_rework 与 owner_carry、合同版本，照 kit_hub.canonical_json
    写出来取 sha256；没有登记这个主任务时是 absent。阶段的时刻、备注这类每回合都在变的键不算。"""
    facts = kh.task_facts(ts)  # 第 242 轮挪进 kit_hub：排队的预算追加在 runner 里重算
    return "absent" if facts is None else hashlib.sha256(kh.canonical_json(facts).encode("utf-8")).hexdigest()


def _hub_reply_stale(token: str, expected: Optional[str], task: str, msg_id: str,
                     facts: Tuple[Tuple[str, str], ...] = HUB_REPLY_FACTS) -> None:
    """带了 --expect-state 又对不上（退出 4，本机服务转成 409）：照 kit_config 的过期提示，写明令牌里哪几项变了，次序同令牌（facts 是这条
    命令的令牌各项怎么说：hub reply、stop、budget 共用）。"""
    if expected is None or token == expected:
        return
    mine, theirs = (dict(part.split("=", 1) for part in value.split(";")[1:]) for value in (token, expected))
    changed = [label % {"msg": msg_id, "task": task} for name, label in facts if mine[name] != theirs[name]]
    raise _error("%s 在预览之后变了：什么也没写，重新预览" % "、".join(changed), _kc().EXIT_STALE)


def _hub_reply_target(found: Optional[Tuple[Path, Dict[str, Any]]], msg_id: str, task: str) -> None:
    """--reply-to 要是站主收件箱里的一封、它的 task-id 等于 --task 或以它加 - 开头（同 config hub letters 按 --task 筛的规则）。"""
    if found is None:
        raise _error("--reply-to %s 不是站主收件箱（inbox/站主 的 new/ 或 cur/）里的信" % msg_id, EXIT_USAGE)
    task_id = found[1]["task_id"]
    if task_id is None:
        raise _error("--reply-to %s 不是 %s 的信：它的头部没有 task-id" % (msg_id, task), EXIT_USAGE)
    if not _hub_of_task(task_id, task):
        raise _error("--reply-to %s 不是 %s 的信：它的 task-id 是 %s" % (msg_id, task, task_id), EXIT_USAGE)


def _hub_reply_preview(meta: Dict[str, str], fields: Dict[str, str], request: Any, decision: bool) -> Dict[str, Any]:
    """预览：将要落的信头、生效的决定（算好缺省之后的）、几个标志，正文只给字数与 sha256 的前 12 位，不交原文。"""
    body = fields["摘要"]
    return {"from": meta["from"], "to": meta["to"], "task_id": meta["task-id"], "in_reply_to": meta["in-reply-to"], "type": meta["type"],
            "decision": decision, "rework": request.rework, "carry": request.carry, "facts_checked": request.facts_checked,
            "chars": len(body), "sha256_12": hashlib.sha256(body.encode("utf-8")).hexdigest()[:12]}


# --- hub stop、hub budget（站主停止主任务、追加 attempt 预算，r3 第 234 轮）------------------------------------

HUB_STOP_ACTION = "hub.stop"
#: hub stop 的令牌：v1;task=…，只有主任务的状态一项（取法同 hub reply 的 task 项）。站主对这个主任务发过的停止信不另算：停止信一落下
#: 主任务就是 stopped（没登记、已结项、已停止的拒收），这一项已经盖住“站主先停了它”
HUB_STOP_STATE_RE = re.compile("v1;task=(?:[0-9a-f]{64}|absent)")
HUB_STOP_FACTS = (("task", "主任务 %(task)s 的状态"),)
HUB_BUDGET_ACTION = "hub.budget"
#: hub budget 的令牌：v1;task=…;contract=…。task 同上（执行阶段开了工、合同出了新版本都在里面）；contract 是现在的合同键、派遣过没有与
#: 合同 JSON 的 Budget 段（_hub_budget_contract：没派遣过的合同追加时就地改，版本号不变）
HUB_BUDGET_STATE_RE = re.compile("v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)")
HUB_BUDGET_FACTS = (("task", "主任务 %(task)s 的状态"), ("contract", "主任务 %(task)s 的合同与预算"))
#: hub budget 不等 runner 让出锁：本机服务的请求里照 task budget 那样等，最长要一小时
HUB_RUNNER_BUSY = "%s 的 runner 正在办手上这一步（不等它让出锁）：稍后再试"


def cmd_hub_stop(args: Any) -> int:
    """config hub stop（r3 第 234 轮，界面“停止主任务”的内核一半）：站主给协调人发“停止”信。校验与落信是 kit_hub 的 owner_letter、
    owner_send（kit_hub.py send --type 停止 用的同一份），这里多的是：正文从 --body-b64 解码；没登记、已结项、已停止的主任务拒收；
    --dry-run --json 核对完交预览与令牌；--expect-state 在信箱的状态锁里先重算令牌；落信之后记审计。"""
    return _run(_hub_stop, args)


def _hub_stop(args: Any) -> int:
    _hub_reply_mode(args, HUB_STOP_STATE_RE)
    task = _hub_task_arg(args.task)
    text = _hub_reply_text(args.body_b64)
    kh = _kit_hub("config hub stop")
    request = argparse.Namespace(task=task, type="停止", reply_to=None, rework=None, carry=None, facts_checked=False, decision=False,
                                 no_decision=False)
    seen: Dict[str, Any] = {}
    voided: List[str] = []
    try:
        meta, fields = kh.owner_letter(request, text)
        repo = _kc()._repo(args.repo)
        hub = kh.Hub(repo.root)

        def check(_state: Any, ts: Any) -> None:
            seen["state"] = token = "v1;task=%s" % _hub_reply_task(kh, ts)
            _hub_reply_stale(token, args.expect_state, task, "", HUB_STOP_FACTS)
            _hub_stop_target(ts, task)

        def after(msg: str, _decision: bool) -> None:
            body = fields["摘要"]
            digest = hashlib.sha256(body.encode("utf-8")).hexdigest()
            seen["audit"] = _kc().append_hub_audit(repo, HUB_STOP_ACTION, {
                "task": task, "delivered": msg, "expect_state": args.expect_state, "chars": len(body), "sha256": digest})

        msg = kh.owner_send(hub, request, meta, fields, dry_run=args.dry_run, check=check, after=after, voided=voided)[0]
    except kh.HubError as exc:
        raise _error(str(exc), exc.code)
    if args.dry_run:
        _print_json({"dry_run": True, "action": HUB_STOP_ACTION, "preview": _hub_stop_preview(meta, fields), "needs_yes": False,
                     "notes": [], "state": seen["state"]})
    elif args.json:
        _print_json({"delivered": msg, "audit": seen["audit"], "notes": voided})
    else:
        kh.owner_sent(msg, False, None, [])
        for line in voided:  # 第 242 轮（候选 #130）：站主排队的预算追加作废
            print(line)
    return EXIT_OK


def _hub_stop_target(ts: Any, task: str) -> None:
    """停止信只发给进行中（active 或 blocked）的主任务：没登记的、已结项的、已停止的拒收（说法同 owner_send 与协调人的信被拒时）。"""
    if not isinstance(ts, dict):
        raise _error("没有登记主任务 %s" % task, EXIT_USAGE)
    if ts.get("status") in ("done", "stopped"):
        raise _error("主任务 %s 已%s" % (task, "结项" if ts.get("status") == "done" else "停止"), EXIT_USAGE)


def _hub_stop_preview(meta: Dict[str, str], fields: Dict[str, str]) -> Dict[str, Any]:
    """预览：将要落的信头（发信人、收信人、主任务、类型），正文只给字数与 sha256 的前 12 位，不交原文。"""
    body = fields["摘要"]
    digest = hashlib.sha256(body.encode("utf-8")).hexdigest()
    return {"from": meta["from"], "to": meta["to"], "task_id": meta["task-id"], "type": meta["type"], "chars": len(body),
            "sha256_12": digest[:12]}


def cmd_hub_budget(args: Any) -> int:
    """config hub budget（r3 第 234 轮，界面“追加 attempt 预算”的内核一半）：做的事同 kit_hub.py task budget（同一份 owner_budget、
    raise_budget：合同出下一版，max_attempts_total 改成 N，最小值“已用 + 2”与累计墙钟补足照旧）。理由从 --reason-b64 解码；--dry-run --json
    交预览与令牌，执行端正在办写进 notes。确认时先不拿锁核一遍（预览之后执行端开了工、合同出了新版本的退出 4，执行端还在办的照 task budget
    拒绝），runner 正在办手上这一步也不等、拒绝；拿到它的锁之后照 task budget 在信箱的状态锁里重新核对、追加，记审计。
    第 242 轮（候选 #130）：带 --expect-state 确认时碰上执行端正在办或 runner 正在办手上这一步，不再拒绝，排队（kit_hub.queue_budget）：退出 0，
    runner 在下一步开始前取走、照原规则重核，结果写信告诉站主；预览的 notes 写“确认后会排队”。"""
    return _run(_hub_budget, args)


def _hub_budget(args: Any) -> int:
    _hub_reply_mode(args, HUB_BUDGET_STATE_RE)
    task = _hub_task_arg(args.task)
    reason = _hub_reply_text(args.reason_b64, "--reason-b64", "理由").strip()
    kh = _kit_hub("config hub budget")
    seen: Dict[str, Any] = {}
    notes: List[str] = []
    queued: Optional[Tuple[Dict[str, Any], Optional[Dict[str, Any]]]] = None
    try:
        repo = _kc()._repo(args.repo)
        hub = kh.Hub(repo.root)

        def check(_state: Any, ts: Any) -> None:
            seen["state"] = token = "v1;task=%s;contract=%s" % (_hub_reply_task(kh, ts), _hub_budget_contract(kh, hub, ts))
            _hub_reply_stale(token, args.expect_state, task, "", HUB_BUDGET_FACTS)

        def after(change: Dict[str, Any], problems: List[str]) -> None:
            digest = hashlib.sha256(reason.encode("utf-8")).hexdigest()
            seen["audit"] = _kc().append_hub_audit(repo, HUB_BUDGET_ACTION, {
                "task": task, "expect_state": args.expect_state, "contract": change["key"], "attempts": change["attempts"],
                "wall_total": change["wall_total"], "validated": not problems, "chars": len(reason), "sha256": digest})

        def queued_audit(record: Dict[str, Any]) -> str:
            # 第 242 轮：排上队时记的审计，同追加时的 hub.budget，多 queued 一项；validated 是 None（取走时 runner 才照原规则重核）
            digest = hashlib.sha256(reason.encode("utf-8")).hexdigest()
            return _kc().append_hub_audit(repo, HUB_BUDGET_ACTION, {
                "task": task, "expect_state": args.expect_state, "contract": record["contract"], "attempts": record["plan"]["attempts"],
                "wall_total": record["plan"]["wall_total"], "validated": None, "queued": True, "chars": len(reason), "sha256": digest})

        # 第 242 轮（候选 #130）：带令牌确认时执行端正在办（exec_notes 收到 owner_budget 的那条 notes）、或 runner 正在办手上这一步，就排队
        exec_notes: List[str] = []
        token = args.expect_state is not None
        plan = kh.owner_budget(hub, task, args.attempts, reason, dry_run=True, check=check,
                               notes=notes if args.dry_run else exec_notes if token else None)
        if not args.dry_run and token and (exec_notes or kh.runner_busy(hub, task)):
            queued = kh.queue_budget(hub, task, args.attempts, reason, args.expect_state, check, queued_audit)
        elif not args.dry_run:
            with kh.task_quiet(hub, task, wait=1.0, busy=HUB_RUNNER_BUSY % task):
                plan = kh.owner_budget(hub, task, args.attempts, reason, check=check, after=after)
    except kh.HubError as exc:
        raise _error(str(exc), exc.code)
    if args.dry_run:
        _print_json({"dry_run": True, "action": HUB_BUDGET_ACTION, "preview": _hub_budget_preview(task, plan, reason), "needs_yes": False,
                     "notes": notes, "state": seen["state"]})
    elif queued is not None:
        said = kh.budget_queued(task, *queued)
        if args.json:
            _print_json({"queued": True, "contract": queued[0]["contract"], "attempts": args.attempts, "audit": queued[0]["audit"],
                         "replaced": queued[1].get("at") if queued[1] else None, "notes": [said]})
        else:
            print(said)
    elif args.json:
        _print_json({"contract": plan["key"], "attempts": args.attempts, "audit": seen["audit"], "notes": []})
    else:
        kh.budget_raised(task, args.attempts, plan)
    return EXIT_OK


def _hub_budget_contract(kh: Any, hub: Any, ts: Any) -> str:
    """hub budget 令牌的 contract 一项：现在的合同键、派遣过没有（决定追加时出不出下一版）、合同 JSON 的 Budget 段（raise_budget 读的那一份），
    照 kit_hub.canonical_json 写出来取 sha256；没登记、合同还没写的是 absent。"""
    facts = kh.budget_contract_facts(hub, ts)  # 第 242 轮挪进 kit_hub
    return "absent" if facts is None else hashlib.sha256(kh.canonical_json(facts).encode("utf-8")).hexdigest()


def _hub_budget_preview(task: str, plan: Dict[str, Any], reason: str) -> Dict[str, Any]:
    """预览：主任务、合同版本（现在，追加之后）、各版本已领取的 attempt、max_attempts_total 与 max_wall_seconds_total（现在，追加之后；累计
    墙钟够再跑两次时两边相同），理由只给字数与 sha256 的前 12 位。"""
    digest = hashlib.sha256(reason.encode("utf-8")).hexdigest()
    return {"task_id": task, "version": plan["version"], "attempts_used": plan["used"], "max_attempts_total": plan["attempts"],
            "max_wall_seconds_total": plan["wall_total"], "chars": len(reason), "sha256_12": digest[:12]}


# --- hub recheck、hub sweep（站主解卡：重新核验 attempt、手动触发站主回归，r3 第 239 轮）------------------------------

HUB_RECHECK_ACTION = "hub.recheck"
#: hub recheck 的令牌：v1;task=…;attempt=…。task 同 hub reply 的 task 项；attempt 是要重新核验的那一个（_hub_recheck_attempt：目录、调度器记的
#: 状态、执行端的退出码、是不是接着被打断的那一次、它下面已有的检查轮次、内核上次核验记下的 exec），没有可核验的是 absent。预览之后别人先
#: 重新核验了、attempt 记了结论、执行阶段换了 attempt，确认都退出 4
HUB_RECHECK_STATE_RE = re.compile("v1;task=(?:[0-9a-f]{64}|absent);attempt=(?:[0-9a-f]{64}|absent)")
HUB_RECHECK_FACTS = (("task", "主任务 %(task)s 的状态"), ("attempt", "主任务 %(task)s 要重新核验的 attempt"))
HUB_ATTEMPT_RE = re.compile("attempt-[0-9]{3}")
HUB_EXEC_BUSY = "%s 的执行端正在办：等它交付再重新核验"
HUB_SWEEP_ACTION = "hub.sweep"
#: hub sweep 的令牌：v1;sweep=…，一项：末端、owner-sweep.json 的标记与有没有正在跑的站主回归（_hub_sweep_facts）
HUB_SWEEP_STATE_RE = re.compile("v1;sweep=[0-9a-f]{64}")
HUB_SWEEP_FACTS = (("sweep", "站主回归的标记、末端或在跑的回归"),)


def cmd_hub_recheck(args: Any) -> int:
    """config hub recheck（r3 第 239 轮，界面“解卡”的内核一半）：做的事同 kit_hub.py exec-recheck（同一份 recheck_target 与
    Engine.recheck_exec：不重跑执行端、不占 attempt，check --fresh 在重活车道里跑，结果照常作为执行端的交差信给协调人）。--attempt 写明要核验
    哪一个（只能是 exec-recheck 会选的那一个）；--dry-run --json 交预览与令牌，执行端正在办写进 notes。确认时先不拿锁核一遍（令牌过期退出 4，
    执行端正在办退出 3），runner 正在办手上这一步也不等、退出 3；拿到它的锁之后在 recheck_exec 里重新核对、重新核验，交差信落下之后记审计。"""
    return _run(_hub_recheck, args)


def _hub_recheck(args: Any) -> int:
    _hub_reply_mode(args, HUB_RECHECK_STATE_RE)
    task = _hub_task_arg(args.task)
    attempt = _hub_attempt_arg(args.attempt)
    kh = _kit_hub("config hub recheck")
    seen: Dict[str, Any] = {}
    notes: List[str] = []
    try:
        repo = _kc()._repo(args.repo)
        hub = kh.Hub(repo.root)

        def check(_state: Any, ts: Any) -> None:
            target, refused = _hub_recheck_target(kh, hub, ts, task)
            seen["state"] = token = "v1;task=%s;attempt=%s" % (_hub_reply_task(kh, ts), _hub_recheck_attempt(kh, ts, target))
            _hub_reply_stale(token, args.expect_state, task, "", HUB_RECHECK_FACTS)
            if _hub_exec_busy(kh, hub, task):
                if not args.dry_run:
                    raise kh.HubError(HUB_EXEC_BUSY % task, kh.EXIT_BLOCKED)
                notes.append(HUB_EXEC_BUSY % task + "（这时确认会被拒绝，稍后再试）")
            if refused is not None:
                raise refused
            if attempt is not None and Path(target[0]).name != attempt:
                raise kh.HubError("%s 要重新核验的是 %s，不是 --attempt 给的 %s" % (task, Path(target[0]).name, attempt), EXIT_USAGE)
            seen["ts"], seen["target"] = ts, target

        def after(result: Dict[str, Any]) -> None:
            with kh.DirLock(hub.root / ".lock"):
                seen["audit"] = _kc().append_hub_audit(repo, HUB_RECHECK_ACTION, {
                    "task": task, "attempt": Path(seen["target"][0]).name, "interrupted": seen["target"][2],
                    "expect_state": args.expect_state, "check_ok": result["check_ok"], "check_exit": result.get("check_exit"),
                    "status": result.get("status"), "scope_violations": result.get("scope_violations")})

        state = hub.load_state()
        check(state, state["tasks"].get(task))
        if not args.dry_run:
            busy = HUB_RUNNER_BUSY % task  # runner 正在办手上这一步也不等（同 hub budget）
            with kh.task_quiet(hub, task, wait=1.0, busy=busy):
                result = kh.Engine(hub).recheck_exec(task, check=check, after=after)
    except kh.HubError as exc:
        raise _error(str(exc), exc.code)
    if args.dry_run:
        _print_json({"dry_run": True, "action": HUB_RECHECK_ACTION, "preview": _hub_recheck_preview(kh, hub, seen["ts"], task, seen["target"]),
                     "needs_yes": False, "notes": notes, "state": seen["state"]})
        return EXIT_OK
    if not args.json:
        return kh.exec_rechecked(task, result)
    _print_json({"task_id": task, "attempt": Path(seen["target"][0]).name, "check_ok": result["check_ok"], "status": result.get("status"),
                 "check_exit": result.get("check_exit"), "scope_violations": result.get("scope_violations"), "audit": seen["audit"],
                 "notes": []})
    return EXIT_OK if result["check_ok"] else EXIT_FAIL


def _hub_attempt_arg(value: Optional[str]) -> Optional[str]:
    """--attempt 是 attempt 的目录名：attempt 加 - 与三位数字，整串匹配；没给是 None。"""
    if value is not None and not HUB_ATTEMPT_RE.fullmatch(value):
        raise _error("--attempt 要写 attempt 的目录名（例如 attempt-003）：%s" % value, EXIT_USAGE)
    return value


def _hub_recheck_target(kh: Any, hub: Any, ts: Any, task: str) -> Tuple[Any, Any]:
    """kit_hub.recheck_target 的结果与它报的错（二者有一）：令牌要先算完、过期先报，再照 exec-recheck 报为什么不能核验。"""
    try:
        return kh.recheck_target(hub, ts, task), None
    except kh.HubError as exc:
        return None, exc


def _hub_recheck_attempt(kh: Any, ts: Any, target: Any) -> str:
    """hub recheck 令牌的 attempt 一项：要核验的 attempt 目录（recheck_target 交回的原样）、调度器记的状态、执行端的退出码、是不是接着被打断的
    那一次、checks/ 下已有的检查轮次、ts["exec"]，照 kit_hub.canonical_json 写出来取 sha256；没有可核验的是 absent。"""
    if target is None:
        return "absent"
    run_dir, run_exit, interrupted = target
    checks = Path(run_dir) / "checks"
    facts = {"run_dir": run_dir, "state": kh.pd.get_state(Path(run_dir)), "run_exit": run_exit, "interrupted": interrupted,
             "checks": sorted(path.name for path in checks.iterdir()) if checks.is_dir() else [], "exec": ts["exec"]}
    return hashlib.sha256(kh.canonical_json(facts).encode("utf-8")).hexdigest()


def _hub_exec_busy(kh: Any, hub: Any, task: str) -> bool:
    """执行端正在办：执行标记还在、持有它的进程活着或问不出死活（同 kit_hub.owner_budget）。阶段停在 assigned 不算：接着核验被打断的
    那一次就是这样。"""
    mark = kh.exec_marks(hub) / ("%s.json" % task)
    pid = json.loads(kh.read_text(mark) or "{}").get("pid") if mark.is_file() else None
    return bool(pid) and kh.pd.pid_alive(int(pid)) is not False


def _hub_recheck_preview(kh: Any, hub: Any, ts: Dict[str, Any], task: str, target: Any) -> Dict[str, Any]:
    """预览：主任务、要核验的 attempt、执行阶段的状态、是不是接着被打断的那一次、调度器记的 attempt 状态与执行端的退出码、内核上次核验这个
    attempt 的结论（ts["exec"] 记的是它时；不是它、没核验过是 null）、要进重活车道（check --fresh 总在车道里跑）与车道里现在是谁。"""
    run_dir, run_exit, interrupted = target
    last = ts["exec"] if ts["exec"].get("run_dir") == run_dir else None
    return {"task_id": task, "attempt": Path(run_dir).name, "stage": ts["stages"]["5-exec"]["status"], "interrupted": interrupted,
            "attempt_state": kh.pd.get_state(Path(run_dir)), "run_exit": run_exit,
            "last_check": None if last is None else {key: last.get(key) for key in ("check_ok", "check_exit", "status", "scope_violations")},
            "heavy_lane": True, "lane_holder": kh.heavy_holder(hub)}


def cmd_hub_sweep(args: Any) -> int:
    """config hub sweep（r3 第 239 轮，界面“解卡”的内核一半）：站主手动触发一次站主回归。owner-sweep.json 的标记设成待跑、指向当前末端
    （kit_hub.mark_owner_sweep，站主经 exclusive 动了 HEAD 时用的同一份），supervisor 下一轮照常起回归，命令里不跑。已有一份在跑或待跑的拒绝
    （退出 3）；--dry-run --json 交预览与令牌；--expect-state 在标记的文件锁里重算令牌；标好之后记审计。"""
    return _run(_hub_sweep, args)


def _hub_sweep(args: Any) -> int:
    _hub_reply_mode(args, HUB_SWEEP_STATE_RE)
    kh = _kit_hub("config hub sweep")
    seen: Dict[str, Any] = {}
    notes: List[str] = []
    try:
        repo = _kc()._repo(args.repo)
        hub = kh.Hub(repo.root)
        head = kh.git(["rev-parse", "HEAD"], hub.repo).strip()

        def check(marker: Dict[str, Any]) -> None:
            running = kh.lock_alive(hub.root / ".owner-sweep")
            seen["state"] = token = "v1;sweep=%s" % _hub_sweep_facts(kh, head, marker, running)
            _hub_reply_stale(token, args.expect_state, "", "", HUB_SWEEP_FACTS)
            busy = _hub_sweep_busy(marker, running)
            if busy is not None:
                if not args.dry_run:
                    raise kh.HubError(busy, kh.EXIT_BLOCKED)
                notes.append(busy + "（这时确认会被拒绝）")
            seen["marker"], seen["running"] = marker, running

        marker = kh.read_owner_sweep(hub)
        check(marker)  # 确认时也先不拿锁核一遍：过期、拒收的什么也不碰（标记的锁文件也不建）
        if args.dry_run:
            if not kh.supervisor_alive(hub):
                notes.append("现在没有在跑的 supervisor：标记会留到下一次 kit_hub.py run 才起回归")
        else:
            before = (marker.get("last") or {}).get("head") if isinstance(marker.get("last"), dict) else None
            data = kh.mark_owner_sweep(hub, before or head, head, ["config", "hub", "sweep"], check=check)
            hub.append_event("owner.sweep_requested", head=head, since=data["since"])
            with kh.DirLock(hub.root / ".lock"):
                seen["audit"] = _kc().append_hub_audit(repo, HUB_SWEEP_ACTION, {
                    "head": head, "since": data["since"], "expect_state": args.expect_state})
    except kh.HubError as exc:
        raise _error(str(exc), exc.code)
    if args.dry_run:
        _print_json({"dry_run": True, "action": HUB_SWEEP_ACTION, "preview": _hub_sweep_preview(head, seen["marker"], seen["running"]),
                     "needs_yes": False, "notes": notes, "state": seen["state"]})
    elif args.json:
        _print_json({"pending": head, "since": data["since"], "audit": seen["audit"], "notes": []})
    else:
        print("站主回归标成待跑了（末端 %s）：supervisor 下一轮起回归，跑完记进 .agent/mailbox/ledger/owner-sweep.json，红了写信" % head[:12])
    return EXIT_OK


def _hub_sweep_facts(kh: Any, head: str, marker: Dict[str, Any], running: bool) -> str:
    """hub sweep 令牌的一项：末端、owner-sweep.json 的整份标记、有没有正在跑的站主回归，照 kit_hub.canonical_json 写出来取 sha256。"""
    facts = {"head": head, "marker": marker, "running": running}
    return hashlib.sha256(kh.canonical_json(facts).encode("utf-8")).hexdigest()


def _hub_sweep_busy(marker: Dict[str, Any], running: bool) -> Optional[str]:
    """已有一份站主回归在跑或待跑时拒绝的说法；都没有是 None。"""
    if running:
        return "站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起"
    if marker.get("pending"):
        return "已有一份站主回归待跑（末端 %s）：supervisor 会起它，不用再标" % str(marker.get("head") or "")[:12]
    return None


def _hub_sweep_preview(head: str, marker: Dict[str, Any], running: bool) -> Dict[str, Any]:
    """预览：当前末端；上一次站主回归（owner-sweep.json 的 last：末端、时刻、门禁基准的退出码、算不算过、一过性的几条、跑了几份门禁，没跑过是
    null）；有没有正在跑的、有没有待跑的。退出码不是 0 但红的几条单跑都过了（flaky）照通过算，同 owner_sweep_run。"""
    last = marker.get("last") if isinstance(marker.get("last"), dict) else None
    shown = None if last is None else {
        "head": last.get("head"), "at": last.get("at"), "exit": last.get("exit"), "passed": last.get("exit") == 0 or bool(last.get("flaky")),
        "flaky": list(last.get("flaky") or []), "gates": len(last.get("tests") or [])}
    return {"head": head, "last": shown, "running": running, "pending": bool(marker.get("pending"))}


# --- hub turns（一个主任务或一个阶段的逐回合记录，r3 第 236 轮）-------------------------

#: --task 收主任务号（同 HUB_TASK_RE），或者主任务号接 - 与一个阶段（HUB_STAGES 的九个，含两个 JEV），整串匹配
HUB_TURNS_TASK_RE = re.compile("T[0-9]{3,6}(?:-(?:%s))?" % "|".join(stage for stage, _worker in HUB_STAGES))


def _hub_turns(args: Any) -> int:
    """一个主任务（连同它九个阶段的）或一个阶段的逐回合记录：每回合的用时、结局、花费与 token，以及合计（界面按主任务看各岗位的
    每一回合）。逐回合的数照 kit_hub 的 turn_metrics（与 config hub metrics 同一份），--json 交 kit_hub.hub_turns，文字照
    kit_hub.print_turns。只读回合记录与账本，不读配置、不拿锁、不建信箱；没登记、没有回合的主任务同 hub letters 照答空的。用法错误
    （任务号、--last）在找仓库之前报。"""
    task = _hub_turns_task(args.task)
    last = None if args.last is None else _hub_last_arg(args.last)
    repo = _kc()._repo(args.repo)
    kh = _kit_hub("config hub turns")
    hub = kh.Hub(repo.root)
    payload = kh.hub_turns(kh.turn_metrics(hub, detail=True), kh.exec_metrics(hub), task, last)
    if args.json:
        _print_json(payload)
    else:
        kh.print_turns(payload)
    return EXIT_OK


def _hub_turns_task(value: str) -> str:
    if not HUB_TURNS_TASK_RE.fullmatch(value):
        raise _error("任务号要是 T 加 3 到 6 位数字，或者再接一个阶段（例如 T087-3-gate-pre）：%s" % value, EXIT_USAGE)
    return value


# --- hub reports（一个主任务的阶段报告、门禁证据与变异摘要，r3 第 240 轮）-------------------

HUB_REPORTS_SCHEMA = "hub-reports.v1"
#: report.md 与 state.md 每份最多交出的字节数（200 KB）：多的截掉、truncated 为真；截点落在一个字符中间时，这个字符整个不交
HUB_REPORT_LIMIT = 200 * 1024
#: 阶段目录里的历史报告：report.<N>.md（N 是 ASCII 数字，整串匹配）
HUB_REPORT_HISTORY_RE = re.compile("report[.][0-9]+[.]md")
#: 基准测试的 ref：refs/themis/oracle/<合同族>/v<N>，合同族是“主任务号小写-slug”（kit_hub.new_task_state 的 contract_task）
HUB_ORACLE_RE = re.compile("refs/themis/oracle/([^/]+)/v([0-9]{1,9})")
#: 变异记录（mutate --out 写的 mutations.json）交出的四个条数
HUB_MUTATION_COUNTS = ("caught", "missed", "skipped", "error")
#: 协调人的目录（tasks/<T>/）在 coordinator 一项里写的工人（hub 名册的协调人，HUB_RECIPIENTS 的第一个）
HUB_COORDINATOR = HUB_RECIPIENTS[0]


def _hub_reports(args: Any) -> int:
    """一个主任务的门禁与审核材料（界面七端版 attempt 页签，路线图 C7）：各版基准测试（git 的 refs/themis/oracle）、协调人与九个阶段的当前
    报告与断点（每份最多 HUB_REPORT_LIMIT 字节）、历史报告的份数、阶段目录与证据目录的文件清单（只交名字、字节数与修改时刻），以及最近一次
    变异的摘要。只读信箱的 tasks/<T>/、tasks/<T>-<阶段>/ 与 git 的 ref，不读配置、state.json 与 .agent/runs，不拿锁。任务号照 hub status、
    letters；--stage 只要一个阶段（全名，例如 T094-6-gate-post），这时不交协调人；用法错误在找仓库之前报。信箱里这个主任务一个目录也没有时
    退出 2。"""
    task = _hub_task_arg(args.task)
    stage = None if args.stage is None else _hub_reports_stage(task, args.stage)
    repo = _kc()._repo(args.repo)
    tasks = repo.agent_dir / "mailbox" / "tasks"
    stages = [("%s-%s" % (task, suffix), worker) for suffix, worker in HUB_STAGES]
    if not any(_hub_report_dir(tasks / name) for name in [task] + [name for name, _worker in stages]):
        raise _error("信箱里没有主任务 %s 的目录（tasks/%s 与它的九个阶段都不在）" % (task, task), EXIT_USAGE)
    slug, oracles = _hub_oracles(repo.root, task)
    payload = {"schema_version": HUB_REPORTS_SCHEMA, "task": task, "slug": slug, "oracles": oracles,
               "coordinator": _hub_report_stage(tasks, task, HUB_COORDINATOR) if stage is None else None,
               "stages": [_hub_report_stage(tasks, name, worker) for name, worker in stages if stage in (None, name)]}
    if args.json:
        _print_json(payload)
    else:
        _hub_reports_print(payload)
    return EXIT_OK


def _hub_reports_stage(task: str, value: str) -> str:
    """--stage：这个主任务的一个阶段的全名（HUB_STAGES 的九个之一，含两个 JEV），整串相等。"""
    if value not in ["%s-%s" % (task, suffix) for suffix, _worker in HUB_STAGES]:
        raise _error("--stage 要是 %s 的一个阶段的全名，例如 %s-6-gate-post：%s" % (task, task, value), EXIT_USAGE)
    return value


def _hub_report_dir(folder: Path) -> bool:
    """信箱、tasks 与这一级都是普通目录（不是链接或 junction）；看不了的当作不在。"""
    try:
        return all(_plain_dir(level) for level in (folder.parent.parent, folder.parent, folder))
    except OSError:
        return False


def _hub_oracles(root: Path, task: str) -> Tuple[Optional[str], List[Dict[str, Any]]]:
    """（slug, 各版基准测试）：refs/themis/oracle/<合同族>/v<N> 里合同族以“主任务号小写-”开头的（kit_hub 写 ref 用 contract_task），按版本号、
    再按 ref 排；每版交 ref、版本号、提交号、提交时刻（committer 时刻，UTC）与门禁文件（kit_hub.gate_file 的 baseline）。slug 是最后一版的
    合同族去掉“主任务号小写-”；没有基准测试时是 None。"""
    out = pd.git(["for-each-ref", "--format=%(refname)%00%(objectname)%00%(committerdate:unix)", "refs/themis/oracle/"], root).stdout
    prefix = task.lower() + "-"
    found = []
    for line in out.decode("utf-8", "replace").split(chr(10)):
        parts = line.split(chr(0))
        match = HUB_ORACLE_RE.fullmatch(parts[0])
        if len(parts) == 3 and match is not None and match.group(1).startswith(prefix):
            found.append((int(match.group(2)), parts[0], match.group(1), parts[1], parts[2]))
    found.sort(key=lambda item: (item[0], item[1]))
    gate = "tests/test_gate_%s_baseline.py" % task.lower()
    oracles = [{"ref": ref, "version": version, "commit": sha, "committed_at": _hub_epoch(when), "gate_file": gate}
               for version, ref, _family, sha, when in found]
    return (found[-1][2][len(prefix):] if found else None), oracles


def _hub_epoch(value: str) -> Optional[str]:
    """git 的 unix 秒（committerdate:unix）写成 YYYY-MM-DDTHH:MM:SSZ（UTC）；不是 1 到 10 位 ASCII 数字的（不是提交的对象没有）给 None。"""
    if not re.fullmatch("[0-9]{1,10}", value):
        return None
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(int(value)))


def _hub_report_stage(tasks: Path, name: str, worker: str) -> Dict[str, Any]:
    """一个阶段（或协调人）的目录：在不在、当前的 report.md 与 state.md（_hub_report_text）、历史报告（report.<N>.md）的份数、目录里的
    普通文件、evidence/ 下的普通文件与最近一次变异的摘要。目录不在时 report、state、mutation 是 None，清单是空的。"""
    folder = tasks / name
    present = _hub_report_dir(folder)
    files = _hub_report_files(folder) if present else []
    return {"stage": name, "worker": worker, "exists": present,
            "report": _hub_report_text(folder / "report.md") if present else None,
            "report_history": sum(1 for item in files if HUB_REPORT_HISTORY_RE.fullmatch(item["name"])),
            "state": _hub_report_text(folder / "state.md") if present else None,
            "files": files, "evidence": _hub_evidence(folder / "evidence") if present else [],
            "mutation": _hub_mutation(folder / "evidence") if present else None}


def _hub_report_text(path: Path) -> Optional[Dict[str, Any]]:
    """report.md、state.md：普通文件（lstat 看，链接不算）交 text、bytes（文件的字节数）与 truncated；不在、看不了的是 None。超过
    HUB_REPORT_LIMIT 字节的只交前面的，截点往前退到字符的开头（UTF-8 的后续字节不留半截，最多退 3 个字节）。按 UTF-8 解码，坏字节换成
    U+FFFD，换行原样。"""
    try:
        status = _lstat(path)
        if status is None or not stat.S_ISREG(status.st_mode):
            return None
        with open(str(path), "rb") as handle:
            data = handle.read(HUB_REPORT_LIMIT + 1)
    except OSError:
        return None
    truncated = len(data) > HUB_REPORT_LIMIT
    if truncated:
        cut = HUB_REPORT_LIMIT
        while cut > HUB_REPORT_LIMIT - 3 and data[cut] & 0xC0 == 0x80:
            cut -= 1
        data = data[:cut]
    return {"text": data.decode("utf-8", "replace"), "bytes": status.st_size, "truncated": truncated}


def _hub_file_entry(path: Path) -> Optional[Tuple[str, Dict[str, Any]]]:
    """（种类, 记录）：普通文件交 ("file", {bytes, modified_at})，普通目录（不是链接或 junction）交 ("dir", {})；别的、不在与看不了的是 None。
    修改时刻取整秒（st_mtime_ns 向下取整），写成 UTC 的 YYYY-MM-DDTHH:MM:SSZ。"""
    try:
        status = _lstat(path)
        if status is None:
            return None
        if stat.S_ISREG(status.st_mode):
            return "file", {"bytes": status.st_size, "modified_at": time.strftime(
                "%Y-%m-%dT%H:%M:%SZ", time.gmtime(status.st_mtime_ns // 1000000000))}
        if stat.S_ISDIR(status.st_mode) and not pd.is_link_or_junction(path):
            return "dir", {}
    except OSError:
        pass
    return None


def _hub_report_files(folder: Path) -> List[Dict[str, Any]]:
    """阶段目录这一级的普通文件（brief、报告、断点、变异清单等），按名字的码点排；每份交名字、字节数与修改时刻，不交内容。"""
    try:
        names = sorted(os.listdir(str(folder)))
    except OSError:
        return []
    found = []
    for name in names:
        entry = _hub_file_entry(folder / name)
        if entry is not None and entry[0] == "file":
            found.append(dict({"name": name}, **entry[1]))
    return found


def _hub_evidence(root: Path) -> List[Dict[str, Any]]:
    """evidence/ 下的普通文件，逐层往下（不进链接与 junction），路径相对 evidence/、用正斜杠，按路径的码点排；每份交路径、字节数与修改时刻，
    不交内容。evidence/ 不是普通目录、看不了的层当作没有。"""
    found: List[Dict[str, Any]] = []
    if _hub_file_entry(root) != ("dir", {}):
        return found
    pending = [("", root)]
    while pending:
        prefix, folder = pending.pop()
        try:
            names = os.listdir(str(folder))
        except OSError:
            continue
        for name in names:
            entry = _hub_file_entry(folder / name)
            if entry is not None and entry[0] == "dir":
                pending.append((prefix + name + "/", folder / name))
            elif entry is not None:
                found.append(dict({"path": prefix + name}, **entry[1]))
    found.sort(key=lambda item: item["path"])
    return found


def _hub_mutation(root: Path) -> Optional[Dict[str, Any]]:
    """最近一次变异的摘要：evidence/ 下名字以 mutate- 开头的普通目录里，按名字倒着找第一份读得出的 mutations.json（普通文件、UTF-8、JSON 对象；
    门禁后段的目录名以 utc_compact 的时刻结尾，名字越大越新）。交它的路径（相对阶段目录）、counts 的四个条数（不是整数的给 None）与每条变异的
    id、name、status（不是字符串的给 None）；没有就是 None。"""
    if _hub_file_entry(root) != ("dir", {}):
        return None
    try:
        names = sorted((name for name in os.listdir(str(root)) if name.startswith("mutate-")), reverse=True)
    except OSError:
        return None
    for name in names:
        record = _hub_mutation_record(root / name)
        if record is None:
            continue
        counts = _object(record.get("counts"))
        results = record.get("results")
        summary: Dict[str, Any] = {"record": "evidence/%s/mutations.json" % name}
        summary.update((key, _int_or_none(counts.get(key))) for key in HUB_MUTATION_COUNTS)
        summary["results"] = [{key: _str_or_none(item.get(key)) for key in ("id", "name", "status")}
                              for item in (results if isinstance(results, list) else []) if isinstance(item, dict)]
        return summary
    return None


def _hub_mutation_record(folder: Path) -> Optional[Dict[str, Any]]:
    path = folder / "mutations.json"
    if _hub_file_entry(folder) != ("dir", {}) or (_hub_file_entry(path) or ("", {}))[0] != "file":
        return None
    try:
        data = json.loads(path.read_bytes().decode("utf-8"))
    except (OSError, UnicodeDecodeError, ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def _int_or_none(value: Any) -> Optional[int]:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _hub_reports_print(payload: Dict[str, Any]) -> None:
    """config hub reports 的文字（照 kit_hub.py status 的写法）：“## 主任务 slug”，一行基准测试（各版的提交号与时刻、门禁文件），再一张表：
    协调人与各阶段的报告、历史报告的份数、断点、证据文件数与变异的条数。"""
    def cell(entry: Dict[str, Any], key: str) -> str:
        if not entry["exists"]:
            return "目录不在"
        found = entry[key]
        return "无" if found is None else "%d 字节%s" % (found["bytes"], "（截断）" if found["truncated"] else "")

    def shown(value: Any) -> str:
        return "-" if value is None else str(value)

    oracles = payload["oracles"]
    print("## %s %s" % (payload["task"], shown(payload["slug"])))
    print("- 基准测试：%s" % ("；".join("v%d %s（%s）" % (item["version"], item["commit"][:10], shown(item["committed_at"]))
                                       for item in oracles) + "；门禁文件 %s" % oracles[-1]["gate_file"] if oracles else "无"))
    print("| 阶段 | 工人 | 报告 | 历史报告 | 断点 | 证据文件 | 变异 |")
    print("|---|---|---|---|---|---|---|")
    for entry in ([payload["coordinator"]] if payload["coordinator"] is not None else []) + payload["stages"]:
        mutation = entry["mutation"]
        print("| %s | %s | %s | %d | %s | %d | %s |" % (
            entry["stage"], entry["worker"], cell(entry, "report"), entry["report_history"], cell(entry, "state"),
            len(entry["evidence"]), "-" if mutation is None else "抓住 %s、漏掉 %s、跳过 %s、出错 %s" % tuple(
                shown(mutation[key]) for key in HUB_MUTATION_COUNTS)))


# --- quizs（Quizs 的只读事实，r3 第 165 轮）-------------------------------------

#: 与 kit_hub 的 QUIZS_LIVE_ROOT、QUIZS_LIVE_NAMES、QUIZS_LIVE_FILES、QUIZS_PROFILE_IDS 和 resolve_quizs_command 相同（tests/test_kit_hub.py
#: 有一条核对）：config quizs 要在没装 kit_hub.py 的仓库里也能用，所以这里另放一份
QUIZS_LIVE_ROOT = "quizs-live"
QUIZS_LIVE_NAMES = ("plan.json", "profile.json", "qualification.json")
QUIZS_LIVE_ENV = ("QUIZS_LIVE_PLAN", "QUIZS_PROVIDER_PROFILE", "QUIZS_QUALIFICATION")
QUIZS_PROFILE_IDS = {"deepseek": "deepseek-api", "minimax": "minimax-m-plan", "stepfun": "stepfun-cn-step-plan", "glm": "glm-coding-plan"}
#: Quizs 两条只读命令（Quizs 的 M2，54f3438）输出的 schema_version、live status 的五种 state，每次的时限（秒）
QUIZS_PROVIDERS_SCHEMA, QUIZS_LIVE_SCHEMA, QUIZS_TIMEOUT = "quizs.providers.v1", "quizs.live-status.v1", 30
QUIZS_LIVE_STATES = ("ready", "expired", "build_mismatch", "invalid", "missing")
#: T071 D1/D2：hub 的工人共用的名额库（信箱下的目录，同 kit_hub 的 QUIZS_STATE_DIR）与它的库文件名（Quizs M14）
QUIZS_STATE_ROOT, QUIZS_PERMIT_STORE = "quizs-state", "provider-permits.sqlite"


def quizs_command() -> List[str]:
    """quizs 的命令：QUIZS_CMD 是 JSON 的字符串列表，缺省是 PATH 里的 quizs。与 hub 一样不认配置中心登记的 quizs 运行时；
    QUIZS_CMD 不是 JSON 时 hub 冒堆栈，这里报错。"""
    raw = os.environ.get("QUIZS_CMD")
    if not raw:
        return [shutil.which("quizs") or "quizs"]
    try:
        value = json.loads(raw)
    except ValueError:
        value = None
    if not isinstance(value, list) or not value or not all(isinstance(item, str) and item for item in value):
        raise _error("QUIZS_CMD 要是非空的字符串列表（JSON）")
    return value


def cmd_quizs(args: Any) -> int:
    return _run({"providers": _quizs_providers, "live": _quizs_live}[args.quizs_action], args)


def _quizs_json(command: List[str], words: List[str], env: Dict[str, str],
                schema: str) -> Tuple[Optional[Dict[str, Any]], Optional[str], int]:
    """跑一条 Quizs 的只读命令（不读凭据、不发请求），交回（输出的 JSON 对象，问题，退出码）。起不来、超时、退出码不是 0、输出不是
    这个 schema_version 的对象时对象是 None，问题里带退出码与脱敏之后的最后一行（截到 200 个字）。"""
    code, out, err = pd.run_capture(command + words, env=env, timeout=QUIZS_TIMEOUT)
    if code == 0:
        try:
            data = json.loads(out)
        except ValueError:
            data = None
        if isinstance(data, dict) and data.get("schema_version") == schema:
            return data, None, code
    lines = [line.strip() for line in pd.redact_secrets(err if code else out).splitlines() if line.strip()]
    detail = "退出码 %d" % code if code else "输出不是 %s 的 JSON 对象" % schema
    return None, "quizs %s 失败（%s）%s" % (" ".join(words[:2]), detail, "：" + lines[-1][:200] if lines else ""), code


def _quizs_version(command: List[str], env: Dict[str, str]) -> Tuple[int, str, Optional[str]]:
    """第 214 轮：quizs 的版本，交回（退出码, 版本, 问题）。quizs 不认 --version（Quizs 的 main.ts 用 parseArgs 严格解析，不认得的
    旗标按用法错退出 2），版本是 providers list 交回的 build_id；读不出时版本是空串，问题照 config quizs providers 的说法。"""
    pd.ensure_argv_safe(command)  # 同 _probe_version：本机文件给出的批处理包装，参数含特殊字符时不运行
    data, problem, code = _quizs_json(command, ["providers", "list"], env, QUIZS_PROVIDERS_SCHEMA)
    build = data.get("build_id") if data is not None else None
    return code, pd.redact_secrets(build) if isinstance(build, str) else "", problem


def _quizs_providers(args: Any) -> int:
    _kc_, _repo_, config = _open(args)
    env, _removed = pd.child_env(config)
    data, problem, _code = _quizs_json(quizs_command(), ["providers", "list"], env, QUIZS_PROVIDERS_SCHEMA)
    providers = None if data is None else data.get("providers")
    if data is None or not isinstance(providers, list) or not all(isinstance(item, dict) for item in providers):
        raise _error(problem or "quizs providers list 给的 providers 不是对象的列表")
    if args.json:
        _print_json({"build_id": data.get("build_id"), "providers": providers})
        return EXIT_OK
    if not providers:
        print("quizs providers list 没有列出提供方")
    for item in providers:
        thinking = item.get("thinking")
        print("%-10s %-22s %-16s %s" % (item.get("provider"), item.get("id"), item.get("model"),
                                        "、".join(str(level) for level in thinking) if isinstance(thinking, list) else thinking))
    return EXIT_OK


def _quizs_live_sets(root: Path) -> List[Dict[str, Any]]:
    """各套 live 文件：信箱 quizs-live/ 下的每个目录（目录名就是提供方，按名字排），再加环境变量给的那一套（hub 在信箱的那套
    不全时退回它；三个变量都没设就没有）。quizs live status 只认一个目录：三个变量不全、三份不在同一个目录或不叫那三个名字时只记问题。"""
    folder = root / ".agent" / "mailbox" / QUIZS_LIVE_ROOT
    names = sorted(entry.name for entry in folder.iterdir() if entry.is_dir()) if folder.is_dir() else []
    sets: List[Dict[str, Any]] = [{"source": "mailbox", "provider": name, "live_dir": str(folder / name), "problem": None}
                                  for name in names]
    given = [os.environ.get(name) or "" for name in QUIZS_LIVE_ENV]
    if not any(given):
        return sets
    row: Dict[str, Any] = {"source": "env", "provider": None, "live_dir": None, "problem": None}
    paths = [Path(value) for value in given]
    if not all(given):
        row["problem"] = "没有设 %s" % "、".join(name for name, value in zip(QUIZS_LIVE_ENV, given) if not value)
    elif len({str(path.parent) for path in paths}) > 1 or tuple(path.name for path in paths) != QUIZS_LIVE_NAMES:
        row["problem"] = "环境给的三份 live 文件不在同一个目录或不叫 %s：quizs live status 只认一个目录" % "、".join(QUIZS_LIVE_NAMES)
    else:
        row["live_dir"] = str(paths[0].parent)
    return sets + [row]


def _quizs_provider_of(status: Dict[str, Any]) -> Optional[str]:
    profile = status.get("profile")
    profile_id = profile.get("id") if isinstance(profile, dict) else None
    return next((name for name, known in QUIZS_PROFILE_IDS.items() if known == profile_id), None)


def _quizs_permits_line(permits: Any) -> Optional[str]:
    """名额行（T071 D1/D2）：permits 是对象才有；已占与容量照打，排队与已退出只认真正的整数（bool 不算）且大于 0，别的一律当 0。"""
    if not isinstance(permits, dict):
        return None
    counts = permits.get("counts")
    queued = counts.get("queued") if isinstance(counts, dict) else None
    orphaned = permits.get("orphaned")
    line = "  名额：已占 %s/%s" % (permits.get("occupied"), permits.get("capacity"))
    if isinstance(queued, int) and not isinstance(queued, bool) and queued > 0:
        line += "；排队 %s" % queued
    if isinstance(orphaned, int) and not isinstance(orphaned, bool) and orphaned > 0:
        line += "；其中 %s 个的请求进程已退出" % orphaned
    return line


def _quizs_live(args: Any) -> int:
    _kc_, repo, config = _open(args)
    env, _removed = pd.child_env(config)
    command = quizs_command()
    # T071 D1/D2：hub 的工人共用的名额库在信箱的 quizs-state 下。库文件在才带上它（Quizs M14 起 live status 报 permits）；
    # 目录不在、是文件、里面没有库文件时 Quizs 都按用法错退出 2，那就照旧不带
    state_dir = repo.root / ".agent" / "mailbox" / QUIZS_STATE_ROOT
    store = ["--provider-state-dir", str(state_dir)] if (state_dir / QUIZS_PERMIT_STORE).is_file() else []
    rows = []
    for row in _quizs_live_sets(repo.root):
        status = None
        if row["live_dir"] is not None:
            status, row["problem"], _code = _quizs_json(command, ["live", "status", "--live-dir", row["live_dir"]] + store,
                                                        env, QUIZS_LIVE_SCHEMA)
        if status is not None and status.get("state") not in QUIZS_LIVE_STATES:
            status, row["problem"] = None, "quizs live status 给的 state 不认得：%s" % _shown(status.get("state"))
        if row["provider"] is None and status is not None:
            row["provider"] = _quizs_provider_of(status)
        rows.append(dict(row, status=status))
    if args.json:
        _print_json({"live": rows})
        return EXIT_OK
    if not rows:
        print("没有 live 文件：信箱的 %s/ 下没有目录，也没有设 %s" % (QUIZS_LIVE_ROOT, "、".join(QUIZS_LIVE_ENV)))
    for row in rows:
        status = row["status"] or {}
        print(("%-10s %-8s %-15s %s" % (row["provider"] or "?", row["source"], status.get("state") or "读不出",
                                        row["live_dir"] or "")).rstrip())
        missing = status.get("missing")
        note = row["problem"] or ("缺 " + "、".join(str(name) for name in missing) if isinstance(missing, list) and missing
                                  else status.get("problem"))
        if note:
            print("  %s" % note)
        permits = _quizs_permits_line(status.get("permits"))
        if permits:
            print(permits)
    return EXIT_OK


# --- preset ----------------------------------------------------------------

def cmd_preset(args: Any) -> int:
    return _run({"list": _preset_list, "show": _preset_show, "save": _preset_save, "use": _preset_use,
                 "diff": _preset_diff, "remove": _preset_remove}[args.preset_action], args)


def _preset_roles(presets: Dict[str, Any], name: str) -> Dict[str, Any]:
    spec = presets.get(name) if not str(name).startswith("_") else None
    if not isinstance(spec, dict) or not isinstance(spec.get("roles"), dict):
        raise _error("没有方案 %s" % _shown(name))
    return {role: binding for role, binding in _entries(spec["roles"])}


def _preset_list(args: Any) -> int:
    _kc_, _repo_, config = _open(args)
    active = config.get("active_preset")
    rows = [{"name": name, "description": spec.get("description") if isinstance(spec, dict) else None,
             "roles": sorted(role for role, _binding in _entries(spec.get("roles", {})))
             if isinstance(spec, dict) and isinstance(spec.get("roles"), dict) else [], "active": name == active}
            for name, spec in _entries(_mapping(config, "presets"))]
    if args.json:
        _print_json({"active_preset": active, "presets": rows})
        return EXIT_OK
    if not rows:
        print("还没有方案：config preset save <名>")
    for row in rows:
        print("%s %-16s %s  %s" % ("*" if row["active"] else " ", row["name"], "、".join(row["roles"]),
                                   row["description"] or ""))
    return EXIT_OK


def _preset_show(args: Any) -> int:
    _kc_, _repo_, config = _open(args)
    roles = _preset_roles(_mapping(config, "presets"), args.name)
    current = _mapping(config, "roles")
    active = config.get("active_preset") == args.name
    rows = [{"role": role, "binding": binding, "current": current.get(role), "differs": current.get(role) != binding}
            for role, binding in sorted(roles.items())]
    if args.json:
        _print_json({"name": args.name, "active": active, "roles": rows})
        return EXIT_OK
    print("方案 %s%s" % (args.name, "（当前在用）" if active else ""))
    for row in rows:
        print("  %-16s %s%s" % (row["role"], json.dumps(row["binding"], ensure_ascii=False),
                                "  ← 当前绑定与它不一致" if row["differs"] and active else ""))
    return EXIT_OK


def _preset_save(args: Any) -> int:
    if not _id_ok(args.name):
        raise _error("方案名不合法（小写字母、数字与连字符）：%s" % _shown(args.name), EXIT_USAGE)
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transaction(repo, "preset.save", args.name, confirm=args.yes) as txn:
        config = txn.config
        roles = _mapping(config, "roles")
        selected = [role.strip() for role in args.roles.split(",") if role.strip()] if args.roles \
            else [role for role in ROLES if role in roles]
        unknown = [role for role in selected if role not in ROLES]
        if unknown:
            raise _error("未知角色：%s（只有 %s）" % ("、".join(_shown(role) for role in unknown), "、".join(ROLES)), EXIT_USAGE)
        missing = [role for role in selected if role not in roles]
        if missing:
            raise _error("这些角色还没有写出绑定：%s（先 config role set）" % "、".join(missing))
        if not selected:
            raise _error("roles 里还没有绑定可存：先 config role set")
        presets = dict(_mapping(config, "presets"))
        if args.name in presets and not args.force:
            raise _error("方案 %s 已存在：要覆盖加 --force" % args.name)
        spec: Dict[str, Any] = {"roles": {role: json.loads(json.dumps(roles[role])) for role in selected}}
        if args.description is not None:
            spec["description"] = args.description
        presets[args.name] = spec
        config["presets"] = presets
        txn.publish(config)
    print("已保存方案 %s：%s" % (args.name, "、".join(selected)))
    return EXIT_OK


def _role_contract_versions(repo: Any) -> List[Tuple[str, str]]:
    """按角色写的合同版本与它们的记录状态（D8 的影响说明）：[(task.vN, 状态)]。只读合同与记录。"""
    rows: List[Tuple[str, str]] = []
    plans = repo.plans_dir
    try:
        paths = sorted(plans.glob("*.v*.json")) if plans.is_dir() else []
    except OSError:
        return rows
    for path in paths:
        try:
            raw = json.loads(path.read_bytes().decode("utf-8"))
        except (OSError, ValueError):
            continue
        executor = raw.get("executor") if isinstance(raw, dict) else None
        task_id, version = raw.get("task_id") if isinstance(raw, dict) else None, \
            raw.get("plan_version") if isinstance(raw, dict) else None
        if pd.executor_class(executor) != "role" or not isinstance(task_id, str) or not pd.TASK_ID_RE.match(task_id) \
                or isinstance(version, bool) or not isinstance(version, int):
            continue
        try:
            status = "沿用版本记录" if pd.load_binding_record(repo, task_id, version) is not None else "还没有记录，会用新绑定"
        except pd.DispatchError:
            status = "版本记录无效"
        rows.append(("%s.v%d（%s）" % (task_id, version, executor.get("role")), status))
    return rows


def _preset_use(args: Any) -> int:
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transaction(repo, "preset.use", args.name, confirm=args.yes) as txn:
        config = txn.config
        listed = _preset_roles(_mapping(config, "presets"), args.name)
        roles = dict(_mapping(config, "roles"))
        for role, binding in listed.items():  # 只覆盖方案里列出的角色（D8）
            roles[role] = json.loads(json.dumps(binding))
        config["roles"] = roles
        config["active_preset"] = args.name
        print("影响（写入之前）：运行中与已准备的 attempt 不受影响（执行模型在 prepare 时已固定）")
        for version, status in _role_contract_versions(repo):
            print("  %s：%s" % (version, status))
        changed = txn.publish(config)
    print("%s 方案 %s（覆盖 %s）" % ("已切换到" if changed else "没有变化：", args.name, "、".join(sorted(listed))))
    for role in sorted(listed):  # 与 role set 相同的提示（闸二第 4 片 S4）
        for warning in _binding_warnings(config, role):
            print("WARN  %s" % warning)
    return EXIT_OK


def _preset_diff(args: Any) -> int:
    _kc_, _repo_, config = _open(args)
    presets = _mapping(config, "presets")
    left, right = _preset_roles(presets, args.a), _preset_roles(presets, args.b)
    rows = [{"role": role, "a": left.get(role), "b": right.get(role), "same": left.get(role) == right.get(role)}
            for role in ROLES if role in left or role in right]
    if args.json:
        _print_json({"a": args.a, "b": args.b, "roles": rows})
        return EXIT_OK
    for row in rows:
        print("%-16s %s" % (row["role"], "相同" if row["same"] else "%s：%s  |  %s：%s" % (
            args.a, json.dumps(row["a"], ensure_ascii=False) if row["a"] is not None else "未列出",
            args.b, json.dumps(row["b"], ensure_ascii=False) if row["b"] is not None else "未列出")))
    return EXIT_OK


def _preset_remove(args: Any) -> int:
    kc = _kc()
    repo = kc._repo(args.repo)
    with kc.config_transaction(repo, "preset.remove", args.name, confirm=args.yes) as txn:
        config = txn.config
        presets = dict(_mapping(config, "presets"))
        _preset_roles(presets, args.name)
        if config.get("active_preset") == args.name:
            raise _error("方案 %s 正在用：先 preset use 别的方案，或 config unset active_preset" % args.name)
        del presets[args.name]
        if presets:
            config["presets"] = presets
        else:
            config.pop("presets", None)
        txn.publish(config)
    print("已删除方案 %s" % args.name)
    return EXIT_OK


# --- doctor（D10）-----------------------------------------------------------

def cmd_doctor(args: Any) -> int:
    return _run(_doctor, args)


def _yes_no(value: Any) -> str:
    return "不适用" if value is None else ("是" if value else "否")


def _credential_ready(env: Dict[str, str], names: Any) -> Dict[str, bool]:
    """D9：名字出现在 child_env(config) 里（按大写比较）且值非空才算可用；只判断，不输出值。"""
    present = {name.upper(): value for name, value in env.items()}
    return {name: bool(present.get(name.upper())) for name in names if isinstance(name, str)} \
        if isinstance(names, list) else {}


def _doctor(args: Any) -> int:
    _kc_, repo, config = _open(args)
    env, _removed = pd.child_env(config)
    caches: Tuple[Dict[str, Any], Dict[Any, Any]] = ({}, {})
    rows = []
    if args.record:  # 按版本记录核验：与 run 用同一条命令、同一个模型与思考级别（闸二总复核第 2 轮 S4）
        rows.append(_record_readiness(repo, config, env, caches, args.record))
    for row in _role_rows(config) if not args.record else []:
        binding = row["binding"]
        if binding is None or binding.get("mode") != "headless":
            rows.append({"role": row["role"], "mode": binding.get("mode") if binding else None, "problems": [],
                         "text": _role_text(row), "ready": True})
            continue
        rows.append(_headless_readiness(repo, config, env, caches, row))
    _print_doctor(args, rows)
    return EXIT_OK if all(row["ready"] for row in rows) else EXIT_FAIL


def _record_readiness(repo: Any, config: Dict[str, Any], env: Dict[str, str], caches: Any, plan_key: str) -> Dict[str, Any]:
    """一个合同版本的执行模型记录能不能跑：命令按 run 的顺序解析（runtime 不必仍在配置里登记），模型列表、登录与思考级别
    都用记录里的值与 child_env(config)；允许列表按当前配置判断（run 时也重新检查）。"""
    match = pd.PLAN_KEY_RE.match(str(plan_key))
    if match is None:
        raise _error("--record 写成 <task-id>.v<N>：%s" % _shown(plan_key), EXIT_USAGE)
    task_id, version = match.group("task"), int(match.group("ver"))
    record = pd.load_binding_record(repo, task_id, version)
    if record is None:
        raise _error("%s 还没有版本记录：第一次 prepare 才会建立；核验当前绑定用 config doctor" % plan_key)
    entry = {key: record[key] for key in ("role", "profile", "runtime", "adapter", "provider", "model", "thinking")}
    entry["connected"] = record["adapter"] in ADAPTERS and record["role"] in ADAPTERS[record["adapter"]]["headless_roles"]
    out = _headless_readiness(repo, config, env, caches, entry)
    out["record"] = pd.binding_record_rel(task_id, version)
    return out


def _headless_readiness(repo: Any, config: Dict[str, Any], env: Dict[str, str], caches: Any,
                        row: Dict[str, Any]) -> Dict[str, Any]:
    """一个 headless 绑定（当前绑定或版本记录）的就绪事实与问题（D10）。版本与 --help 按 runtime 缓存，模型列表与
    auth check 按（runtime, provider, model）缓存，思考级别逐个判断。"""
    by_runtime, by_model = caches
    allowed = config.get("allowed_executors")
    out: Dict[str, Any] = {"role": row["role"], "mode": "headless", "problems": []}
    out.update({key: row.get(key) for key in ("profile", "runtime", "adapter", "provider", "model", "thinking",
                                              "connected")})
    problems = out["problems"]
    if not row.get("connected"):
        problems.append("适配器 %s 本轮没有接通 %s" % (row.get("adapter") or "未登记", row["role"]))
    runtime = row.get("runtime")
    quizs_notes: List[str] = []
    probe = by_runtime.get(runtime) if runtime is not None else None
    if probe is None and runtime is not None and row.get("adapter") is not None:
        command, source, lines = runtime_command(repo, config, runtime, row.get("adapter"))
        probe = {"command": command, "source": source, "notes": lines, "version": None, "version_exit_code": None}
        if command is not None and row["adapter"] == "quizs":
            # 第 214 轮：quizs 不认 --version，版本取 providers list 的 build_id（同样按 runtime 缓存）；没有 --version 的退出码可查，
            # 这一项记 0，读不出版本的问题记在 version_problem
            _code, probe["version"], probe["version_problem"] = _quizs_version(command, env)
            probe["version_exit_code"] = 0
        elif command is not None:
            probe["version_exit_code"], probe["version"] = _probe_version(command, env)
            if row["adapter"] == "pi":
                probe["help"] = _probe_help(command, env)  # 版本与 --help 按 runtime 缓存（D10）
        by_runtime[runtime] = probe
    if probe is None or probe["command"] is None:
        problems.append("找不到 runtime %s 的命令" % runtime)
        probe = probe or {"command": None, "source": "missing", "notes": []}
    else:
        out.update(command=_shown_command(probe["command"]), source=probe["source"], version=probe["version"])
        relative = cwd_relative_parts(probe["command"])
        if relative:
            problems.append("命令里有相对路径（%s）：run 在 attempt 的 worktree 里运行它，这里在当前目录探测，结果代表不了 run；"
                            "写成绝对路径" % "、".join(_shown_command(relative) or []))
        if probe["version_exit_code"] != 0:
            problems.append("%s --version 退出码 %s" % (runtime, probe["version_exit_code"]))
        if probe.get("version_problem"):
            problems.append(probe["version_problem"])
        if row["adapter"] == "pi" and row.get("provider") and row.get("model"):
            key = (runtime, row["provider"], row["model"])
            if key not in by_model:  # 模型列表与 auth check 按（runtime, provider, model）分别运行（D10）
                by_model[key] = pd.pi_model_readiness(probe["command"], row["provider"], row["model"], None,
                                                      probe["help"]["thinking_levels"], env)
            facts, found = by_model[key]
            out["model_listed"] = facts.get("executor_model_listed")
            out["auth_ready"] = facts.get("executor_auth_check", {}).get("exit_code") == 0
            out["thinking_supported"] = row.get("thinking") in probe["help"]["thinking_levels"]
            problems.extend(found)
            if not out["thinking_supported"]:  # 思考级别逐个角色判断，不进缓存的键
                problems.append("思考级别 %s 不受本机 pi 支持" % row.get("thinking"))
            if probe["help"]["exit_code"] != 0:  # 与 runtime probe 相同（闸二第 4 片 S2）
                problems.append("%s --help 退出码 %s" % (runtime, probe["help"]["exit_code"]))
            if probe["help"]["missing_flags"]:
                problems.append("pi 缺少参数：%s" % "、".join(probe["help"]["missing_flags"]))
        if row["adapter"] == "quizs" and row.get("provider") and row.get("model"):
            # 第 214 轮：就绪是 run 的预检里与 attempt 无关的那几条（pd.quizs_readiness，同样的 helper）；三项事实取 live status：
            # 档案的模型就是绑定的模型、state 是 ready、档位在档案的 thinking 里
            executor = {key: row.get(key) for key in ("provider", "model", "thinking")}
            found, quizs_notes, status = pd.quizs_readiness(probe["command"], executor, repo.agent_dir / "mailbox", repo.root, env)
            profile = status.get("profile") if isinstance(status, dict) and isinstance(status.get("profile"), dict) else None
            levels = profile.get("thinking") if profile is not None and isinstance(profile.get("thinking"), list) else []
            out["model_listed"] = None if profile is None else profile.get("model") == row.get("model")
            out["auth_ready"] = isinstance(status, dict) and status.get("state") == "ready"
            out["thinking_supported"] = None if profile is None else row.get("thinking") in levels
            problems.extend(found)
    out["notes"] = probe.get("notes", []) + quizs_notes
    if row["role"] in ("execution", "contract") and allowed:  # 与内核同一个判定，含固定的 thinking（闸二总复核 S3）
        problem = pd.allowed_executor_check(config, row.get("provider"), row.get("model"), row.get("thinking"))
        out["allowed"] = problem is None
        if problem is not None and problem[0] == "missing":
            problems.append("%s/%s 不在 allowed_executors 里" % (row.get("provider"), row.get("model")))
        elif problem is not None:
            problems.append("allowed_executors 把 %s/%s 的思考级别固定为 %s，profile 是 %s" % (
                row.get("provider"), row.get("model"), problem[1], row.get("thinking")))
    else:
        out["allowed"] = None
    profiles = _mapping(config, "profiles")
    spec = profiles.get(row.get("profile")) if isinstance(profiles.get(row.get("profile")), dict) else {}
    out["credentials"] = _credential_ready(env, spec.get("credential_env", []))
    missing = [name for name, ready in out["credentials"].items() if not ready]
    if missing:
        problems.append("凭据变量不可用（被移除、没有设置或为空）：%s" % "、".join(missing))
    out["ready"] = not problems
    return out


def _print_doctor(args: Any, rows: List[Dict[str, Any]]) -> None:
    ready = all(row["ready"] for row in rows)
    if args.json:
        _print_json({"ready": ready, "roles": rows})
        return
    for row in rows:
        if "text" in row:
            print("%-16s %s" % (row["role"], row["text"]))
            continue
        if row.get("record"):
            print("版本记录 %s" % row["record"])
        print("%-16s %s · profile %s · runtime %s（%s，%s %s）· %s" % (
            row["role"], "就绪" if row["ready"] else "未就绪", row.get("profile"), row.get("runtime"),
            row.get("adapter"), row.get("source", "missing"), " ".join(row.get("command") or []) or "", row.get("version") or ""))
        print("%-16s 模型 %s/%s · thinking %s · 模型列表 %s · 登录 %s · 思考级别 %s · 允许列表 %s · 凭据 %s · %s" % (  # D10
            "", row.get("provider"), row.get("model"), row.get("thinking"), _yes_no(row.get("model_listed")),
            _yes_no(row.get("auth_ready")), _yes_no(row.get("thinking_supported")),
            "不限制" if row.get("allowed") is None else _yes_no(row.get("allowed")),
            "、".join("%s %s" % (name, "可用" if ready else "不可用") for name, ready in row["credentials"].items()) or "无",
            "已接通" if row.get("connected") else "未接通"))
        for note in row.get("notes", []):
            print("  %s" % note)
        for problem in row["problems"]:
            print("  - %s" % problem)
    print("全部就绪" if ready else "有未就绪的角色")
