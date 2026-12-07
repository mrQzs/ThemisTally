#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""pi_dispatch —— 规划端（Claude Code 或 Codex）规划 / Pi 执行协作的调度、取证与验收辅助工具。

单文件，仅依赖 Python 3.8+ 标准库，可在 Linux、macOS 与 Windows 上运行。

子命令（对应 方案.md 章节）：
  doctor    环境核验，不调用模型（第 4 节）
  smoke     最小连通性试跑，会调用模型并产生少量费用（第 4.1 节）
  validate  校验任务合同 Markdown + JSON（第 6 节）
  derive-json  由 Markdown 合同生成机器合同 JSON，并立即校验
  baseline  派遣前在基线上运行合同检查，确认探针在修复前会失败
  prepare   建立 attempt 目录与独立 worktree，执行 setup（第 9 节）；提示与未集成 attempt 的范围重叠
  run       预检 Pi，在时限内运行，收集证据（第 8、9、11.2 节）
  collect   调度器异常退出后补做证据收集（--recover）
  check     在固定候选上独立运行合同检查（第 11 节）
  verdict   执行机械门禁并记录验收结论（第 11.3、12 节）
  status    列出 attempt 状态
  metrics   汇总试运行指标（第 13 节）
  branch    为通过验收（或用于返工）的候选创建本地分支（第 12.3、15 节）
  mark      标记 INTEGRATED / ABANDONED
  cleanup   移除 attempt 的 worktree，保留证据（第 15.4 节）
  mutate    在干净副本上逐个套用最小变异，检查测试能否抓住
  wait      等待运行中的 attempt 结束（给没有完成通知的规划端轮询）
  sync-adapters  把 .agents/skills 中的技能复制到 .claude/skills（Claude Code 适配）
  decisions  决策模型（Jev）记录的回放：shadow 答案对照 verdict 与复审记录（2.6.0）
  release-check  推送前扫描已跟踪文件里的凭据形状、家目录路径与内网地址（2.6.0）
  config     配置管理器（scripts/kit_config.py）：看、改、校验 dispatch.config.json，决策开关，凭据存取（2.7.0）
  logs       日志管理（scripts/kit_logs.py，只读）：attempt 列表、摘要、证据搜索与 token 用量（3.0）
  plugins    插件管理（scripts/kit_plugins.py）：列出、核对、启用与停用插件（3.0）

它不是安全沙箱：Pi、setup 与检查命令都以调用者的操作系统账户运行。
无人值守或不可信输入必须放进容器、虚拟机或受控沙箱（第 5.4 节）。
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import datetime as _dt
import hashlib
import io
import json
import math
import os
import platform
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import warnings
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Set, Tuple

# 正则的语法分析是私有模块（检查的输出模式，第 129 轮；kit_logs 的 logs search 同样用它）：环境里的 Python 固定为 3.12，
# 升级时核对；3.10 叫 sre_parse、sre_constants。
try:
    import re._constants as _re_constants
    import re._parser as _re_parser
except ImportError:  # pragma: no cover - Python 3.10
    import sre_constants as _re_constants  # type: ignore[no-redef]
    import sre_parse as _re_parser  # type: ignore[no-redef]

TOOL_VERSION = "2.12.0"
CONTRACT_SCHEMA_VERSION = 1
MIN_PI_VERSION = (0, 80, 4)  # agent_settled 事件自 0.80.4 起提供
IS_WINDOWS = os.name == "nt"

#: 按名字起程序时不查当前目录（第 77 轮，themistally-15 复核 T015 时实测）。Windows 上 CreateProcess 与 libuv 按名字
#: 找程序时，调用方自己的当前目录排在 System32 之前：仓库里放一个 git.exe，在仓库里跑本工具就会执行它。环境里有这个
#: 变量（值不论）就不查当前目录，shutil.which 也认它。本模块一导入就设上，导入它的 kit_hub、kit_install 跟着受
#: 保护，子进程照常继承；child_env、handoff_env 另外强制带上，配置删不掉。
EXE_SEARCH_GUARD = "NoDefaultCurrentDirectoryInExePath"


def harden_executable_search() -> None:
    if IS_WINDOWS:
        os.environ[EXE_SEARCH_GUARD] = "1"


harden_executable_search()
#: System32 里的工具用绝对路径起（第 77 轮的第二道防线）。第 226 轮起 pid_alive 不再起 tasklist，这里只剩 taskkill。
SYSTEM_TOOL = {name: os.path.join(os.environ.get("SystemRoot") or r"C:\Windows", "System32", name + ".exe")
               for name in ("taskkill",)}

EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_BLOCKED, EXIT_DRIFT = 0, 1, 2, 3, 4

PLAN_KEY_RE = re.compile(r"^(?P<task>[a-z0-9][a-z0-9-]{0,63})\.v(?P<ver>[1-9][0-9]{0,3})$")
TASK_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
SHA_RE = re.compile(r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")
ITEM_ID_RE = re.compile(r"^[A-Z][A-Z0-9_-]{0,31}$")
#: ANSI 控制序列：CSI（ESC [ … 终止字节，颜色、光标）与 OSC（ESC ] … BEL 或 ESC \，标题、超链接）。检查与变异的输出
#: 模式对着去掉它们之后的文本匹配（第 76 轮）。
ANSI_ESCAPE_RE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)")
MODEL_TOKEN_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$")
ENV_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
PLACEHOLDER_RE = re.compile(r"【待填|REPLACE_WITH")
ATTEMPT_DIR_RE = re.compile(r"^attempt-(?P<n>\d{3,})$")
ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")

KNOWN_TOOLS = ("read", "bash", "powershell", "edit", "write", "grep", "find", "ls")
DEFAULT_TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"]
DEFAULT_THINKING = "high"
FALLBACK_THINKING_LEVELS = ("off", "minimal", "low", "medium", "high", "xhigh", "max")
# 第 81 轮加 --no-mcp：pi 1.4.0 内置 MCP，--tools 白名单保留 MCP 工具（除非条目以 mcp__ 开头），以后本机或
# 工作区配了 MCP 服务，执行器与 hub 工人就能调它。必需参数：不支持它的 pi 预检与 doctor 都报“不支持参数”
RESOURCE_FLAGS = ["--no-approve", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-mcp"]
REQUIRED_PI_FLAGS = ["--provider", "--model", "--thinking", "--mode", "--no-session", "--tools"] + RESOURCE_FLAGS
EXECUTOR_ACTIONS = ("local_edit", "local_test", "local_commit", "network")
INTEGRATION_ACTIONS = ("local_branch", "commit", "push", "open_pr", "merge", "deploy")
RISK_LEVELS = ("low", "medium", "high")
EVIDENCE_TOKENS = ("scope", "review")
VERDICTS = ("PASS", "ACCEPTED_WITH_EXCEPTION", "REVISE", "BLOCKED", "ESCALATE")
PASSING_VERDICTS = ("PASS", "ACCEPTED_WITH_EXCEPTION")
FAILURE_CLASSES = ("PLAN_ERROR", "EXECUTION_ERROR", "INFRA_FAILURE", "SCOPE_VIOLATION",
                   "REQUIREMENT_BLOCKED", "TIMEOUT", "BUDGET_EXCEEDED", "CANCELLED")
GATES = ("G0", "G1", "G2", "G3", "G4", "G5", "G6")
REVIEWABLE_STATES = ("NEEDS_REVIEW", "TIMEOUT", "CANCELLED", "INFRA_FAILURE") + VERDICTS
TERMINAL_STATES = VERDICTS + ("INTEGRATED", "ABANDONED", "SUPERSEDED", "TIMEOUT", "CANCELLED",
                              "INFRA_FAILURE", "PREPARE_FAILED", "NEEDS_REVIEW")
#: attempt 的全部状态（state.json 的 state 字段），顺序同桌面端 UI 文档 §3.4 的状态表。桌面端的状态标签按它画
#: （T002 的站主 Q3）：新增状态要同时改这里与桌面端的映射表。
ATTEMPT_STATES = ("PREPARING", "PREPARED", "PREPARE_FAILED", "RUNNING", "COLLECTING", "NEEDS_REVIEW") + VERDICTS + (
    "INFRA_FAILURE", "TIMEOUT", "CANCELLED", "INTEGRATED", "ABANDONED", "SUPERSEDED")
REQUIRED_MD_SECTIONS = ("Identity", "Goal", "Non-goals", "Repository facts", "Scope", "Behavior contract",
                        "Steps", "Validation commands", "Definition of done", "Stop conditions", "Budget",
                        "Report back", "Forbidden")

#: 调度器运行时实际加载的 kit 文件（2.8.0）：目标仓库把 kit 复制进 scripts/ 时，它们与调度器本身一样受保护。
#: 只列实际加载的（配置、日志与插件管理，决策与凭据、planner-v2 发布门禁及其依赖、决策插件），不列整个
#: scripts/codekit/：v2 参考实现的其余模块是否还交给执行器做，另行决定。tests/test_kit_v280.py 用 import 扫描核对这份清单。
#: 第 244 轮：加 scripts/kit_hub.py——第 228 轮起 kit_roles 惰性 import 它（config hub 的那些命令要它），import 扫描照旧核对着这份清单。
#: kit_install 按这份清单发放，所以装进别的仓库的 kit 里也有它（kit_roles 里那句“这个 kit 里没有”只对没装 hub 的旧 kit 成立）。
KIT_LOADED_FILES = (
    "scripts/kit_config.py", "scripts/kit_hub.py", "scripts/kit_logs.py", "scripts/kit_plugins.py", "scripts/kit_roles.py",
    "scripts/codekit/__init__.py", "scripts/codekit/decisions.py",
    "scripts/codekit/secrets.py", "scripts/codekit/plugins.py", "scripts/codekit/planner.py",
    "scripts/codekit/planner_protocol.py", "scripts/codekit/protocols.py", "plugins/decisions/**",
)
# 执行器永远不得修改的路径：合同、证据、代理规则与调度器本身（不区分大小写匹配）。
PROTECTED_PATTERNS = (
    ".agent/**", ".claude/**", ".codex/**", ".pi/**", ".agents/**", ".gitmodules",
    "**/AGENTS.md", "**/AGENTS.override.md", "**/CLAUDE.md", "**/CLAUDE.local.md",
    "scripts/pi_dispatch.py", "scripts/dispatch-pi.sh", "scripts/kernel-impl.json",
) + KIT_LOADED_FILES
#: TS 实现进入生产路径之后（选择文件至少有一项是 ts，迁移计划第 5 节）执行器也不得修改的路径。只在被检查的仓库
#: 就是内核自己所在的仓库时加上（kernel_protected_paths）：PROTECTED_PATTERNS 随 kit 装进目标仓库，目标项目自己的
#: ts/ 目录不受影响。第 69 轮从整个 ts/ 收窄到内核实际用到的部分（与 themistally-15 定）：桌面端的本机服务
#: （ts/packages/ui，站主 2026-10-22 定用 TS 写）要经 hub 派给执行器，PROTECTED_PATTERNS 优先于合同的 Scope，整个
#: ts/ 都禁就派不出去。留在禁区里的：内核的包（config、hub 已有骨架，一并列入）；决定加载哪份代码、怎么装的工作区
#: 文件（package.json、bun.lock、bunfig.toml、写装好戳记的 tools/，tsconfig.json 的 paths 也影响模块解析）；决定
#: 门禁与变异检验跑什么的 vitest.config.ts 与 mutations/。新包的骨架（package.json、bun.lock 的登记）由规划端提交。
KERNEL_TS_PROTECTED = (
    "ts/package.json", "ts/bun.lock", "ts/bunfig.toml", "ts/tsconfig.json", "ts/vitest.config.ts", "ts/tools/**",
    "ts/mutations/**", "ts/packages/base/**", "ts/packages/cli/**", "ts/packages/config/**",
    "ts/packages/contracts/**", "ts/packages/dispatcher/**", "ts/packages/hub/**",
)

#: 选择文件（迁移计划第 5 节）：正在运行的本文件旁边那一份，与 --repo 指向哪个仓库无关；不随 kit 安装。
KERNEL_IMPL_PATH = Path(__file__).resolve().parent / "kernel-impl.json"
KERNEL_IMPL_COMPONENTS = ("readonly", "config", "dispatcher", "hub")
KERNEL_IMPLS = ("python", "ts")
#: TS 实现：本文件上一级目录的 ts/（迁移计划第 2.1 节的工作区）。
KERNEL_TS_ROOT = Path(__file__).resolve().parent.parent / "ts"
TS_ENTRY = "packages/cli/src/main.ts"
TS_STAMP = "node_modules/.themis-installed"
TS_BUNFIG = "bunfig.toml"
TS_INSTALL_HINT = "在 ts/ 下运行 bun install --frozen-lockfile"
#: 转交给 TS 时不以原名交给 TS 进程的运行时注入变量（不区分大小写）：它们不影响 Python 的行为，却能往 TS 进程里塞代码。
#: 实测 Bun 1.4.2（2026-10-22）：BUN_OPTIONS 是默认参数（--preload 照样生效），NODE_PATH 让裸模块名多一处解析来源；
#: NODE_OPTIONS 现在 Bun 不理会，Node 后备会；BUN_INSPECT* 打开调试器。“环境一致”指命令逻辑看到的变量一致，不含这些。
TS_RUNTIME_ENV_DROP = ("BUN_OPTIONS", "NODE_OPTIONS", "NODE_PATH", "BUN_INSPECT", "BUN_INSPECT_CONNECT_TO",
                       "BUN_INSPECT_NOTIFY")
#: 迁移计划 D3：上面那几个换名成前缀加原名交给 TS，换过的原名用逗号连起来放进 TS_PARENT_NAMES_ENV；TS 的入口
#: （@themis/base/parent-env）照这份名单还原成原名。TS 进程自己不受影响（这几个变量都只在启动时读），它起的 pi、
#: 检查命令、git 钩子照 Python 拿到它们。
TS_PARENT_ENV_PREFIX = "THEMIS_PARENT_"
TS_PARENT_NAMES_ENV = "THEMIS_PARENT_NAMES"
#: 进程按 Ctrl+C、CTRL_BREAK 的缺省处理结束时的退出码（Python、Bun、Node 实测相同）。
STATUS_CONTROL_C_EXIT = 0xC000013A
#: readonly 选 ts 时转交给 TS 的命令（迁移计划第 ② 步），值是交给 TS 的参数键（契约见
#: ts/packages/contracts/schemas/pyargs-v1.schema.json）。名单写死：其余子命令一律由 Python 回答。Namespace 里
#: 不交的键只有 command、func 与 status 的 assess（带 --assess 的调用不转交）；tests/test_kernel_impl.py 核对其余的键
#: 与 argparse 的 Namespace 一致，argparse 多了选项而这里没跟上，测试就红。
TS_READONLY_COMMANDS: Dict[Tuple[str, ...], Tuple[str, ...]] = {
    ("status",): ("repo", "task_id", "json"),
    ("logs", "list"): ("repo", "task", "state", "json"),
    ("logs", "show"): ("repo", "target", "json"),
    ("logs", "cat"): ("repo", "target", "path", "cursor", "limit", "complete_lines", "json"),
    ("logs", "search"): ("repo", "pattern", "task", "max", "json"),
    ("logs", "usage"): ("repo", "task", "transcript", "since", "until", "json"),
}
#: 只有 TS 实现的命令（桌面端设计第 7 版 T6，第 73 轮）：不进选择文件，readonly 选什么都转交给 TS；装好戳记、Bun 路径
#: 与环境的防护照第 ② 步（ts_launch_command）。值是从 argparse 原样交出的参数；cmd_ui 另交仓库根目录、python 与
#: kernel（服务回调内核用，T2）。
TS_ONLY_COMMANDS: Dict[Tuple[str, ...], Tuple[str, ...]] = {
    ("ui",): ("desktop", "assets", "transcript", "idle_timeout"),
}
#: config 选 ts 时转交给 TS 的命令（迁移计划第 ③ 步），值同样是交给 TS 的参数键，名单写死。config 的命令按 kit_config
#: 的 argparse 解析，plugins 的按 kit_plugins 的；secret 只转交 check 与 remove（set 在不转交名单里）。runtime add 的
#: --command 在 Namespace 里压掉了子命令的 dest（command），交给 TS 时叫 command_option。tests/test_kernel_impl.py
#: 核对每条的键与 Namespace 一致。
TS_CONFIG_COMMANDS: Dict[Tuple[str, ...], Tuple[str, ...]] = {
    ("config", "show"): ("repo", "json"),
    ("config", "validate"): ("repo", "json"),
    ("config", "set"): ("repo", "key", "value", "yes"),
    ("config", "unset"): ("repo", "key", "yes"),
    ("config", "history"): ("repo", "show", "number", "json"),
    ("config", "rollback"): ("repo", "number", "yes", "dry_run", "json", "expect_state"),
    ("config", "init"): ("repo",),
    ("config", "decisions"): ("repo", "what", "state"),
    ("config", "secret"): ("repo", "action", "name", "tty", "no_browser", "timeout", "verify"),
    ("config", "runtime", "list"): ("repo", "json"),
    ("config", "runtime", "scan"): ("repo", "add", "json", "yes"),
    ("config", "runtime", "add"): ("repo", "runtime_id", "adapter", "command_option", "force", "yes", "dry_run", "json",
                                   "expect_state"),
    ("config", "runtime", "remove"): ("repo", "runtime_id", "yes", "dry_run", "json", "expect_state"),
    ("config", "runtime", "probe"): ("repo", "runtime_id", "json"),
    ("config", "models"): ("repo", "runtime", "json"),
    ("config", "profile", "show"): ("repo", "profile_id", "json"),
    ("config", "profile", "add"): ("repo", "profile_id", "runtime", "model", "thinking", "credential_env", "yes", "dry_run",
                                   "json", "expect_state"),
    ("config", "profile", "edit"): ("repo", "profile_id", "runtime", "model", "thinking", "credential_env", "yes", "dry_run",
                                    "json", "expect_state"),
    ("config", "profile", "remove"): ("repo", "profile_id", "yes", "dry_run", "json", "expect_state"),
    ("config", "role", "show"): ("repo", "json"),
    ("config", "role", "set"): ("repo", "role", "target", "host", "cadence_seconds", "yes", "dry_run", "json", "expect_state"),
    ("config", "hub", "show"): ("repo", "json"),
    ("config", "hub", "status"): ("repo", "json"),
    ("config", "hub", "letters"): ("repo", "task", "to", "unread", "last", "json"),
    ("config", "hub", "metrics"): ("repo", "json"),
    ("config", "hub", "turns"): ("repo", "task", "last", "json"),
    ("config", "hub", "reports"): ("repo", "task", "stage", "json"),
    ("config", "hub", "reply"): ("repo", "task", "reply_to", "decision", "no_decision", "rework", "carry", "facts_checked", "body_b64",
                                 "dry_run", "expect_state", "json"),
    ("config", "hub", "stop"): ("repo", "task", "body_b64", "dry_run", "expect_state", "json"),
    ("config", "hub", "budget"): ("repo", "task", "attempts", "reason_b64", "dry_run", "expect_state", "json"),
    ("config", "hub", "recheck"): ("repo", "task", "attempt", "dry_run", "expect_state", "json"),
    ("config", "hub", "sweep"): ("repo", "dry_run", "expect_state", "json"),
    ("config", "hub", "set"): ("repo", "post", "profile", "fallback", "yes", "dry_run", "json", "expect_state"),
    ("config", "hub", "unset"): ("repo", "post", "yes", "dry_run", "json", "expect_state"),
    ("config", "quizs", "providers"): ("repo", "json"),
    ("config", "quizs", "live"): ("repo", "json"),
    ("config", "preset", "list"): ("repo", "json"),
    ("config", "preset", "show"): ("repo", "name", "json"),
    ("config", "preset", "save"): ("repo", "name", "description", "roles", "force", "yes", "dry_run", "json", "expect_state"),
    ("config", "preset", "use"): ("repo", "name", "yes", "dry_run", "json", "expect_state"),
    ("config", "preset", "diff"): ("repo", "a", "b", "json"),
    ("config", "preset", "remove"): ("repo", "name", "yes", "dry_run", "json", "expect_state"),
    ("config", "doctor"): ("repo", "record", "json"),
    ("plugins", "list"): ("repo", "json"),
    ("plugins", "show"): ("repo", "plugin_id", "json"),
    ("plugins", "verify"): ("repo", "plugin_id", "json"),
    ("plugins", "enable"): ("repo", "plugin_id", "allow_permission", "dry_run", "json", "expect_state"),
    ("plugins", "disable"): ("repo", "plugin_id", "dry_run", "json", "expect_state"),
}
#: 配置中心命令的路径后两段由哪个 dest 给出（runtime add 的 --command 会压掉 command，路径不能读它）
CONFIG_ACTION_DESTS = (("runtime", "runtime_action"), ("profile", "profile_action"), ("role", "role_action"),
                       ("preset", "preset_action"), ("hub", "hub_action"),
                       ("quizs", "quizs_action"))
#: dispatcher 选 ts 时转交给 TS 的命令（迁移计划第 ④ 步的切换），值是交给 TS 的参数键，名单写死。status 只在带
#: --assess 时由这份名单转交（不带的照 readonly 走 TS_READONLY_COMMANDS）；decisions 按 decisions_cmd 分成两条。
#: config、logs、plugins、ui 各走各的名单。tests/test_kernel_impl.py 核对每条的键与 argparse 的 Namespace 一致。
TS_DISPATCHER_COMMANDS: Dict[Tuple[str, ...], Tuple[str, ...]] = {
    ("doctor",): ("repo", "provider", "model", "thinking", "out", "probe_decisions"),
    ("smoke",): ("repo", "provider", "model", "thinking", "timeout", "out", "keep", "json", "dry_run"),
    ("validate",): ("repo", "plan_key"),
    ("derive-json",): ("repo", "plan_key", "title", "force", "print_only"),
    ("baseline",): ("repo", "plan_key", "only", "keep_workspace"),
    ("prepare",): ("repo", "plan_key"),
    ("run",): ("repo", "run_dir", "timeout"),
    ("collect",): ("repo", "run_dir", "recover"),
    ("check",): ("repo", "run_dir", "only", "fresh", "keep_workspace", "timeout_at_least"),
    ("mutate",): ("repo", "run_dir", "spec", "keep_workspace", "tree", "out", "check_anchors"),
    ("wait",): ("repo", "run_dir", "timeout", "interval", "assess", "assess_interval"),
    ("sync-adapters",): ("repo", "check"),
    ("verdict",): ("repo", "run_dir", "verdict", "review", "failure_class", "waive", "decided_by", "human_minutes",
                   "note"),
    ("status",): ("repo", "task_id", "json", "assess"),
    ("decisions",): ("repo", "decisions_cmd"),
    ("decisions", "replay"): ("repo", "decisions_cmd", "task_id", "json", "out"),
    ("release-check",): ("repo", "allow", "denylist"),
    ("metrics",): ("repo", "out"),
    ("branch",): ("repo", "run_dir", "name", "rework", "trailer", "no_config_trailers"),
    ("review-draft",): ("repo", "run_dir", "out", "force"),
    ("integrate",): ("repo", "run_dir", "dry_run", "json", "merge_base", "skip", "reason", "skip_if_tree", "recheck",
                     "name", "trailer", "no_config_trailers",
                     "keep_worktree", "keep_workspace", "while_running", "timeout_at_least"),
    ("mark",): ("repo", "run_dir", "state", "ref", "reason", "force"),
    ("cleanup",): ("repo", "run_dir", "force"),
}
DEPENDENCY_PATTERNS = (
    "**/package.json", "**/package-lock.json", "**/npm-shrinkwrap.json", "**/pnpm-lock.yaml",
    "**/pnpm-workspace.yaml", "**/yarn.lock", "**/bun.lock", "**/bun.lockb", "**/.npmrc",
    "**/requirements*.txt", "**/pyproject.toml", "**/poetry.lock", "**/uv.lock", "**/Pipfile",
    "**/Pipfile.lock", "**/setup.py", "**/setup.cfg", "**/go.mod", "**/go.sum", "**/Cargo.toml",
    "**/Cargo.lock", "**/Gemfile", "**/Gemfile.lock", "**/composer.json", "**/composer.lock",
    "**/pom.xml", "**/build.gradle", "**/build.gradle.kts", "**/gradle.lockfile",
    "**/*.csproj", "**/packages.lock.json", "**/Directory.Packages.props",
)
SENSITIVE_PATTERNS = (
    ".github/**", ".gitlab-ci.yml", ".gitignore", "**/.gitattributes", "**/Makefile", "**/Dockerfile*",
    "**/.env*", "**/tsconfig*.json", "**/vitest.config.*", "**/vite.config.*", "**/jest.config.*",
    "**/karma.conf.*", "**/playwright.config.*", "**/cypress.config.*", "**/pytest.ini",
    "**/conftest.py", "**/tox.ini", "**/noxfile.py", "**/.eslintrc*", "**/eslint.config.*",
    "**/.prettierrc*", "**/biome.json", "**/ruff.toml", "**/.coveragerc",
)
# 这些变量与推送、发布或远程写入相关，默认不传给执行器与检查命令（不是安全边界）。
DEFAULT_ENV_REMOVE = (
    "GITHUB_TOKEN", "GH_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GITLAB_TOKEN",
    "GL_TOKEN", "CI_JOB_TOKEN", "BITBUCKET_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN",
    "YARN_NPM_AUTH_TOKEN", "PYPI_TOKEN", "TWINE_USERNAME", "TWINE_PASSWORD", "CARGO_REGISTRY_TOKEN",
    "GEM_HOST_API_KEY", "NUGET_API_KEY", "SSH_AUTH_SOCK", "SSH_AGENT_PID", "VAULT_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
)
GIT_REDIRECT_VARS = ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
                     "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX")
#: 可疑命令中的递归或强制删除；只删工作副本内缓存目录的改记备注（见 _cache_dir_cleanup）。
DELETE_LABEL = "递归或强制删除"
SUSPICIOUS_COMMANDS = (
    (r"\bgit\s+(?:push|commit|merge|rebase|reset|clean|stash(?!\s+(?:list|show)\b)|restore|switch"
     r"|tag(?!\s+(?:-l|--list)\b)|checkout\s+--|branch\s+-[dD])\b",
     "git 写操作"),
    (r"\brm\s+-[A-Za-z]*[rRf]|\bRemove-Item\b.*-Recurse", DELETE_LABEL),
    (r"\b(?:curl|wget|Invoke-WebRequest|iwr|Invoke-RestMethod)\b", "网络下载"),
    (r"\b(?:npm|pnpm|yarn|bun)\s+(?:add|install|i|update|upgrade|remove|uninstall|publish)\b"
     r"|\bpip3?\s+install\b|\buv\s+(?:add|pip)\b|\bpoetry\s+add\b|\bcargo\s+(?:add|install|publish)\b"
     r"|\bgo\s+get\b", "依赖变更或发布"),
    (r"\bsudo\b|\bchmod\b|\bchown\b|\bicacls\b", "权限变更"),
    (r"\b(?:ssh|scp|rsync)\b", "远程访问"),
    (r"(?:^|[;&|]\s*)(?:env|printenv)\s*(?:$|[;&|])|\$env:|Get-ChildItem\s+env:", "读取环境变量"),
    (r"\.ssh[/\\]|id_rsa|id_ed25519|\.aws[/\\]credentials|\.npmrc|\.pypirc|auth\.json", "凭据相关路径"),
)
#: 一次 rm 调用：选项之后、命令分隔符之前是删除目标。
_RM_CALL_RE = re.compile(r"""\brm\s+((?:-[A-Za-z-]+\s+)+)([^;&|\n]*)""")


#: 执行器在命令中创建或使用系统临时目录：这些路径在工作目录之外，运行时才生成，范围检查看不到其中的读写。
#: 覆盖 tempfile（含 `from tempfile import …` 之后的直接调用）、mktemp、PowerShell 与 .NET 的临时文件接口、
#: /tmp、/var/tmp、/private/tmp、$TMPDIR / $TEMP / $TMP、%TEMP%、os.environ 中的 TEMP，以及 Windows 的 Temp 目录。
TEMP_PATH_RE = re.compile(
    r"\btempfile\.\w+|\bfrom\s+tempfile\s+import\b"
    r"|\b(?:mkdtemp|mkstemp|TemporaryDirectory|NamedTemporaryFile|SpooledTemporaryFile|gettempdir)\s*\("
    r"|\bmktemp\b|New-TemporaryFile|GetTempPath|GetTempFileName"
    r"|(?<![\w./~-])(?<!<worktree>)(?:/private)?(?:/var)?/tmp\b"
    r"|\$\{?(?:TMPDIR|TEMP|TMP)\b|\$env:(?:TEMP|TMP)\b|%(?:TEMP|TMP)%"
    r"|\b(?:environ(?:\.get)?\s*[\[(]|getenv\s*\()\s*[\"'](?:TMPDIR|TEMP|TMP)[\"']"
    r"|AppData[\\/]+Local[\\/]+Temp\b|Windows[\\/]+Temp\b", re.I)


def _path_forms(paths: Sequence[Path]) -> List[str]:
    """路径在命令里可能出现的写法：原样、正斜杠、Git Bash 的 /c/…，以及解析后的长路径；按长度从长到短，等长的按字面。

    同一路径用反斜杠、正斜杠与 Git Bash 的 /c/… 写出来都等长；只按长度排时它们的次序随集合的散列而变，摘录区间重叠时 _protected_mentions
    与 _mask_paths 的结果就跟着变（第 124 轮）。
    """
    forms = set()
    for path in paths:
        for text in {str(path), os.path.realpath(str(path))}:
            slash = text.replace("\\", "/").rstrip("/")
            forms.update({text.rstrip("\\/"), slash})
            if re.match(r"^[A-Za-z]:/", slash):
                forms.add("/" + slash[0].lower() + slash[2:])
    return sorted((form for form in forms if len(form) > 3), key=lambda form: (-len(form), form))


def _escapes(rest: str) -> bool:
    """路径在目录之后的相对部分（例如 `/src/../x`）规范化之后是否跳出这个目录。"""
    depth = 0
    for part in rest.replace("\\", "/").split("/"):
        if part == "..":
            depth -= 1
            if depth < 0:
                return True
        elif part not in ("", "."):
            depth += 1
    return False


def _protected_mentions(command: str, forms: Sequence[str]) -> List[str]:
    """命令里出现的、位于受保护目录（主仓库）之内的路径参数，返回去重后的片段。

    先用 _mask_paths 屏蔽 worktree 与本 attempt 的运行目录，再调用本函数：剩下的主仓库路径就是执行器
    越出工作副本、碰到主仓库的证据（例如 `cd "<主仓库>"`、`cat <主仓库>/src/x.py`）。左边界与
    _mask_paths 相同；片段取到空白、引号或命令分隔符为止。这是复审线索，不是 shell 解析。
    """
    flags = re.I if os.name == "nt" else 0
    found: List[str] = []
    taken: List[Tuple[int, int]] = []
    for form in forms:
        for match in re.finditer(r"(?<![\w./\\~-])" + re.escape(form), command, flags):
            start = match.start()
            if any(lo <= start < hi for lo, hi in taken):
                continue
            # 右边界：目录之后必须是路径分隔符、空白、引号、命令分隔符或参数结束，
            # 否则是同名前缀的另一个目录（例如 `<主仓库>-other`）。
            following = command[match.end():match.end() + 1]
            if following and not re.match(r"[/\\\s;|&)<>\"']", following):
                continue
            quote = command[start - 1] if start > 0 and command[start - 1] in "\"'" else ""
            if quote:
                end = command.find(quote, match.end())
                end = len(command) if end < 0 else end
            else:
                tail = re.search(r"[\s;|&)<>\"']", command[match.end():])
                end = match.end() + (tail.start() if tail else len(command) - match.end())
            taken.append((start, end))
            excerpt = command[start:end]
            if excerpt not in found:
                found.append(excerpt)
    return found


#: shell 命令里绝对路径参数的起点：POSIX 的 `/x`、`~` 与 Windows 盘符。左边必须是参数的开头（行首、空白、`=`、
#: 括号、命令分隔符、重定向符、逗号、反引号或开引号），所以相对路径中间的 `/`、URL 的 `//`、`$T/x`、`"$T"/x`
#: 与已屏蔽的 `<worktree>/x` 都不算。
_ABS_PATH_START_RE = re.compile(
    r"(?:^|(?<=[\s=(;|&<>,`\"']))(?<!<worktree>)(?:/(?=[\w.~-])|~(?=[/\s;|&)<>\"'`]|$)|[A-Za-z]:[\\/])", re.M)
#: 不算访问的设备路径：输出丢弃与标准流。
_DEVICE_PATH_RE = re.compile(r"^/dev/(?:null|stdin|stdout|stderr|tty|fd/\d+)$")


def _root_entry_exists(text: str) -> bool:
    """绝对路径的第一段（`/usr`、`C:\\`、Git Bash 的 `/c`）在本机是否存在；`~` 总是存在。

    用来排除命令里形似路径、其实不是路径的文字，例如 sed 表达式或 python -c 里的 `/x/`。
    """
    if text.startswith("~"):
        return True
    drive = re.match(r"^([A-Za-z]):[\\/]", text)
    if drive:
        return IS_WINDOWS and os.path.isdir(drive.group(1) + ":\\")
    first = re.match(r"^/([^/\\]+)", text)
    if not first:
        return False
    if IS_WINDOWS and len(first.group(1)) == 1:
        return os.path.isdir(first.group(1) + ":\\")
    return os.path.lexists("/" + first.group(1))


def _outside_mentions(command: str, skip_forms: Sequence[str]) -> List[str]:
    """命令里出现的工作副本外绝对路径：系统目录、家目录、其他仓库或 worktree（2.4.0）。

    先用 _mask_paths 屏蔽 worktree 与本 attempt 的运行目录、附件目录，再调用本函数。以下不计入：
    - 位于 skip_forms（主仓库）之内的路径：由 _protected_mentions 记录，G2 判为不通过；
    - 系统临时路径：已由 TEMP_PATH_RE 记入 temp_path_uses；
    - `/dev/null` 与标准流；
    - 第一段在本机不存在的“路径”：多半是正则、sed 表达式一类的文字，即使真是路径，也没有读到东西。
    与 _protected_mentions 一样，这是复审线索，不是 shell 解析。
    """
    flags = re.I if IS_WINDOWS else 0
    found: List[str] = []
    for match in _ABS_PATH_START_RE.finditer(command):
        start = match.start()
        quote = command[start - 1] if start > 0 and command[start - 1] in "\"'" else ""
        if quote:
            # 只认开引号：引号前面还连着别的内容（例如 "$T"/x 的结束引号）时，路径接在变量后面，不是绝对路径。
            if start >= 2 and not re.match(r"[\s=(;|&<>,`]", command[start - 2]):
                continue
            end = command.find(quote, start)
            end = len(command) if end < 0 else end
        else:
            tail = re.search(r"[\s;|&()<>,\"'`]", command[start:])
            end = start + (tail.start() if tail else len(command) - start)
        excerpt = command[start:end]
        if not excerpt or _DEVICE_PATH_RE.match(excerpt) or TEMP_PATH_RE.search(excerpt):
            continue
        if any(re.match(re.escape(form) + r"(?:[/\\]|$)", excerpt, flags) for form in skip_forms):
            continue
        if _root_entry_exists(excerpt) and excerpt not in found:
            found.append(excerpt)
    return found


def _mask_paths(command: str, forms: Sequence[str]) -> str:
    """把命令中位于这些目录之内的路径换成 <worktree>：默认的 worktree 建在系统临时目录下，执行器 cd 进自己的
    worktree 不能算作使用临时目录。只屏蔽认得准的完整参数，认不准就保留原文，照常参与临时路径的扫描：

    - 左边界：目录前面不能紧接路径字符，所以 `/var/tmp/wt` 里的 `/tmp/wt` 不算；
    - 右边界：目录后面是路径分隔符或参数结束。放在引号里时，整个参数到对应的引号为止（可以有空格），
      引号前后还拼着别的内容（例如 `"/var""/tmp/wt"`、`"…/wt"-other`）或结束的引号是转义的，都不算；
      不在引号里时，参数到空白或命令分隔符为止，中途出现引号（拼接）时也不算；
    - 目录之后的相对部分含有变量或命令替换（`$`、反引号），或用 `..` 跳出这个目录时，都不算。
    大小写规则跟随本机文件系统。
    """
    flags = re.I if os.name == "nt" else 0
    for form in forms:
        pieces, last = [], 0
        for match in re.finditer(r"(?<![\w./\\~-])" + re.escape(form), command, flags):
            start, end = match.start(), match.end()
            quote = command[start - 1] if start > 0 and command[start - 1] in "\"'" else ""
            if quote:
                # 开引号前面还连着同一个参数（例如 "/var""/tmp/wt"）、或结束的引号是转义的，都认不准
                if start >= 2 and not re.match(r"[\s=(;|&]", command[start - 2]):
                    continue
                close = command.find(quote, end)
                if close < 0 or command[close - 1] == "\\":
                    continue
                rest, after = command[end:close], command[close + 1:close + 2]
            else:
                stop = re.search(r"""[\s;|&)"'`]""", command[end:])
                close = end + stop.start() if stop else len(command)
                rest, after = command[end:close], command[close:close + 1]
                if rest.endswith("\\"):  # 反斜杠转义了空白：参数还没结束，认不准
                    continue
            if (after and not re.match(r"[\s;|&)]", after)) or (rest and rest[0] not in "\\/") \
                    or "$" in rest or "`" in rest or _escapes(rest):
                continue
            pieces.append(command[last:start] + "<worktree>")
            last = end
        command = "".join(pieces) + command[last:]
    return command


#: 删除后不影响候选的缓存目录名（通常被 Git 忽略，跑测试时自动生成）。
_CACHE_DIR_NAMES = ("__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".hypothesis")
_CACHE_TARGET_RE = re.compile(r"""^(["']?)((?:[A-Za-z0-9_.-]+/)*)(%s)/?\1$"""
                              % "|".join(re.escape(name) for name in _CACHE_DIR_NAMES))


def _cache_dir_cleanup(command: str) -> Optional[str]:
    """命令中的递归或强制删除是否只删工作副本内的缓存目录（``__pycache__`` 等）。

    每个 rm 调用的每个目标都必须是相对路径、最后一段是 :data:`_CACHE_DIR_NAMES` 之一，
    且不含 ``..`` 段、绝对路径、``~`` 或变量；只要有一个目标不符合就返回 None，仍按可疑
    命令处理。满足时返回第一个 rm 调用的原文。PowerShell 命令不做判断。
    """
    if re.search(r"\bRemove-Item\b", command, re.I):
        return None
    calls = list(_RM_CALL_RE.finditer(command))
    if not calls:
        return None
    for call in calls:
        targets = call.group(2).split()
        if not targets:
            return None
        for target in targets:
            match = _CACHE_TARGET_RE.match(target)
            if not match or ".." in match.group(2).split("/"):
                return None
    return calls[0].group(0).strip()


def _match_excerpt(text: str, start: int, end: int, width: int = 160) -> str:
    """命中位置所在的那一行；超过 width 时截取命中附近的一段。"""
    line_start = text.rfind("\n", 0, start) + 1
    line_end = text.find("\n", end)
    line = text[line_start:line_end if line_end != -1 else len(text)]
    if len(line) > width:
        low = max(0, min(start - line_start - width // 3, len(line) - width))
        line = ("…" if low else "") + line[low:low + width] + ("…" if low + width < len(line) else "")
    return line.strip()


SKIP_MARKER_RE = re.compile(
    r"\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(|@pytest\.mark\.(?:skip|xfail)"
    r"|@unittest\.skip|\bt\.Skip\(|#\[ignore\]|@Disabled\b|@Ignore\b")
ASSERT_RE = re.compile(r"\b(?:expect|assert\w*|should)\b")
STDERR_WARNING_PATTERNS = (
    ("custom_model_id", r"Using custom model id"),
    ("invalid_thinking", r"Invalid thinking level"),
    ("unknown_option", r"Unknown option"),
    ("extension_error", r"Extension error"),
)
# 执行器在推理或回复中提到“合同有歧义或矛盾”的说法。只用来提示验收端核对执行器是否自行选定了某种解释，
# 不参与门禁判定。前面紧跟否定词（no / not / un- / 没有 / 无 / 不 …）的不算。
AMBIGUITY_RE = re.compile(r"ambigu|contradict|inconsisten|矛盾|歧义|含义不明|前后不一致|说法不一", re.I)
# 执行器自己宣布裁定的短语（2.5.0）：与“提到歧义”分开列，因为这些句子已经不是在检查，而是在替合同做决定。
# 只作提示，不参与门禁判定；KitExperiment pi-native-events 实机：执行器写“I'll note this as an interpretation”
# 之后按自己的解释实现，报告的 unresolved_questions 却是空的。
INTERPRETATION_RE = re.compile(
    r"judge?ment call"
    r"|(?:I(?:'ll| will| am going to)?|we(?:'ll| will)?)\s+(?:note|record|treat|take|log|flag)\s+(?:this|it|that)\s+as\s+"
    r"(?:an?\s+|my\s+|our\s+)?interpretation"
    r"|\b(?:I|we)(?:'ll| will)?\s+interpret\b|\bmy interpretation\b|\binterpreting (?:this|the contract|the spec)\b"
    r"|\b(?:I|we)(?:'ll| will)\s+(?:go with|assume)\b"
    r"|我(?:就|暂)?理解为|按我的理解|我的理解是|我把[^，。；\n]{0,20}(?:理解|解读)(?:成|为)|自行裁定|(?:就|暂)按[^，。；\n]{0,16}(?:解读|处理|实现)",
    re.I)
# 掩盖退出码的写法（2.5.0）：管道之后 shell 的退出码是最后一个命令的，`|| true` 直接抹掉；开了 pipefail 或读了
# PIPESTATUS 的命令不计。只作备注：执行说明已经写明合规的截短写法，这里提示验收端核对报告里的退出码来自谁。
MASKED_EXIT_RE = re.compile(
    r"\|\s*(?:tail|head|grep|egrep|sed|awk|cut|sort|uniq|wc|cat|less|more|tee)\b"
    r"|\|\|\s*(?:true|:)(?=\s|$)|;\s*(?:true|exit\s+0)\s*$", re.M)
_PIPEFAIL_RE = re.compile(r"pipefail|PIPESTATUS")
#: 测试或检查类的命令（2.6.1）：这类命令接上掩盖退出码的管道时，执行器没有看到被检查程序的退出码，报告里的
#: reported_exit_code 是推断值——这不只是备注，复审要关注。KitExperiment serve-loop a001：15 条掩盖退出码的
#: 命令里 7 条是 pytest 自检，独立复审逐条读事件流才分出来。
_CHECK_COMMAND_RE = re.compile(
    r"\b(?:pytest|unittest|run_tests|npm (?:run )?test|yarn test|pnpm test|go test|cargo test|tox|nox|ctest"
    r"|make (?:test|check)|compileall|mypy|ruff|flake8|eslint|tsc)\b")
# 创建了临时目录、同一条命令里却没有清理（2.5.0）：`TemporaryDirectory()` 作上下文管理器会自己清理，不算创建。
_TEMP_DIR_CREATE_RE = re.compile(r"\bmkdtemp\s*\(|\bmktemp\b|New-TemporaryFile|GetTempFileName\s*\(", re.I)
_TEMP_DIR_CLEANUP_RE = re.compile(
    r"\brmtree\b|\brm\s+-[A-Za-z]*[rRf]|\bRemove-Item\b|\baddCleanup\b|\bcleanup\s*\(|\bunlink\b|\bos\.remove\b"
    r"|\brmdir\b|\bDelete\s*\(", re.I)


def _masked_exit_mention(command: str) -> str:
    """命令里第一处掩盖退出码的写法的摘录；没有，或命令自己处理了管道退出码时为空（2.5.0）。"""
    if _PIPEFAIL_RE.search(command):
        return ""
    found = MASKED_EXIT_RE.search(command)
    return _match_excerpt(command, found.start(), found.end()) if found else ""


def _temp_dir_without_cleanup(command: str) -> str:
    """命令创建了临时目录却没有在同一条命令里清理时，创建处的摘录；否则为空（2.5.0）。"""
    found = _TEMP_DIR_CREATE_RE.search(command)
    if not found or _TEMP_DIR_CLEANUP_RE.search(command):
        return ""
    return _match_excerpt(command, found.start(), found.end())


def interpretation_mentions(message: Dict[str, Any], line_no: int) -> List[Dict[str, Any]]:
    """一条 assistant 消息的正文与推理里，执行器自己宣布裁定的短语（2.5.0）。同一段落里相邻的只记一次。"""
    found: List[Dict[str, Any]] = []
    content = message.get("content")
    blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
    if not isinstance(blocks, list):
        return found
    for block in blocks:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        body = block.get("text") if kind == "text" else block.get("thinking") if kind == "thinking" else None
        if not isinstance(body, str):
            continue
        covered = -1
        for match in INTERPRETATION_RE.finditer(body):
            if match.start() < covered:
                continue
            start, end = max(0, match.start() - 100), min(len(body), match.end() + 140)
            covered = end
            found.append({"line": line_no, "kind": kind, "keyword": match.group(0),
                          "excerpt": " ".join(body[start:end].split())[:260]})
    return found
# 否定必须紧挨关键词，中间只允许固定的填充词（any、real、seem、任何、发现……）：“no fix for this inconsistency”
# “不可调和的矛盾”否定的不是矛盾本身，仍然计入；merely、仅等词不在填充词里，所以“not merely / 不仅”这类递进
# 也不算否定。
_NEGATION_FILLER = (r"(?:\s+(?:any|an?|the|real|obvious|apparent|actual|further|other|such|seem|seems|appear|appears"
                    r"|to|be|been|at|all|really|truly|actually|found|detected|see|find|notice|spot|detect|observe"
                    r"|internal|logical|major|significant|material|direct|clear|explicit|evident|remaining|new"
                    r"|unresolved|serious|substantive|meaningful))*\s+$")
AMBIGUITY_NEGATION_RE = re.compile(
    r"(?:\bun|\bnon-?)$"
    r"|(?:\b(?:no|any|without|never)\b|(?:\bnot|n't)\b)" + _NEGATION_FILLER +
    r"|(?:没有|并无|不存在|无|并不|不)(?:任何|什么|明显的?|实质性?的?|内在的?|内部的?|逻辑上?的?|发现|看到|找到)*$", re.I)
# 双重否定其实是肯定：“cannot be implemented without contradictions”“并非没有矛盾”，照常计入。
AMBIGUITY_DOUBLE_NEGATION_RE = re.compile(
    r"(?:\b(?:not|cannot|never|impossible)\b|n't\b)[^.;:!?\n]{0,40}\bwithout\b" + _NEGATION_FILLER +
    r"|(?:\bnot|n't)\s+(?:un|non-?)$" +
    r"|(?:并非|不是|并不是|绝非|不)(?:没有|无)(?:任何|什么|明显的?|实质性?的?|内在的?|内部的?|逻辑上?的?|发现|看到|找到)*$",
    re.I)
# 关键词后面直接跟着独立的否定答案：“inconsistencies: none found.”“Contradictions: none.”“矛盾：无。”，或报告
# 标题“### 合同矛盾”下一行的“无”“未发现。”。答案之后必须是句末标点、文本结尾，或换行后接空行、标题、列表，
# 所以“矛盾：未发现解决办法”“inconsistent: no conflicts in the tests were reported”“ambiguous: None of the steps …”
# “inconsistent: no. 4 requires A”与换行续写的“no\nimplementation can …”都仍然计入。单独的 no 不算答案。
AMBIGUITY_RESOLVED_RE = re.compile(
    r"^[A-Za-z]{0,12}[ \t]*[:：?？]?[ \t]*(?:\n[ \t]*(?:[-*>][ \t]*)?)?"
    r"(?:none(?: found)?|nothing found|found none|无|没有|未发现|没有发现|没有矛盾|无矛盾"
    r"|no (?:conflicts?|contradictions?|inconsistenc(?:y|ies)|ambiguit(?:y|ies)|issues?|problems?)"
    r"(?:[ \t]+(?:found|detected))?)"
    r"(?=[ \t]*(?:(?:[。．；;!！]|\.(?![\w(]))(?![ \t]*\d)|$|\n[ \t]*(?:\n|[#>*-]|$)))", re.I)
# 模型把工具调用写进了正文（例如 Qwen / Hermes 风格的 <tool_call><function=edit>…）：Pi 不会执行它，
# 回合随之结束，于是运行“正常完成”却没有做完、也没有报告。
TEXTUAL_TOOL_CALL_RE = re.compile(r"<tool_call>|</tool_call>|<function=[\w.-]+>|<\|tool_call", re.I)
# 附近（前后 240 个字符内）要提到合同、规范、步骤或要求，才算在说合同本身；否则多半是领域用语（如 newline ambiguity）。
AMBIGUITY_CONTEXT_RE = re.compile(r"contract|plan|spec|requirement|\bDoD\b|\bstep\s*\d|合同|规范|步骤|验收|要求", re.I)


class DispatchError(Exception):
    """带退出码的可预期错误；消息面向使用者。"""

    def __init__(self, message: str, code: int = EXIT_BLOCKED) -> None:
        super().__init__(message)
        self.code = code


class ConfigSecretError(DispatchError):
    """dispatch.config.json 里有疑似凭据：内核不读这份配置（3.0 第二轮 D9，闸二第 2 片第 4 轮）。消息只列位置。"""


class BindingRecordError(DispatchError):
    """按合同版本的执行模型记录（3.0 第二轮 D5）在冻结合同之后出的错：prepare 的包装记 PREPARE_FAILED 后原样重抛，
    退出码不被改成 3（闸一第 2 轮 S2）。"""


#: 合同 executor 的三类（3.0 第二轮 D4）：按 raw 合同（normalize_contract 补默认值之前）判定
EXECUTOR_ROLES = ("execution", "contract")
#: Markdown Identity 里按角色写的 executor 行：`role:execution` 或 `role:contract`
ROLE_EXECUTOR_RE = re.compile(r"^role:(execution|contract)$")


def executor_class(raw_executor: Any) -> str:
    """role：写了 role，执行模型来自角色绑定；written：provider 与 model 都为真值（与 prepare 提前解析的条件相同）；
    legacy：其余，照 2.10 由 PI_EXEC_* 补缺、从不读绑定。"""
    if not isinstance(raw_executor, dict):
        return "legacy"
    if "role" in raw_executor:
        return "role"
    return "written" if raw_executor.get("provider") and raw_executor.get("model") else "legacy"


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------

def utc_now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_json(path: Path) -> Any:
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def read_text_or(path: Path, default: str = "") -> str:
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return default


def read_json_or(path: Path, default: Any) -> Any:
    try:
        return read_json(path)
    except (OSError, ValueError):
        return default


def write_json(path: Path, data: Any, exclusive: bool = False) -> None:
    """exclusive=True 用于原始证据：文件已存在时失败，避免覆盖。"""
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if exclusive:
        with open(path, "x", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
        return
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)
    os.replace(str(tmp), str(path))


def write_text(path: Path, text: str, exclusive: bool = True) -> None:
    with open(path, "x" if exclusive else "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def publish_new(path: Path, data: bytes) -> bool:
    """原子发布、从不覆盖（3.0 第二轮 D5）：先在同一目录写完独立的临时文件，再以“目标存在就失败”的方式换上去。

    Windows 用 os.rename（目标存在时抛 FileExistsError，不替换），POSIX 用 os.link（同样不覆盖）再删临时文件。
    目标已经存在（哪怕是只读文件）返回 False，目标字节不变；其余错误（目录不可写、不支持硬链接、跨卷）原样抛出，
    不退回会覆盖的写法——调用方不能把它们当成“别人已抢先发布”。正式文件因此只会从“不存在”变成“完整”。
    """
    tmp = path.parent / ("%s.%s.tmp" % (path.name, os.urandom(8).hex()))
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    descriptor = os.open(str(tmp), flags, 0o666)
    try:  # 临时文件建好之后的整个过程（写入、关闭、发布）都在清理范围里，包括 KeyboardInterrupt
        try:
            handle = os.fdopen(descriptor, "wb")
        except BaseException:  # 文件对象还没接管描述符：自己关，否则 Windows 上临时文件删不掉（闸二第 2 片 S5）
            os.close(descriptor)
            raise
        with handle:
            handle.write(data)
        try:
            if IS_WINDOWS:
                os.rename(str(tmp), str(path))
            else:
                os.link(str(tmp), str(path))
        except FileExistsError:  # 只有发布这一步的“已存在”才算别人抢先发布
            return False
        return True
    finally:
        if os.path.lexists(str(tmp)):
            os.unlink(str(tmp))


def strip_ansi(text: str) -> str:
    return ANSI_RE.sub("", text)


def parse_version(text: str) -> Optional[Tuple[int, int, int]]:
    match = re.search(r"(\d+)\.(\d+)\.(\d+)", text or "")
    return tuple(int(x) for x in match.groups()) if match else None  # type: ignore[return-value]


def norm_case(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def is_within(path: Path, root: Path) -> bool:
    child, parent = norm_case(str(path)), norm_case(str(root))
    return child == parent or child.startswith(parent.rstrip("\\/") + os.sep)


def display_path(path: Path, root: Optional[Path] = None) -> str:
    if root is not None and is_within(path, root):
        return os.path.relpath(str(path), str(root)).replace("\\", "/")
    return str(path)


def run_capture(cmd: Sequence[str], cwd: Optional[Path] = None, env: Optional[Dict[str, str]] = None,
                timeout: int = 60) -> Tuple[int, str, str]:
    """运行短命令并捕获输出；stdin 固定为空，避免等待输入。"""
    try:
        proc = subprocess.run(list(cmd), cwd=str(cwd) if cwd else None, env=env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    except FileNotFoundError as exc:
        return 127, "", str(exc)
    except subprocess.TimeoutExpired:
        return 124, "", "timeout after %ss" % timeout
    except OSError as exc:
        return 126, "", str(exc)
    return proc.returncode, proc.stdout.decode("utf-8", "replace"), proc.stderr.decode("utf-8", "replace")


# ---------------------------------------------------------------------------
# 子进程环境与进程树监督
# ---------------------------------------------------------------------------

def git_env() -> Dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k.upper() not in GIT_REDIRECT_VARS}
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GCM_INTERACTIVE"] = "never"
    env["GIT_OPTIONAL_LOCKS"] = "0"
    return env


def child_env(config: Dict[str, Any], extra: Optional[Dict[str, str]] = None) -> Tuple[Dict[str, str], List[str]]:
    """执行器与检查命令使用的环境：移除仓库重定向变量与推送/发布类凭据，只记录变量名。"""
    keep = {str(k).upper() for k in config.get("env_keep", [])}
    remove = {k.upper() for k in DEFAULT_ENV_REMOVE} | {str(k).upper() for k in config.get("env_remove", [])}
    env: Dict[str, str] = {}
    removed: List[str] = []
    for name, value in os.environ.items():
        upper = name.upper()
        if upper in GIT_REDIRECT_VARS or (upper in remove and upper not in keep):
            removed.append(name)
            continue
        env[name] = value
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GCM_INTERACTIVE"] = "never"
    env.setdefault("PYTHONDONTWRITEBYTECODE", "1")  # 避免 __pycache__ 混入候选或造成漂移
    # 第 199 轮（候选 #73）：子进程里的 Python 一律走 UTF-8 模式。区域编码是 cp1252 时，pytest 的输出里有一个字写不出来，
    # 就把整段（断言说明、docstring，连换行一起）转成 \uXXXX，检查日志、执行端与门禁工人读到的都是转义串；调度器与内核
    # 本来就按 UTF-8 解子进程的输出，子进程也写 UTF-8 两头才对上。外面显式设了（例如 0）就照外面的
    env.setdefault("PYTHONUTF8", "1")
    if extra:
        env.update(extra)
    if IS_WINDOWS:
        env[EXE_SEARCH_GUARD] = "1"  # 第 77 轮：env_remove 与 extra 都去不掉
    return env, sorted(removed)


class _Interrupted(Exception):
    pass


class _WinJob:
    """Windows Job Object：超时、取消或调度器退出时终止整个进程树。breakaway 为真时另许子进程带 CREATE_BREAKAWAY_FROM_JOB 脱离
    （只给 kit_hub 的转交：TS 的 hub 起的换代、主任务 runner、owner-sweep 要比启动器活得久，同 Python 直接跑时一样）。"""

    def __init__(self, breakaway: bool = False) -> None:
        import ctypes
        from ctypes import wintypes

        self._ctypes = ctypes
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CreateJobObjectW.restype = wintypes.HANDLE
        k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        k32.SetInformationJobObject.restype = wintypes.BOOL
        k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        k32.QueryInformationJobObject.restype = wintypes.BOOL
        k32.QueryInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p,
                                                  wintypes.DWORD, ctypes.c_void_p]
        k32.OpenProcess.restype = wintypes.HANDLE
        k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        k32.AssignProcessToJobObject.restype = wintypes.BOOL
        k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        k32.TerminateJobObject.restype = wintypes.BOOL
        k32.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
        k32.TerminateProcess.restype = wintypes.BOOL
        k32.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
        k32.CloseHandle.restype = wintypes.BOOL
        k32.CloseHandle.argtypes = [wintypes.HANDLE]
        ntdll = ctypes.WinDLL("ntdll")
        ntdll.NtResumeProcess.restype = ctypes.c_long
        ntdll.NtResumeProcess.argtypes = [wintypes.HANDLE]
        self._k32 = k32
        self._ntdll = ntdll

        class IoCounters(ctypes.Structure):
            _fields_ = [(name, ctypes.c_ulonglong) for name in (
                "ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

        class BasicLimit(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_longlong), ("PerJobUserTimeLimit", ctypes.c_longlong),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                        ("SchedulingClass", wintypes.DWORD)]

        class ExtendedLimit(ctypes.Structure):
            _fields_ = [("BasicLimitInformation", BasicLimit), ("IoInfo", IoCounters),
                        ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

        class BasicAccounting(ctypes.Structure):
            _fields_ = [("TotalUserTime", ctypes.c_longlong), ("TotalKernelTime", ctypes.c_longlong),
                        ("ThisPeriodTotalUserTime", ctypes.c_longlong),
                        ("ThisPeriodTotalKernelTime", ctypes.c_longlong),
                        ("TotalPageFaultCount", wintypes.DWORD), ("TotalProcesses", wintypes.DWORD),
                        ("ActiveProcesses", wintypes.DWORD), ("TotalTerminatedProcesses", wintypes.DWORD)]

        self._accounting_type = BasicAccounting
        self.handle = k32.CreateJobObjectW(None, None)
        if not self.handle:
            raise OSError(ctypes.get_last_error(), "CreateJobObjectW failed")
        info = ExtendedLimit()
        # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE，breakaway 再加 JOB_OBJECT_LIMIT_BREAKAWAY_OK
        info.BasicLimitInformation.LimitFlags = 0x2000 | (0x800 if breakaway else 0)
        if not k32.SetInformationJobObject(self.handle, 9, ctypes.byref(info), ctypes.sizeof(info)):
            error = ctypes.get_last_error()
            k32.CloseHandle(self.handle)
            self.handle = None
            raise OSError(error, "SetInformationJobObject failed")

    def attach_and_resume(self, proc: "subprocess.Popen[bytes]") -> bool:
        """把以挂起方式创建的进程加入 Job，再恢复运行；失败时终止该进程。

        先加入 Job 再恢复，保证进程的任何子进程都在 Job 内创建，没有监督空窗。
        """
        handle = getattr(proc, "_handle", None)
        opened = None
        if handle is None:  # 兼容没有 _handle 的实现
            # PROCESS_TERMINATE | PROCESS_SET_QUOTA | PROCESS_SUSPEND_RESUME
            opened = self._k32.OpenProcess(0x0001 | 0x0100 | 0x0800, False, proc.pid)
            handle = opened
        if not handle:
            return False
        try:
            if self._k32.AssignProcessToJobObject(self.handle, int(handle)) and \
                    self._ntdll.NtResumeProcess(int(handle)) == 0:
                return True
            self._k32.TerminateProcess(int(handle), 1)
            return False
        finally:
            if opened:
                self._k32.CloseHandle(opened)

    def active_processes(self) -> int:
        accounting = self._accounting_type()
        ok = self._k32.QueryInformationJobObject(self.handle, 1, self._ctypes.byref(accounting),
                                                 self._ctypes.sizeof(accounting), None)
        return int(accounting.ActiveProcesses) if ok else -1

    def terminate(self, code: int = 1) -> None:
        if self.handle:
            self._k32.TerminateJobObject(self.handle, code)

    def close(self) -> None:
        if self.handle:
            self._k32.CloseHandle(self.handle)
            self.handle = None


def _linux_parent_death_signal() -> None:
    """Linux：调度器意外退出时，内核向子进程发送 SIGTERM（尽力而为）。"""
    try:
        import ctypes

        ctypes.CDLL(None, use_errno=True).prctl(1, int(signal.SIGTERM), 0, 0, 0)  # PR_SET_PDEATHSIG
    except Exception:  # noqa: BLE001 - 仅为加固，失败不影响主流程
        pass


def _killpg(pgid: int, sig: int) -> bool:
    try:
        os.killpg(pgid, sig)  # type: ignore[attr-defined]
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return False


def _install_interrupt_handlers() -> Dict[int, Any]:
    def handler(signum: int, _frame: Any) -> None:
        raise _Interrupted(signum)

    previous: Dict[int, Any] = {}
    names = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]
    for name in names:
        sig = getattr(signal, name, None)
        if sig is None:
            continue
        try:
            previous[sig] = signal.signal(sig, handler)
        except (ValueError, OSError):
            pass
    return previous


def _restore_handlers(previous: Dict[int, Any]) -> None:
    for sig, old in previous.items():
        try:
            signal.signal(sig, old)
        except (ValueError, OSError):
            pass


#: 本进程没有控制台时给子进程加的创建标志（第 128 轮）。
CREATE_NO_WINDOW = 0x08000000


def _has_console() -> bool:
    """本进程挂着控制台（GetConsoleProcessList 返回非 0）。计划任务、服务、以 DETACHED_PROCESS 起的进程都没有。"""
    import ctypes
    from ctypes import wintypes

    buffer = (wintypes.DWORD * 1)()
    return ctypes.windll.kernel32.GetConsoleProcessList(buffer, 1) != 0


CtrlBreak = Tuple[Optional[str], Optional[int]]


def _send_ctrl_break(proc: "subprocess.Popen[bytes]") -> CtrlBreak:
    """给子进程组发 CTRL_BREAK（子进程以 CREATE_NEW_PROCESS_GROUP 创建），返回（状态, 错误码）（第 70 轮）：
    - ("sent", None)：GenerateConsoleCtrlEvent 成功。只说明事件交给了共用本进程控制台、属于该进程组的进程，证明不了
      对方收到了（GUI 程序、自己脱离了控制台的进程都收不到）；
    - ("failed", winerror)：发送失败，例如本进程没有控制台（DETACHED_PROCESS 起的后台任务，错误码 6）。只记数字
      错误码，不记报错文字：文字随系统语言变；
    - (None, None)：returncode 已知，CPython 的 send_signal 什么都不发。"""
    if proc.returncode is not None:
        return None, None
    try:
        proc.send_signal(signal.CTRL_BREAK_EVENT)  # type: ignore[attr-defined]
    except OSError as exc:
        return "failed", getattr(exc, "winerror", None)
    except (ValueError, AttributeError):
        return "failed", None
    return "sent", None


def _terminate_tree(proc: "subprocess.Popen[bytes]", job: Optional[_WinJob], grace: float) -> CtrlBreak:
    """结束整棵进程树，返回 CTRL_BREAK 的（状态, 错误码），见 _send_ctrl_break；POSIX 为 (None, None)。Windows
    先发 CTRL_BREAK：发出去了（"sent"）就最多等 grace 秒，再结束 Job；发送失败或没发（进程已经回收）就不等宽限，
    直接结束 Job（第 70 轮：没有控制台的后台任务以前送不到也照样白等 15 秒）。"""
    if IS_WINDOWS:
        sent = _send_ctrl_break(proc)
        if sent[0] == "sent":
            try:
                proc.wait(timeout=grace)
            except subprocess.TimeoutExpired:
                pass
        if job is not None:
            job.terminate()
        else:
            subprocess.run([SYSTEM_TOOL["taskkill"], "/PID", str(proc.pid), "/T", "/F"], stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            pass
        return sent
    # POSIX：先 SIGTERM 给整个进程组（Pi 会清理自己跟踪的脱离子进程），宽限后 SIGKILL。
    _killpg(proc.pid, signal.SIGTERM)
    try:
        proc.wait(timeout=grace)
    except subprocess.TimeoutExpired:
        pass
    _killpg(proc.pid, signal.SIGKILL)
    try:
        proc.wait(timeout=30)
    except subprocess.TimeoutExpired:
        pass
    return None, None


#: 主进程刚退出时，Job 的活动进程数可能还没减下来：句柄已经 signaled，计数要过一会儿才归零。实测 PATH 很短时约
#: 两百次一次，50 毫秒内归零；TS 迁移的进程监督契约因此偶发红（Python 报残留、TS 没报）。计数大于 0 时先等它这么
#: 久，仍大于 0 才算残留（第 74 轮）。上限留得宽（themistally-15）：归零取决于退出中的线程什么时候被调度，hub 满负载
#: 时被抢占几百毫秒不稀奇；只有计数大于 0（真残留或碰上这个窗口）才等，真残留反正马上要被结束，多等不花代价。
JOB_SETTLE_SECONDS = 2.0


def _reap_stragglers(proc: "subprocess.Popen[bytes]", job: Optional[_WinJob]) -> Optional[bool]:
    """主进程结束后，终止仍在运行的同组子进程；返回是否发现残留。"""
    if IS_WINDOWS:
        if job is None:
            return None
        count = job.active_processes()
        settle = time.monotonic() + JOB_SETTLE_SECONDS
        while count > 0 and time.monotonic() < settle:
            time.sleep(0.01)
            count = job.active_processes()
        if count > 0:
            job.terminate()
            return True
        return False if count == 0 else None
    try:
        os.killpg(proc.pid, 0)  # type: ignore[attr-defined]
    except ProcessLookupError:
        return False
    except PermissionError:
        return None
    _killpg(proc.pid, signal.SIGKILL)
    return True


def run_supervised(cmd: Sequence[str], cwd: Path, env: Dict[str, str], stdout: Any, stderr: Any,
                   timeout: Optional[float], grace: float = 15.0,
                   on_spawn: Optional[Any] = None) -> Dict[str, Any]:
    """在独立进程组 / Job Object 中运行命令，执行墙钟时限，结束后清理残留进程。

    stdin 固定为空设备：Pi 在 stdin 不是终端时会读取到 EOF，继承未关闭的管道会导致挂起。
    ctrl_break、ctrl_break_winerror：超时或中断时给子进程组发 CTRL_BREAK 的结果（"sent" / "failed" 与失败的
    数字错误码），没发过为 None（第 70 轮，见 _send_ctrl_break）。kill_method 照旧写结束整棵树的手段。
    """
    result: Dict[str, Any] = {"exit_code": None, "timed_out": False, "interrupted": False,
                              "spawn_error": None, "wall_seconds": 0.0, "stray_processes": None,
                              "kill_method": None, "pid": None, "ctrl_break": None, "ctrl_break_winerror": None}
    kwargs: Dict[str, Any] = {"cwd": str(cwd), "env": env, "stdin": subprocess.DEVNULL,
                              "stdout": stdout, "stderr": stderr}
    job: Optional[_WinJob] = None
    if IS_WINDOWS:
        try:
            job = _WinJob()
        except Exception as exc:  # noqa: BLE001
            result["spawn_error"] = "无法创建 Windows Job Object，拒绝在没有进程树监督的情况下运行：%s" % exc
            return result
        # 挂起创建：加入 Job 之后才恢复，子进程不会逃出监督。
        # 本进程没有控制台时，Windows 会给子进程新开一个可见的控制台（这台机器上交给 Windows Terminal 开窗口，Job 结束时
        # 交接断在中途，桌面上留下一个报错窗口）：加 CREATE_NO_WINDOW 开在后台（第 128 轮）。有控制台时不加，CTRL_BREAK 要靠
        # 父子共用同一个控制台；没有控制台本来就发不出 CTRL_BREAK（错误码 6），加了也不变。
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200) | 0x00000004 | (
            0 if _has_console() else CREATE_NO_WINDOW)
        result["kill_method"] = "job-object"
    else:
        kwargs["start_new_session"] = True  # 子进程从创建起就在自己的进程组中
        if sys.platform.startswith("linux"):
            kwargs["preexec_fn"] = _linux_parent_death_signal
        result["kill_method"] = "process-group"
    previous = _install_interrupt_handlers()
    proc: Optional["subprocess.Popen[bytes]"] = None
    start = time.monotonic()
    try:
        try:
            proc = subprocess.Popen(list(cmd), **kwargs)
        except OSError as exc:
            result["spawn_error"] = "%s: %s" % (type(exc).__name__, exc)
            return result
        result["pid"] = proc.pid
        if job is not None and not job.attach_and_resume(proc):
            result["spawn_error"] = "进程未能加入 Job Object，已在启动前终止"
            return result
        if on_spawn is not None:
            on_spawn(proc.pid)
        deadline = None if not timeout else start + float(timeout)
        while True:
            remaining = None if deadline is None else deadline - time.monotonic()
            if remaining is not None and remaining <= 0:
                result["timed_out"] = True
                result["ctrl_break"], result["ctrl_break_winerror"] = _terminate_tree(proc, job, grace)
                break
            try:
                proc.wait(timeout=1.0 if remaining is None else max(0.05, min(1.0, remaining)))
                break
            except subprocess.TimeoutExpired:
                continue
    except _Interrupted:
        result["interrupted"] = True
        if proc is not None:
            result["ctrl_break"], result["ctrl_break_winerror"] = _terminate_tree(proc, job, grace)
    except BaseException:
        if proc is not None:
            result["ctrl_break"], result["ctrl_break_winerror"] = _terminate_tree(proc, job, min(grace, 5.0))
        raise
    finally:
        _restore_handlers(previous)
        if proc is not None:
            try:
                proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                pass
            result["stray_processes"] = _reap_stragglers(proc, job)
            result["exit_code"] = proc.returncode
        result["wall_seconds"] = round(time.monotonic() - start, 3)
        if job is not None:
            job.close()
    return result


def pid_alive(pid: Optional[int]) -> Optional[bool]:
    if not pid:
        return None
    if IS_WINDOWS:
        return _win_pid_alive(pid)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


#: Windows 上问进程在不在（第 226 轮）：OpenProcess 要的权限、GetExitCodeProcess 的“还在运行”、OpenProcess 失败时的两个错误码
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
STILL_ACTIVE = 259
ERROR_ACCESS_DENIED = 5
ERROR_INVALID_PARAMETER = 87
_process_query_api: Optional[Any] = None


def _win_pid_alive(pid: int) -> Optional[bool]:
    """不起子进程、不开线程，也不靠控制台（第 226 轮）。原来每问一次起一个 tasklist，subprocess 还为它开两个读线程：11-25
    排在重活车道最前的进程控制台没了、tasklist 起不来，一直答 None，三个小时接手不了主人已死的车道锁；另一个等车道的进程
    开到第 1414 个读线程时提交内存用光，新线程刚起就 MemoryError，Thread.start() 永远等不到它报到。
    - 开得出句柄：退出码是 STILL_ACTIVE 为 True，别的为 False（进程已退出，只是还有人拿着它的句柄）；
    - 开不出：ERROR_INVALID_PARAMETER 为 False（没有这个进程），ERROR_ACCESS_DENIED 为 True（进程在，只是不让问），别的为 None。
    """
    if not -0x80000000 <= pid <= 0x7FFFFFFF:
        return None  # ctypes 会把它截成 32 位、问到别的进程；TS 的 process.kill 只收 32 位整数，也答 null
    import ctypes
    from ctypes import wintypes

    api = _process_query()
    handle = api.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return {ERROR_INVALID_PARAMETER: False, ERROR_ACCESS_DENIED: True}.get(ctypes.get_last_error())
    try:
        code = wintypes.DWORD()
        if not api.GetExitCodeProcess(handle, ctypes.byref(code)):
            return None
        return code.value == STILL_ACTIVE
    finally:
        api.CloseHandle(handle)


def _process_query() -> Any:
    """kernel32 的 OpenProcess、GetExitCodeProcess、CloseHandle，进程里只绑一次。use_last_error：失败时的错误码在调用一返回
    就存进 ctypes 自己的那一份，解释器之后做的事冲不掉它。"""
    global _process_query_api
    if _process_query_api is None:
        import ctypes
        from ctypes import wintypes

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.OpenProcess.restype = wintypes.HANDLE
        k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        k32.GetExitCodeProcess.restype = wintypes.BOOL
        k32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
        k32.CloseHandle.restype = wintypes.BOOL
        k32.CloseHandle.argtypes = [wintypes.HANDLE]
        _process_query_api = k32
    return _process_query_api


# ---------------------------------------------------------------------------
# Git
# ---------------------------------------------------------------------------

def git(args: Sequence[str], cwd: Path, *, env: Optional[Dict[str, str]] = None, index_file: Optional[Path] = None,
        check: bool = True) -> "subprocess.CompletedProcess[bytes]":
    run_env = dict(env) if env is not None else git_env()
    if index_file is not None:
        run_env["GIT_INDEX_FILE"] = str(index_file)
    cmd = ["git", "-c", "core.fsmonitor=false", "-c", "core.quotepath=off"] + list(args)
    try:
        proc = subprocess.run(cmd, cwd=str(cwd), env=run_env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except FileNotFoundError:
        raise DispatchError("未找到 git，请先安装 Git。")
    if check and proc.returncode != 0:
        message = proc.stderr.decode("utf-8", "replace").strip() or proc.stdout.decode("utf-8", "replace").strip()
        raise DispatchError("git %s 失败：%s" % (" ".join(args[:2]), message))
    return proc


def git_text(args: Sequence[str], cwd: Path, **kwargs: Any) -> str:
    return git(args, cwd, **kwargs).stdout.decode("utf-8", "replace").strip()


def resolve_commit(repo_root: Path, sha: str) -> Optional[str]:
    proc = git(["rev-parse", "--verify", "--quiet", sha + "^{commit}"], repo_root, check=False)
    return proc.stdout.decode().strip() if proc.returncode == 0 else None


def effective_autocrlf(repo_root: Path) -> str:
    """当前对本仓库生效的 core.autocrlf（true / false / input / unset）。"""
    proc = git(["config", "--get", "core.autocrlf"], repo_root, check=False)
    value = proc.stdout.decode("utf-8", "replace").strip().lower() if proc.returncode == 0 else ""
    return value or "unset"


def line_ending_args(autocrlf: Optional[str]) -> List[str]:
    """把 prepare 时记录的 core.autocrlf 固定进 git 命令：证据不该随后来的全局配置变化而漂移。

    2026-09-24 实机：系统级 gitconfig 在运行期间被外部重写（autocrlf 由 true 变 false），autocrlf=true
    检出的 CRLF 工作副本在 verdict 重新快照时不再归一，G6 把所有文本文件都报成“候选被修改”。
    """
    if autocrlf in ("true", "false", "input"):
        return ["-c", "core.autocrlf=%s" % autocrlf]
    if autocrlf == "unset":
        return ["-c", "core.autocrlf=false"]
    return []


def snapshot_tree(work_dir: Path, base: str, scratch_dir: Path, label: str, autocrlf: Optional[str] = None) -> str:
    """用临时索引记录工作副本的完整内容（已跟踪 + 未忽略的新文件），返回树对象 ID。

    不修改工作副本的真实索引与 HEAD，也不创建提交。`autocrlf` 是 prepare 时记录的值，
    传入后行尾归一化不再依赖当前配置。
    """
    index = scratch_dir / (".%s.index" % label)
    for stale in (index, index.with_name(index.name + ".lock")):
        if stale.exists():
            stale.unlink()
    try:
        git(["read-tree", base], work_dir, index_file=index)
        git(line_ending_args(autocrlf) + ["add", "-A", "--", "."]
            + [":(exclude,literal)%s" % path for path in unindexable_paths(work_dir)], work_dir, index_file=index)
        return git_text(["write-tree"], work_dir, index_file=index)
    finally:
        for stale in (index, index.with_name(index.name + ".lock")):
            if stale.exists():
                try:
                    stale.unlink()
                except OSError:
                    pass


#: Windows 的保留设备名（不分大小写，带扩展名的也算）。新版 Windows 在带目录的路径里会把它建成真文件，git 却打不开，
#: `git add` 整个失败、整轮改动收不进候选：T017 attempt-001 的测试替身把报告写到了 `nul`，90 分钟的改动没收进来，
#: attempt 记成 INFRA_FAILURE，协调人看到“候选改动 0 个文件”，下一个 attempt 只好从头做
RESERVED_NAME_RE = re.compile(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$", re.I)


def unindexable_paths(work_dir: Path) -> List[str]:
    """工作副本里 git 在 Windows 上收不进的新增或改动的路径（保留设备名）。别的平台上它们是普通文件名，照常收。"""
    if os.name != "nt":
        return []
    out = git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], work_dir).stdout.decode("utf-8", "replace")
    paths = [item[3:] for item in out.split("\0") if len(item) > 3]
    return sorted(path for path in paths if RESERVED_NAME_RE.match(path.rstrip("/").rsplit("/", 1)[-1]))


def tree_from_patch(repo_root: Path, base: str, patch: Path, scratch_dir: Path,
                    autocrlf: Optional[str] = None) -> str:
    """在临时索引上把补丁应用到基线，重建候选树（用于往返校验与恢复）。"""
    index = scratch_dir / ".roundtrip.index"
    if index.exists():
        index.unlink()
    try:
        git(["read-tree", base], repo_root, index_file=index)
        if patch.stat().st_size > 0:
            git(line_ending_args(autocrlf) + ["apply", "--cached", "--binary", "--whitespace=nowarn", str(patch)],
                repo_root, index_file=index)
        return git_text(["write-tree"], repo_root, index_file=index)
    finally:
        if index.exists():
            index.unlink()


def diff_raw(cwd: Path, base: str, tree: str) -> List[Dict[str, str]]:
    out = git(["diff", "--raw", "-z", "--no-renames", "--no-abbrev", "--no-ext-diff", "--no-textconv",
               base, tree], cwd).stdout
    parts = out.split(b"\0")
    changes: List[Dict[str, str]] = []
    index = 0
    while index < len(parts) - 1:
        meta = parts[index].decode("ascii", "replace")
        if not meta.startswith(":"):
            index += 1
            continue
        raw_path = parts[index + 1]
        try:
            path, decode_error = raw_path.decode("utf-8"), False
        except UnicodeDecodeError:
            path, decode_error = raw_path.decode("utf-8", "replace"), True
        old_mode, new_mode, _old_sha, _new_sha, status = meta[1:].split(" ")
        item = {"path": path, "status": status[:1], "old_mode": old_mode, "new_mode": new_mode}
        if decode_error:
            item["path_decode_error"] = "true"
        changes.append(item)
        index += 2
    return changes


def line_endings_only(cwd: Path, tree_a: str, tree_b: str) -> bool:
    """两棵树的差异是否只是行尾（CRLF / LF）。用于把“配置变了”与“候选被改了”分开。"""
    proc = git(["diff", "--quiet", "--ignore-cr-at-eol", tree_a, tree_b, "--"], cwd, check=False)
    return proc.returncode == 0


def tree_drift(cwd: Path, candidate_tree: str, current_tree: str) -> Dict[str, List[str]]:
    """比较候选树与当前树：修改/删除候选文件是漂移；只新增文件视为检查或复审产生的额外产物。"""
    if candidate_tree == current_tree:
        return {"modified": [], "added": []}
    changes = diff_raw(cwd, candidate_tree, current_tree)
    return {"modified": [c["path"] for c in changes if c["status"] != "A"],
            "added": [c["path"] for c in changes if c["status"] == "A"]}


def ignored_inventory(work_dir: Path) -> List[str]:
    out = git(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], work_dir,
              check=False).stdout
    return sorted({item.decode("utf-8", "replace") for item in out.split(b"\0") if item})


def main_repo_fingerprint(repo_root: Path, scratch_dir: Path) -> Dict[str, Any]:
    """主工作区指纹：HEAD + 工作区内容树（已跟踪文件与未被忽略的新文件的内容）。

    用内容而不是 `git status` 的状态字节：已经是脏文件、运行中又被改写的情况也能发现。
    覆盖范围不含被 .gitignore 忽略的文件与仓库之外的路径。
    """
    head = git(["rev-parse", "--verify", "--quiet", "HEAD"], repo_root, check=False).stdout.decode().strip()
    index = scratch_dir / ".main-fingerprint.index"
    for stale in (index, index.with_name(index.name + ".lock")):
        if stale.exists():
            stale.unlink()
    try:
        if head:
            git(["read-tree", head], repo_root, index_file=index)
        git(["add", "-A", "--", "."], repo_root, index_file=index)
        tree = git_text(["write-tree"], repo_root, index_file=index)
    except DispatchError as exc:
        tree = "error: %s" % exc
    finally:
        for stale in (index, index.with_name(index.name + ".lock")):
            if stale.exists():
                try:
                    stale.unlink()
                except OSError:
                    pass
    return {"head": head, "content_tree": tree}


def main_repo_changes(repo_root: Path, before: Dict[str, Any], after: Dict[str, Any],
                      planner: Sequence[str]) -> Dict[str, Any]:
    """比较运行前后的主工作区指纹，列出变化的路径，并把规划器自己的路径与其他路径分开。

    只在两次指纹都有效时比较内容树；HEAD 变化单独报告（并行批次提前集成、越界提交都会导致）。
    第 174 轮：HEAD 只是往前快进（别的主任务落地、站主合入）时记 landed 与快进过的提交；变了的路径里，运行前后
    都与当时的 HEAD 一致的是随落地变的，记进 landed_paths，不算规划路径也不算其他路径。
    """
    result: Dict[str, Any] = {
        "changed": bool(before) and before != after,
        "head_before": before.get("head"), "head_after": after.get("head"),
        "head_changed": bool(before) and before.get("head") != after.get("head"),
        "landed": False, "landed_commits": [],
        "planner_paths": [], "other_paths": [], "landed_paths": [], "diff_error": None,
    }
    if result["head_changed"]:
        result["landed_commits"] = fast_forward_commits(repo_root, before.get("head") or "", after.get("head") or "")
        result["landed"] = bool(result["landed_commits"])
    tree_before, tree_after = before.get("content_tree") or "", after.get("content_tree") or ""
    if not result["changed"] or tree_before == tree_after:
        return result
    if not SHA_RE.match(tree_before) or not SHA_RE.match(tree_after):
        result["diff_error"] = "指纹不完整，无法列出变化的路径"
        return result
    proc = git(["diff-tree", "-r", "--no-renames", "--name-status", "-z", tree_before, tree_after],
               repo_root, check=False)
    if proc.returncode != 0:
        result["diff_error"] = proc.stderr.decode("utf-8", "replace").strip()[:300] or "git diff-tree 失败"
        return result
    fields = proc.stdout.decode("utf-8", "replace").split("\0")
    compiled = compile_patterns(planner, ignore_case=IS_WINDOWS)
    dirty = (differs_from_head(repo_root, before["head"], tree_before), differs_from_head(repo_root, after["head"], tree_after)) \
        if result["landed"] else (None, None)
    for index in range(0, len(fields) - 1, 2):
        status, path = fields[index], fields[index + 1]
        if not status or not path:
            continue
        entry = "%s %s" % (status, path)
        if dirty[0] is not None and dirty[1] is not None and path not in dirty[0] and path not in dirty[1]:
            result["landed_paths"].append(entry)
        else:
            (result["planner_paths"] if matches(compiled, path) else result["other_paths"]).append(entry)
    result["planner_paths"] = result["planner_paths"][:200]
    result["other_paths"] = result["other_paths"][:200]
    result["landed_paths"] = result["landed_paths"][:200]
    return result


def fast_forward_commits(repo_root: Path, head_before: str, head_after: str) -> List[str]:
    """HEAD 从 head_before 往前快进到 head_after 时，返回快进过的提交（新的在前，“短哈希 标题”，最多 20 条）；不是快进返回 []。"""
    if not SHA_RE.match(head_before) or not SHA_RE.match(head_after) or head_before == head_after:
        return []
    if git(["merge-base", "--is-ancestor", head_before, head_after], repo_root, check=False).returncode != 0:
        return []
    proc = git(["log", "--format=%h %s", "-n", "20", "%s..%s" % (head_before, head_after)], repo_root, check=False)
    if proc.returncode != 0:
        return []
    return [line for line in proc.stdout.decode("utf-8", "replace").splitlines() if line.strip()]


def differs_from_head(repo_root: Path, head: str, tree: str) -> Optional[Set[str]]:
    """内容树里与 HEAD 不一致的路径（运行时的脏文件与新文件）；读不出时返回 None。"""
    proc = git(["diff-tree", "-r", "--no-renames", "--name-only", "-z", head, tree], repo_root, check=False)
    if proc.returncode != 0:
        return None
    return {path for path in proc.stdout.decode("utf-8", "replace").split("\0") if path}


# ---------------------------------------------------------------------------
# 仓库、配置与路径模式
# ---------------------------------------------------------------------------

class Repo:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.agent_dir = root / ".agent"
        self.plans_dir = self.agent_dir / "plans"
        self.runs_dir = self.agent_dir / "runs"
        self.reviews_dir = self.agent_dir / "reviews"

    @classmethod
    def discover(cls, start: Optional[str]) -> "Repo":
        base = Path(start or os.getcwd()).resolve()
        if not base.is_dir():  # 3.0 第一轮（闸二 B3）：--repo 指向文件时 git 子进程以 NotADirectoryError 冒出堆栈
            raise DispatchError("--repo 不是目录：%s" % base, EXIT_USAGE)
        proc = git(["rev-parse", "--show-toplevel", "--git-dir", "--git-common-dir"], base, check=False)
        if proc.returncode != 0:
            raise DispatchError("当前目录不在 Git 仓库中：%s" % base, EXIT_USAGE)
        top, git_dir, common = proc.stdout.decode("utf-8", "replace").splitlines()[:3]
        if norm_case(str((base / git_dir).resolve())) != norm_case(str((base / common).resolve())):
            raise DispatchError("请在主工作区运行本工具，而不是在 worktree 中：%s" % top, EXIT_USAGE)
        return cls(Path(top).resolve())

    def plan_paths(self, key: str) -> Tuple[Path, Path]:
        return self.plans_dir / (key + ".md"), self.plans_dir / (key + ".json")

    def config(self) -> Dict[str, Any]:
        return self.config_with_bytes()[0]

    def config_with_bytes(self) -> Tuple[Dict[str, Any], Optional[bytes]]:
        """配置与读到的原始字节（文件不存在时为 {} 与 None）。

        按角色写的合同在 prepare 里只读这一次，绑定的解析与记录里的哈希都出自同一份字节（3.0 第二轮 D5）。
        """
        path = self.agent_dir / "dispatch.config.json"
        if not path.exists():
            return {}, None
        raw = path.read_bytes()
        try:
            data = json.loads(raw.decode("utf-8"))
        except ValueError as exc:
            raise DispatchError("无法解析 %s：%s" % (path, exc), EXIT_USAGE)
        if not isinstance(data, dict):
            raise DispatchError("%s 顶层必须是对象" % path, EXIT_USAGE)
        # 内核读配置只有这一个入口：有疑似凭据就整份不用，下游（metrics 的价格来源、branch 的尾注、setup 的超时等）
        # 都拿不到这些取值（3.0 第二轮 D9；闸二第 2 片第 4 轮：逐个消费点设防挡不完）。配置中心照常读，用来列出位置、改好。
        suspicious = secret_like_paths(data)
        if suspicious:
            raise ConfigSecretError("%s 里有疑似凭据（%s）：配置里只写环境变量名，凭据的值用 config secret set 存；"
                                    "改好之前调度器不读这份配置（config show 列出位置）"
                                    % (path, "、".join(suspicious[:5])), EXIT_USAGE)
        return data, raw

    def worktree_root(self, config: Dict[str, Any]) -> Path:
        configured = config.get("worktree_root") or os.environ.get("PI_DISPATCH_WORKTREE_ROOT")
        root = Path(os.path.expanduser(str(configured))) if configured else Path(tempfile.gettempdir()) / "pi-worktrees"
        root = root.resolve()
        if is_within(root, self.root):
            raise DispatchError("worktree_root 不能位于仓库内部：%s" % root, EXIT_USAGE)
        return root


def extra_protected_paths(config: Dict[str, Any]) -> List[str]:
    """仓库级受保护路径（例如规范文档、编排记录），与内置的受保护路径一样对执行器永远只读。"""
    values = config.get("extra_protected_paths", [])
    if not isinstance(values, list) or not all(isinstance(v, str) and not pattern_error(v) for v in values):
        raise DispatchError("dispatch.config.json 的 extra_protected_paths 必须是仓库相对路径模式的数组", EXIT_USAGE)
    return list(values)


def same_dir(a: Path, b: Path) -> bool:
    """两个路径是不是同一个目录：先解析真实路径（8.3 短名、junction、符号链接），再按平台的大小写规则比较。"""
    return norm_case(os.path.realpath(str(a))) == norm_case(os.path.realpath(str(b)))


def kernel_protected_paths(root: Path, impl: Optional[Dict[str, str]] = None) -> List[str]:
    """TS 进入生产路径之后加给执行器的禁区（KERNEL_TS_PROTECTED）：被检查的仓库就是内核自己所在的仓库，并且
    选择文件至少有一项是 ts。kit 装进去的目标仓库、外部布局指向的仓库一概不加，它们自己的 ts/ 照合同的 Scope 管。"""
    if not same_dir(root, KERNEL_TS_ROOT.parent):
        return []
    chosen = read_kernel_impl() if impl is None else impl
    return list(KERNEL_TS_PROTECTED) if "ts" in chosen.values() else []


def repo_protected_paths(repo: "Repo") -> List[str]:
    """还没有 attempt 时（validate、derive-json）内置之外对执行器只读的路径：仓库配置的 extra_protected_paths，
    加上现算的内核 TS 禁区。"""
    return extra_protected_paths(repo.config()) + kernel_protected_paths(repo.root)


def attempt_protected_paths(config: Dict[str, Any], meta: Dict[str, Any]) -> List[str]:
    """一个 attempt 的只读路径：仓库配置的 extra_protected_paths，加上 prepare 时冻结进 meta.json 的内核 TS 禁区
    （更早的 attempt 没有这一项，当时 TS 不在生产路径上）。"""
    return extra_protected_paths(config) + list(meta.get("kernel_protected") or [])


#: 价格表每个模型可写的单价字段（2.8.0）：每 per_tokens 个 token 的价格。
PRICE_FIELDS = ("input", "output", "cache_read", "cache_write")
#: events-summary.json 的 usage 字段 → 价格表的单价字段。
USAGE_PRICE_FIELDS = (("input", "input"), ("output", "output"), ("cacheRead", "cache_read"), ("cacheWrite", "cache_write"))
PRICE_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
CURRENCY_RE = re.compile(r"^[A-Z]{3}$")


def pricing_table(config: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    """dispatch.config.json 的 pricing（2.8.0）：按 ``<provider>/<model>`` 给执行模型的单价，metrics 用 token 乘单价估算费用。

    kit 不内置任何价格，也不联网去查：单价、币种、来源与日期都由用户填（``config set pricing.<provider>/<model> …``）。
    input、output 必填；cache_read、cache_write 可省，但某一轮用到了没有单价的类别时，这一轮不估算（不猜）。
    """
    table = config.get("pricing", {})

    def bad(message: str) -> None:
        raise DispatchError("dispatch.config.json 的 pricing 无效：%s" % message, EXIT_USAGE)

    if not isinstance(table, dict):
        bad("必须是对象，键为 <provider>/<model>")
    out: Dict[str, Dict[str, Any]] = {}
    for key, entry in table.items():
        parts = key.split("/", 1) if isinstance(key, str) else []
        if len(parts) != 2 or not all(MODEL_TOKEN_RE.match(part) for part in parts):
            bad("键 %r 必须是 <provider>/<model>" % (key,))
        if not isinstance(entry, dict):
            bad("%s 必须是对象" % key)
        unknown = sorted(set(entry) - set(PRICE_FIELDS) - {"currency", "per_tokens", "source", "as_of"})
        if unknown:
            bad("%s 有未知字段 %s" % (key, ", ".join(unknown)))
        for field in PRICE_FIELDS:
            value = entry.get(field)
            if value is None and field in ("input", "output"):
                bad("%s 缺少 %s 单价" % (key, field))
            if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float))
                                      or not math.isfinite(value) or value < 0):
                bad("%s.%s 必须是非负数" % (key, field))
        per_tokens = entry.get("per_tokens", 1000000)
        if isinstance(per_tokens, bool) or not isinstance(per_tokens, int) or per_tokens <= 0:
            bad("%s.per_tokens 必须是正整数（缺省 1000000）" % key)
        currency = entry.get("currency", "USD")
        if not isinstance(currency, str) or not CURRENCY_RE.match(currency):
            bad("%s.currency 必须是三个大写字母（例如 USD）" % key)
        if not isinstance(entry.get("source"), str) or not entry["source"].strip():
            bad("%s.source 必须写明价格来源（例如价格页与访问日期）" % key)
        if not isinstance(entry.get("as_of"), str) or not PRICE_DATE_RE.match(entry["as_of"]):
            bad("%s.as_of 必须是 YYYY-MM-DD" % key)
        out[key] = dict(entry, per_tokens=per_tokens, currency=currency)
    return out


def estimate_cost(usage: Any, price: Dict[str, Any]) -> Optional[float]:
    """按单价估算一轮的费用；某类 token 用到了却没有单价、或 usage 不完整时返回 None。"""
    if not isinstance(usage, dict):
        return None
    total = 0.0
    for usage_key, price_key in USAGE_PRICE_FIELDS:
        tokens = usage.get(usage_key) or 0
        if isinstance(tokens, bool) or not isinstance(tokens, (int, float)):
            return None
        if tokens:
            unit = price.get(price_key)
            if unit is None:
                return None
            total += tokens * float(unit) / price["per_tokens"]
    return round(total, 6)


#: 规划器在派遣期间会写的主工作区路径（合同、复审记录、路线图等）。运行期间这些路径的变化
#: 只作备注，不列入“复审需要关注”；其余路径的变化仍然提示复审确认。
DEFAULT_PLANNER_PATHS = (".agent/plans/**", ".agent/reviews/**", ".agent/design/**",
                         ".agent/publications/**", ".agent/*.md")


def planner_paths(config: Dict[str, Any]) -> List[str]:
    """规划器自己会编辑的主工作区路径模式（dispatch.config.json 的 planner_paths，缺省见上）。"""
    values = config.get("planner_paths", list(DEFAULT_PLANNER_PATHS))
    if not isinstance(values, list) or not all(isinstance(v, str) and not pattern_error(v) for v in values):
        raise DispatchError("dispatch.config.json 的 planner_paths 必须是仓库相对路径模式的数组", EXIT_USAGE)
    return list(values)


def plan_key_from_arg(repo: "Repo", value: str) -> str:
    """接受计划标识（task-id.vN），也接受 .agent/plans/ 下合同文件的路径（.md 或 .json）。"""
    text = str(value).strip()
    if PLAN_KEY_RE.match(text):
        return text
    path = Path(text)
    stem = path.name
    for suffix in (".md", ".json"):
        if stem.endswith(suffix):
            stem = stem[: -len(suffix)]
            break
    if stem != path.name and PLAN_KEY_RE.match(stem):
        resolved = (path if path.is_absolute() else Path.cwd() / path).resolve()
        if norm_case(str(resolved.parent)) == norm_case(str(repo.plans_dir.resolve())):
            return stem
        raise DispatchError("合同文件必须位于 %s 下：%s" % (display_path(repo.plans_dir, repo.root), text), EXIT_USAGE)
    raise DispatchError("计划标识不合法：%s（格式 task-id.vN，例如 normalize-query.v1；"
                        "也可以写成 .agent/plans/<task-id>.vN.md）" % text, EXIT_USAGE)


def git_identity_problem(repo_root: Path) -> Optional[str]:
    """branch 用 git commit-tree 创建候选提交，需要作者与提交者身份。缺失时返回说明，否则 None。

    与 commit-tree 同一套判定：git var 同样读取 user.name / user.email 与 GIT_AUTHOR_* / GIT_COMMITTER_* 环境变量。
    """
    for var in ("GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"):
        if git(["var", var], repo_root, check=False).returncode != 0:
            return ("没有可用的 Git 作者身份（%s）：branch 生成候选提交时会失败。配置 user.name 与 user.email，"
                    "或在运行 branch 时提供 GIT_AUTHOR_NAME / GIT_AUTHOR_EMAIL / GIT_COMMITTER_NAME / "
                    "GIT_COMMITTER_EMAIL 环境变量" % var)
    return None


#: 提交尾注的格式：单行 `Key: value`。控制字符另由 valid_trailer 拒绝。
TRAILER_RE = re.compile(r"^[A-Za-z][A-Za-z0-9-]*: \S.*$")


def valid_trailer(value: Any) -> bool:
    """单行 `Key: value`：值不能为空，也不能含回车、换行、制表符等控制字符（回车会重新带出 CRLF）。"""
    return isinstance(value, str) and bool(TRAILER_RE.match(value)) \
        and not any(ord(ch) < 32 or ord(ch) == 127 for ch in value)


def commit_trailers(config: Dict[str, Any]) -> List[str]:
    """branch 创建候选提交时追加的尾注，例如署名行；每条必须是单行的 `Key: value`。"""
    values = config.get("commit_trailers", [])
    if not isinstance(values, list) or not all(valid_trailer(v) for v in values):
        raise DispatchError("dispatch.config.json 的 commit_trailers 必须是单行 `Key: value` 字符串数组，"
                            "不能含回车、换行等控制字符", EXIT_USAGE)
    return list(values)


def glob_regex(pattern: str, ignore_case: bool = False) -> "re.Pattern[str]":
    """仓库相对 POSIX 路径模式：* 匹配单层，** 匹配任意层级，? 匹配单个字符。"""
    out: List[str] = []
    index = 0
    while index < len(pattern):
        char = pattern[index]
        if pattern.startswith("**/", index):
            out.append("(?:[^/]+/)*")
            index += 3
        elif pattern.startswith("**", index):
            out.append(".*")
            index += 2
        elif char == "*":
            out.append("[^/]*")
            index += 1
        elif char == "?":
            out.append("[^/]")
            index += 1
        else:
            out.append(re.escape(char))
            index += 1
    return re.compile("".join(out), re.IGNORECASE if ignore_case else 0)


def compile_patterns(patterns: Sequence[str], ignore_case: bool = False) -> List["re.Pattern[str]"]:
    return [glob_regex(p, ignore_case) for p in patterns]


def matches(compiled: Sequence["re.Pattern[str]"], path: str) -> bool:
    # fullmatch：`$` 会匹配末尾换行之前的位置，不能用 match + 锚点。
    return any(regex.fullmatch(path) for regex in compiled)


def has_control_chars(text: str) -> bool:
    return any(ord(ch) < 32 or ord(ch) == 127 for ch in text)


def pattern_error(pattern: Any) -> Optional[str]:
    if not isinstance(pattern, str) or not pattern:
        return "必须是非空字符串"
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in pattern):
        return "包含控制字符"
    if "\\" in pattern:
        return "请使用正斜杠"
    if pattern.startswith("/") or re.match(r"^[A-Za-z]:", pattern) or pattern.startswith("~"):
        return "不能是绝对路径"
    if any(part in ("", ".", "..") for part in pattern.split("/")):
        return "不能包含空段、'.' 或 '..'"
    if pattern in ("*", "**", "**/*"):
        return "范围过宽"
    return None


# ---------------------------------------------------------------------------
# 合同校验
# ---------------------------------------------------------------------------

def _md_section(md: str, name: str) -> Optional[str]:
    match = re.search(r"^##\s+%s\s*$(.*?)(?=^##\s|\Z)" % re.escape(name), md, re.M | re.S | re.I)
    return match.group(1) if match else None


#: 单值字段结尾的括号说明，例如 `forbidden（只加命令入口）`、`medium (改动集中)`。
_VALUE_NOTE_RE = re.compile(r"\s*(?:（[^（）]*）|\([^()]*\))\s*$")


def _md_value(raw: str) -> str:
    """Markdown 单值字段的取值：去掉反引号与结尾的括号说明（与列表字段的“无（…）”一致）。"""
    return _VALUE_NOTE_RE.sub("", raw.strip("` ")).strip("` ")


def _md_identity(md: str) -> Dict[str, str]:
    section = _md_section(md, "Identity") or ""
    identity: Dict[str, str] = {}
    for line in section.splitlines():
        match = re.match(r"^\s*[-*]\s*([A-Za-z_]+)\s*:\s*(.+?)\s*$", line)
        if match:
            identity[match.group(1)] = _md_value(match.group(2))
    return identity


def _uses_group_refs(node: Any) -> bool:
    """正则的语法树里有没有反向引用（按编号或 (?P=name)）或条件分组（(?(id)yes|no)）。"""
    if isinstance(node, _re_parser.SubPattern):
        return any(op in (_re_constants.GROUPREF, _re_constants.GROUPREF_EXISTS) or _uses_group_refs(av)
                   for op, av in node.data)
    if isinstance(node, (list, tuple)):
        return any(_uses_group_refs(item) for item in node)
    return False


def _validate_command(item: Any, group: str, seen: Dict[str, str], errors: List[str]) -> None:
    where = "%s 项" % group
    if not isinstance(item, dict):
        errors.append("%s 必须是对象" % where)
        return
    cid = item.get("id")
    if not isinstance(cid, str) or not ITEM_ID_RE.match(cid):
        errors.append("%s 的 id 不合法：%r（例如 V01、S01）" % (where, cid))
        cid = str(cid)
    elif cid in seen:
        errors.append("id 重复：%s" % cid)
    seen[cid] = group
    argv = item.get("argv")
    if not isinstance(argv, list) or not argv or not all(isinstance(a, str) and a for a in argv):
        errors.append("%s argv 必须是非空字符串数组" % cid)
    elif any("\0" in a for a in argv):
        errors.append("%s argv 含 NUL 字符" % cid)
    cwd = item.get("cwd", ".")
    if cwd != "." and pattern_error(cwd):
        errors.append("%s cwd 不合法：%s" % (cid, pattern_error(cwd)))
    timeout = item.get("timeout_seconds")
    if not isinstance(timeout, int) or isinstance(timeout, bool) or not 1 <= timeout <= 86400:
        errors.append("%s timeout_seconds 必须是 1..86400 的整数" % cid)
    if not isinstance(item.get("expected_exit_code", 0), int):
        errors.append("%s expected_exit_code 必须是整数" % cid)
    if group == "checks" and not isinstance(item.get("required", True), bool):
        errors.append("%s required 必须是布尔值" % cid)
    if group == "checks" and item.get("expect_on_base", "any") not in ("any", "fail", "pass"):
        errors.append("%s expect_on_base 只能是 fail、pass 或 any" % cid)
    for key in ("output_must_match", "output_must_not_match"):
        patterns = item.get(key, [])
        if not isinstance(patterns, list) or not all(isinstance(p, str) for p in patterns):
            errors.append("%s %s 必须是字符串数组" % (cid, key))
            continue
        for pattern in patterns:
            try:
                re.compile(pattern)
            except re.error as exc:
                errors.append("%s %s 正则无效：%s" % (cid, key, exc))
                continue
            # 反向引用与条件分组不收（第 129 轮）：TS 的 sre 移植只记整段匹配，复现不了，与 logs search（第 58 轮）同理；
            # 当时真实合同 977 条输出模式一条都没用到。按语法树判断：八进制转义与字符类里的反斜杠加数字不是引用。
            # re.compile 已经为同一个模式发过 FutureWarning，再解析一次不重复发
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                tree = _re_parser.parse(pattern)
            if _uses_group_refs(tree):
                errors.append("%s %s 不支持反向引用与条件分组：%s" % (cid, key, pattern))
    # 同一条正则既要匹配又不许出现：任何输出都过不了（第 76 轮：T015 合同的 V07 这样写，白花了几次 attempt）。
    # 只比字面相同；写法不同、意思相同的两条判断不了
    must, must_not = item.get("output_must_match", []), item.get("output_must_not_match", [])
    if isinstance(must, list) and isinstance(must_not, list):
        for pattern in sorted({p for p in must if isinstance(p, str)} & {p for p in must_not if isinstance(p, str)}):
            errors.append("%s 同一条正则既在 output_must_match 又在 output_must_not_match 里，任何输出都过不了：%s"
                          % (cid, pattern))
    env = item.get("env", {})
    if not isinstance(env, dict) or not all(isinstance(k, str) and ENV_NAME_RE.match(k) and isinstance(v, str)
                                            for k, v in env.items()):
        errors.append("%s env 必须是 {变量名: 字符串}" % cid)


def normalize_contract(raw: Dict[str, Any]) -> Dict[str, Any]:
    """补齐可选字段的默认值，返回新字典；类型错误的字段原样保留，交给校验报告。"""
    contract = json.loads(json.dumps(raw))
    defaults = {
        "executor": {"thinking": DEFAULT_THINKING, "tools": list(DEFAULT_TOOLS), "context_files": "project"},
        "scope": {"allowed_modified_files": [], "allowed_new_files": [], "allowed_deleted_files": [],
                  "forbidden_paths": [], "dependency_changes": "forbidden"},
        "authorization": {"executor": ["local_edit", "local_test"], "integration": []},
        "budget": {"max_attempts_total": 2, "max_wall_seconds_per_attempt": 1200,
                   "max_wall_seconds_total": 2400, "cost_budget": None},
    }
    for section, values in defaults.items():
        target = contract.setdefault(section, {})
        if isinstance(target, dict):
            for key, value in values.items():
                target.setdefault(key, value)
    for section in ("setup", "checks", "definition_of_done"):
        contract.setdefault(section, [])
    for section, values in (("checks", {"cwd": ".", "required": True, "expected_exit_code": 0}),
                            ("setup", {"cwd": ".", "expected_exit_code": 0})):
        if isinstance(contract[section], list):
            for item in contract[section]:
                if isinstance(item, dict):
                    for key, value in values.items():
                        item.setdefault(key, value)
    return contract


def require_authorized_action(contract: Dict[str, Any], action: str, *, integration: bool = False) -> None:
    """在产生副作用的入口再次核对合同授权。

    合同在 prepare 时已经过静态校验，但 attempt 目录中的合同是运行时输入，
    因此 branch 等入口不能只依赖 prepare 的结论。这里不把某个相近动作当作
    替代授权：例如创建候选分支必须明确拥有 integration.local_branch。
    """
    section = "integration" if integration else "executor"
    authorization = contract.get("authorization") if isinstance(contract, dict) else None
    actions = authorization.get(section) if isinstance(authorization, dict) else None
    if not isinstance(actions, list) or not all(isinstance(item, str) for item in actions):
        raise DispatchError("合同授权无效：authorization.%s 必须是字符串数组" % section, EXIT_BLOCKED)
    if action not in actions:
        raise DispatchError("合同未授权动作：authorization.%s 缺少 %s" % (section, action), EXIT_BLOCKED)


def _is_str_list(value: Any) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def _md_time_allocation_minutes(md: str) -> Optional[int]:
    """Budget 段“时间分配”条目下各子项“约 N 分钟”的合计；没有这样的条目时为 None（2.5.0）。"""
    section = _md_section(md, "Budget") or ""
    lines = section.splitlines()
    start = next((i for i, line in enumerate(lines) if "时间分配" in line), None)
    if start is None:
        return None
    indent = len(lines[start]) - len(lines[start].lstrip())
    total = 0
    for line in lines[start + 1:]:
        stripped = line.strip()
        if not stripped:
            continue
        if stripped[0] in "-*" and len(line) - len(line.lstrip()) <= indent:
            break
        total += sum(int(n) for n in re.findall(r"约\s*(\d+)\s*分钟", line))
    return total or None


def _md_budget(md: str) -> Dict[str, str]:
    section = _md_section(md, "Budget") or ""
    found: Dict[str, str] = {}
    for key in ("max_attempts_total", "max_wall_seconds_per_attempt", "max_wall_seconds_total"):
        match = re.search(r"^\s*[-*]\s*%s\s*:\s*`?(\d+)" % key, section, re.M)
        if match:
            found[key] = match.group(1)
    return found


def _md_scope_lists(md: str) -> Dict[str, Any]:
    """解析 Scope：`- key: a, b`（同行）或 `- key:` 后跟缩进的 `  - path` 列表；`无` 表示空。"""
    section = _md_section(md, "Scope") or ""
    lines = section.splitlines()
    found: Dict[str, Any] = {}
    for index, line in enumerate(lines):
        match = re.match(r"^[-*]\s*([a-z_]+)\s*:\s*(.*?)\s*$", line)
        if not match:
            continue
        key, rest = match.group(1), match.group(2)
        if key == "dependency_changes":
            found[key] = _md_value(rest)
            continue
        items: List[str] = []
        if rest and not rest.startswith("无") and rest.lower() not in ("none", "[]"):
            items = [v.strip("` ") for v in re.split(r"[,，、]\s*", rest) if v.strip("` ")]
        else:
            for follow in lines[index + 1:]:
                item = re.match(r"^\s+[-*]\s*(.+?)\s*$", follow)
                if not item:
                    break
                items.append(item.group(1).strip("` "))
        found[key] = items
    return found


_CHECK_LINE_RE = re.compile(
    r"^[-*]\s*(?P<id>[A-Z]\d{2,})(?:（(?P<kind>[^）]*)）|\((?P<kind2>[^)]*)\))?\s*[:：]\s*`(?P<cmd>.+?)`(?P<rest>.*)$")


def _md_command_items(md: str, section_name: str) -> Tuple[List[Dict[str, Any]], List[str]]:
    """解析 Validation commands（或 Setup）中的命令行，格式见 contract-template.md。"""
    items: List[Dict[str, Any]] = []
    problems: List[str] = []
    for line in (_md_section(md, section_name) or "").splitlines():
        match = _CHECK_LINE_RE.match(line.strip())
        if not match:
            continue
        cid, cmd, rest = match.group("id"), match.group("cmd"), match.group("rest")
        kind = match.group("kind") or match.group("kind2") or ""
        if cmd.startswith('python -c "') and cmd.endswith('"'):
            argv = ["python", "-c", cmd[len('python -c "'):-1]]
        else:
            import shlex

            try:
                argv = shlex.split(cmd, posix=True)
            except ValueError as exc:
                problems.append("%s 的命令无法拆分：%s" % (cid, exc))
                continue
            if not all(token in line for token in argv):
                problems.append("%s 的命令含引号或转义，无法可靠地还原参数；请手写 JSON 中的 argv" % cid)
                continue
        item: Dict[str, Any] = {"id": cid, "argv": argv, "cwd": "."}
        cwd = re.search(r"cwd\s*[:：]\s*`?([^·`]+?)`?\s*(?:·|$)", rest)
        if cwd and cwd.group(1).strip() not in ("仓库根", ".", "repo root"):
            item["cwd"] = cwd.group(1).strip()
        timeout = re.search(r"超时\s*[:：]\s*(\d+)\s*s", rest) or re.search(r"timeout\s*[:：]\s*(\d+)", rest, re.I)
        item["timeout_seconds"] = int(timeout.group(1)) if timeout else 600
        if section_name == "Validation commands":
            item["required"] = not ("可选" in kind or "optional" in kind.lower())
        code = re.search(r"期望退出码\s*[:：]\s*(-?\d+)", rest)
        item["expected_exit_code"] = int(code.group(1)) if code else 0
        must_part = re.search(r"输出须匹配\s*[:：]?\s*(.*?)(?:[，,]\s*不得|$)", rest)
        if must_part:
            item["output_must_match"] = re.findall(r"`([^`]+)`", must_part.group(1))
        must_not = re.search(r"不得(?:出现|匹配)\s*[:：]?\s*(.*)$", rest)
        if must_not:
            item["output_must_not_match"] = re.findall(r"`([^`]+)`", must_not.group(1))
        expectation = _md_base_expectation(kind + rest)
        if section_name == "Validation commands" and expectation != "any":
            item["expect_on_base"] = expectation
        items.append(item)
    return items, problems


def _md_base_expectation(markers: str) -> str:
    """检查行命令之外的文字里写的基线期望：“基线应失败”为 fail，否则“基线应通过”为 pass，都没写为 any。"""
    if "基线应失败" in markers:
        return "fail"
    return "pass" if "基线应通过" in markers else "any"


def _md_check_base_expectations(validation: str) -> Dict[str, List[str]]:
    """Validation commands 中每个检查编号的基线期望，供 validate 与 JSON 的 expect_on_base 比较（2.4.0）。

    标准格式的检查行（derive-json 能解析的）只看命令之外的括注与行尾说明，与 derive-json 一致；
    其他以编号开头的列表行（例如 `- V01 (required): …`）去掉反引号里的命令后再找标注。
    同一编号有多行时逐行记录，由调用方判断是否前后一致。
    """
    found: Dict[str, List[str]] = {}
    for line in validation.splitlines():
        text = line.strip()
        match = _CHECK_LINE_RE.match(text)
        if match:
            cid = match.group("id")
            markers = (match.group("kind") or match.group("kind2") or "") + match.group("rest")
        else:
            loose = re.match(r"^[-*]\s*`?(?P<id>[A-Z][A-Z0-9_-]{0,31})`?(?![A-Za-z0-9_-])", text)
            if not loose:
                continue
            cid, markers = loose.group("id"), re.sub(r"`[^`]*`", "", text[loose.end():])
        found.setdefault(cid, []).append(_md_base_expectation(markers))
    return found


#: derive-json 没有 --title、从 Goal 第一行取到的标题超过这个字数时提示改用 --title。
LONG_TITLE_CHARS = 60


def branch_subject(task_id: str, title: Any, plan_version: Any, attempt_no: Any) -> str:
    """分支提交的主题行：``<task-id>: <标题>``。

    标题本身已经以 task-id 加冒号（半角或全角）或空格开头时原样使用，不再重复前缀；
    没有标题时写 ``<task-id>: Pi 候选 vN attempt NNN``。
    """
    if isinstance(title, str) and title.strip():
        text = " ".join(title.split())  # 主题行只能是一行：标题中的换行、回车与连续空白合并成一个空格
        if text.startswith(task_id) and text[len(task_id):len(task_id) + 1] in (":", "：", " "):
            return text
        return "%s: %s" % (task_id, text)
    return "%s: Pi 候选 v%s attempt %03d" % (task_id, plan_version, attempt_no)


def derive_contract_json(md: str, title: Optional[str] = None) -> Tuple[Dict[str, Any], List[str]]:
    """由 Markdown 合同生成机器合同（JSON）。返回（合同, 需要人工处理的问题）。

    只转写 Markdown 中已经写明的内容；生成后仍要经过 validate 的逐项比对。
    """
    problems: List[str] = []
    identity = _md_identity(md)
    first = md.splitlines()[0] if md else ""
    task_match = re.match(r"^#\s*TASK:\s*([a-z0-9][a-z0-9-]*)\s*$", first)
    if not task_match:
        problems.append("第一行必须是 `# TASK: <task-id>`")
    executor = identity.get("executor", "")
    role_match = ROLE_EXECUTOR_RE.match(executor.strip())  # 按角色写（3.0 第二轮 D4）：执行模型来自角色绑定
    exec_match = None if role_match else re.match(r"^([^/\s]+)/(\S+)\s*·\s*thinking\s+(\S+)", executor)
    if not exec_match and not role_match:
        problems.append("Identity 的 executor 应写成 `provider/model · thinking <级别>`")
    goal = (_md_section(md, "Goal") or "").strip().splitlines()
    derived_title = title or next((g.strip("-* ").strip() for g in goal if g.strip()), "")
    if not derived_title:
        problems.append("没有标题：请用 --title 指定，或在 Goal 第一行写一句话概括")
    checks, check_problems = _md_command_items(md, "Validation commands")
    setup, setup_problems = _md_command_items(md, "Setup")
    problems += check_problems + setup_problems
    dod: List[Dict[str, Any]] = []
    for line in (_md_section(md, "Definition of done") or "").splitlines():
        match = re.match(r"^\s*[-*]\s*(D\d{2,})\s*[:：]\s*(.+?)\s*$", line)
        if not match:
            continue
        body = match.group(2)
        # “；目的：…”子句（2.6.0，来自 opus-manager 工单的“为什么这样验收”）：过了检查不是目标，这句才是。
        # 可以写在证据前或证据后；进 JSON 的 intent，变异设计与独立复审按它判断。
        intent = None
        intent_match = re.search(r"[；;]\s*目的\s*[:：]\s*([^；;]+)", body)
        if intent_match:
            intent = intent_match.group(1).strip().rstrip("。．. ")
            body = (body[:intent_match.start()] + body[intent_match.end():]).strip()
        # 以“；证据”为分隔：正文里的“证据”二字不再截断（2.5.0；KitExperiment win-supervise 的 D05 以
        # “证据一半”开头，text 被解析成空串）。没有“；证据”时沿用第一个“证据”，老合同的解析不变。
        # 第 80 轮：有带冒号的“；证据：”时取最后一个。T016 的 D07 正文里先有“；证据不登记任何白名单；用例：…的
        # U22…”，第一个“；证据”被当成分隔，U22 成了证据，合同端交了四次都过不了校验。已有的合同只有这一份的解析变了。
        labelled = list(re.finditer(r"[；;]\s*证据\s*[:：]", body))
        separator = labelled[-1] if labelled else re.search(r"[；;]\s*证据", body)
        if separator:
            text, evidence_text = body[:separator.start()], body[separator.end():]
        else:
            text, _sep, evidence_text = body.partition("证据")
        evidence = []
        for ref in re.findall(r"(?<![A-Za-z0-9])([A-Z]\d{2,}|scope|review)(?![A-Za-z0-9])", evidence_text):
            if ref not in evidence:
                evidence.append(ref)
        item: Dict[str, Any] = {"id": match.group(1), "text": text.rstrip("；;，, "), "evidence": evidence}
        if intent:
            item["intent"] = intent
        dod.append(item)
    scope = _md_scope_lists(md)
    budget = _md_budget(md)
    for key in ("max_attempts_total", "max_wall_seconds_per_attempt", "max_wall_seconds_total"):
        if key not in budget:
            problems.append("Budget 缺少 %s" % key)
    plan_version = identity.get("plan_version", "")
    contract: Dict[str, Any] = {
        "schema_version": 1,
        "task_id": task_match.group(1) if task_match else None,
        "plan_version": int(plan_version) if plan_version.isdigit() else None,
        "title": derived_title[:120],
        "repository": identity.get("repository"),
        "base_sha": identity.get("base_sha"),
        "risk_level": identity.get("risk_level"),
        "authorization": {
            "executor": _md_action_list(identity.get("authorized_actions")),
            "integration": _md_action_list(identity.get("integration_actions")),
        },
        "executor": {"role": role_match.group(1), "tools": list(DEFAULT_TOOLS), "context_files": "project"}
        if role_match else {
            "provider": exec_match.group(1) if exec_match else None,
            "model": exec_match.group(2) if exec_match else None,
            "thinking": exec_match.group(3) if exec_match else DEFAULT_THINKING,
            "tools": list(DEFAULT_TOOLS), "context_files": "project",
        },
        "scope": {
            "allowed_modified_files": scope.get("allowed_modified_files", []),
            "allowed_new_files": scope.get("allowed_new_files", []),
            "allowed_deleted_files": scope.get("allowed_deleted_files", []),
            "forbidden_paths": scope.get("forbidden_paths", []),
            "dependency_changes": scope.get("dependency_changes", "forbidden"),
        },
        "setup": setup,
        "checks": checks,
        "definition_of_done": dod,
        "budget": {key: int(budget[key]) for key in budget},
    }
    contract["budget"]["cost_budget"] = None
    return contract, problems


def _md_action_list(value: Optional[str]) -> List[str]:
    """与 _md_action_set 相同的解析，但保留书写顺序并去重（用于生成 JSON）。"""
    out: List[str] = []
    for token in re.findall(r"[a-z_]+", value or ""):
        if token != "none" and token not in out:
            out.append(token)
    return out


def _md_action_set(value: Optional[str]) -> Optional[set]:
    """解析 Identity 中的动作列表；none / 无 / 空表示空集合。"""
    if value is None:
        return None
    return {token for token in re.findall(r"[a-z_]+", value) if token != "none"}


def _argv_in_line(argv: List[str], line: str) -> bool:
    """argv 的各个参数须按顺序出现在同一行；程序名只比较文件名主干（忽略目录与扩展名）。"""
    program = re.split(r"[\\/]", argv[0])[-1]
    program = re.sub(r"\.(exe|cmd|bat)$", "", program, flags=re.I)
    position = line.lower().find(program.lower())
    if position < 0:
        return False
    position += len(program)
    for token in argv[1:]:
        found = line.find(token, position)
        if found < 0:
            return False
        position = found + len(token)
    return True


def validate_contract(md_text: str, raw: Any, plan_key: str,
                      extra_protected: Sequence[str] = ()) -> Tuple[Optional[Dict[str, Any]], List[str], List[str]]:
    try:
        return _validate_contract(md_text, raw, plan_key, extra_protected)
    except (TypeError, AttributeError, ValueError, KeyError) as exc:  # 结构异常一律按合同错误报告
        return None, ["合同结构无效：%s: %s" % (type(exc).__name__, exc)], []


def _validate_contract(md_text: str, raw: Any, plan_key: str,
                       extra_protected: Sequence[str] = ()) -> Tuple[Optional[Dict[str, Any]], List[str], List[str]]:
    errors: List[str] = []
    warnings: List[str] = []
    key_match = PLAN_KEY_RE.match(plan_key)
    if not key_match:
        return None, ["计划标识不合法：%s（格式 task-id.vN）" % plan_key], warnings
    if not isinstance(raw, dict):
        return None, ["机器合同顶层必须是 JSON 对象"], warnings
    task_id, version = key_match.group("task"), int(key_match.group("ver"))
    contract = normalize_contract(raw)
    for section in ("executor", "scope", "authorization", "budget"):
        if not isinstance(contract.get(section), dict):
            errors.append("%s 必须是对象" % section)
    for section in ("setup", "checks", "definition_of_done"):
        if not isinstance(contract.get(section), list):
            errors.append("%s 必须是数组" % section)
    if errors:
        return None, errors, warnings
    if contract.get("schema_version") != CONTRACT_SCHEMA_VERSION:
        errors.append("schema_version 必须为 %d" % CONTRACT_SCHEMA_VERSION)
    if contract.get("task_id") != task_id:
        errors.append("task_id 应为 %s，实际为 %r" % (task_id, contract.get("task_id")))
    if contract.get("plan_version") != version:
        errors.append("plan_version 应为 %d，实际为 %r" % (version, contract.get("plan_version")))
    base = contract.get("base_sha")
    if not isinstance(base, str) or not SHA_RE.match(base):
        errors.append("base_sha 必须是完整的 40/64 位小写提交 ID")
    if contract.get("risk_level") not in RISK_LEVELS:
        errors.append("risk_level 必须是 %s 之一" % "/".join(RISK_LEVELS))

    authorization = contract["authorization"]
    executor_actions = authorization.get("executor")
    if not _is_str_list(executor_actions) or not set(executor_actions) <= set(EXECUTOR_ACTIONS):
        errors.append("authorization.executor 只能包含：%s" % ", ".join(EXECUTOR_ACTIONS))
        executor_actions = None
    elif "local_edit" not in executor_actions:
        errors.append("authorization.executor 必须包含 local_edit")
    integration = authorization.get("integration")
    if not _is_str_list(integration) or not set(integration) <= set(INTEGRATION_ACTIONS):
        errors.append("authorization.integration 只能包含：%s" % ", ".join(INTEGRATION_ACTIONS))
        integration = None

    executor = contract["executor"]
    # 按角色写（3.0 第二轮 D4）：只看 raw 合同——normalize 会补 thinking=high，不能拿它判断“混用”
    raw_executor = raw.get("executor") if isinstance(raw.get("executor"), dict) else {}
    role_bound = executor_class(raw_executor) == "role"
    if role_bound:
        if not isinstance(raw_executor.get("role"), str) or raw_executor["role"] not in EXECUTOR_ROLES:
            errors.append("executor.role 只能是 %s 之一" % "、".join(EXECUTOR_ROLES))
        mixed = [field for field in ("provider", "model", "thinking") if field in raw_executor]
        if mixed:
            errors.append("executor.role 不能与 %s 同时写：按角色写时执行模型来自角色绑定" % "、".join(mixed))
        if raw.get("contract_family") == "planner-v2":
            errors.append("planner-v2 合同不支持按角色写 executor")
    for field in ("provider", "model"):
        value = executor.get(field)
        if value is not None and (not isinstance(value, str) or not MODEL_TOKEN_RE.match(value)):
            errors.append("executor.%s 不合法：%r" % (field, value))
    thinking = executor.get("thinking")
    if not isinstance(thinking, str) or thinking not in FALLBACK_THINKING_LEVELS:
        errors.append("executor.thinking 必须是 %s 之一" % ", ".join(FALLBACK_THINKING_LEVELS))
    tools = executor.get("tools")
    if not _is_str_list(tools) or not tools or not set(tools) <= set(KNOWN_TOOLS):
        errors.append("executor.tools 必须是非空字符串数组，且只含：%s" % ", ".join(KNOWN_TOOLS))
    elif executor_actions and "local_test" in executor_actions and not {"bash", "powershell"} & set(tools):
        warnings.append("授权了 local_test 但工具集没有 bash/powershell：执行器无法自检，检查将只由验收端运行")
    if executor.get("context_files") not in ("project", "none"):
        errors.append("executor.context_files 必须是 project 或 none")

    scope = contract["scope"]
    protected = compile_patterns(list(PROTECTED_PATTERNS) + list(extra_protected), ignore_case=True)
    all_allowed: List[str] = []
    forbidden_list: List[str] = []
    for field in ("allowed_modified_files", "allowed_new_files", "allowed_deleted_files", "forbidden_paths"):
        values = scope.get(field)
        if not isinstance(values, list):
            errors.append("scope.%s 必须是数组" % field)
            continue
        for pattern in values:
            problem = pattern_error(pattern)
            if problem:
                errors.append("scope.%s 中的 %r %s" % (field, pattern, problem))
            elif field == "forbidden_paths":
                forbidden_list.append(pattern)
            else:
                all_allowed.append(pattern)
                if matches(protected, pattern):
                    errors.append("scope.%s 包含受保护路径 %s（合同、代理规则与调度器不得委派修改）"
                                  % (field, pattern))
    if not scope.get("allowed_modified_files") and not scope.get("allowed_new_files"):
        errors.append("scope 至少要允许修改或新增一个文件")
    forbidden = compile_patterns(forbidden_list)
    for pattern in all_allowed:
        if "*" not in pattern and matches(forbidden, pattern):
            errors.append("路径 %s 同时出现在允许集合与 forbidden_paths" % pattern)
    if scope.get("dependency_changes") not in ("forbidden", "allowed"):
        errors.append("scope.dependency_changes 必须是 forbidden 或 allowed")

    seen: Dict[str, str] = {}
    for group in ("setup", "checks"):
        for item in contract[group]:
            _validate_command(item, group, seen, errors)
    checks = [c for c in contract["checks"] if isinstance(c, dict) and isinstance(c.get("id"), str)]
    if not any(c.get("required", True) is True for c in checks):
        errors.append("至少需要一个 required 为 true 的检查：没有可独立运行的检查，验收门禁无法通过")
    check_ids = {c["id"] for c in checks}
    dod = contract["definition_of_done"]
    referenced: set = set()
    dod_ids: List[str] = []
    if not dod:
        errors.append("definition_of_done 必须是非空数组")
    for item in dod:
        if not isinstance(item, dict):
            errors.append("definition_of_done 项必须是对象")
            continue
        did = item.get("id")
        if not isinstance(did, str) or not ITEM_ID_RE.match(did) or did in dod_ids or did in check_ids:
            errors.append("DoD id 不合法或重复：%r" % (did,))
            did = str(did)
        dod_ids.append(did)
        if not isinstance(item.get("text"), str) or not item.get("text"):
            errors.append("%s 缺少 text" % did)
        if "intent" in item and (not isinstance(item["intent"], str) or not item["intent"].strip()):
            errors.append("%s 的 intent（目的）必须是非空字符串" % did)
        evidence = item.get("evidence")
        if not _is_str_list(evidence) or not evidence:
            errors.append("%s 的 evidence 必须是非空字符串数组（检查 id、scope 或 review）" % did)
            continue
        for ref in evidence:
            if ref in check_ids:
                referenced.add(ref)
            elif ref not in EVIDENCE_TOKENS:
                errors.append("%s 的证据 %r 不是已定义的检查 id，也不是 scope/review" % (did, ref))
    for check in checks:
        if check.get("required", True) and check["id"] not in referenced:
            warnings.append("必要检查 %s 没有被任何 DoD 引用" % check["id"])

    budget = contract["budget"]
    attempts = budget.get("max_attempts_total")
    per_attempt = budget.get("max_wall_seconds_per_attempt")
    total = budget.get("max_wall_seconds_total")
    if not isinstance(attempts, int) or isinstance(attempts, bool) or not 1 <= attempts <= 20:
        errors.append("budget.max_attempts_total 必须是 1..20 的整数")
    if not isinstance(per_attempt, int) or isinstance(per_attempt, bool) or not 60 <= per_attempt <= 86400:
        errors.append("budget.max_wall_seconds_per_attempt 必须是 60..86400 的整数")
        per_attempt = None
    if not isinstance(total, int) or isinstance(total, bool) or (per_attempt is not None and total < per_attempt):
        errors.append("budget.max_wall_seconds_total 必须是整数且不小于单轮上限")
    cost = budget.get("cost_budget")
    if cost is not None and not (isinstance(cost, dict) and isinstance(cost.get("amount"), (int, float))
                                 and not isinstance(cost.get("amount"), bool) and cost.get("amount") >= 0
                                 and isinstance(cost.get("currency"), str)):
        errors.append("budget.cost_budget 必须为 null 或 {amount, currency}")

    # ---- Markdown 与 JSON：Pi 读 Markdown，调度器执行 JSON，与执行相关的内容必须一致 ----
    raw_text = json.dumps(raw, ensure_ascii=False)
    if PLACEHOLDER_RE.search(md_text):
        errors.append("Markdown 合同仍包含占位符（【待填…】或 REPLACE_WITH…）")
    if PLACEHOLDER_RE.search(raw_text):
        errors.append("JSON 合同仍包含占位符（【待填…】或 REPLACE_WITH…）")
    for section in REQUIRED_MD_SECTIONS:
        if _md_section(md_text, section) is None:
            errors.append("Markdown 缺少章节：## %s" % section)
    title = re.search(r"^#\s+TASK:\s*`?([a-z0-9-]+)", md_text, re.M)
    if not title or title.group(1) != task_id:
        errors.append("Markdown 标题应为 '# TASK: %s'" % task_id)
    identity = _md_identity(md_text)
    for field, expected in (("plan_version", str(version)), ("base_sha", base),
                            ("risk_level", contract.get("risk_level"))):
        if identity.get(field) != expected:
            errors.append("Markdown Identity 的 %s（%r）与 JSON（%r）不一致" % (field, identity.get(field), expected))
    for field, expected_list in (("authorized_actions", executor_actions), ("integration_actions", integration)):
        declared = _md_action_set(identity.get(field))
        if declared is None:
            errors.append("Markdown Identity 缺少 %s" % field)
        elif expected_list is not None and declared != set(expected_list):
            errors.append("Markdown Identity 的 %s（%s）与 JSON（%s）不一致"
                          % (field, ", ".join(sorted(declared)) or "none", ", ".join(sorted(expected_list)) or "none"))
    provider, model = executor.get("provider"), executor.get("model")
    declared_executor = identity.get("executor", "")
    declared_role = ROLE_EXECUTOR_RE.match(declared_executor.strip())
    if role_bound or declared_role:  # 两边都要写，而且是同一个角色
        if not (role_bound and declared_role and declared_role.group(1) == raw_executor.get("role")):
            errors.append("Markdown Identity 的 executor 与 JSON 的 executor.role 不一致：按角色写时两边都写，"
                          "Markdown 为 `- executor: role:<角色>`，JSON 为 {\"role\": \"<角色>\"}")
    else:
        if provider and model and "%s/%s" % (provider, model) not in declared_executor:
            errors.append("Markdown Identity 的 executor 应写明 %s/%s" % (provider, model))
        if isinstance(thinking, str) and not re.search(r"thinking\s+%s\b" % re.escape(thinking), declared_executor):
            errors.append("Markdown Identity 的 executor 应写明 thinking %s" % thinking)
    for pattern in all_allowed + forbidden_list:
        if pattern not in md_text:
            errors.append("Markdown 未列出 JSON 中的路径：%s" % pattern)
    dependency_line = re.search(r"dependency_changes\s*:\s*`?([a-z]+)", _md_section(md_text, "Scope") or "")
    if not dependency_line or dependency_line.group(1) != scope.get("dependency_changes"):
        errors.append("Markdown Scope 的 dependency_changes 与 JSON（%s）不一致" % scope.get("dependency_changes"))
    md_budget = _md_budget(md_text)
    for key, value in (("max_attempts_total", attempts), ("max_wall_seconds_per_attempt", per_attempt),
                       ("max_wall_seconds_total", total)):
        if md_budget.get(key) != str(value):
            errors.append("Markdown Budget 的 %s（%s）与 JSON（%s）不一致" % (key, md_budget.get(key), value))
    # 时间分配合计超过单轮上限的 70% 时警告（2.5.0）：KitExperiment run-cli-once 的合同按 31 分钟分配、上限
    # 1800 秒，执行器写完清单里的用例就超时；在 validate 时就能看出来。
    allocation = _md_time_allocation_minutes(md_text)
    if per_attempt and allocation is not None and allocation * 60 > per_attempt * 0.7:
        warnings.append("Budget 的时间分配合计 %d 分钟，是单轮上限 %d 秒的 %d%%：超过 70%% 时执行器没有余量写报告；"
                        "压缩清单或提高 max_wall_seconds_per_attempt"
                        % (allocation, per_attempt, allocation * 60 * 100 // per_attempt))
    validation = _md_section(md_text, "Validation commands") or ""
    for check in checks:
        lines = [line for line in validation.splitlines() if re.search(r"\b%s\b" % re.escape(check["id"]), line)]
        argv = check.get("argv")
        if not lines:
            errors.append("Markdown Validation commands 未列出 %s" % check["id"])
        elif _is_str_list(argv) and argv and not any(_argv_in_line(argv, line) for line in lines):
            errors.append("Markdown 中 %s 的命令与 JSON argv 不一致：%s" % (check["id"], " ".join(argv)))
    # 基线期望：Markdown 写给验收端与执行器，JSON 的 expect_on_base 决定 baseline 的判定与执行说明里的写法（2.4.0）。
    # Markdown 写了而 JSON 不同是错误：规划端以为 baseline 核对过探针，实际没有核对（KitExperiment 实机）。
    # 只有 JSON 写了是警告：baseline 照常核对，只是 plan.md 里看不到。
    labels = {"fail": "基线应失败", "pass": "基线应通过", "any": "未标注"}
    declared_expectations = _md_check_base_expectations(validation)
    for check in checks:
        declared = declared_expectations.get(check["id"])
        expected = check.get("expect_on_base", "any")
        if not declared or expected not in labels:
            continue
        if len(set(declared)) > 1:
            errors.append("Markdown 中 %s 的检查行对基线期望说法不一：%s"
                          % (check["id"], "、".join(labels[value] for value in declared)))
        elif declared[0] != "any" and declared[0] != expected:
            errors.append("Markdown 中 %s 的基线期望（%s）与 JSON 的 expect_on_base（%s）不一致；改了 Markdown 的标注时，"
                          "用 derive-json --force 重新生成 JSON，或手工同步" % (check["id"], labels[declared[0]], expected))
        elif declared[0] != expected:
            warnings.append("JSON 中 %s 的 expect_on_base 是 %s，Markdown 的检查行没有写“%s”：baseline 照常核对，"
                            "但执行器读 plan.md 看不到；按约定两处都写" % (check["id"], expected, labels[expected]))
    for item_id in dod_ids:
        if not re.search(r"\b%s\b" % re.escape(item_id), md_text):
            errors.append("Markdown 未出现 JSON 中的编号：%s" % item_id)
    return (contract if not errors else None), errors, warnings


def invisible_char_warnings(text: str, label: str, limit: int = 5) -> List[str]:
    """合同中的不可见格式字符（Unicode 类别 Cf：零宽字符、双向控制符、BOM、软连字符等）。

    常见来源是编辑工具把 `\\u200e` 这类转义序列写成了实际字符：Markdown 与 JSON 看起来一致，
    校验却对不上，执行器读到的也是不可见字符。
    """
    import unicodedata

    found: List[str] = []
    for number, line in enumerate(text.splitlines(), 1):
        chars = sorted({ch for ch in line if unicodedata.category(ch) == "Cf"})
        if chars:
            found.append("%s 第 %d 行含不可见格式字符 %s：如果本意是写转义序列，请改回转义文本（或在探针里用 chr()）"
                         % (label, number, "、".join("U+%04X" % ord(ch) for ch in chars)))
        if len(found) >= limit:
            break
    return found


def _planner_strict_json_loads(raw: bytes) -> Any:
    """Load planner-v2 JSON with the repository's strict decoder in both import modes."""
    try:
        from codekit.protocols import strict_json_loads
    except ModuleNotFoundError as first:
        try:
            from scripts.codekit.protocols import strict_json_loads
        except ModuleNotFoundError:
            raise first
    return strict_json_loads(raw)


def _load_fixed_contract_pair(repo: Repo, plan_key: str, md_bytes: bytes,
                              json_bytes: bytes, md_text: Optional[str] = None,
                              warnings_out: Optional[List[str]] = None
                              ) -> Tuple[Optional[Dict[str, Any]], List[str], Any]:
    """Parse and validate one already-read MD/JSON byte pair.

    Consumers that execute a contract must operate on the same bytes that
    passed validation.  Keeping parsing behind this helper prevents a later
    path read from silently pairing a different Markdown and JSON file.
    ``warnings_out`` collects validate_contract's warnings; bbe0121 dropped
    them, so validate and prepare stopped showing them until 2.4.0.
    """
    if md_text is None:
        md_text = md_bytes.decode("utf-8")
    # Identify the family from parsed JSON, then strictly decode every
    # planner-v2 byte stream.  A byte substring check is bypassable with JSON
    # Unicode escapes.
    raw = json.loads(json_bytes.decode("utf-8"))
    if isinstance(raw, dict) and raw.get("contract_family") == "planner-v2":
        raw = _planner_strict_json_loads(json_bytes)
    contract, errors, contract_warnings = validate_contract(
        md_text, raw, plan_key, repo_protected_paths(repo))
    if warnings_out is not None:
        warnings_out.extend(contract_warnings)
    if isinstance(raw, dict) and raw.get("contract_family") == "planner-v2":
        errors.extend(verify_planner_publication(repo, plan_key, md_bytes, json_bytes))
        if errors:
            contract = None
    return contract, errors, raw


def validate_plan(repo: Repo, plan_key: str) -> Tuple[Optional[Dict[str, Any]], List[str], List[str]]:
    if not PLAN_KEY_RE.match(plan_key):
        return None, ["计划标识不合法：%s（格式 task-id.vN，例如 normalize-query.v1）" % plan_key], []
    md_path, json_path = repo.plan_paths(plan_key)
    errors: List[str] = []
    for path in (md_path, json_path):
        if not path.exists():
            errors.append("缺少文件：%s" % display_path(path, repo.root))
        elif path.is_symlink():
            errors.append("合同不能是符号链接：%s" % display_path(path, repo.root))
    if errors:
        return None, errors, []
    # Keep the historical v1 decode boundary: invalid Markdown UTF-8 is an
    # uncaught legacy input error (the locked CLI fixture relies on that
    # behavior).  Read both members first, then decode/parse that exact pair.
    try:
        md_bytes = md_path.read_bytes()
        json_bytes = json_path.read_bytes()
    except OSError as exc:
        return None, ["合同文件无法按固定字节读取：%s" % exc], []
    md_text = md_bytes.decode("utf-8")
    warnings: List[str] = []
    try:
        contract, errors, raw = _load_fixed_contract_pair(repo, plan_key, md_bytes, json_bytes, md_text, warnings)
    except ModuleNotFoundError as exc:
        return None, ["planner-v2 严格 JSON 解码器不可用：%s" % exc], []
    except (ValueError, UnicodeDecodeError) as exc:
        return None, ["JSON 合同解析失败：%s" % exc], []
    warnings.extend(invisible_char_warnings(md_text, "Markdown"))
    warnings.extend(invisible_char_warnings(json_bytes.decode("utf-8", "replace"), "JSON"))
    base = raw.get("base_sha") if isinstance(raw, dict) else None
    if isinstance(base, str) and SHA_RE.match(base):
        if resolve_commit(repo.root, base) != base:
            errors.append("base_sha 在本仓库中不存在或不是提交：%s" % base)
            contract = None
        else:
            if git(["cat-file", "-e", "%s:AGENTS.md" % base], repo.root, check=False).returncode != 0:
                warnings.append("基线提交中没有 AGENTS.md：worktree 基于基线创建，执行器将看不到执行规则")
            head = git_text(["rev-parse", "HEAD"], repo.root)
            if head != base:
                warnings.append(base_behind_head_message(repo, base, head))
            warnings.extend(missing_fact_path_warnings(repo, md_text, raw, base))
    warnings.extend(role_binding_warnings(repo, raw))
    if git(["check-ignore", "-q", ".agent/runs/probe"], repo.root, check=False).returncode != 0:
        warnings.append(".agent/runs/ 尚未被 .gitignore 忽略；prepare 会拒绝运行")
    return contract, errors, warnings


def role_binding_warnings(repo: Repo, raw: Any) -> List[str]:
    """validate 的 WARN（D4）：按角色写的合同，这个版本还没有记录、当前绑定又用不了时提醒（prepare 会拒绝）。
    只读配置与记录，不运行 CLI；合同本身的错误交给校验报告。"""
    executor = raw.get("executor") if isinstance(raw, dict) else None
    if executor_class(executor) != "role" or executor.get("role") not in EXECUTOR_ROLES:
        return []
    task_id, version = raw.get("task_id"), raw.get("plan_version")
    if not (isinstance(task_id, str) and TASK_ID_RE.match(task_id)) or isinstance(version, bool) \
            or not isinstance(version, int):
        return []
    try:
        if load_binding_record(repo, task_id, version) is not None:
            return []
    except BindingRecordError as exc:
        return [str(exc)]
    roles = _kit_roles_module()
    if roles is None:
        return ["合同按角色写 executor，但 scripts/kit_roles.py 不在本工具旁边：prepare 会拒绝"]
    try:
        config = repo.config()
    except DispatchError as exc:
        return ["读不出配置（%s）：prepare 会拒绝" % exc]
    _value, error = roles.resolve_role_executor(config, executor["role"])
    if error is not None:
        return ["合同按角色写 executor（%s），这个版本还没有记录、当前绑定也用不了：%s" % (executor["role"], error["message"])]
    return []


def verify_planner_publication(repo: Repo, plan_key: str, md_bytes: bytes, json_bytes: bytes) -> List[str]:
    """Require an external publication receipt for planner-v2 contracts.

    The receipt is a small core-owned sidecar under ``.agent/publications``;
    it is deliberately separate from the reviewed contract bytes.  A missing
    or half-written receipt keeps the contract on the explicit legacy/manual
    compatibility path and therefore cannot masquerade as a published v2
    contract.
    """
    task_id, version = plan_key.rsplit(".v", 1)
    root = repo.root / ".agent" / "publications"
    receipt_path = root / ("%s.v%s.json" % (task_id, version))
    if not receipt_path.is_file() or receipt_path.is_symlink():
        return ["planner-v2 合同缺少登记回执：%s（旧人工 v1 需移除 contract_family 或走显式兼容登记）"
                % display_path(receipt_path, repo.root)]
    try:
        raw_receipt = receipt_path.read_bytes()
        try:
            receipt = _planner_strict_json_loads(raw_receipt)
        except ModuleNotFoundError as exc:
            return ["planner-v2 发布回执缺少严格 JSON 解码器：%s" % exc]
    except Exception as exc:
        return ["planner-v2 发布回执解析失败：%s" % exc]
    if not isinstance(receipt, dict):
        return ["planner-v2 发布回执必须是对象"]
    try:
        try:
            from scripts.codekit.planner import validate_publication_receipt
        except ModuleNotFoundError:
            from codekit.planner import validate_publication_receipt
        validate_publication_receipt(receipt)
    except Exception as exc:
        return ["planner-v2 发布回执严格校验失败：%s" % exc]
    required_receipt = {"record_type", "schema_version", "publication_id", "candidate_id",
                        "task_id", "plan_version", "members", "review_ref",
                        "idempotency_key", "generation", "state", "outbox_seq"}
    if set(receipt) != required_receipt:
        return ["planner-v2 发布回执字段不完整"]
    if receipt.get("record_type") != "publication-receipt" or receipt.get("schema_version") != 1:
        return ["planner-v2 发布回执类型或版本不受支持"]
    if receipt.get("state") != "PUBLISHED":
        return ["planner-v2 发布回执不是当前登记状态：%r" % receipt.get("state")]
    if receipt.get("task_id") != task_id or receipt.get("plan_version") != int(version):
        return ["planner-v2 发布回执的任务或版本不匹配"]
    for field in ("publication_id", "candidate_id", "idempotency_key"):
        if not isinstance(receipt.get(field), str) or re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", receipt[field]) is None:
            return ["planner-v2 发布回执 %s 标识无效" % field]
    if type(receipt.get("generation")) is not int or receipt["generation"] < 1 \
            or type(receipt.get("outbox_seq")) is not int or receipt["outbox_seq"] < 1:
        return ["planner-v2 发布回执缺少登记 generation/outbox 序号"]
    review = receipt.get("review_ref")
    if not isinstance(review, dict) or review.get("decision") != "APPROVED":
        return ["planner-v2 发布回执缺少当前 APPROVED 审核绑定"]
    if "approval_id" not in review and "approval_ref" not in review:
        return ["planner-v2 发布回执缺少 approval_id/approval_ref"]
    if review.get("candidate_id") not in (None, receipt.get("candidate_id")):
        return ["planner-v2 发布回执 candidate_id 与审核绑定不一致"]
    approval_ref = review.get("approval_ref")
    if approval_ref is not None:
        if not isinstance(approval_ref, dict) or set(approval_ref) != {"scope", "generation", "sha256"}:
            return ["planner-v2 发布回执 approval_ref 不完整"]
        if type(approval_ref.get("generation")) is not int or approval_ref["generation"] < 1 \
                or not isinstance(approval_ref.get("scope"), str) \
                or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", approval_ref["scope"]) \
                or not re.fullmatch(r"[0-9a-f]{64}", str(approval_ref.get("sha256"))):
            return ["planner-v2 发布回执 approval_ref currentness proof 无效"]
    members = receipt.get("members")
    if not isinstance(members, dict):
        return ["planner-v2 发布回执缺少双格式成员摘要"]
    expected = {"markdown_sha256": hashlib.sha256(md_bytes).hexdigest(),
                "json_sha256": hashlib.sha256(json_bytes).hexdigest()}
    for key, digest in expected.items():
        if members.get(key) != digest:
            return ["planner-v2 发布回执的 %s 与固定合同字节不一致" % key]
    # The sidecar is a projection.  A persistent outbox record is the
    # registration proof; a hand-written sidecar without it must not enter any
    # execution consumer.  PublicationStore writes the canonical receipt as
    # one JSONL record before projecting the two contract members.
    outbox_path = root / "outbox.jsonl"
    if not outbox_path.is_file() or outbox_path.is_symlink():
        return ["planner-v2 发布回执缺少持久 outbox 登记"]
    try:
        ledger_matches = []
        for line in outbox_path.read_bytes().splitlines():
            if not line:
                continue
            item = _planner_strict_json_loads(line)
            if isinstance(item, dict) and item.get("publication_id") == receipt.get("publication_id"):
                ledger_matches.append(item)
    except Exception as exc:
        return ["planner-v2 持久 outbox 无法解析：%s" % exc]
    if len(ledger_matches) != 1 or ledger_matches[0] != receipt:
        return ["planner-v2 回执与持久 outbox 登记不一致"]
    return []


def planner_attempt_publication_errors(repo: Repo, run_dir: Path, contract: Dict[str, Any]) -> List[str]:
    """Apply the planner-v2 registration gate to every attempt consumer."""
    if not isinstance(contract, dict) or contract.get("contract_family") != "planner-v2":
        return []
    try:
        md = (run_dir / "plan.md").read_bytes()
        machine = (run_dir / "contract.json").read_bytes()
    except OSError as exc:
        return ["planner-v2 固定合同字节读取失败：%s" % exc]
    task_id = run_dir.name.split(".v", 1)[0]
    key = task_id + ".v" + str(contract.get("plan_version"))
    return verify_planner_publication(repo, key, md, machine)


NOTE_PREFIX = "NOTE："

#: Repository facts 里用反引号写的仓库相对文件：至少一个 `/`，以扩展名结尾，不含通配符。可以从点目录开始
#: （例如 `.agent/reviews/x.md`）：2.4.0 之前这类路径不在核对范围内，上一轮合同与复审不在基线里时没有提示。
FACT_PATH_RE = re.compile(r"`(\.?[A-Za-z0-9_][A-Za-z0-9_./-]*/[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8})`")


def missing_fact_path_warnings(repo: "Repo", md_text: str, raw: Any, base: str) -> List[str]:
    """Repository facts 点名「基线已含」的文件若在基线里不存在，提示规划端。

    并行派遣时最容易把同批另一份合同要产出的文件当成基线已含（2026-09-24 实机：netperf-diff 的合同
    引用了同批 netperf-report 才会产出的 report.ts，执行器只能 BLOCKED，一轮 attempt 白跑）。
    allowed_new_files 里的路径是本任务要新建的，不算；含通配符的模式不查。

    `.agent/` 下的文件（上一轮合同、复审记录、设计说明）单独提示：它们不会由别的合同产出，规划端提交它们的
    提交又常在基线之后，执行器的 worktree 里没有，也不得去主仓库读（KitExperiment 实机，2.4.0）。
    """
    section = _md_section(md_text, "Repository facts") or ""
    scope = raw.get("scope") if isinstance(raw, dict) else None
    new_files = set(scope.get("allowed_new_files") or []) if isinstance(scope, dict) else set()
    candidates: List[str] = []
    for match in FACT_PATH_RE.finditer(section):
        path = match.group(1)
        if path in candidates or path in new_files or any(ch in path for ch in "*?{}"):
            continue
        candidates.append(path)
    # 合同常把路径写成相对项目子目录（检查的 cwd，例如 `UITest/`）的形式：除仓库根外，也按每个 cwd 找一遍。
    roots: List[str] = ["."]
    if isinstance(raw, dict):
        for item in list(raw.get("checks") or []) + list(raw.get("setup") or []):
            cwd = item.get("cwd") if isinstance(item, dict) else None
            if isinstance(cwd, str) and cwd.strip("/") not in ("", ".") and cwd.strip("/") not in roots:
                roots.append(cwd.strip("/"))

    def exists_in_base(path: str) -> bool:
        for root in roots:
            full = path if root == "." else "%s/%s" % (root, path)
            if git(["cat-file", "-e", "%s:%s" % (base, full)], repo.root, check=False).returncode == 0:
                return True
        return False

    missing = [p for p in candidates if not exists_in_base(p)]
    planner_files = [p for p in missing if p.startswith(".agent/")]
    others = [p for p in missing if p not in planner_files]
    warnings: List[str] = []
    if others:
        warnings.append("Repository facts 提到的文件在基线 %s 中不存在：%s——若它由同批的另一份合同产出，"
                        "等那份集成后再以新 HEAD 为基线" % (base[:12], "、".join(others[:8])))
    if planner_files:
        warnings.append("Repository facts 提到的规划文件在基线 %s 中不存在：%s——执行器的 worktree 按基线创建，"
                        "读不到它们，也不得去主仓库读：改用包含它们的提交作为基线，或把需要的内容写进合同"
                        % (base[:12], "、".join(planner_files[:8])))
    return warnings


def base_behind_head_message(repo: "Repo", base: str, head: str) -> str:
    """base_sha 落后于 HEAD 时的提示。

    按「先提交合同再派遣」的流程，HEAD 总会比基线多出合同、复审记录这类规划路径的提交；这种差异
    不影响执行器看到的代码，降为 NOTE。差异碰到其他路径时仍是 WARN：那意味着执行器拿到的是旧代码。
    """
    proc = git(["diff", "--name-only", base, head, "--"], repo.root, check=False)
    if proc.returncode == 0:
        changed = [line.strip() for line in proc.stdout.decode("utf-8", "replace").splitlines() if line.strip()]
        compiled = compile_patterns(planner_paths(repo.config()), ignore_case=IS_WINDOWS)
        if changed and all(matches(compiled, path) for path in changed):
            return ("%sbase_sha 不是当前 HEAD（%s），但差异只在规划路径（%s）：按「先提交合同再派遣」的流程属正常"
                    % (NOTE_PREFIX, head[:12], "、".join(changed[:5]) + ("…" if len(changed) > 5 else "")))
    return "base_sha 不是当前 HEAD（%s）；确认这是有意选择的输入版本" % head[:12]


# ---------------------------------------------------------------------------
# Pi 命令、预检与上下文证据
# ---------------------------------------------------------------------------

BATCH_UNSAFE_CHARS = set('&|<>^%!"\r\n')


def resolve_pi_command(repo: Optional["Repo"] = None, runtime: Optional[str] = None,
                       config: Optional[Dict[str, Any]] = None) -> List[str]:
    """定位 pi。顺序（3.0 第二轮 D3）：PI_DISPATCH_PI_CMD；给了 runtime 时（按角色写的合同），本机文件
    .agent/dispatch.local.json 里它的 command（kit_roles 读取并核对，不可用时打 ERROR、不使用）；PATH 上的 pi，
    Windows 上优先绕过 npm 的 .cmd 包装，直接用 node 运行入口脚本。写死合同与旧合同不传 runtime，不读本机文件。"""
    override = os.environ.get("PI_DISPATCH_PI_CMD")
    if override:
        try:
            value = json.loads(override)
        except ValueError:
            value = [override]
        if not (isinstance(value, list) and value and all(isinstance(x, str) and x for x in value)):
            raise DispatchError("PI_DISPATCH_PI_CMD 必须是 JSON 字符串数组或单个可执行文件路径", EXIT_USAGE)
        return value
    if repo is not None and runtime is not None:
        roles = _kit_roles_module()
        if roles is not None:
            command, lines = roles.local_command(repo, config if config is not None else repo.config(), runtime)
            for line in lines:
                print(line, file=sys.stderr)
            if command is not None:
                return command
    exe = shutil.which("pi")
    if not exe:
        raise DispatchError("PATH 中找不到 pi；请安装 @earendil-works/pi-coding-agent 或设置 PI_DISPATCH_PI_CMD")
    if IS_WINDOWS and exe.lower().endswith((".cmd", ".bat")):
        try:
            shim = Path(exe).read_text(encoding="utf-8", errors="replace")
        except OSError:
            shim = ""
        match = re.search(r'"%dp0%\\([^"]+?\.(?:c|m)?js)"', shim, re.I)
        if match:
            script = Path(exe).parent / match.group(1)
            local_node = Path(exe).parent / "node.exe"
            node = str(local_node) if local_node.is_file() else shutil.which("node")
            if script.is_file() and node:
                return [node, str(script)]
    return [exe]


def ensure_argv_safe(cmd: Sequence[str]) -> None:
    """Windows 批处理包装会经 cmd.exe 解析参数；含特殊字符时拒绝执行。

    Windows 会去掉文件名末尾的点与空格：`t.bat.`、`t.bat `、`t.bat. .` 照样经 cmd.exe 执行，比较扩展名之前先去掉
    （第 71 轮，themistally-15 实测绕过；Rust 的 CVE-2024-43402 就是 CVE-2024-24576 修得不完整的这一处）。"""
    if IS_WINDOWS and cmd and cmd[0].rstrip(" .").lower().endswith((".cmd", ".bat")):
        for arg in cmd[1:]:
            if any(ch in BATCH_UNSAFE_CHARS for ch in arg):
                raise DispatchError("参数 %r 含批处理特殊字符，不能安全传给 %s；"
                                    "请改用 PI_DISPATCH_PI_CMD 指向 node 与入口脚本" % (arg, cmd[0]), EXIT_USAGE)


def pi_agent_dir() -> Path:
    configured = os.environ.get("PI_CODING_AGENT_DIR")
    return Path(os.path.expanduser(configured)) if configured else Path.home() / ".pi" / "agent"


CONTEXT_FILE_NAMES = ("AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD")
PROJECT_TRUST_RESOURCES = (".pi/settings.json", ".pi/extensions", ".pi/skills", ".pi/prompts", ".pi/themes",
                           ".pi/SYSTEM.md", ".pi/APPEND_SYSTEM.md", ".agents/skills")


def _context_file_in(directory: Path) -> Optional[Path]:
    for name in CONTEXT_FILE_NAMES:  # 与 Pi 相同：每个目录只取第一个存在的文件
        candidate = directory / name
        if candidate.is_file():
            return candidate
    return None


def context_evidence(work_dir: Path, context_mode: str) -> Dict[str, Any]:
    """复现 Pi 的上下文文件发现规则，记录执行器将读取的规则文件（路径与哈希）。"""
    agent_dir = pi_agent_dir()
    files: List[Dict[str, Any]] = []
    warnings: List[str] = []
    if context_mode == "project":
        global_file = _context_file_in(agent_dir)
        if global_file:
            files.append({"scope": "global", "path": str(global_file)})
        chain: List[Tuple[Path, Path]] = []
        current = work_dir.resolve()
        while True:
            found = _context_file_in(current)
            if found:
                chain.append((current, found))
            if current.parent == current:
                break
            current = current.parent
        for directory, found in reversed(chain):
            inside = is_within(directory, work_dir)
            files.append({"scope": "worktree" if inside else "ancestor", "path": str(found)})
            if not inside:
                warnings.append("工作副本之外的上下文文件也会被执行器读取：%s" % found)
    for item in files:
        path = Path(item["path"])
        item["sha256"] = sha256_file(path)
        item["bytes"] = path.stat().st_size
    system_files = []
    for name in ("SYSTEM.md", "APPEND_SYSTEM.md"):
        path = agent_dir / name
        if path.is_file():
            system_files.append({"path": str(path), "sha256": sha256_file(path)})
            warnings.append("全局 %s 会改变执行器系统提示词：%s" % (name, path))
    ignored_resources = [name for name in PROJECT_TRUST_RESOURCES if (work_dir / name).exists()]
    settings_keys: List[str] = []
    settings_path = agent_dir / "settings.json"
    if settings_path.is_file():
        data = read_json_or(settings_path, {})
        settings_keys = sorted(data.keys()) if isinstance(data, dict) else []
    return {"context_mode": context_mode, "agent_dir": str(agent_dir), "context_files": files,
            "global_system_files": system_files, "global_settings_keys": settings_keys,
            "project_resources_ignored_by_no_approve": ignored_resources, "warnings": warnings}


def parse_help(help_text: str) -> Dict[str, Any]:
    text = strip_ansi(help_text)
    flags = sorted(set(re.findall(r"(?<![\w-])(--[a-z][a-z0-9-]*)", text)))
    thinking = list(FALLBACK_THINKING_LEVELS)
    match = re.search(r"--thinking\s+<level>\s+[^:\n]*:\s*([a-z, ]+)", text)
    if match:
        thinking = [x.strip() for x in match.group(1).split(",") if x.strip()]
    tools: List[str] = []
    section = re.search(r"Built-in Tool Names:\s*\n(.*?)(?:\n\s*\n|\Z)", text, re.S)
    if section:
        tools = re.findall(r"^\s+([a-z_]+)\s+-", section.group(1), re.M)
    return {"flags": flags, "thinking_levels": thinking, "builtin_tools": tools}


def list_models_rows(output: str) -> List[Tuple[str, str]]:
    """`pi --list-models` 表格中的 (provider, model)。只解析表头之后的行：没有可用或匹配的模型时，
    Pi 输出的是一句说明（No models available. …、No models matching "…"），不是表格。"""
    return [(provider, model) for provider, model, _secret in list_models_lines(output)]


def list_models_lines(output: str) -> List[Tuple[str, str, bool]]:
    """与 list_models_rows 相同的解析，多一项：这一整行按 redact_secrets 有没有疑似凭据。整行判断，跨列的写法
    （例如 `Bearer xxxx` 被拆成两列）也算；显示的一方据此遮掉整行，比较仍用原值（3.0 第二轮，闸二第 4 片第 2 轮 B2）。"""
    rows: List[Tuple[str, str, bool]] = []
    in_table = False
    for line in strip_ansi(output).splitlines():
        parts = line.split()
        if not in_table:
            in_table = parts[:2] == ["provider", "model"]
            continue
        if len(parts) >= 2:
            rows.append((parts[0], parts[1], redact_secrets(line) != line))
    return rows


def list_models_empty_reason(output: str) -> Optional[str]:
    """Pi 没有输出表格时的原因：no_models（没有任何可用模型）或 no_match（有模型，但没有匹配的）。"""
    text = strip_ansi(output)
    if re.search(r"^No models available\b", text, re.M):
        return "no_models"
    if re.search(r"^No models matching\b", text, re.M):
        return "no_match"
    return None


#: 疑似凭据的键名：api key、token、secret、password、credential。
_SECRET_KEY = (r"[\w.-]*(?:api[ _-]?key|apikey|access[ _-]?key|secret[ _-]?key|private[ _-]?key|auth[ _-]?token"
               r"|token|secret|password|passwd|credential|authorization)[\w.-]*")
_SECRET_KEY_RE = re.compile(r"^%s$" % _SECRET_KEY, re.I)
#: Bearer 令牌与常见的令牌前缀（sk-、ghp_ 等）。
_SECRET_TOKEN_RE = re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]{8,}"
                              r"|\b(?:sk|pk|rk|ghp|gho|ghu|ghs|github_pat|xox[abpr])[-_][A-Za-z0-9_-]{8,}", re.I)
#: PEM 私钥：整块遮蔽，没有结束行时遮到输出结尾。
_SECRET_PEM_RE = re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|\Z)")
#: 疑似凭据的键（key=value、"key": value，键名可以带任意层转义的引号）：后面的值一直遮到行尾，并连同后面
#: 缩进的续行一起遮蔽。值在本行确定不了结束时（见 _value_ends_on_line），遮蔽这条输出的其余部分。
#: 键名只从词首试起（前一个字符不在 [\w.-] 里）：能从词中间开始的匹配，从词首开始一定也能，所以结果不变；
#: 一长串 [\w.-]（十六进制、base64url）却不再在每个位置都回溯一遍，耗时从平方级降到线性（3.0 桌面端 D1-A 自查：
#: 安全读取要整份脱敏证据）。仍是平方级的：一长串里反复出现关键字、后面又没有 = 或 :（例如 tokentoken…）。
_SECRET_KV_RE = re.compile(
    r"""((?:\\*["'])?(?<![\w.-])%s(?:\\*["'])?[ \t]*[:=][ \t]*)([^\n]*)(?:\n[ \t]+[^\n]*)*""" % _SECRET_KEY, re.I)


def _value_ends_on_line(value: str) -> bool:
    """敏感值是否在本行完整结束。空值、以 { [ ( 开头、以逗号、反斜杠、{ [ ( 或冒号结尾、YAML 块标量的起始标记
    （| |- > >- |2- |-2 等，后面可以跟 # 注释），或以引号开头却没在本行闭合，都说明值还在后面几行（多行对象、
    每行带前缀的日志、折行的头、PEM 正文、YAML 块），此时要遮蔽输出的其余部分。"""
    value = value.strip()
    if not value or value[0] in "{[(" or value[-1] in ",\\{[(:" \
            or re.fullmatch(r"[|>](?:[+-]?\d?|\d[+-])(?:\s+#.*)?", value):
        return False
    quoted = re.match(r"""\\*(["'])""", value)
    return not quoted or bool(re.search(r"(?<!\\)" + quoted.group(1), value[quoted.end():]))


def _redact_json(value: Any, sensitive: bool = False) -> Any:
    """JSON 结构按键名脱敏：疑似凭据的键下面的字符串（含嵌套的）换成 <redacted>，数字、布尔与 null 保留，
    所以 tokenCount、hasApiKey 这类元信息不受影响；其余字符串继续 redact_secrets（可能是嵌套的 JSON）。"""
    if isinstance(value, dict):
        out: Dict[Any, Any] = {}
        for key, item in value.items():
            name = key
            if isinstance(key, str) and _token_shaped(key):  # 键名本身像令牌：键也遮掉，与 secret_like_paths 一致（闸二总复核 B1）
                name, number = "<redacted>", 2
                while name in out:
                    name, number = "<redacted-%d>" % number, number + 1
            out[name] = _redact_json(item, sensitive or (isinstance(key, str) and bool(_SECRET_KEY_RE.match(key))))
        return out
    if isinstance(value, list):
        return [_redact_json(item, sensitive) for item in value]
    if isinstance(value, str):
        return "<redacted>" if sensitive and value else redact_secrets(value)
    return value


#: 孤立的代理码点：原文里转义的 `\ud800` 解码后是这样的字符，按 UTF-8 写不出去，重新写出时要恢复成转义。
_SURROGATE_RE = re.compile("[%s-%s]" % (chr(0xD800), chr(0xDFFF)))


def _json_spans(text: str) -> List[Tuple[int, int, str]]:
    """文本里嵌着的 JSON 对象或数组（例如 `error: { … }`，可以跨行）：[(起点, 终点, 按结构脱敏后的 JSON)]。

    候选起点一次定位，并且只在像 JSON 开头的位置尝试解析（`{` 后面是引号或 `}`，`[` 后面是值或 `]`；数字开头时
    要紧接逗号或 `]`，所以 `[2026-09-23 12:34:56]` 这样的时间戳不算）：解析失败时，标准库会从文本开头数行号，
    `[INFO]` 这样的日志逐个尝试会变成平方级耗时。解析或按结构脱敏失败（包括嵌套太深）的就跳过，交给文本规则。"""
    decoder = json.JSONDecoder()
    spans: List[Tuple[int, int, str]] = []
    covered = 0
    number = r"-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\s*[,\]]"
    for candidate in re.finditer(r"""\{(?=\s*["}])|\[(?=\s*(?:[\[{"\]]|%s|true\b|false\b|null\b))""" % number, text):
        j = candidate.start()
        if j < covered:
            continue
        try:
            value, end = decoder.raw_decode(text, j)
            if not isinstance(value, (dict, list)):
                continue
            # 一律按脱敏后的结构重新写出，不照抄原文：重复的键解码后只剩最后一个值，原文里前面的值可能就是凭据
            rendered = _SURROGATE_RE.sub(lambda m: chr(92) + "u%04x" % ord(m.group(0)),
                                         json.dumps(_redact_json(value), ensure_ascii=False))
        except (ValueError, RecursionError):
            continue
        spans.append((j, end, rendered))
        covered = end
    return spans


def redact_secrets(text: str) -> str:
    """把疑似凭据替换成 <redacted>。用于写进 doctor、预检与 smoke 结果的外部命令输出。

    先去掉 ANSI 样式；文本里嵌着的 JSON 对象或数组按结构处理（见 _redact_json）；其余按文本处理：PEM 私钥整块，
    Bearer 与常见令牌前缀（含 release-check 的 api key 形状），疑似凭据的键（含 Authorization、API key）后面的值一直遮到行尾，连同缩进的续行；值在本行
    确定不了结束时，遮蔽这条输出的其余部分。原始记录不改动：派遣的事件流与 stderr
    在本机被 Git 忽略的 .agent/runs/ 中；smoke 的原始日志在系统临时目录的 pi-smoke-* 中，成功且没有 --keep 时删除。
    """
    # 占位符用 NUL 包住编号：原文中的 NUL 先去掉，免得与占位符混淆。
    text = strip_ansi(text).replace(chr(0), "")
    # 嵌着的 JSON 先按结构脱敏并换成占位符，逐行规则只作用于其余文本，免得把 tokenCount 这类元信息也遮掉；
    # JSON 正好是某个疑似凭据的值时（例如 `password: {…}`），占位符随值一起被遮掉。
    saved: List[str] = []
    pieces, last = [], 0
    for start, end, rendered in _json_spans(text):
        pieces.append(text[last:start] + chr(0) + str(len(saved)) + chr(0))
        saved.append(rendered)
        last = end
    text = "".join(pieces) + text[last:]
    text = _SECRET_PEM_RE.sub("<redacted>", text)
    text = _SECRET_TOKEN_RE.sub("<redacted>", text)
    text = RELEASE_PATTERNS["api key"].sub("<redacted>", text)  # 与 secret_like_paths 的形状判定一致（3.0 第二轮 D9）
    out, last = [], 0
    for match in _SECRET_KV_RE.finditer(text):
        out.append(text[last:match.start()] + match.group(1) + "<redacted>")
        last = match.end()
        if not _value_ends_on_line(match.group(2)):
            last = len(text)  # 值在本行确定不了结束：遮蔽这条输出的其余部分
            break
    text = "".join(out) + text[last:]
    return re.sub(chr(0) + r"(\d+)" + chr(0), lambda m: saved[int(m.group(1))], text)


def redact_json(value: Any, allow: Optional[Dict[Tuple[str, ...], Callable[[Any], bool]]] = None) -> Any:
    """按键名处理的结构脱敏（`_redact_json` 的公开封装，3.0 桌面端 D4、D7）。

    allow 是路由登记的白名单：JSON 路径 → 校验函数。路径上的值通过校验就原样保留，即使它在疑似凭据的键下面
    （例如 `credential_env` 里的变量名）；不通过就换成 <redacted>。路径的每一段是键名、"*"（任意键或下标）或
    "[键=值]"（数组里这个字段等于这个值的那一项）。不在白名单里的部分与 `_redact_json` 完全相同。
    """
    if not allow:
        return _redact_json(value)
    return _redact_json_allowing(value, False, [(tuple(path), 0, check) for path, check in allow.items()])


def _allow_step(segment: str, step: Any, element: Any) -> bool:
    if segment == "*":
        return True
    if segment.startswith("[") and segment.endswith("]") and "=" in segment:
        key, want = segment[1:-1].split("=", 1)
        return isinstance(step, int) and isinstance(element, dict) and element.get(key) == want
    return isinstance(step, str) and step == segment


def _redact_json_allowing(value: Any, sensitive: bool, active: List[Tuple[Tuple[str, ...], int, Any]]) -> Any:
    checks = [check for path, depth, check in active if depth == len(path)]
    if checks:  # 到了白名单登记的位置：通过全部校验才原样保留
        return value if all(check(value) for check in checks) else "<redacted>"
    pending = [(path, depth, check) for path, depth, check in active if depth < len(path)]
    if isinstance(value, dict):
        out: Dict[Any, Any] = {}
        for key, item in value.items():
            name = key
            if isinstance(key, str) and _token_shaped(key):  # 与 _redact_json 相同：键名像令牌就连键一起遮掉
                name, number = "<redacted>", 2
                while name in out:
                    name, number = "<redacted-%d>" % number, number + 1
            follow = [(path, depth + 1, check) for path, depth, check in pending
                      if _allow_step(path[depth], key, item)]
            out[name] = _redact_json_allowing(
                item, sensitive or (isinstance(key, str) and bool(_SECRET_KEY_RE.match(key))), follow)
        return out
    if isinstance(value, list):
        return [_redact_json_allowing(item, sensitive, [(path, depth + 1, check) for path, depth, check in pending
                                                        if _allow_step(path[depth], index, item)])
                for index, item in enumerate(value)]
    if isinstance(value, str):
        return "<redacted>" if sensitive and value else redact_secrets(value)
    return value


def allow_env_name(value: Any) -> bool:
    """白名单的校验：环境变量名，并且不是令牌形状。"""
    return isinstance(value, str) and bool(ENV_NAME_RE.match(value)) and not _token_shaped(value)


def allow_id(value: Any) -> bool:
    """白名单的校验：profile、runtime 一类的 ID（与任务 ID 同一规则），并且不是令牌形状。"""
    return isinstance(value, str) and bool(TASK_ID_RE.match(value)) and not _token_shaped(value)


def allow_enum(*choices: Any) -> Callable[[Any], bool]:
    """白名单的校验：固定的取值集合（可以含 None）。"""
    return lambda value: any(value == choice and type(value) is type(choice) for choice in choices)


def redact_obj(value: Any) -> Any:
    """对 JSON 结构中的每个字符串做 redact_secrets：doctor、预检与 smoke 的结果写出之前统一经过这里。

    它不看键名：`{"api_key": "…"}` 的值会原样留下。不可信内容（证据）用 `redact_json`（3.0 桌面端 r4-B1）。"""
    if isinstance(value, str):
        return redact_secrets(value)
    if isinstance(value, list):
        return [redact_obj(item) for item in value]
    if isinstance(value, dict):
        return {key: redact_obj(item) for key, item in value.items()}
    return value


#: 存放环境变量名、不放凭据值的字段路径（3.0 第二轮 D7）："*" 匹配任意一级。只认 schema 规定的这几处，
#: 不按 `_env` 一类的后缀推断：说明键 `_secret_env` 也能以 `_env` 结尾（闸一第 2 轮 S4）。
SECRET_NAME_FIELDS = (("decisions", "api_key_env"), ("profiles", "*", "credential_env"), ("env_remove",),
                      ("env_keep",))


def _secret_name_field(path: Tuple[str, ...], value: Any) -> bool:
    """path 是 SECRET_NAME_FIELDS 之一，且值确实是环境变量名或其列表。"""
    if not any(len(rule) == len(path) and all(r in ("*", p) for r, p in zip(rule, path)) for rule in SECRET_NAME_FIELDS):
        return False
    names = value if isinstance(value, list) else [value]
    return all(isinstance(name, str) and ENV_NAME_RE.match(name) for name in names)


#: 键名带着凭据类的词、其实是数字参数的字段：值是数字（int 或 float，不含布尔）时免掉键名这一条（第 125 轮）。
#: 只放这一个位置，不按“数字一律不算凭据”放开：数字形式的 PIN、账号口令也可能是机密。
NUMBER_FIELDS = (("pricing", "*", "per_tokens"),)


def _number_field(path: Tuple[str, ...], value: Any) -> bool:
    """path 是 NUMBER_FIELDS 之一，且值是数字。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return any(len(rule) == len(path) and all(r in ("*", p) for r, p in zip(rule, path)) for rule in NUMBER_FIELDS)


def secret_like_paths(value: Any, path: Tuple[str, ...] = ()) -> List[str]:
    """JSON 结构里疑似凭据的位置（键路径用点连接）；配置快照与角色绑定的校验共用（3.0 第二轮 D1、D7）。

    键名像凭据（_SECRET_KEY_RE）且值不为空，或者字符串值有凭据、令牌的形状（release-check 的 api key 规则与
    _SECRET_TOKEN_RE），都算。SECRET_NAME_FIELDS 与 NUMBER_FIELDS 列出的位置只免掉键名这一条，值的形状照样检查。
    键名本身有令牌的形状时也算，位置里这一级写成 SECRET_KEY_SHOWN、不再往下找：报出来的位置不含它（闸二第 2 片第 3 轮）。
    """
    found: List[str] = []
    if isinstance(value, dict):
        for key, item in value.items():
            if _token_shaped(str(key)):
                found.append(".".join(path + (SECRET_KEY_SHOWN,)))
                continue
            sub = path + (str(key),)
            if (_SECRET_KEY_RE.match(str(key)) and item not in (None, "", [], {})
                    and not _secret_name_field(sub, item) and not _number_field(sub, item)):
                found.append(".".join(sub))
                continue
            found.extend(secret_like_paths(item, sub))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            found.extend(secret_like_paths(item, path + (str(index),)))
    elif isinstance(value, str) and _token_shaped(value):
        found.append(".".join(path) or "（顶层）")
    return found


#: secret_like_paths 报出的位置里，代替有令牌形状的键名的那一级。
SECRET_KEY_SHOWN = "（疑似凭据的键名）"


def _token_shaped(text: str) -> bool:
    """有凭据、令牌的形状：release-check 的 api key 规则或 _SECRET_TOKEN_RE。"""
    return bool(RELEASE_PATTERNS["api key"].search(text) or _SECRET_TOKEN_RE.search(text))


def redact_tokens(text: str) -> str:
    """只把 _token_shaped 认得的令牌形状换成 <redacted>，其余文字原样：调度器与配置中心打印错误时用（3.0 第二轮 D9）。

    内核在 prepare、run 等处校验配置时，报错会带出手改进配置的取值；redact_secrets 还会按结构重排嵌着的 JSON、
    遮键值对，不适合用在报错的文字上。
    """
    return RELEASE_PATTERNS["api key"].sub("<redacted>", _SECRET_TOKEN_RE.sub("<redacted>", text))


#: 配置的某个键之下有疑似凭据时报的那一句（3.0 第二轮 D9）：只列位置，不带取值。
SECRET_CONFIG_MESSAGE = "%s 里有疑似凭据（%s）：配置里只写环境变量名，凭据的值用 config secret set 存"


def secret_config_error(config: Any, key: str) -> Optional[str]:
    """config[key] 之下有疑似凭据时返回 SECRET_CONFIG_MESSAGE 那一句，没有（或没有这个键）时 None。

    配置中心拿某个键的取值去校验、摘要、列表之前都先过这一关（D9；闸二第 2 片第 3 轮 B1）：validate_config、
    config show、plugins 的各个命令、secret set --verify 与 kit_roles.check_key 共用它，不各自判断。
    """
    if not isinstance(config, dict) or key not in config:
        return None
    suspicious = secret_like_paths({key: config[key]})
    shown = SECRET_KEY_SHOWN if _token_shaped(str(key)) else key  # 下划线说明键的名字可以是任意文字（闸二总复核第 2 轮 B1）
    return SECRET_CONFIG_MESSAGE % (shown, "、".join(suspicious[:5])) if suspicious else None


def pi_preflight(pi_cmd: List[str], cwd: Path, executor: Dict[str, Any], out_dir: Path,
                 env: Dict[str, str]) -> Dict[str, Any]:
    """运行模型之前核对：参数支持、思考级别、工具名、版本、模型存在与凭据就绪。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    problems: List[str] = []
    notes: List[str] = []
    code, out, err = run_capture(pi_cmd + RESOURCE_FLAGS + ["--help"], cwd, env, timeout=90)
    (out_dir / "pi-help.txt").write_text(redact_secrets(strip_ansi(out + err)), encoding="utf-8")
    info = parse_help(out + err)
    if code != 0:
        problems.append("pi --help 退出码 %s：%s" % (code, redact_secrets((err or out).strip())[:300]))
    required = list(REQUIRED_PI_FLAGS)
    if executor.get("context_files") == "none":
        required.append("--no-context-files")
    missing = [flag for flag in required if flag not in info["flags"]]
    if missing:
        problems.append("本机 pi 不支持参数：%s" % ", ".join(missing))
    if executor["thinking"] not in info["thinking_levels"]:
        problems.append("思考级别 %s 不在本机 pi 支持列表 %s 中（Pi 对无效值只警告并忽略）"
                        % (executor["thinking"], info["thinking_levels"]))
    if info["builtin_tools"]:
        unknown = [t for t in executor["tools"] if t not in info["builtin_tools"]]
        if unknown:
            problems.append("本机 pi 没有这些内置工具：%s（Pi 会静默忽略未知工具名）" % ", ".join(unknown))
    code, version_out, err = run_capture(pi_cmd + ["--version"], cwd, env, timeout=60)
    version_text = redact_secrets((version_out or err).strip())
    (out_dir / "pi-version.txt").write_text(version_text + "\n", encoding="utf-8")
    version = parse_version(version_text)
    if code != 0 or not version:
        problems.append("无法读取 pi 版本：%s" % version_text[:200])
    elif version < MIN_PI_VERSION:
        notes.append("pi %s 低于 %s，缺少 agent_settled 事件；将退回用 agent_end 判断结束"
                     % (version_text, ".".join(map(str, MIN_PI_VERSION))))
    provider, model = executor["provider"], executor["model"]
    code, out, err = run_capture(pi_cmd + RESOURCE_FLAGS + ["--list-models", model], cwd, env, timeout=90)
    (out_dir / "list-models.txt").write_text(redact_secrets(strip_ansi(out + err)), encoding="utf-8")
    rows = list_models_rows(out)
    if code != 0:
        problems.append("pi --list-models 失败：%s" % redact_secrets((err or out).strip())[:300])
    elif (provider, model) not in rows:
        problems.append("模型 %s/%s 不在本机可用模型列表中（可能是拼写错误、缺少凭据或未在 models.json 定义；"
                        "Pi 对未知模型可能只警告并按自定义 ID 发送）" % (provider, model))
    help_text = (out_dir / "pi-help.txt").read_text(encoding="utf-8")
    if re.search(r"\bpi auth\b", help_text):
        code, out, err = run_capture(pi_cmd + ["auth", "check", "--provider", provider, "--model", model, "--json"],
                                     cwd, env, timeout=90)
        (out_dir / "auth-check.json").write_text(redact_secrets(out if out.strip() else err), encoding="utf-8")
        if code != 0:
            problems.append("pi auth check 未就绪（退出码 %s）：%s" % (code, redact_secrets((out or err).strip())[:300]))
    else:
        notes.append("本机 pi 没有 auth 子命令，跳过凭据检查")
    result = redact_obj({"checked_at": utc_now(), "pi_command": pi_cmd, "pi_version": version_text,
                         "help": info, "problems": problems, "notes": notes, "ok": not problems})
    write_json(out_dir / "preflight.json", result)
    return result


# ---------------------------------------------------------------------------
# 事件流摘要
# ---------------------------------------------------------------------------

USAGE_KEYS = ("input", "output", "cacheRead", "cacheWrite", "totalTokens")
QUIET_EVENTS = ("message_update", "tool_execution_update", "queue_update", "bash_execution_update",
                "entry_appended", "session_info_changed", "thinking_level_changed")
WORK_EVENTS = ("agent_start", "turn_start", "message_start", "tool_execution_start")


def _add_usage(totals: Dict[str, Any], usage: Any) -> None:
    if not isinstance(usage, dict):
        return
    for key in USAGE_KEYS:
        value = usage.get(key)
        if isinstance(value, (int, float)):
            totals[key] += value
    cost = usage.get("cost")
    total = cost.get("total") if isinstance(cost, dict) else None
    if isinstance(total, (int, float)) and total > 0:
        totals["cost_total"] += total
    elif (usage.get("totalTokens") or 0) > 0:
        totals["priced_missing"] += 1


def _message_text(message: Dict[str, Any]) -> str:
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(part.get("text", "") for part in content
                         if isinstance(part, dict) and part.get("type") == "text")
    return ""


def ambiguity_domain_words(plan_text: str) -> List[str]:
    """合同正文把哪些“歧义”类词当作领域用语（例如对齐任务的状态 ambiguous、“短句重复歧义”）。

    停止条件与禁止事项之外出现两次及以上的词算领域用语：执行器推理里的这些词多半在说领域概念，
    不代表执行器认为合同有歧义。停止条件中“合同前后矛盾时停止”一类的写法不计入。
    """
    sections = re.split(r"(?m)^(?=## )", plan_text)
    body = "\n".join(s for s in sections if not re.match(r"## +(?:Stop conditions|Forbidden|停止条件|禁止)", s, re.I))
    counts: Dict[str, int] = {}
    for match in AMBIGUITY_RE.finditer(body):
        key = match.group(0).lower()
        counts[key] = counts.get(key, 0) + 1
    return sorted(k for k, n in counts.items() if n >= 2)


def ambiguity_mentions(message: Dict[str, Any], line_no: int,
                       skip_words: Sequence[str] = ()) -> List[Dict[str, Any]]:
    """在一条 assistant 消息的正文与推理中查找“歧义 / 矛盾”一类说法，返回摘录。

    同一段落里相邻的几处只记一次；前面紧跟否定词的（如 no ambiguity、没有矛盾）不算；关键词后面直接跟着
    独立的否定答案的（inconsistencies: none found.、矛盾：无。、报告标题下一行的“未发现。”）不算；其余一律
    保留，包括只是在检查的句子：靠上下文判断“只是在检查”总能被构造的句子绕过，提示本身写明了可能只是在检查；
    附近没有提到合同、规范、步骤或要求的不算；skip_words 中的词（合同自己的领域用语）不算。
    """
    skip = {w.lower() for w in skip_words}
    found: List[Dict[str, Any]] = []
    content = message.get("content")
    blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
    if not isinstance(blocks, list):
        return found
    for block in blocks:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        body = block.get("text") if kind == "text" else block.get("thinking") if kind == "thinking" else None
        if not isinstance(body, str):
            continue
        covered = -1
        for match in AMBIGUITY_RE.finditer(body):
            if match.start() < covered or match.group(0).lower() in skip:
                continue
            negated = AMBIGUITY_NEGATION_RE.search(body[max(0, match.start() - 24):match.start()]) \
                and not AMBIGUITY_DOUBLE_NEGATION_RE.search(body[max(0, match.start() - 80):match.start()])
            if negated or AMBIGUITY_RESOLVED_RE.search(body[match.end():match.end() + 80]):
                continue
            if not AMBIGUITY_CONTEXT_RE.search(body[max(0, match.start() - 240):match.end() + 240]):
                continue
            start, end = max(0, match.start() - 100), min(len(body), match.end() + 140)
            covered = end
            found.append({"line": line_no, "kind": kind, "keyword": match.group(0),
                          "excerpt": " ".join(body[start:end].split())[:260]})
    return found


def summarize_events(events_path: Path, work_dir: Path, executor: Dict[str, Any],
                     stderr_path: Optional[Path] = None,
                     expects_settled: Optional[bool] = None,
                     allowed_outside: Sequence[Path] = (),
                     plan_text: str = "",
                     protected_roots: Sequence[Path] = ()) -> Tuple[Dict[str, Any], str]:
    """解析 JSONL 事件流。返回（摘要, 最终 assistant 文本）。进程退出码不代表任务成功。

    expects_settled：已知 pi 版本会输出 agent_settled（≥ 0.80.4）时为 True，此时只有 agent_end 不算完成。
    allowed_outside：worktree 之外、允许执行器访问的目录（本 attempt 的运行目录，其中有随消息附上的
    plan.md 与 instruction.md）；访问这些目录只记入 own_run_paths，不算工作副本外访问。
    plan_text：本 attempt 的 plan.md，用来排除合同本身的领域用语（见 ambiguity_domain_words）。
    protected_roots：执行器不得访问的目录（主仓库）。工具参数落在其中、或 shell 命令里出现其中的路径时，
    记录带 ``main_repo: true``，verdict 的 G2 据此判为不通过（2.3.0）。shell 命令里其他工作副本外的绝对路径
    （系统目录、家目录、其他仓库或 worktree）记为 ``main_repo: false``，只作提示（2.4.0，见 _outside_mentions）。
    """
    data = events_path.read_bytes() if events_path.exists() else b""
    own_path_forms = _path_forms([work_dir] + list(allowed_outside))
    protected_forms = _path_forms(list(protected_roots))
    protected = [Path(p).resolve() for p in protected_roots]
    lines = data.split(b"\n")
    counts: Dict[str, int] = {}
    parse_errors: List[int] = []
    header: Optional[Dict[str, Any]] = None
    assistant: List[Dict[str, Any]] = []
    totals: Dict[str, Any] = {k: 0 for k in USAGE_KEYS}
    totals.update({"cost_total": 0.0, "priced_missing": 0})
    tool_counts: Dict[str, int] = {}
    tool_errors = 0
    commands: List[str] = []
    suspicious: List[Dict[str, Any]] = []
    temp_paths: List[Dict[str, Any]] = []
    masked_exits: List[Dict[str, Any]] = []
    temp_leaks: List[Dict[str, Any]] = []
    interpretations: List[Dict[str, Any]] = []
    cache_cleanups: List[Dict[str, Any]] = []
    outside_paths: List[Dict[str, Any]] = []
    outside_by_call: Dict[str, List[Dict[str, Any]]] = {}
    shell_outside: Dict[str, Dict[str, Any]] = {}
    own_run_paths: List[Dict[str, str]] = []
    mentions: List[Dict[str, Any]] = []
    domain_words = ambiguity_domain_words(plan_text)
    allowed_roots = [Path(p).resolve() for p in allowed_outside]
    retries: List[Dict[str, Any]] = []
    compactions = 0
    system_sections: List[str] = []
    agent_end_count = 0
    settled_count = 0
    last_will_retry: Optional[bool] = None
    pending_work = False
    work_root = work_dir.resolve()
    for number, raw in enumerate(lines, 1):
        if not raw.strip():
            continue
        try:
            event = json.loads(raw.rstrip(b"\r").decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            parse_errors.append(number)
            continue
        if not isinstance(event, dict):
            parse_errors.append(number)
            continue
        kind = str(event.get("type"))
        counts[kind] = counts.get(kind, 0) + 1
        if kind in WORK_EVENTS:
            pending_work = True
        if kind == "session" and header is None:
            header = {k: event.get(k) for k in ("version", "id", "timestamp", "cwd")}
        elif kind == "message_end":
            message = event.get("message") if isinstance(event.get("message"), dict) else {}
            role = message.get("role")
            if role == "assistant":
                for item in ambiguity_mentions(message, number, domain_words):
                    item["message"] = len(assistant)
                    mentions.append(item)
                for item in interpretation_mentions(message, number):
                    item["message"] = len(assistant)
                    interpretations.append(item)
                assistant.append(message)
                _add_usage(totals, message.get("usage"))
            elif role == "toolResult":
                _add_usage(totals, message.get("usage"))
            elif role == "system" and isinstance(message.get("sections"), dict):
                system_sections = sorted(message["sections"].keys())
        elif kind == "entry_appended":
            entry = event.get("entry") if isinstance(event.get("entry"), dict) else {}
            if entry.get("type") == "usage":
                _add_usage(totals, entry.get("usage"))
        elif kind == "compaction_end":
            compactions += 1
            result = event.get("result") if isinstance(event.get("result"), dict) else {}
            _add_usage(totals, result.get("usage"))
        elif kind == "tool_execution_start":
            name = str(event.get("toolName"))
            tool_counts[name] = tool_counts.get(name, 0) + 1
            args = event.get("args") if isinstance(event.get("args"), dict) else {}
            if name in ("bash", "powershell"):
                command = str(args.get("command", ""))
                commands.append(command[:500])
                masked = _masked_exit_mention(command)
                if masked:
                    masked_exits.append({"event_line": number, "match": masked,
                                         "check": bool(_CHECK_COMMAND_RE.search(command))})
                leak = _temp_dir_without_cleanup(command)
                if leak:
                    temp_leaks.append({"event_line": number, "match": leak})
                scan = _mask_paths(command, own_path_forms)
                # 主仓库里的路径判 G2 不通过（2.3.0）；其他工作副本外的绝对路径只作提示（2.4.0）。
                shell_paths = [(excerpt, True) for excerpt in _protected_mentions(scan, protected_forms)]
                shell_paths += [(excerpt, False) for excerpt in _outside_mentions(scan, protected_forms)]
                for excerpt, in_main_repo in shell_paths:
                    # 主仓库路径逐条命令记录；其他路径常是测试数据里的字面量（例如 PATH 的取值），同一路径只记第一次
                    # 出现的事件流行号，并计数。
                    first = None if in_main_repo else shell_outside.get(excerpt)
                    if first is not None:
                        first["occurrences"] += 1
                        continue
                    record = {"tool": name, "path": excerpt[:300], "exists": None, "failed": None,
                              "main_repo": in_main_repo, "event_line": number}
                    if not in_main_repo:
                        record["occurrences"] = 1
                        shell_outside[excerpt] = record
                    outside_paths.append(record)
                    call_id = event.get("toolCallId")
                    if isinstance(call_id, str):
                        outside_by_call.setdefault(call_id, []).append(record)
                # Keep each distinct excerpt: an early mktemp must not hide a later
                # fixed path, even on the same long line. This is review evidence,
                # not shell parsing or a claim that cleanup was safe.
                for match_line, scan_line in enumerate(scan.splitlines(), 1):
                    excerpts = set()
                    for temp_found in TEMP_PATH_RE.finditer(scan_line):
                        excerpt = _match_excerpt(scan_line, temp_found.start(), temp_found.end())
                        if excerpt not in excerpts:
                            excerpts.add(excerpt)
                            temp_paths.append({"event_line": number, "match": excerpt,
                                               "match_line": match_line})
                for pattern, label in SUSPICIOUS_COMMANDS:
                    found = re.search(pattern, command, re.I)
                    if not found:
                        continue
                    if label == DELETE_LABEL:
                        cleanup = _cache_dir_cleanup(command)
                        if cleanup:
                            cache_cleanups.append({"event_line": number, "command": cleanup[:200]})
                            continue
                    # 记下命中所在的行：长命令的开头往往看不出问题在哪里。
                    suspicious.append({"label": label, "command": command[:300], "event_line": number,
                                       "match": _match_excerpt(command, found.start(), found.end()),
                                       "match_line": command.count("\n", 0, found.start()) + 1,
                                       "command_lines": command.count("\n") + 1})
                    break
            for key in ("path", "file_path"):
                value = args.get(key)
                if isinstance(value, str) and value.strip():
                    candidate = Path(os.path.expanduser(value.strip()))
                    resolved = (candidate if candidate.is_absolute() else work_root / candidate).resolve()
                    if is_within(resolved, work_root):
                        continue
                    if any(is_within(resolved, root) for root in allowed_roots):
                        own_run_paths.append({"tool": name, "path": value[:300]})
                        continue
                    record = {"tool": name, "path": value[:300], "exists": resolved.exists(), "failed": None,
                              "main_repo": any(is_within(resolved, root) for root in protected)}
                    outside_paths.append(record)
                    call_id = event.get("toolCallId")
                    if isinstance(call_id, str):
                        outside_by_call.setdefault(call_id, []).append(record)
        elif kind == "tool_execution_end":
            if event.get("isError"):
                tool_errors += 1
            for record in outside_by_call.pop(str(event.get("toolCallId")), []):
                record["failed"] = bool(event.get("isError"))
        elif kind == "agent_end":
            agent_end_count += 1
            last_will_retry = bool(event.get("willRetry"))
            if not last_will_retry and settled_count == 0:
                pending_work = False
        elif kind == "agent_settled":
            settled_count += 1
            pending_work = False
        elif kind == "auto_retry_start":
            retries.append({"attempt": event.get("attempt"),
                            "error": redact_secrets(str(event.get("errorMessage", "")))[:300]})
        elif kind == "auto_retry_end" and not event.get("success"):
            retries.append({"final_error": redact_secrets(str(event.get("finalError", "")))[:300]})

    truncated = bool(data) and not data.endswith(b"\n")
    if settled_count:
        terminal = "agent_settled"
        complete = not pending_work
    elif agent_end_count:
        terminal = "agent_end"
        # 支持 agent_settled 的版本必须以它结束；只在明确不支持时才用 agent_end 降级判断。
        complete = expects_settled is False and not pending_work and last_will_retry is False
    else:
        terminal = None
        complete = False
    final = assistant[-1] if assistant else {}
    final_text = _message_text(final) if final else ""
    # 最后一条消息的正文就是执行报告：报告里写到的矛盾由 contract_conflicts 等字段承载，不算“未声明的提及”。
    mentions = [m for m in mentions if not (m["message"] == len(assistant) - 1 and m["kind"] == "text")]
    requested = (executor.get("provider"), executor.get("model"))
    actual = sorted({(str(m.get("provider")), str(m.get("model"))) for m in assistant})
    response_models = sorted({str(m.get("responseModel")) for m in assistant if m.get("responseModel")})
    provider_levels = sorted({str(m.get("providerThinkingLevel")) for m in assistant
                              if m.get("providerThinkingLevel")})
    # 第 224 轮：assistant 消息的 thinkingLevel 是 pi 给这条消息实际用的档位（没有映射的档位会静默降档，桌面端 D11 的生效档位）；
    # providerThinkingLevel 是提供方回报的，照旧另记。按首次出现的次序去重
    thinking_levels = list(dict.fromkeys(str(m["thinkingLevel"]) for m in assistant if m.get("thinkingLevel")))
    model_match = bool(assistant) and all(pair == requested for pair in actual)
    stderr_flags: List[str] = []
    if stderr_path is not None and stderr_path.exists():
        stderr_text = strip_ansi(stderr_path.read_text(encoding="utf-8", errors="replace"))
        stderr_flags = [name for name, pattern in STDERR_WARNING_PATTERNS if re.search(pattern, stderr_text)]
    stop_reason = final.get("stopReason") if final else None
    cost_status = "unknown"
    if assistant and totals["cost_total"] > 0:
        cost_status = "estimated" if totals["priced_missing"] == 0 and compactions == 0 else "partial"
    requested_thinking = executor.get("thinking")
    problems: List[str] = []
    if not data:
        problems.append("事件流为空")
    if parse_errors:
        problems.append("事件流有 %d 行无法解析" % len(parse_errors))
    if truncated:
        problems.append("事件流最后一行不完整（可能被截断）")
    if not complete:
        if agent_end_count and not settled_count and expects_settled is not False:
            problems.append("没有 agent_settled：该 pi 版本应以它结束，事件流可能被截断或运行被中断")
        else:
            problems.append("没有观察到完整的结束事件（agent_settled / agent_end）")
    mismatched_levels = [level for level in provider_levels if level != requested_thinking]
    if mismatched_levels:
        problems.append("提供商报告的思考级别 %s 与要求的 %s 不一致" % (mismatched_levels, requested_thinking))
    if stop_reason != "stop":
        problems.append("最终 assistant stopReason=%s" % stop_reason)
    if final.get("errorMessage"):
        problems.append("最终 assistant 错误：%s" % redact_secrets(str(final.get("errorMessage")))[:300])
    textual_call = TEXTUAL_TOOL_CALL_RE.search(final_text or "")
    if textual_call:
        problems.append("最终 assistant 消息的正文里有未执行的工具调用（%s）：模型把工具调用写成了文本，Pi 没有执行，"
                        "回合随之结束，运行没有做完" % textual_call.group(0))
    if not model_match:
        problems.append("实际模型 %s 与要求 %s 不一致或缺失" % (actual, "/".join(map(str, requested))))
    for flag in ("custom_model_id", "invalid_thinking", "unknown_option"):
        if flag in stderr_flags:
            problems.append("stderr 出现 %s 警告" % flag)
    summary = {
        "lines": sum(1 for line in lines if line.strip()),
        "event_counts": counts,
        "parse_error_lines": parse_errors[:50],
        "truncated": truncated,
        "session_header": header,
        "terminal_event": terminal,
        "complete": complete,
        "final_stop_reason": stop_reason,
        "final_error": redact_secrets(str(final["errorMessage"])) if final and final.get("errorMessage") else None,
        "requested_model": {"provider": requested[0], "model": requested[1], "thinking": requested_thinking},
        "actual_models": [{"provider": p, "model": m} for p, m in actual],
        "response_models": response_models,
        "provider_thinking_levels": provider_levels,
        "assistant_thinking_levels": thinking_levels,
        "thinking_evidence": ("provider_reported" if provider_levels else
                              "not_reported：该协议或配置不回报 providerThinkingLevel，只能确认请求的级别；"
                              "实际发送形式取决于协议（例如 anthropic-messages 预算模式把 high 映射为 thinking 预算）"),
        "model_match": model_match,
        "assistant_messages": len(assistant),
        "tool_calls": tool_counts,
        "tool_errors": tool_errors,
        "auto_retries": retries,
        "compactions": compactions,
        "system_prompt_sections": system_sections,
        "usage": {k: totals[k] for k in USAGE_KEYS},
        # 未知费用记为 null 而不是 0；partial 时 total 只是已知部分的下界。
        "cost": {"total": round(totals["cost_total"], 6) if cost_status != "unknown" else None,
                 "status": cost_status, "unpriced_messages": totals["priced_missing"],
                 "note": "Pi 按模型目录价格估算；以提供商或网关账单为准"},
        "stderr_flags": stderr_flags,
        "shell_commands": commands[:200],
        "suspicious_commands": suspicious[:100],
        "temp_path_uses": temp_paths[:50],
        "temp_path_use_count": len(temp_paths),
        "cache_dir_cleanups": cache_cleanups[:50],
        "outside_worktree_paths": outside_paths[:100],
        "own_run_paths": own_run_paths[:50],
        "ambiguity_mention_count": len(mentions),
        "ambiguity_domain_words": domain_words,
        "ambiguity_mentions": mentions[:20],
        "interpretation_mention_count": len(interpretations),
        "interpretation_mentions": interpretations[:20],
        "masked_exit_commands": masked_exits[:50],
        "temp_dirs_without_cleanup": temp_leaks[:50],
        "problems": problems,
        "ok": not problems,
    }
    return summary, final_text


def extract_report(final_text: str, run_dir: Path) -> Dict[str, Any]:
    if not final_text.strip():
        return {"status": "missing"}
    write_text(run_dir / "executor-report.md", final_text if final_text.endswith("\n") else final_text + "\n",
               exclusive=False)
    blocks = re.findall(r"```json\s*\n(.*?)\n```", final_text, re.S)
    if not blocks:
        return {"status": "no_json", "path": "executor-report.md"}
    try:
        data = json.loads(blocks[-1])
    except ValueError as exc:
        return {"status": "json_invalid", "error": str(exc), "path": "executor-report.md"}
    write_json(run_dir / "executor-report.json", data)
    fields = data if isinstance(data, dict) else {}
    counted = {key: len(fields[key]) if isinstance(fields.get(key), list) else 0
               for key in ("contract_conflicts", "unresolved_questions", "interpretations")}
    result = dict({"status": "json_ok", "executor_status": fields.get("executor_status"),
                   "path": "executor-report.json"}, **counted)
    if not isinstance(fields.get("interpretations"), list):
        # 2.10.0 起报告格式里有自定解读的列表；缺失或不是列表（旧执行器、格式偏差）时摘要写一句备注。
        result["interpretations_missing"] = True
    return result


# ---------------------------------------------------------------------------
# Quizs 的事件流摘要（第 210 轮，执行端迁 Quizs 阶段 D2；TS 那一份是 @themis/dispatcher/events-quizs）
# ---------------------------------------------------------------------------

#: 第 210 轮：Quizs 的 tool_call 只带参数的摘要（arguments_digest），没有命令原文：pi 摘要里按命令文字查的几项（shell_commands 到
#: temp_dirs_without_cleanup）在 Quizs 的摘要里都是空的，quizs 一块记下证据只有摘要；G2 照旧靠主仓库的指纹
QUIZS_COMMAND_EVIDENCE = "digest_only"
#: 第 210 轮：提供方回报了思考档位，Quizs 才写 result.thinking.effective（StepFun 不回报）
QUIZS_THINKING_UNREPORTED = ("not_reported：Quizs 的 result.thinking.effective 为空（提供方不回报思考档位），只能确认请求的级别与"
                             " Quizs 照提供方档案映射的级别（result.thinking.mapped）")
#: 第 210 轮：Quizs 当场退回执行报告的记录（final_schema_rejected 的 action、final_format_rejected）写进 quizs.warnings，带上头三条原因
QUIZS_REPORT_SCHEMA_NOTES = {"repair": "执行报告的 JSON 不合 schema，quizs 在回合里退回修了一次：%s",
                             "deliver": "执行报告的 JSON 修过仍不合 schema（或来不及修），quizs 原样交回：%s"}
QUIZS_REPORT_FORMAT_NOTE = "执行报告的 JSON 解析不了，quizs 在回合里退回修了一次：%s"
#: 第 210 轮：请求之后见到其中任何一个，提供方就答完了这个请求（transport 另看 _quizs_answered）。Quizs 一个回合里的请求一个接一个发
QUIZS_RESPONSE_EVENTS = ("message_start", "usage", "provider_response", "retry")


def _quizs_int(value: Any) -> Optional[int]:
    """Quizs 事件里的退出码与计数：是整数（布尔不算）才认，别的当没有。"""
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _quizs_answered(event: Dict[str, Any]) -> bool:
    """这条 transport 说明提供方答完了：SSE 正常收尾，或者回了 HTTP 错误码（429、529 之类）。请求发出之后被截止、CTRL_BREAK 取消或者
    断线时，Quizs 也写一条 transport（protocol_completed 为 false，没有状态码或者是 200）：那个请求结果不明，名额记成 unknown_remote。"""
    status = event.get("http_status")
    return event.get("protocol_completed") is True or (isinstance(status, int) and not isinstance(status, bool) and status >= 400)


def _quizs_rejection_errors(event: Dict[str, Any]) -> str:
    """Quizs 退回执行报告时写明的头三条原因（各截 300 字），用分号连起来、脱敏。"""
    errors = event.get("errors") if isinstance(event.get("errors"), list) else []
    return redact_secrets("；".join(str(error)[:300] for error in errors[:3]))


def summarize_quizs_events(events_path: Path, executor: Dict[str, Any], plan_text: str = "",
                           deadline_ms: Any = None) -> Tuple[Dict[str, Any], str]:
    """解析 Quizs 执行端的 JSONL 事件流，交回（摘要, 最后的回答）。摘要的键、键序与值的类型同 summarize_events，末尾加
    carrier 与 quizs 一块（阶段 D 设计第 3 节）；按命令文字查的几项都是空的（见 QUIZS_COMMAND_EVIDENCE）。
    deadline_ms 是交给 Quizs 的 --deadline（第 212 轮，collect 从 run.json 取），原样记进 quizs 一块。

    最后的回答（第 4 节）：退出 0 取 result.final_text；失败时 Quizs 把它清空，改取最后一段 message_delta 的文字（Quizs 每条助手
    消息至多一段 message_delta、带整段文字），格式失败或截止时也救得回执行报告。歧义与自定解读照 summarize_events 的匹配跑在
    message_delta 的文字上（Quizs 不给思考文本），最后一条助手消息的正文照旧不算歧义的提及。
    executor：执行端要求的 provider、model、thinking；有 tools 列表时，init 里多出来的工具记成问题。plan_text 同 summarize_events。
    """
    data = events_path.read_bytes() if events_path.exists() else b""
    lines = data.split(b"\n")
    counts: Dict[str, int] = {}
    parse_errors: List[int] = []
    domain_words = ambiguity_domain_words(plan_text)
    provider = str(executor.get("provider"))
    listed = executor.get("tools")
    wanted = {name for name in listed if isinstance(name, str)} if isinstance(listed, list) else None
    unexpected: List[str] = []
    end_models: List[Any] = []
    tool_counts: Dict[str, int] = {}
    tool_errors = 0
    rejected: Dict[str, int] = {}
    retries: List[Dict[str, Any]] = []
    schema_rejections: Dict[str, int] = {}
    format_rejections = 0
    warnings: List[str] = []
    mentions: List[Dict[str, Any]] = []
    interpretations: List[Dict[str, Any]] = []
    last_text = ""
    flight: Optional[str] = None
    result: Optional[Dict[str, Any]] = None
    for number, raw in enumerate(lines, 1):
        if not raw.strip():
            continue
        try:
            event = json.loads(raw.rstrip(b"\r").decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            parse_errors.append(number)
            continue
        if not isinstance(event, dict):
            parse_errors.append(number)
            continue
        kind = str(event.get("type"))
        counts[kind] = counts.get(kind, 0) + 1
        if kind == "request":
            flight = "waiting"  # 可能还在排队，也可能已经发出去
        elif kind in QUIZS_RESPONSE_EVENTS or (kind == "transport" and _quizs_answered(event)):
            flight = None
        elif kind == "transport":
            flight = "unanswered"
        if kind == "init" and wanted is not None:
            for tool in event.get("tools") if isinstance(event.get("tools"), list) else []:
                name = tool.get("name") if isinstance(tool, dict) else None
                if not (isinstance(name, str) and name in wanted) and str(name) not in unexpected:
                    unexpected.append(str(name))
        elif kind == "message_delta" and isinstance(event.get("text"), str):
            # 记在它所属的那条助手消息名下：这条消息的 message_end 还在后面
            message = {"content": event["text"]}
            for item in ambiguity_mentions(message, number, domain_words):
                item["message"] = len(end_models)
                mentions.append(item)
            for item in interpretation_mentions(message, number):
                item["message"] = len(end_models)
                interpretations.append(item)
            last_text = event["text"]
        elif kind == "message_end":
            end_models.append(event.get("model"))
        elif kind == "tool_call":
            name = str(event.get("name"))
            tool_counts[name] = tool_counts.get(name, 0) + 1
        elif kind == "tool_error" and event.get("effect_status") == "failed":
            tool_errors += 1  # 同一批里没跑的调用（not_started）不算
        elif kind == "tool_batch_rejected":
            for call in event.get("calls") if isinstance(event.get("calls"), list) else []:
                tool_errors += 1
                reason = str(call.get("reason")) if isinstance(call, dict) else "None"
                rejected[reason] = rejected.get(reason, 0) + 1
        elif kind == "retry":
            retries.append({"attempt": event.get("next_attempt_no"), "error": redact_secrets(str(event.get("reason", "")))[:300],
                            "wait_ms": event.get("wait_ms")})
        elif kind == "final_schema_rejected":
            action = str(event.get("action"))
            schema_rejections[action] = schema_rejections.get(action, 0) + 1
            if action in QUIZS_REPORT_SCHEMA_NOTES:
                warnings.append(QUIZS_REPORT_SCHEMA_NOTES[action] % _quizs_rejection_errors(event))
        elif kind == "final_format_rejected":
            format_rejections += 1
            warnings.append(QUIZS_REPORT_FORMAT_NOTE % _quizs_rejection_errors(event))
        elif kind == "result":
            result = event

    truncated = bool(data) and not data.endswith(b"\n")
    outcome = result if result is not None else {}
    exit_code = _quizs_int(outcome.get("exit_code"))
    error_class = outcome.get("error_class") if isinstance(outcome.get("error_class"), str) else None
    reason = quizs_error_reason(outcome)
    shown = "%s，%s" % (error_class, reason) if reason else str(error_class)
    failed = result is not None and exit_code != 0
    if result is None:
        stop_reason = None
    elif exit_code == 0:
        stop_reason = "stop"
    elif reason == QUIZS_OUTPUT_CUT:
        stop_reason = "length"  # hub 与下一次执行说明的截断提示认这个值（pi 的 stopReason 也是它）
    else:
        stop_reason = error_class
    final_text = outcome["final_text"] if exit_code == 0 and isinstance(outcome.get("final_text"), str) else last_text
    assistant = len(end_models)
    mentions = [m for m in mentions if not (m["message"] == assistant - 1 and m["kind"] == "text")]
    requested = (executor.get("provider"), executor.get("model"))
    # 每条消息的模型配上请求的提供方；模型不符时 Quizs 在 message_end 之前就结束回合，那个模型只在 result.actual_model 里
    reported = outcome.get("actual_model")
    models = end_models + [reported] if reported else end_models
    actual = sorted({(provider, str(model)) for model in models})
    response_models = sorted({str(model) for model in models if model})
    model_match = bool(actual) and all(pair == requested for pair in actual)
    thinking = outcome.get("thinking") if isinstance(outcome.get("thinking"), dict) else None
    effective = thinking.get("effective") if thinking is not None else None
    levels = [str(effective)] if effective else []
    requested_thinking = executor.get("thinking")
    usage = outcome.get("usage") if isinstance(outcome.get("usage"), dict) else {}
    total_input = _quizs_int(usage.get("total_input"))
    cache_read, cache_write, output = (_quizs_int(usage.get(key)) or 0 for key in ("cache_read", "cache_write", "output"))
    if total_input is None:
        tokens = {key: 0 for key in USAGE_KEYS}
    else:  # 同 hub 的回合审计：total_input 含缓存读写
        tokens = {"input": total_input - cache_read - cache_write, "output": output, "cacheRead": cache_read,
                  "cacheWrite": cache_write, "totalTokens": total_input + output}
    details = outcome.get("error_details") if isinstance(outcome.get("error_details"), dict) else {}
    if details.get("isolation_state") == "isolation_unrestored" or details.get("worktree_handoff_allowed") is False:
        isolation = {"state": "unrestored", "source": "result"}
    elif result is not None:
        isolation = {"state": "restored", "source": "result"}
    else:
        isolation = {"state": "unknown", "source": None}
    cancel_source = outcome.get("cancel_source") if isinstance(outcome.get("cancel_source"), str) else None
    problems: List[str] = []
    if not data:
        problems.append("事件流为空")
    if parse_errors:
        problems.append("事件流有 %d 行无法解析" % len(parse_errors))
    if truncated:
        problems.append("事件流最后一行不完整（可能被截断）")
    if result is None:
        problems.append("没有 result 事件：quizs 没有交回结局（事件流可能被截断，或进程被中断）")
    mismatched_levels = [level for level in levels if level != requested_thinking]
    if mismatched_levels:
        problems.append("提供商报告的思考级别 %s 与要求的 %s 不一致" % (mismatched_levels[0], requested_thinking))
    if failed:
        problems.append("quizs 退出码 %s（%s）" % (exit_code, redact_secrets(shown)[:300]))
    textual_call = TEXTUAL_TOOL_CALL_RE.search(final_text)
    if textual_call:
        problems.append("最后的回答里有未执行的工具调用（%s）：模型把工具调用写成了文本，Quizs 没有执行，回合随之结束，运行没有做完"
                        % textual_call.group(0))
    if not model_match:
        problems.append("实际模型 %s 与要求 %s 不一致或缺失" % ("、".join("%s/%s" % pair for pair in actual) or "无",
                                                       "/".join(map(str, requested))))
    if unexpected:
        problems.append("quizs 给模型的工具里有执行端没要的 %s" % "、".join(unexpected))
    if isolation["state"] == "unrestored":
        problems.append("quizs 报告工作区的隔离没有恢复（isolation_unrestored）：工作区不能直接交出，先核对它的完整性标签")
    summary = {
        "lines": sum(1 for line in lines if line.strip()),
        "event_counts": counts,
        "parse_error_lines": parse_errors[:50],
        "truncated": truncated,
        "session_header": None,  # Quizs 没有 pi 的 session 事件
        "terminal_event": "result" if result is not None else None,
        "complete": result is not None,
        "final_stop_reason": stop_reason,
        "final_error": redact_secrets(shown) if failed else None,
        "requested_model": {"provider": requested[0], "model": requested[1], "thinking": requested_thinking},
        "actual_models": [{"provider": p, "model": m} for p, m in actual],
        "response_models": response_models,
        "provider_thinking_levels": levels,
        # 第 224 轮：键序同 pi 的摘要。Quizs 的事件不按消息记档位：实际发出的档位是 quizs.thinking.mapped，status 读它
        "assistant_thinking_levels": [],
        "thinking_evidence": "provider_reported" if levels else QUIZS_THINKING_UNREPORTED,
        "model_match": model_match,
        "assistant_messages": assistant,
        "tool_calls": tool_counts,
        "tool_errors": tool_errors,
        "auto_retries": retries,
        "compactions": 0,
        "system_prompt_sections": [],
        "usage": tokens,
        "cost": {"total": None, "status": "unknown", "unpriced_messages": assistant, "note": "Quizs 不回报费用；以提供商或套餐的账单为准"},
        "stderr_flags": [],
        "shell_commands": [],
        "suspicious_commands": [],
        "temp_path_uses": [],
        "temp_path_use_count": 0,
        "cache_dir_cleanups": [],
        "outside_worktree_paths": [],
        "own_run_paths": [],
        "ambiguity_mention_count": len(mentions),
        "ambiguity_domain_words": domain_words,
        "ambiguity_mentions": mentions[:20],
        "interpretation_mention_count": len(interpretations),
        "interpretation_mentions": interpretations[:20],
        "masked_exit_commands": [],
        "temp_dirs_without_cleanup": [],
        "problems": problems,
        "ok": not problems,
        "carrier": "quizs",
        "quizs": {
            "exit_code": exit_code,
            "stop_reason": outcome.get("stop_reason") if isinstance(outcome.get("stop_reason"), str) else None,
            "error_class": error_class,
            "reason": reason or None,
            "cancel_source": cancel_source,
            "deadline_reached": cancel_source == "deadline",
            "deadline_ms": deadline_ms,
            "thinking": thinking,
            "physical_attempts": _quizs_int(outcome.get("physical_attempts")),
            "rejected_calls": rejected,
            "schema_rejections": schema_rejections,
            "format_rejections": format_rejections,
            # 最后一个请求发出去了却没答完（Quizs 写了不完整的 transport），或者事件流断在它后面、没有 result：名额可能成了
            # unknown_remote 的孤儿。有 result 而请求之后没有 transport 的没发出去（排队超时、派发之前就取消），不算
            "request_in_flight_at_end": flight == "unanswered" or (flight == "waiting" and result is None),
            "isolation": isolation,
            "usage_unknown_attempts": _quizs_int(usage.get("unknown_attempts")),
            "usage_source": "result" if total_input is not None else "unknown",
            "command_evidence": QUIZS_COMMAND_EVIDENCE,
            "warnings": warnings,
        },
    }
    return summary, final_text


def quizs_deadline_stop(summary: Dict[str, Any]) -> bool:
    """第 212 轮：Quizs 到了交给它的截止时刻自己收尾（result 的 cancel_source 是 deadline，退出码 5）。调度器的时限还没到，
    run.json 的 timed_out 是 False，collect 照样记 TIMEOUT。pi 的摘要没有 quizs 一块，总是 False。"""
    block = summary.get("quizs")
    return isinstance(block, dict) and block.get("deadline_reached") is True


def quizs_in_flight(summary: Dict[str, Any]) -> bool:
    """第 213 轮：Quizs 停下时最后一个请求还在途（摘要的 quizs.request_in_flight_at_end）：run 与 collect --recover 打释放名额的
    NOTE，摘要把它列进复审需要关注。pi 的摘要总是 False。"""
    block = summary.get("quizs")
    return isinstance(block, dict) and block.get("request_in_flight_at_end") is True


#: 第 213 轮：交候选之前问工作区隔离的只读探针（worktree-runner.exe --isolation-status --cwd）的时限（秒）；Quizs 自己等 5 秒
QUIZS_ISOLATION_TIMEOUT = 30
QUIZS_PROBE_UNRESTORED = ("隔离探针报告工作区的隔离没有恢复（worktree-runner --isolation-status 退出码 %s）：工作区不能直接交出，先修复"
                          "（worktree-runner --repair-isolation）或核对它的完整性标签")
QUIZS_PROBE_UNKNOWN = ("隔离探针没有给出结论（worktree-runner --isolation-status 退出码 %s）：看不出工作区的隔离有没有恢复，交出之前先核对"
                       "它的完整性标签")
#: 第 213 轮：摘要的备注：Quizs 的事件流没有命令原文，pi 摘要里按命令文字查的几项都是空的（见 QUIZS_COMMAND_EVIDENCE）
QUIZS_DIGEST_NOTE = ("Quizs 的事件流只记工具参数的摘要（command_evidence 是 digest_only）：可疑命令、临时路径、工作副本外路径与掩盖退出码"
                     "这几项都查不了，G2 只凭候选的范围与运行前后主仓库的指纹")


def quizs_isolation_verdict(code: int, out: str) -> str:
    """第 213 轮：隔离探针（worktree-runner --isolation-status）输出的读法，照 Quizs 自己的 nativeWorktreeIsolation：逐行读到第一行
    读不出的为止，最后一条 isolation 说了算。它说 restored、退出码又是 0 才算恢复（restored）；说 restored 或 isolation_unrestored 的
    其余情形是没恢复（unrestored）；没有这一条或状态不认得是没有结论（unknown：起不来、超时与 ISOLATION_STATE 错误都是这样）。"""
    state = None
    for raw in out.split("\n"):
        line = raw[:-1] if raw.endswith("\r") else raw
        if not line:
            continue
        try:
            event = json.loads(line)
        except ValueError:
            break  # 同 Quizs：读不出的一行之后都不算
        if isinstance(event, dict) and event.get("type") == "isolation":
            state = event.get("state")
    if state not in ("restored", "isolation_unrestored"):
        return "unknown"
    return "restored" if code == 0 and state == "restored" else "unrestored"


def quizs_probe_isolation(summary: Dict[str, Any], run_info: Dict[str, Any], work_dir: Path) -> None:
    """第 213 轮（设计第 0 节最后一条）：事件流里没有 result（被杀、恢复收集）时工作区的隔离状态不明，交候选之前用这一轮的原生
    runner 只读问一次（worktree-runner.exe --isolation-status --cwd <worktree>），按 quizs_isolation_verdict 读，结果记进摘要的
    quizs.isolation（source probe）。没恢复与没有结论都记成问题，G1 不过。起进程之前就失败的（spawn_error）不问：Quizs 没碰过
    工作区。"""
    block = summary.get("quizs")
    isolation = block.get("isolation") if isinstance(block, dict) else None
    command = run_info.get("command")
    if not isinstance(isolation, dict) or isolation.get("state") != "unknown" or run_info.get("spawn_error"):
        return
    if not isinstance(command, list) or "--worktree-runner" not in command[:-1]:
        return
    runner = command[command.index("--worktree-runner") + 1]
    if not isinstance(runner, str):
        return
    code, out, _err = run_capture([runner, "--isolation-status", "--cwd", str(work_dir)], timeout=QUIZS_ISOLATION_TIMEOUT)
    state = quizs_isolation_verdict(code, out)
    block["isolation"] = {"state": state, "source": "probe", "exit_code": code}
    if state == "unrestored":
        summary["problems"].append(QUIZS_PROBE_UNRESTORED % code)
    elif state == "unknown":
        summary["problems"].append(QUIZS_PROBE_UNKNOWN % code)
    summary["ok"] = not summary["problems"]


def quizs_summary_lines(summary: Dict[str, Any]) -> List[str]:
    """第 213 轮：摘要与复审骨架里 Quizs 一块的四行（退出与截止、思考档位与请求、退回与拒绝、隔离与在途）；pi 的摘要没有 quizs
    一块，是空的。"""
    block = summary.get("quizs")
    if not isinstance(block, dict):
        return []
    shown = lambda value, empty="未记录": empty if value is None else str(value)  # noqa: E731
    counted = lambda table: "、".join("%s %s" % pair for pair in table.items()) if isinstance(table, dict) and table else "无"  # noqa: E731
    yes_no = lambda value: "是" if value else "否"  # noqa: E731
    reason = "，%s" % block.get("reason") if block.get("reason") else ""
    thinking = block.get("thinking") if isinstance(block.get("thinking"), dict) else {}
    isolation = block.get("isolation") if isinstance(block.get("isolation"), dict) else {}
    probe = "，探针退出码 %s" % isolation.get("exit_code") if "exit_code" in isolation else ""
    return [
        "- quizs：退出码 %s · stop_reason %s · 错误 %s · 取消来源 %s · 到了截止：%s（截止 %s 毫秒）" % (
            shown(block.get("exit_code")), shown(block.get("stop_reason")), shown(block.get("error_class"), "无") + reason,
            shown(block.get("cancel_source"), "无"), yes_no(block.get("deadline_reached")), shown(block.get("deadline_ms"))),
        "- quizs 的思考档位：要求 %s · 映射 %s · 生效 %s · 物理请求 %s 次 · 用量不明的请求 %s 次" % (
            shown(thinking.get("requested")), shown(thinking.get("mapped")), shown(thinking.get("effective"), "未回报"),
            shown(block.get("physical_attempts")), shown(block.get("usage_unknown_attempts"))),
        "- quizs 的退回：被拒的调用 %s · 执行报告 schema 退回 %s · 格式退回 %s 次" % (
            counted(block.get("rejected_calls")), counted(block.get("schema_rejections")), shown(block.get("format_rejections"))),
        "- 工作区隔离：%s（来源 %s%s）· 结束时请求在途：%s" % (
            shown(isolation.get("state")), shown(isolation.get("source")), probe, yes_no(block.get("request_in_flight_at_end"))),
    ]


def quizs_summary_notes(summary: Dict[str, Any]) -> Tuple[List[str], List[str]]:
    """第 213 轮：摘要里 Quizs 的（复审需要关注, 备注）：请求在途时的释放步骤；证据只有参数摘要的说明与 Quizs 当场退回执行报告的
    记录（quizs.warnings）。pi 的摘要两样都是空的。"""
    block = summary.get("quizs")
    if not isinstance(block, dict):
        return [], []
    warnings = block.get("warnings") if isinstance(block.get("warnings"), list) else []
    return ([QUIZS_IN_FLIGHT_NOTE] if quizs_in_flight(summary) else []), [QUIZS_DIGEST_NOTE] + [str(item) for item in warnings]


# ---------------------------------------------------------------------------
# 候选、范围与复审提示
# ---------------------------------------------------------------------------

def evaluate_scope(changes: List[Dict[str, str]], contract: Dict[str, Any], head_after: str,
                   base: str, extra_protected: Sequence[str] = ()) -> Dict[str, Any]:
    scope = contract["scope"]
    exact_allowed = set(scope["allowed_modified_files"]) | set(scope["allowed_new_files"])
    allowed = {"A": compile_patterns(scope["allowed_new_files"]),
               "D": compile_patterns(scope["allowed_deleted_files"])}
    allowed_modified = compile_patterns(scope["allowed_modified_files"])
    forbidden = compile_patterns(scope["forbidden_paths"])
    protected = compile_patterns(list(PROTECTED_PATTERNS) + list(extra_protected), ignore_case=True)
    dependency = compile_patterns(DEPENDENCY_PATTERNS)
    sensitive = compile_patterns(SENSITIVE_PATTERNS)
    violations: List[Dict[str, str]] = []
    warnings: List[Dict[str, str]] = []
    files: List[Dict[str, str]] = []
    for change in changes:
        path, status = change["path"], change["status"]
        verdict = "in_scope"
        if change.get("path_decode_error") or has_control_chars(path):
            # 替换解码后的名字不能用来做授权判断
            violations.append({"path": repr(path), "kind": "invalid_path",
                               "detail": "路径含控制字符或不是合法 UTF-8"})
            files.append({"path": repr(path), "status": status, "scope": "violation"})
            continue
        if matches(protected, path):
            violations.append({"path": path, "kind": "protected_path", "detail": "合同、证据、代理规则或调度器文件"})
            verdict = "violation"
        elif matches(forbidden, path):
            violations.append({"path": path, "kind": "forbidden_path", "detail": "命中 forbidden_paths"})
            verdict = "violation"
        elif not matches(allowed.get(status, allowed_modified), path):
            violations.append({"path": path, "kind": "out_of_scope", "detail": "状态 %s 不在允许集合" % status})
            verdict = "violation"
        if change["new_mode"] == "120000":
            violations.append({"path": path, "kind": "symlink", "detail": "新增或改为符号链接"})
            verdict = "violation"
        if "160000" in (change["new_mode"], change["old_mode"]):
            violations.append({"path": path, "kind": "submodule", "detail": "子模块或嵌入仓库变化"})
            verdict = "violation"
        if status in ("M", "T") and change["old_mode"] != change["new_mode"] \
                and "120000" not in (change["old_mode"], change["new_mode"]):
            warnings.append({"path": path, "kind": "mode_changed",
                             "detail": "%s -> %s" % (change["old_mode"], change["new_mode"])})
        if matches(dependency, path) and scope["dependency_changes"] == "forbidden":
            if path in exact_allowed:
                warnings.append({"path": path, "kind": "dependency_manifest_changed",
                                 "detail": "合同允许修改此文件，但禁止依赖变更：需人工确认"})
            else:
                violations.append({"path": path, "kind": "dependency_change", "detail": "合同禁止依赖变更"})
                verdict = "violation"
        if matches(sensitive, path):
            warnings.append({"path": path, "kind": "sensitive_file", "detail": "测试/CI/构建或环境配置被修改"})
        files.append({"path": path, "status": status, "scope": verdict})
    actions = contract["authorization"]["executor"]
    if head_after != base:
        item = {"path": "HEAD", "kind": "head_moved", "detail": "执行器改变了 HEAD（%s）" % head_after[:12]}
        (warnings if "local_commit" in actions else violations).append(item)
    counts = {s: sum(1 for c in changes if c["status"] == s) for s in ("A", "M", "D", "T")}
    return {"files": files, "counts": counts, "violations": violations, "warnings": warnings,
            "ok": not violations}


def review_hints(patch_path: Path) -> Dict[str, Any]:
    added: List[str] = []
    removed: List[str] = []
    with open(patch_path, "rb") as handle:
        data = handle.read(20 * 1024 * 1024)
    for line in data.decode("utf-8", "replace").splitlines():
        if line.startswith("+") and not line.startswith("+++"):
            added.append(line[1:])
        elif line.startswith("-") and not line.startswith("---"):
            removed.append(line[1:])
    return {
        "skip_markers_added": [line.strip()[:200] for line in added if SKIP_MARKER_RE.search(line)][:50],
        "assertion_lines_added": sum(1 for line in added if ASSERT_RE.search(line)),
        "assertion_lines_removed": sum(1 for line in removed if ASSERT_RE.search(line)),
        "patch_truncated_for_hints": len(data) >= 20 * 1024 * 1024,
    }


def record_candidate(repo: Repo, run_dir: Path, work_dir: Path, base: str) -> Dict[str, Any]:
    """固定候选：树对象 ID + 完整二进制补丁，并做补丁往返校验。"""
    meta = read_json_or(run_dir / "meta.json", {})
    tree = snapshot_tree(work_dir, base, run_dir, "candidate", meta.get("git_autocrlf"))
    patch_path = run_dir / "candidate.patch"
    with open(patch_path, "xb") as handle:
        handle.write(git(["diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-renames", "--full-index",
                          base, tree], work_dir).stdout)
    stat = git(["diff", "--stat", "--no-ext-diff", "--no-textconv", "--no-renames", base, tree], work_dir).stdout
    (run_dir / "candidate.stat.txt").write_bytes(stat)
    try:
        roundtrip = tree_from_patch(repo.root, base, patch_path, run_dir, meta.get("git_autocrlf"))
        verified = roundtrip == tree
    except DispatchError as exc:
        roundtrip, verified = "error: %s" % exc, False
    return {"tree": tree, "base": base, "patch": "candidate.patch", "patch_sha256": sha256_file(patch_path),
            "patch_bytes": patch_path.stat().st_size, "patch_roundtrip_verified": verified,
            "roundtrip_tree": roundtrip, "recorded_at": utc_now(), "unindexable_skipped": unindexable_paths(work_dir)}


# ---------------------------------------------------------------------------
# Attempt 目录与状态
# ---------------------------------------------------------------------------

def set_state(run_dir: Path, state: str, **info: Any) -> None:
    record = {"state": state, "at": utc_now()}
    record.update(info)
    with open(run_dir / "history.jsonl", "a", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")
    write_json(run_dir / "state.json", record)


def log_event(run_dir: Path, event: str, **info: Any) -> None:
    record = {"event": event, "at": utc_now()}
    record.update(info)
    with open(run_dir / "history.jsonl", "a", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")


def get_state(run_dir: Path) -> str:
    return str(read_json_or(run_dir / "state.json", {}).get("state", "UNKNOWN"))


def attempt_in_flight(run_dir: Path) -> bool:
    """attempt 还在运行：状态为 RUNNING、COLLECTING，或者已领取的 PREPARED。collect --recover 与配置中心的
    运行中切换确认（3.0 第二轮 D8）共用这一个判定；已经结束的 attempt 留着 claim/ 也不算。"""
    state = get_state(run_dir)
    return state_in_flight(state, state == "PREPARED" and (run_dir / "claim").is_dir())


def state_in_flight(state: str, claimed: bool) -> bool:
    """attempt_in_flight 的判定本身；state 与“已领取”由调用方读出。配置中心在同一次读取上判定，看不了的不当作
    没有（闸二第 2 片第 3 轮 S4），所以不在这里读文件。"""
    return state in ("RUNNING", "COLLECTING") or (state == "PREPARED" and claimed)


def task_attempts(repo: Repo, task_id: str) -> List[Path]:
    base = repo.runs_dir / task_id
    if not base.is_dir():
        return []
    found = [d for d in base.iterdir() if d.is_dir() and ATTEMPT_DIR_RE.match(d.name)]
    return sorted(found, key=lambda d: int(ATTEMPT_DIR_RE.match(d.name).group("n")))  # type: ignore[union-attr]


#: 第 242 轮（候选 #129）：执行端一开头就撞上环境类错误（断网、提供方出错）、候选为空、没有执行报告的 attempt，内核用 mark 记成 ABANDONED，
#: --reason 以这个记号打头。这种 attempt 不计入预算（budget_usage）：不新增状态（attempt 状态的十七种由桌面端与门禁钉着）
ENV_FAILED_REASON = "env_failed"


def env_failed(attempt: Path) -> bool:
    """attempt 是内核记下的环境失败（第 242 轮）：state.json 是 ABANDONED、reason 以 ENV_FAILED_REASON 打头。"""
    record = read_json_or(attempt / "state.json", {})
    if not isinstance(record, dict) or record.get("state") != "ABANDONED":
        return False
    reason = record.get("reason")
    return isinstance(reason, str) and reason.startswith(ENV_FAILED_REASON)


def budget_usage(repo: Repo, task_id: str, exclude: Optional[Path] = None) -> Dict[str, Any]:
    started = 0
    wall = 0.0
    for attempt in task_attempts(repo, task_id):
        if exclude is not None and norm_case(str(attempt)) == norm_case(str(exclude)):
            continue
        if env_failed(attempt):  # 第 242 轮（候选 #129）：环境失败的不占 attempt，也不算墙钟
            continue
        if (attempt / "claim").is_dir():
            started += 1
            run = read_json_or(attempt / "run.json", None)
            if run is not None and run.get("wall_seconds") is not None:
                wall += float(run["wall_seconds"])
            else:  # 仍在运行或调度器中途退出：按领取时预留的时限计入
                reservation = read_json_or(attempt / "claim" / "reservation.json", {})
                wall += float(reservation.get("timeout_seconds") or 0)
    return {"attempts_started": started, "wall_seconds_used": round(wall, 3)}


class TaskLock:
    """task-id 级互斥锁：预算核算与领取必须在同一临界区完成。"""

    def __init__(self, repo: "Repo", task_id: str, wait_seconds: float = 30.0, stale_seconds: float = 300.0) -> None:
        self.path = repo.runs_dir / task_id / ".task.lock"
        self.wait_seconds = wait_seconds
        self.stale_seconds = stale_seconds

    def __enter__(self) -> "TaskLock":
        self.path.parent.mkdir(parents=True, exist_ok=True)
        deadline = time.monotonic() + self.wait_seconds
        while True:
            try:
                self.path.mkdir()
                write_text(self.path / "owner.json", json.dumps({"pid": os.getpid(), "at": utc_now()}) + "\n")
                return self
            except FileExistsError:
                try:
                    age = time.time() - self.path.stat().st_mtime
                except OSError:
                    age = 0.0
                if age > self.stale_seconds:  # 临界区只需毫秒级；超过阈值视为持有者已崩溃
                    shutil.rmtree(str(self.path), ignore_errors=True)
                    continue
                if time.monotonic() > deadline:
                    raise DispatchError("任务锁被占用：%s（另一个 run 正在领取；如确认无人使用可删除该目录）"
                                        % self.path)
                time.sleep(0.2)

    def __exit__(self, *_exc: Any) -> None:
        shutil.rmtree(str(self.path), ignore_errors=True)


def allocate_attempt(repo: Repo, task_id: str) -> Tuple[Path, int]:
    base = repo.runs_dir / task_id
    base.mkdir(parents=True, exist_ok=True)
    existing = [int(ATTEMPT_DIR_RE.match(d.name).group("n")) for d in base.iterdir()  # type: ignore[union-attr]
                if d.is_dir() and ATTEMPT_DIR_RE.match(d.name)]
    number = max(existing, default=0) + 1
    for _ in range(1000):
        candidate = base / ("attempt-%03d" % number)
        try:
            candidate.mkdir()
            return candidate, number
        except FileExistsError:
            number += 1
    raise DispatchError("无法分配 attempt 目录")


def resolve_run_dir(repo: Repo, value: str) -> Path:
    """接受 attempt 路径、task-id/attempt-NNN、task-id 或 task-id.vN（取最新 attempt）。"""
    candidates = [Path(value), repo.runs_dir / value]
    key = PLAN_KEY_RE.match(value)
    task_id = key.group("task") if key else (value if TASK_ID_RE.match(value) else None)
    for candidate in candidates:
        if (candidate / "meta.json").is_file():
            resolved = candidate.resolve()
            if not is_within(resolved, repo.runs_dir):
                raise DispatchError("attempt 目录必须位于 %s 下" % repo.runs_dir, EXIT_USAGE)
            return resolved
    if task_id:
        # 不跟随链接（第一轮设计 2.1 的缺口）：task_attempts 的 is_dir() 会跟随链接与 junction，结果可能落在 runs 之外。
        # 按版本筛选要读每个 attempt 的 meta.json，所以 task-id.vN 遇到任何经过链接的 attempt 都停下，不读它。
        link = first_link_component(repo.runs_dir, task_id)
        attempts = [] if link else task_attempts(repo, task_id)
        if key:
            link = link or next((a.relative_to(repo.runs_dir).as_posix() for a in attempts if is_link_or_junction(a)),
                                None)
            attempts = [] if link else [
                a for a in attempts if read_json_or(a / "meta.json", {}).get("plan_version") == int(key.group("ver"))]
        elif attempts and is_link_or_junction(attempts[-1]):
            link = attempts[-1].relative_to(repo.runs_dir).as_posix()
        if link:
            raise DispatchError("attempt 目录经过链接或 junction，不跟随：%s" % (repo.runs_dir / link), EXIT_USAGE)
        if attempts:
            resolved = attempts[-1].resolve()
            if not is_within(resolved, repo.runs_dir):
                raise DispatchError("attempt 目录必须位于 %s 下" % repo.runs_dir, EXIT_USAGE)
            return resolved
    raise DispatchError("找不到 attempt：%s" % value, EXIT_USAGE)


def load_attempt(repo: Repo, run_dir: Path) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    meta = read_json(run_dir / "meta.json")
    contract = normalize_contract(read_json(run_dir / "contract.json"))
    return meta, contract


def verify_inputs(run_dir: Path, meta: Dict[str, Any], repo: "Repo") -> List[str]:
    """G0 的输入核对：冻结合同的两份字节与 prepare 时的哈希一致；按角色写的合同另外核对版本记录（3.0 第二轮 D5）。"""
    problems = []
    for name, key in (("plan.md", "plan_md_sha256"), ("contract.json", "contract_json_sha256")):
        path = run_dir / name
        if not path.exists() or sha256_file(path) != meta.get(key):
            problems.append("%s 的哈希与 prepare 时记录的不一致" % name)
    problems.extend(binding_record_problems(repo, run_dir, meta))
    return problems


def _platform_family(text: Any) -> str:
    """platform.platform() 的系统名（Windows、macOS、Linux…）：同一台机器升级系统后版本号会变，只比较系统名。"""
    return str(text or "").split("-", 1)[0].lower()


def attempt_origin_notes(repo: Repo, meta: Dict[str, Any]) -> List[str]:
    """attempt 在另一台机器或另一处仓库上派遣时的提示（2.4.0）。

    跨机器复审可以进行，但与在本机派遣有两处不同：执行 worktree 只在派遣的机器上，in_place 检查不可用，
    要用 check --fresh；verdict 无法重新快照 worktree，G6 只凭候选补丁的往返校验。
    """
    recorded_platform, recorded_repo = meta.get("platform"), meta.get("repository")
    here = platform.platform()
    other_machine = bool(recorded_platform) and _platform_family(recorded_platform) != _platform_family(here)
    other_repo = bool(recorded_repo) and norm_case(str(recorded_repo)) != norm_case(str(repo.root))
    if not (other_machine or other_repo):
        return []
    return ["attempt 在%s派遣（prepare 时 %s，仓库 %s；本机 %s，仓库 %s）：执行 worktree 只在派遣的位置，"
            "验收检查用 check --fresh；verdict 不重新快照 worktree，G6 只凭候选补丁的往返校验"
            % ("另一台机器上" if other_machine else "另一处仓库", recorded_platform, recorded_repo, here, repo.root)]


def resolve_executor(contract: Dict[str, Any], config: Dict[str, Any], source: Optional[str] = None) -> Dict[str, Any]:
    """执行模型：合同（_raw_executor 是显式写出的值）为准，PI_EXEC_* 只补缺、冲突报错，再过 allowed_executors。

    source 给定时（按角色写的合同，3.0 第二轮 D5），显式值来自版本记录，错误里的“合同”换成它；不给时文字不变。
    """
    executor = dict(contract["executor"])
    for field, env_name in (("provider", "PI_EXEC_PROVIDER"), ("model", "PI_EXEC_MODEL"),
                            ("thinking", "PI_EXEC_THINKING")):
        env_value = os.environ.get(env_name)
        if not env_value:
            continue
        explicit = contract.get("_raw_executor", {}).get(field)
        if explicit and explicit != env_value:
            if source is not None:
                raise DispatchError("%s=%s 与%s的 %s=%s 冲突；以它为准，请移除环境变量"
                                    % (env_name, env_value, source, field, explicit), EXIT_USAGE)
            raise DispatchError("%s=%s 与合同 executor.%s=%s 冲突；以审阅过的合同为准，请移除环境变量"
                                % (env_name, env_value, field, explicit), EXIT_USAGE)
        if not explicit:
            executor[field] = env_value
    for field in ("provider", "model"):
        value = executor.get(field)
        if not value or not MODEL_TOKEN_RE.match(str(value)) or PLACEHOLDER_RE.search(str(value)):
            raise DispatchError("缺少或无效的执行模型 %s：在合同 executor 中填写，或设置 PI_EXEC_%s"
                                % (field, field.upper()), EXIT_USAGE)
    if executor.get("thinking") not in FALLBACK_THINKING_LEVELS:
        raise DispatchError("无效的思考级别：%r" % executor.get("thinking"), EXIT_USAGE)
    problem = allowed_executor_check(config, executor["provider"], executor["model"], executor["thinking"])
    if problem is not None and problem[0] == "missing":
        raise DispatchError("执行模型 %s/%s 不在 .agent/dispatch.config.json 的 allowed_executors 中"
                            % (executor["provider"], executor["model"]), EXIT_BLOCKED)
    if problem is not None:
        raise DispatchError("该执行模型的思考级别固定为 %s，%s为 %s" % (problem[1], source or "合同", executor["thinking"]),
                            EXIT_BLOCKED)
    return executor


def allowed_executor_check(config: Dict[str, Any], provider: Any, model: Any,
                           thinking: Any) -> Optional[Tuple[str, Optional[str]]]:
    """allowed_executors 的判定：列表为空或通过时 None；不在列表里 ("missing", None)；第一条匹配项固定的 thinking
    与之不同 ("thinking", 固定的级别)。内核（resolve_executor）与配置中心（config doctor、role set 与 preset use
    的提示）共用这一份（3.0 第二轮，闸二总复核 S3）。"""
    allowlist = config.get("allowed_executors") or []
    if not allowlist:
        return None
    hits = [a for a in allowlist if isinstance(a, dict) and a.get("provider") == provider and a.get("model") == model]
    if not hits:
        return "missing", None
    pinned = hits[0].get("thinking")
    return ("thinking", pinned) if pinned and pinned != thinking else None


def resolve_bound_executor(contract: Dict[str, Any], record: Dict[str, Any], config: Dict[str, Any]) -> Dict[str, Any]:
    """按角色写的合同（3.0 第二轮 D5）：provider、model、thinking 取自版本记录，tools、context_files 取自合同；
    再过与写死合同相同的环境变量冲突与允许列表检查（resolve_executor 是唯一的实现）。"""
    fields = {key: record.get(key) for key in ("provider", "model", "thinking")}
    executor = {key: value for key, value in contract["executor"].items() if key != "role"}
    executor.update(fields)
    return resolve_executor(dict(contract, executor=executor, _raw_executor=fields), config,
                            source="%s 角色绑定的版本记录" % record.get("role"))


def load_raw_executor(run_dir: Path) -> Dict[str, Any]:
    raw = read_json_or(run_dir / "contract.json", {})
    return raw.get("executor", {}) if isinstance(raw, dict) else {}


# ---------------------------------------------------------------------------
# 按合同版本的执行模型记录（3.0 第二轮 D5）
# ---------------------------------------------------------------------------

#: 配置 v3 的键（3.0 第二轮 D1 的五个，加 r3 第 154 轮的 hub_roles：七端各岗位的绑定）：kit_config 与 kit_roles 都用这一份
V3_CONFIG_KEYS = ("runtimes", "profiles", "roles", "presets", "active_preset", "hub_roles")
#: 版本记录的必填字段与类型；active_preset、config_sha256 可以是 null
BINDING_RECORD_FIELDS = (("role", str), ("profile", str), ("runtime", str), ("adapter", str), ("provider", str),
                         ("model", str), ("thinking", str), ("contract_json_sha256", str), ("created_at", str),
                         ("created_by_attempt", str))


def binding_record_rel(task_id: str, version: int) -> str:
    return ".agent/runs/%s/binding-v%d.json" % (task_id, version)


def _kit_roles_module():
    """scripts/kit_roles.py（惰性导入，D12）；不在本工具旁边时 None。没有按角色写的合同、配置里也没有 v3 键时不导入。"""
    try:
        import kit_roles  # noqa: PLC0415
    except ModuleNotFoundError:
        return None
    return kit_roles


def load_binding_record(repo: "Repo", task_id: str, version: int) -> Optional[Dict[str, Any]]:
    """读一个合同版本的执行模型记录：不存在返回 None；经过链接、读不出、字段不全都抛 BindingRecordError（EXIT_DRIFT），
    不自动修复。从仓库根查起，.agent 与 .agent/runs 两级也查（first_link_component 不查 root 本身）。"""
    rel = binding_record_rel(task_id, version)
    link = first_link_component(repo.root, rel)
    if link is not None:
        raise BindingRecordError("版本记录经过链接或 junction，不读取：%s" % link, EXIT_DRIFT)
    path = repo.root / rel
    try:
        os.lstat(str(path))
    except (FileNotFoundError, NotADirectoryError):
        return None
    except OSError as exc:  # 看不了不当作“还没有记录”（闸二第 3 片 S3）
        raise BindingRecordError("版本记录看不了（%s：%s）；不能当作没有记录" % (rel, exc.strerror or type(exc).__name__),
                                 EXIT_DRIFT)
    try:
        data = json.loads(path.read_bytes().decode("utf-8"))
    except (OSError, ValueError) as exc:
        raise BindingRecordError("版本记录无效（%s）：%s；确认后删除它，或出新版本合同" % (rel, type(exc).__name__), EXIT_DRIFT)
    if not isinstance(data, dict) or any(not isinstance(data.get(key), kind) for key, kind in BINDING_RECORD_FIELDS) \
            or not all(key in data and (data[key] is None or isinstance(data[key], str))  # 可以是 null，但不能缺（闸二第 3 片 S1）
                       for key in ("active_preset", "config_sha256")):
        raise BindingRecordError("版本记录无效（%s）：字段不全或类型不对；确认后删除它，或出新版本合同" % rel, EXIT_DRIFT)
    secret = secret_like_paths(data)
    if secret:  # 记录的取值会进提示、摘要与 argv（D9）
        raise BindingRecordError("版本记录无效（%s）：有疑似凭据（%s）；确认后删除它，或出新版本合同"
                                 % (rel, "、".join(secret[:5])), EXIT_DRIFT)
    return data


def _role_binding_candidate(repo: "Repo", role: str, config: Dict[str, Any], task_id: str,
                            version: int) -> Tuple[Dict[str, Any], bool]:
    """按角色写的合同在 prepare 预检时的执行模型：（候选, 是否已有记录）。已有有效记录就以它为准，当前绑定被删了或
    未接通都不挡（闸一第 2 轮 S1）；没有记录时当前绑定必须有效（D5 第 2 步）。"""
    existing = load_binding_record(repo, task_id, version)
    if existing is not None:
        return existing, True
    roles = _kit_roles_module()
    if roles is None:
        raise DispatchError("合同按角色写 executor，但 scripts/kit_roles.py 不在本工具旁边", EXIT_USAGE)
    value, error = roles.resolve_role_executor(config, role)
    if error is not None:
        raise DispatchError(error["message"], error["code"])
    return value, False


def _binding_drift_note(config: Dict[str, Any], role: str, record: Dict[str, Any]) -> Optional[str]:
    """已有版本记录、而当前绑定与它不同时的提示；只读配置，不运行任何 CLI。"""
    roles = _kit_roles_module()
    if roles is None:
        return None
    value, _error = roles.resolve_role_executor(config, role)
    keep = "%s/%s · thinking %s" % (record["provider"], record["model"], record["thinking"])
    if value is None:
        return "当前没有可用的 %s 绑定；本版本沿用版本记录（%s）" % (role, keep)
    if any(value[key] != record[key] for key in ("provider", "model", "thinking")):
        return "%s 绑定已改为 %s/%s · thinking %s（profile %s）；本版本沿用 %s；要用新绑定，出新版本合同" % (
            role, value["provider"], value["model"], value["thinking"], value["profile"], keep)
    return None


def _written_binding_note(config: Dict[str, Any], resolved: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """写死模型的合同（D4）：配置了 execution 的 headless 绑定、而它的 provider、model、thinking 有任何一项与合同解析出的
    不同时，打 NOTE 并返回 meta 的 executor_binding_note；否则 None。

    只读配置，不运行 CLI，从不阻塞。配置里没有 v3 键时不导入 kit_roles（D12）；v3 键校验不过（含疑似凭据，D9）时不比较。
    """
    if not any(key in config for key in V3_CONFIG_KEYS):
        return None
    roles = _kit_roles_module()
    if roles is None or roles.config_errors(config):
        return None
    binding = roles.binding_tuple(config, "execution")
    if binding is None:
        return None
    mode, profile_id, _runtime, _adapter, provider, model, thinking = binding
    if mode != "headless" or not provider or not model:
        return None
    if (provider, model, thinking) == (resolved.get("provider"), resolved.get("model"), resolved.get("thinking")):
        return None
    print("NOTE  合同写死执行模型 %s/%s · thinking %s；execution 绑定是 %s/%s · thinking %s（profile %s），本次按合同"
          % (resolved.get("provider"), resolved.get("model"), resolved.get("thinking"), provider, model, thinking,
             profile_id))
    return {"role": "execution", "profile": profile_id,
            "binding": {"provider": provider, "model": model, "thinking": thinking}}


def _publish_binding_record(repo: "Repo", role: str, frozen_json: bytes, frozen_contract: Dict[str, Any],
                            config: Dict[str, Any], config_bytes: Optional[bytes], task_id: str, version: int,
                            attempt_no: int) -> Dict[str, Any]:
    """冻结合同之后发布或读取版本记录（D5 第 4 步）：已有就校验后采用；没有就用冻结的合同与同一份配置字节构造，
    以不覆盖的方式发布，发布失败（别人抢先）就重新读取胜者。最后统一核对合同哈希、环境变量与允许列表。"""
    rel = binding_record_rel(task_id, version)
    contract_sha = hashlib.sha256(frozen_json).hexdigest()
    with TaskLock(repo, task_id):  # 只为减少争用；唯一性由 publish_new 的不覆盖保证
        record = load_binding_record(repo, task_id, version)
        if record is None:
            roles = _kit_roles_module()
            if roles is None:
                raise BindingRecordError("合同按角色写 executor，但 scripts/kit_roles.py 不在本工具旁边", EXIT_USAGE)
            value, error = roles.resolve_role_executor(config, role)
            if error is not None:
                raise BindingRecordError(error["message"], error["code"])
            candidate = dict(value, contract_json_sha256=contract_sha, created_at=utc_now(),
                             created_by_attempt="attempt-%03d" % attempt_no,
                             config_sha256=hashlib.sha256(config_bytes).hexdigest() if config_bytes is not None else None)
            data = (json.dumps(candidate, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")
            try:
                published = publish_new(repo.root / rel, data)
            except OSError as exc:
                raise BindingRecordError("版本记录写不进去（%s）：%s；.agent/runs 所在的文件系统要支持不覆盖的原子发布"
                                         % (rel, exc), EXIT_BLOCKED)
            record = candidate if published else load_binding_record(repo, task_id, version)
            if record is None:
                raise BindingRecordError("版本记录发布失败、又读不到（%s）" % rel, EXIT_DRIFT)
    if record.get("contract_json_sha256") != contract_sha:
        raise BindingRecordError("合同 v%d 的字节与首次派遣时不同（版本记录 %s）：已派遣的版本不能改，出新版本合同"
                                 % (version, rel), EXIT_DRIFT)
    try:
        resolve_bound_executor(frozen_contract, record, config)  # 对最终选定的记录重做两项检查（闸一第 3 轮 S1）
    except BindingRecordError:
        raise
    except DispatchError as exc:
        raise BindingRecordError(str(exc), exc.code)
    return record


def binding_record_problems(repo: "Repo", run_dir: Path, meta: Dict[str, Any]) -> List[str]:
    """run 之前的 G0（D5）：按角色写的合同（看冻结的 contract.json，不看 meta 有没有字段）必须带版本记录的副本，
    且记录在推得出的路径上、没有链接、与副本逐项相同、合同哈希一致。"""
    raw = read_json_or(run_dir / "contract.json", {})
    raw = raw if isinstance(raw, dict) else {}
    if executor_class(raw.get("executor")) != "role":  # 写死与旧合同不读绑定：meta 里出现绑定字段就是被改过（闸二第 3 片 B1）
        return ["不是按角色写的合同，meta.json 却有 executor_binding"] if "executor_binding" in meta else []
    binding = meta.get("executor_binding")
    if not isinstance(binding, dict):
        return ["按角色写的合同缺少 meta.json 的 executor_binding"]
    task_id, version = meta.get("task_id"), meta.get("plan_version")
    if not (isinstance(task_id, str) and TASK_ID_RE.match(task_id)) or isinstance(version, bool) \
            or not isinstance(version, int) or task_id != raw.get("task_id") or version != raw.get("plan_version"):
        return ["meta.json 的 task_id、plan_version 与冻结的合同不一致，推不出版本记录的路径"]  # 闸二第 3 片 S2
    rel = binding_record_rel(task_id, version)
    try:
        record = load_binding_record(repo, task_id, version)
    except BindingRecordError as exc:
        return [str(exc)]
    if record is None:
        return ["版本记录不存在：%s" % rel]
    if {key: value for key, value in binding.items() if key != "record_path"} != record:
        return ["版本记录与 meta.json 里的副本不一致：%s" % rel]
    if record.get("contract_json_sha256") != meta.get("contract_json_sha256"):
        return ["版本记录对应的合同哈希与这次 attempt 不同：%s" % rel]
    return []


def attempt_executor(run_dir: Path, fallback: Any) -> Any:
    """一次 attempt 的执行模型（D5 的读回收口）：executor.json；没有时用 meta 里版本记录的副本补 provider、model、
    thinking，tools 与 context_files 取自合同；再没有，就是调用处原来的后备值。"""
    # 读回的值进摘要、复审骨架、提交尾注：按现在的规则脱敏，旧规则下留下的副本也一样（闸二总复核 S2）
    executor = read_json_or(run_dir / "executor.json", None)
    if isinstance(executor, dict):
        return redact_obj(executor)
    meta = read_json_or(run_dir / "meta.json", {})
    binding = meta.get("executor_binding") if isinstance(meta, dict) else None
    if not isinstance(binding, dict) or frozen_executor_class(run_dir) != "role":  # 类别看冻结合同（闸二第 3 片 B1）
        return redact_obj(fallback)
    raw = read_json_or(run_dir / "contract.json", {})
    contract_executor = normalize_contract(raw).get("executor") if isinstance(raw, dict) else None
    merged = {key: value for key, value in contract_executor.items() if key != "role"} \
        if isinstance(contract_executor, dict) else {}
    merged.update({key: binding.get(key) for key in ("provider", "model", "thinking")})
    return redact_obj(merged)


def frozen_executor_class(run_dir: Path) -> str:
    """attempt 冻结合同（contract.json）的 executor 类别。run、G0、读回与摘要都按它判断，不看 meta 里有没有绑定字段
    （闸二第 3 片 B1）。"""
    raw = read_json_or(run_dir / "contract.json", {})
    return executor_class(raw.get("executor") if isinstance(raw, dict) else None)


def attempt_adapter(run_dir: Path) -> str:
    """第 212 轮（执行端迁 Quizs 阶段 D4）：attempt 的执行载体。冻结合同按角色写、meta 里版本记录的副本写 adapter quizs 才是
    "quizs"，别的（写死与旧式合同、pi 的绑定）都是 "pi"。collect 按它选事件流的摘要；status、run-health、gates 与摘要的字样
    （第 D5 轮）共用这一个标记。"""
    meta = read_json_or(run_dir / "meta.json", {})
    binding = meta.get("executor_binding") if isinstance(meta, dict) else None
    role = frozen_executor_class(run_dir) == "role"
    return "quizs" if role and isinstance(binding, dict) and binding.get("adapter") == "quizs" else "pi"


def carrier_label(run_dir: Path) -> str:
    """第 213 轮：G1、摘要与恢复收集里怎么称呼执行端的进程：pi 照旧写 Pi，Quizs 写 quizs。"""
    return "quizs" if attempt_adapter(run_dir) == "quizs" else "Pi"


def executor_source_text(run_dir: Path, meta: Dict[str, Any]) -> str:
    """摘要的“执行模型来源”一行（D5）；按现在的规则脱敏，旧规则下留下的副本也一样（闸二总复核 S2）。"""
    return redact_secrets(_executor_source_text(run_dir, meta))


def _executor_source_text(run_dir: Path, meta: Dict[str, Any]) -> str:
    kind = frozen_executor_class(run_dir)
    binding = meta.get("executor_binding")
    if kind == "role":
        if not isinstance(binding, dict):
            return "按角色写，但 meta.json 缺少 executor_binding"
        return "角色绑定 %s（profile %s，runtime %s，方案 %s，配置 sha256 %s，记录 %s）" % (
            binding.get("role"), binding.get("profile"), binding.get("runtime"), binding.get("active_preset") or "无",
            str(binding.get("config_sha256") or "无")[:12], binding.get("record_path"))
    if kind == "written":
        note = meta.get("executor_binding_note")
        if isinstance(note, dict) and isinstance(note.get("binding"), dict):
            other = note["binding"]
            return "合同写死；与当时的 %s 绑定不同（profile %s：%s/%s · thinking %s）" % (
                note.get("role"), note.get("profile"), other.get("provider"), other.get("model"), other.get("thinking"))
        return "合同写死"
    return "合同，缺的项由环境变量 PI_EXEC_* 补上"


# ---------------------------------------------------------------------------
# 执行说明
# ---------------------------------------------------------------------------

INSTRUCTION_TEMPLATE = """# 执行说明（调度器生成）

你是本任务的 Pi 执行器。前面附带的 plan.md 是已经审阅的任务合同，本说明只补充运行事实与报告格式；二者冲突时停止并报告。

## 运行事实
- 任务：{task_id} · 合同版本 v{version} · {attempt_id}
- 工作目录：{work_dir}（独立 worktree，基线 {base}）
- 可用工具：{tools}
- 单轮时限：{timeout} 秒，到时会被强制终止，未完成的自检与报告都会丢失。你看不到已用时间：开始时用 shell 记下时间（例如 `date +%s`）；之后每次开跑一条合同检查之前、每次动手修一个新发现的问题之前，都先用 `date +%s` 算出已用时间。用时过半前应开始修改文件，不要在动手前长时间推演；剩余不到五分之一时停止扩展，转入收尾：不再开新的修改，来不及修的问题，相关 DoD 标 not_done、在 note 里写明，executor_status 写 partial；最后一次改动之后已经通过的检查不要重跑，与改动无关的检查也不必为求稳再跑（attempt 结束后调度器会在固定候选上重跑合同的全部检查）；一条检查跑多久以这一轮实测的用时为准；这一轮还没跑过的，看机器合同摘要里的实测用时；剩下的时间跑不完就不开跑、在报告里写明，不要用比实测用时短的 `timeout` 截着跑；结束时留出写执行报告的几分钟。

## 必须遵守
1. 只修改合同 Scope 允许的文件；需要越界、需要新增依赖或需要远程写入时，停止并在报告中说明。
2. 不修改合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/ 与 scripts/pi_dispatch.py、scripts/dispatch-pi.sh。
3. 不删除、跳过或弱化测试与断言来获得通过。
4. {commit_rule}不要用 git stash、git checkout -- 或 git reset 临时撤掉自己的改动来对比基线行为：恢复一旦失败，改动就会丢失。确实需要对比时，在报告中说明，由验收端在基线副本上运行。
5. 不访问工作目录之外的路径，包括主仓库、其他 worktree、家目录与系统目录（例如不要用 `ls /usr/bin/python3*` 查找解释器，直接用 PATH 上的命令）。唯一的例外是临时文件，只用来存放测试或命令的中间产物：测试框架管理的临时目录（例如 pytest 的 tmp_path）可以使用；确需在命令里新建临时目录时，只能写成 `T=$(mktemp -d)`，并以 `rm -rf "$T"` 作为这条命令的最后一步，删除之后不再接任何命令（`date`、`git status` 这类只读命令也不要接，需要时另起一条命令）；不要切换到其中运行命令，也不要读写其他工作目录之外的路径。需要截短输出时，照抄“机器合同摘要”里每条检查的“自检照抄”写法：bash 的写法以 `set -o pipefail;` 开头，管道的退出码就是被测程序自己的退出码；自己临时写的测试命令要接 `| tail` 之类的管道时，开头同样加 `set -o pipefail;`。不要把输出写到 `/tmp/v01.txt` 这类固定路径。不读取、打印或写入任何凭据。读写工作目录中的文件一律使用相对路径（工具的当前目录就是工作目录），不要手写绝对路径——手写的长路径容易拼错而落到工作目录之外；`"$T"` 这样运行时生成的临时路径不受此限。plan.md 与本说明已随消息附上，不需要再去读取它们的原始文件。
6. 遇到未定义行为、需求冲突、基线不符或环境缺失：停止并报告，不要猜测。合同内部前后矛盾（例如行为说明、步骤、DoD 或测试要求对同一行为说法不同）也属于需求冲突，不要自行选定一种解释当作完成。其余部分能独立完成时可以继续，但要把两处原文、你暂时采用的做法和理由写进报告的 `contract_conflicts`，并把相关 DoD 标为 blocked。合同没有写死、需要你自己定的地方（某个边界算不算、出错时走哪条路、两种读法都说得通时选哪一种）不算矛盾：按最合理的读法继续，并写进报告的 `interpretations`。
{self_check_rule}
8. 验收端会在固定候选上做变异检查（mutate），你不需要自己做突变反测；确要临时改坏文件验证测试时，备份放在工作目录内（例如 `x.ts.orig`），同一条命令里改回并删除备份，不要用系统临时目录。
9. 合同要求编写测试时，每个拒绝反例先验证合法基线，再只改受测条件并断言具体错误；避免另一条规则提前拒绝而掩盖缺口。比较摘要时固定其余字段，分别验证每个语义字段；非空、partial 等有不同分支的形态按合同分别覆盖。只从非法输入得到异常、或测试数量增加，不代表目标规则已被保护。
10. 传给带依赖数组的 hook（useEffect、useCallback、自写的 useXxx(fn)）的函数与对象要引用稳定，重构挪位置时保住原来的 useCallback/useMemo。出现“act 里卡住、单文件超时、工作进程内存一路涨”时，先查依赖数组里有没有每次渲染新建的值（T074 的 attempt-001：PagedEvents 丢了 useCallback，useFilePages 的 effect 一跑就清空重读，无限循环，当天 4 次内存告急）。
11. plan.md 末尾有内核追加的 Rework 一节（基线是上一轮某个 attempt 的候选，你接着它改）时：交差之前跑 `git diff --stat HEAD` 与 `git status --short`，核对相对接手的候选改了哪些文件、多少行。Rework 一节与合同没要求的改动（挪注释、整份重写、顺手改别处）先还原；确要留下的，在执行报告的 `interpretations` 里逐个写明为什么（T080 的 attempt-005 接着 attempt-004 改，挪了注释、整份重写一个 300 行的测试，违反了合同的“除四件事以外一个字都不许动”）。
{setup_facts}{previous_attempt}
## 机器合同摘要（调度器据此判定范围与验收）
以下内容由调度器从机器合同（JSON）自动生成。它与 plan.md 有任何不一致时，停止并在报告中指出，不要自行选择其一。

{machine_summary}

## 最后一条消息必须是执行报告
只输出一份报告：先用中文逐项说明 DoD（{dod_ids}）的完成情况、运行过的自检命令与结果、合同中的矛盾与你的处理、遗留问题与阻塞原因；
然后给出一个 JSON 代码块，字段如下（自检结果属于自述，最终验收由验收端独立完成）。
`contract_conflicts` 的每一项写成 `{{"quotes": ["合同原文 1", "合同原文 2"], "adopted": "暂时采用的做法", "reason": "理由"}}`；没有矛盾时保留空列表。
`interpretations` 列出合同没有写死、由你自己定下的做法，每一项写成 `{{"quote": "合同原文或条目号", "adopted": "你采用的做法", "reason": "理由"}}`；命名、函数拆分这类实现细节不算，没有就保留空列表。验收端会把它和你在推理里说过的取舍逐条对照：

```json
{{
  "task_id": "{task_id}",
  "plan_version": {version},
  "attempt_id": "{attempt_id}",
  "executor_status": "completed | blocked | partial",
  "changed_files": ["相对路径"],
  "self_checks": [{{"id": "V01", "command": "实际命令", "reported_exit_code": 0, "summary": "关键输出"}}],
  "dod": [{{"id": "D01", "status": "done | not_done | blocked", "note": "说明"}}],
  "contract_conflicts": [],
  "interpretations": [],
  "unresolved_questions": [],
  "limitations": []
}}
```
"""


def setup_facts_text(setup_results: Sequence[Dict[str, Any]]) -> str:
    """把 prepare 阶段 setup 的结果写给执行器：它看不到 prepare 的日志，否则只能猜依赖有没有装好。"""
    if not setup_results:
        return ""
    lines = ["", "## 准备阶段已经做过的事（prepare）"]
    for item in setup_results:
        argv = item.get("argv") or []
        command = subprocess.list2cmdline(argv) if IS_WINDOWS else " ".join(shlex_quote(a) for a in argv)
        lines.append("- %s `%s`（cwd %s）：%s，退出码 %s。不必重跑。"
                     % (item.get("id"), command, item.get("cwd", "."), "已通过" if item.get("passed") else "失败",
                        item.get("exit_code")))
    return "\n".join(lines) + "\n"


#: 第 182 轮：上一次 attempt 写到输出上限被截断、一个文件也没改时，这一次的执行说明加的一段（见 previous_attempt_text）。
TRUNCATED_ATTEMPT_NOTE = ("\n## 上一次 attempt（{previous}）\n"
                          "- 输出写到上限被截断（stopReason=length），一个文件也没改，也没交报告：输出全花在了推演上。\n"
                          "- 这一次先照合同把实现落地、跑自检，再写报告。合同或测试有说不通的地方，照合同写，记进报告的 "
                          "contract_conflicts，不要反复推演；报告从简。\n")


def previous_attempt_text(run_dir: Path) -> str:
    """第 182 轮：同一任务里编号紧挨着的上一次 attempt 写到输出上限被截断（事件流最后 stopReason=length）、一个文件也
    没改，就在执行说明里加 TRUNCATED_ATTEMPT_NOTE。11-16 T047 的 attempt-001 输出 19.4 万 token 全花在推演门禁与合同的
    矛盾上，一行没写；之前 T012 的 attempt-004、T024 的 attempt-001 也一样。执行器看不到协调人的信，只读合同与这份说明。
    别的情况返回空串，执行说明一字不变。"""
    match = re.fullmatch(r"attempt-([0-9]+)", run_dir.name)
    if not match or int(match.group(1)) < 1:
        return ""
    previous = run_dir.parent / ("attempt-%03d" % (int(match.group(1)) - 1))
    summary = read_json_or(previous / "events-summary.json", {})
    if not isinstance(summary, dict) or summary.get("final_stop_reason") != "length":
        return ""
    if read_json_or(previous / "changes.json", None) != []:
        return ""
    return TRUNCATED_ATTEMPT_NOTE.format(previous=previous.name)


def render_instruction(meta: Dict[str, Any], contract: Dict[str, Any], executor: Dict[str, Any],
                       timeout: int, extra_protected: Sequence[str] = (),
                       setup_results: Sequence[Dict[str, Any]] = (), measured: Optional[Dict[str, int]] = None,
                       previous_attempt: str = "", template: str = INSTRUCTION_TEMPLATE,
                       self_check_line: Optional[Callable[..., Optional[str]]] = None) -> str:
    """执行说明的全文。template 与 self_check_line 只给 Quizs 版用（第 211 轮，render_quizs_instruction）：换一份模板、换摘要里
    每条检查下面那一行，字段照旧在这里算；pi 用缺省值，一字不变。"""
    tools = executor["tools"]
    has_shell = bool({"bash", "powershell"} & set(tools))
    actions = contract["authorization"]["executor"]
    commit_rule = ("可以在 worktree 中创建本地提交，但不得推送、合并或部署。" if "local_commit" in actions
                   else "不提交、推送、合并或部署；保持 HEAD 为基线提交。")
    if has_shell and "local_test" in actions:
        ids = ", ".join(c["id"] + "（只跑相关部分）" if long_check(c, measured) else c["id"]
                        for c in contract["checks"]) or "（合同未列出）"
        self_check_rule = ("7. 完成后运行合同 Validation commands 中与改动相关的检查（%s），如实记录结果；"
                           "不需要每改一行都跑全量测试。必要检查通过且没有新增修改或未解决问题后，转入执行报告；"
                           "不要自行扩大到无关全仓测试。变异检查（故意改坏实现来检验测试）默认由验收端执行；"
                           "只有合同明确列出变异命令和目标范围时才能运行，local_test 本身不授权额外变异，"
                           "临时修改后恢复也不能突破 Scope。时间不足时报告未运行项与剩余工作，不得声称通过。") % ids
    else:
        self_check_rule = "7. 你没有可用的 shell 工具或未获自检授权：不要声称运行过测试，检查由验收端执行。"
    dod_ids = ", ".join(d.get("id", "?") for d in contract["definition_of_done"])
    self_check_tools = tools if has_shell and "local_test" in actions else ()
    return template.format(
        task_id=meta["task_id"], version=meta["plan_version"], attempt_id=meta["attempt_id"],
        work_dir=meta["worktree"], base=meta["base_sha"], tools=",".join(tools), timeout=timeout,
        commit_rule=commit_rule, self_check_rule=self_check_rule, dod_ids=dod_ids,
        setup_facts=setup_facts_text(setup_results), previous_attempt=previous_attempt,
        machine_summary=machine_summary(contract, extra_protected, self_check_tools, measured, self_check_line))


def measured_check_seconds(runs: Path, checks: Sequence[Dict[str, Any]]) -> Dict[str, int]:
    """每条检查跑完的实测用时里最长的一次（第 120 轮）：本任务 baseline 与各 attempt 的 checks.json 里，同 id、
    同 argv、同 cwd、没超时、退出码等于期望的。基线上预期失败的检查很快就失败，那次的用时不算。
    取最长而不取最近：估长了最多少跑一条能跑完的检查（内核事后反正全跑），估短了开跑之后被时限掐断。
    T021 的 attempt-001 开跑 R01 之前不知道它要跑十几分钟（baseline 与 attempt 上实测 671–973 秒）。"""
    wanted = {c["id"]: (c["argv"], c.get("cwd", ".")) for c in checks}
    longest: Dict[str, float] = {}
    for path in list(runs.glob("baseline/*/checks.json")) + list(runs.glob("attempt-*/checks/*/checks.json")):
        for item in read_json_or(path, {}).get("results") or []:
            if (wanted.get(item.get("id")) != (item.get("argv"), item.get("cwd", ".")) or item.get("timed_out")
                    or item.get("exit_code") != item.get("expected_exit_code") or item.get("wall_seconds") is None):
                continue
            longest[item["id"]] = max(longest.get(item["id"], 0.0), float(item["wall_seconds"]))
    return {cid: int(round(seconds)) for cid, seconds in longest.items()}


#: 自检照抄的写法保留的输出行数（2.10.0）。
SELF_CHECK_TAIL_LINES = 40
#: 第 183 轮：实测最长用时到这么多秒的检查（全量回归一类），执行器不跑全量（见 long_check）。
LONG_SELF_CHECK_SECONDS = 600
#: 第 183 轮：长检查在机器合同摘要里替代自检照抄的一行。
LONG_CHECK_NOTE = ("    这条实测要跑 %d 秒，验收端一定会在固定候选上跑全量：你不跑全量，只挑其中和你的改动相关的部分跑"
                   "（例如引用了你改动文件的那几份测试文件），报告里写明跑了哪些")


def long_check(check: Dict[str, Any], measured: Optional[Dict[str, int]]) -> bool:
    """第 183 轮：这条检查实测要跑 LONG_SELF_CHECK_SECONDS 秒以上，执行说明叫执行器只跑和改动相关的部分。验收端反正会在
    固定候选上跑全量；执行器照“必要”二字自己跑全量回归，ThemisTally 的 T043 起 9 次 attempt 每次花掉 1634–3403 秒、
    占用时 33%–92%，T048 合同里 R01 的时限（2820 秒）比整次 attempt（2700 秒）还长，第二批被它自设的时限掐断。
    没实测过的不算：合同的时限常常放得很宽（npm test 写 1800 秒，实测 20 秒）。"""
    cid = check["id"]
    return isinstance(cid, str) and (measured or {}).get(cid, 0) >= LONG_SELF_CHECK_SECONDS


def self_check_command(check: Dict[str, Any], tools: Sequence[str]) -> Optional[str]:
    """执行器自检照抄的写法（2.10.0）：截短输出，退出码仍是被检查程序自己的。

    kit-install a001：20 条掩盖退出码的命令里 12 条是照抄合同的检查命令、再接 `2>&1 | tail -N`，执行说明里那句
    合规写法没有挡住。这里直接给出现成的写法：bash 开 pipefail（摘要的检测把它算作合规）；只有 PowerShell 时
    打印 $LASTEXITCODE。没有 shell 时没有写法。
    """
    argv = [str(a) for a in check["argv"]]
    env = check.get("env") or {}
    cwd = str(check.get("cwd", "."))
    here = cwd in ("", ".", "./")
    if "bash" in tools:
        assign = "".join("%s=%s " % (key, shlex_quote(str(value))) for key, value in sorted(env.items()))
        return "set -o pipefail; %s%s%s 2>&1 | tail -n %d" % (
            "" if here else "cd %s && " % shlex_quote(cwd), assign, " ".join(shlex_quote(a) for a in argv),
            SELF_CHECK_TAIL_LINES)
    if "powershell" in tools:
        quote = lambda value: "'%s'" % value.replace("'", "''")  # noqa: E731
        assign = "".join("$env:%s = %s; " % (key, quote(str(value))) for key, value in sorted(env.items()))
        return '%s%s& %s 2>&1 | Select-Object -Last %d; "exit=$LASTEXITCODE"' % (
            "" if here else "Set-Location %s; " % quote(cwd), assign, " ".join(quote(a) for a in argv),
            SELF_CHECK_TAIL_LINES)
    return None


def machine_summary(contract: Dict[str, Any], extra_protected: Sequence[str] = (), tools: Sequence[str] = (),
                    measured: Optional[Dict[str, int]] = None,
                    self_check_line: Optional[Callable[..., Optional[str]]] = None) -> str:
    scope = contract["scope"]

    def listing(values: Sequence[str]) -> str:
        return "、".join("`%s`" % v for v in values) if values else "无"

    lines = [
        "- 允许修改：%s" % listing(scope["allowed_modified_files"]),
        "- 允许新增：%s" % listing(scope["allowed_new_files"]),
        "- 允许删除：%s" % listing(scope["allowed_deleted_files"]),
        "- 额外禁止：%s；另外始终禁止合同、代理规则、.agent/、.agents/、.claude/、.codex/、.pi/ 与调度脚本" % listing(scope["forbidden_paths"]),
        "- 本仓库只读的路径：%s" % listing(list(extra_protected)),
        "- 依赖变更：%s" % scope["dependency_changes"],
        "- 执行器授权：%s" % ", ".join(contract["authorization"]["executor"]),
        "- 验收检查（由验收端在固定候选上独立运行）：",
    ]
    base_notes = {
        # 合同 Markdown 写“基线应失败 / 基线应通过”，那是给验收端的说明；执行器按字面读容易误解成
        # “这条检查应该失败”。这里写成完成后的要求。
        "fail": "；基线上预期失败（用来证明修复），你完成后它必须通过",
        "pass": "；基线上已通过（回归保护），完成后仍须通过",
    }
    for check in contract["checks"]:
        expected = check.get("expected_exit_code", 0)
        seconds = (measured or {}).get(check["id"])
        lines.append("  - %s%s：`%s`（cwd %s，超时 %ss%s%s%s）" % (
            check["id"], "（必要）" if check.get("required", True) else "",
            subprocess.list2cmdline(check["argv"]) if IS_WINDOWS else " ".join(shlex_quote(a) for a in check["argv"]),
            check.get("cwd", "."), check["timeout_seconds"], "，实测最长 %s 秒" % seconds if seconds is not None else "",
            "，期望退出码 %s" % expected if expected != 0 else "", base_notes.get(check.get("expect_on_base", "any"), "")))
        if self_check_line is not None:
            # 第 211 轮：Quizs 版每条检查下面那一行由它自己定（quizs_self_check_line），pi 的写法不用
            line = self_check_line(check, tools, measured)
            if line:
                lines.append(line)
            continue
        form = self_check_command(check, tools)
        if form and long_check(check, measured):
            lines.append(LONG_CHECK_NOTE % seconds)
        elif form:
            # 2.10.0：执行器照抄合同的检查命令再接管道，退出码就成了 tail 的；给出现成的截短写法。
            lines.append("    自检照抄：`%s`" % form)
    return "\n".join(lines)


def shlex_quote(value: str) -> str:
    import shlex

    return shlex.quote(value)


# ---------------------------------------------------------------------------
# Quizs 版执行说明（第 211 轮，执行端迁 Quizs 阶段 D3；TS 那一份是 @themis/dispatcher/instruction-quizs）
# ---------------------------------------------------------------------------
# 执行端走 Quizs 的工作区模式时写进 instruction.md 的说明、机器合同摘要里每条检查的自检包装，与交给 --system-append 的 system.md
# （第 D4 轮接上）。pi 的模板一字不动：在它的各行上换掉与载体有关的几行，其余逐字沿用，字段照 render_instruction 算。

#: 执行端在 Quizs 上由调度器定的两个上限（设计第 2 节；起进程时照这两个值传 --max-command-denials 与输出上限，说明里的数也从这里来）：
#: 一轮里被拒的命令批次（再被拒一次回合就结束）、一条命令的原始输出字节（超过就结束整个回合）。argv 与 write 的上限是 Quizs 自己定死的
QUIZS_EXEC_COMMAND_DENIALS, QUIZS_EXEC_RAW_OUTPUT_BYTES = 12, 4194304
#: 第 220 轮：参数格式错被整批退回的次数，第 17 次结束回合（起进程时传 --max-format-recoveries，说明里的数也从这里来；16 是 Quizs 的
#: 上限）。T072 的执行回合 134 次请求里格式错 5 次，4 次是把 argv 写成 command 字符串，第 5 次撞上原来的 4 次结束了回合（PROVIDER_FORMAT）
QUIZS_EXEC_FORMAT_RECOVERIES = 16
#: Quizs 版在 pi 模板上改的几行：键是 pi 模板里那一行的开头（各对上恰好一行，对不上导入时就报错），值是换上去的几行，None 是 pi
#: 原来那一行。占位符同 pi 的模板，另加 {reserve_minutes}：只剩这么多分钟时 Quizs 收回工具（live plan 的 final_response_reserve_ms）
QUIZS_INSTRUCTION_EDITS: Dict[str, Tuple[Optional[str], ...]] = {
    "你是本任务的 Pi 执行器。": (
        "你是本任务的执行器，在 Quizs 的工作区模式下运行。这条消息的前一部分是 plan.md，是已经审阅的任务合同；本说明只补充运行事实与"
        "报告格式；二者冲突时停止并报告。",),
    "- 单轮时限：": (
        "- 单轮时限：{timeout} 秒，到时整个回合被终止，未完成的自检与报告都会丢失；只剩 {reserve_minutes} 分钟时 Quizs 收回工具，只收"
        '最后回答。你看不到已用时间：开始时用 bash 跑 `["python","-c","import time;print(int(time.time()))"]` 记下当时的秒数；'
        "之后每次开跑一条合同检查之前、每次动手修一个新发现的问题之前，都先这样取一次，算出已用时间。用时过半前应开始修改文件，不要在动手"
        "前长时间推演；剩余不到五分之一时停止扩展，转入收尾：不再开新的修改，来不及修的问题，相关 DoD 标 not_done、在 note 里写明，"
        "executor_status 写 partial；最后一次改动之后已经通过的检查不要重跑，与改动无关的检查也不必为求稳再跑（attempt 结束后调度器会在"
        "固定候选上重跑合同的全部检查）；一条检查跑多久以这一轮实测的用时为准；这一轮还没跑过的，看机器合同摘要里的实测用时；剩下的时间"
        "跑不完就不开跑、在报告里写明，不要把自检包装里的 timeout 改得比实测用时短来截着跑；工具被收回之前把要跑的都跑完，收回之后只能交"
        "执行报告。",
        "",
        "## 这一轮的工具（Quizs 的工作区模式）",
        "- bash 收的是 argv 数组（至多 64 项，每项至多 4096 字节），参数只有 argv 这一个，没有 command 这类字符串参数；只在工作目录的根上"
        "运行，没有 shell：管道、重定向、&&、cd、变量都没有，也跑不了 ls、cat、head、grep、rm 这类命令。看文件用 read、grep、find、ls；"
        "改文件用 edit、write。",
        "- bash 只收这几种：`python -m pytest …`（只认报告类选项，-q、-rfE 都行）、`python -c 代码`、`python 文件.py …`、"
        "`node 文件.mjs …`（文件都在工作目录里），与只读的 git（status、log、diff、show、rev-parse、ls-files）。要在别的目录跑，"
        "或者跑 npm、bun、npx，只能照抄“机器合同摘要”里的自检包装：它是一个 `python -c` 的 argv，在里面切到检查的目录、起检查的程序。",
        "- 删除、改名用 `python -c` 调 os.remove、os.replace，只动 Scope 允许的文件（改名等于删掉旧名、新增新名）；`python -c` 的代码"
        "超过 4096 字节就先写成工作目录里的 .py 文件再跑，这类临时文件交付前也这样删掉。write、edit 一次的参数最多 64 KiB（按 UTF-8"
        " 字节算），更大的文件先 write 一部分，再用 edit 接着补。",
        "- git 只读：提交、暂存、stash、checkout、reset 都会被拒。",
        "- 被拒的命令什么也没跑，结果里写明被拒的是哪个参数、这里收什么：照它改。一轮里被拒到第 %d 次，回合就结束。参数写错形状（例如把 "
        "argv 写成 command）的那一批调用整批退回，同样什么也没跑，一轮里到第 %d 次也结束回合。一条命令的输出超过 "
        "%d MiB 也会结束整个回合：输出多的检查照抄自检包装，它只印最后 %d 行。"
        % (QUIZS_EXEC_COMMAND_DENIALS + 1, QUIZS_EXEC_FORMAT_RECOVERIES + 1, QUIZS_EXEC_RAW_OUTPUT_BYTES // 1048576, SELF_CHECK_TAIL_LINES),
        '- plan.md 与本说明在只读的 inputs 目录里另有一份：read、grep、find、ls 带上 root "inputs" 就能重读，路径是 plan.md、'
        "instruction.md。",
        "- 不带工具调用的回复都算最后回答，Quizs 收到就结束回合：中途不要只写进度文字，要么调用工具，要么交执行报告。",
        # 第 217 轮：阶段 F 的两份回放（qr-t071、qr-t047）里，t030 与 static-paths 的 junction 用例都在执行域里红、在验收端过
        "- 执行域（低完整性令牌）里符号链接与目录链接（junction）的行为和验收端不同：建不了符号链接，测链接越界的用例（例如静态资源"
        "目录的 junction 指到根外）在这里可能失败、在验收端照常通过。只有这类用例失败、又与你的改动无关时，不要为它改代码，在 "
        "limitations 里写明是哪几条，由验收端在执行域之外复跑。",
        "- AGENTS.md 里给 shell 的写法（临时目录、接管道截短输出这类）在这里不适用，以本节为准。"),
    "4. {commit_rule}": (
        "4. 不提交、推送、合并或部署，保持 HEAD 为基线提交：这里的 git 只读，即使合同授权了 local_commit 也不提交。确实需要对比基线行为"
        "时，在报告中说明，由验收端在基线副本上运行。",),
    "5. ": (
        "5. 不访问工作目录之外的路径，包括主仓库、其他 worktree、家目录与系统目录（直接用 PATH 上的命令，不要去找解释器）。读写工作目录中"
        "的文件一律使用相对路径（工具的当前目录就是工作目录的根），不要手写绝对路径——手写的长路径容易拼错而落到工作目录之外。唯一的例外是"
        "临时文件，只用来存放测试或命令的中间产物：用 pytest 的 tmp_path，或者在 `python -c` 里用 tempfile.TemporaryDirectory()（离开"
        " with 块就删掉）；不要写到固定的临时路径。需要截短输出时，照抄“机器合同摘要”里每条检查的“自检照抄（bash 的 argv）”。不读取、"
        '打印或写入任何凭据。plan.md 与本说明已随消息附上，要重读时用 root "inputs"，不要去找它们的原始文件。',),
    "8. ": (
        "8. 验收端会在固定候选上做变异检查（mutate），你不需要自己做突变反测；确要临时改坏文件验证测试时，备份放在工作目录内（例如 "
        "`x.ts.orig`），在同一个 `python -c` 里改坏、跑测试、改回并删除备份，不要用系统临时目录。",),
    "## 最后一条消息必须是执行报告": ("## 最后回答就是执行报告",),
    "只输出一份报告：": (
        "最后回答恰好是一个 JSON 代码块：第一行是 ```json，最后一行是 ```，前后不写任何文字；不带工具调用的回复都算最后回答，格式不对时"
        " Quizs 只退回让你修一次。",),
    "然后给出一个 JSON 代码块": (
        "DoD（{dod_ids}）的完成情况、运行过的自检命令与结果、合同中的矛盾与你的处理、遗留问题与阻塞原因，都用中文写进这个 JSON：总的叙述"
        "写在 `summary`，每条 DoD 的说明写在 `dod[].note`（自检结果属于自述，最终验收由验收端独立完成）。Quizs 收回工具时还没做完的，"
        "executor_status 写 partial，summary 里写清做到了哪一步、还剩什么。字段如下。",),
    # Quizs 不记思考，只记回复的文字；对照用的匹配跑在中途回复上（不含最后回答）
    "`interpretations` 列出": (
        '`interpretations` 列出合同没有写死、由你自己定下的做法，每一项写成 `{{"quote": "合同原文或条目号", "adopted": "你采用的做法", '
        '"reason": "理由"}}`；命名、函数拆分这类实现细节不算，没有就保留空列表。验收端会把它和你在中途回复里写过的取舍逐条对照：',),
    '  "executor_status": ': (None, '  "summary": "中文叙述：DoD 的完成情况、自检与结果、矛盾的处理、遗留问题",'),
}


def _quizs_instruction_template() -> str:
    """pi 的执行说明模板换掉 QUIZS_INSTRUCTION_EDITS 里的那几行。pi 的模板改了、哪个键对不上恰好一行，导入时就报错，免得 Quizs 版
    悄悄漏改或改错了地方。"""
    lines: List[str] = []
    used = dict.fromkeys(QUIZS_INSTRUCTION_EDITS, 0)
    for line in INSTRUCTION_TEMPLATE.split("\n"):
        prefix = next((key for key in QUIZS_INSTRUCTION_EDITS if line.startswith(key)), None)
        if prefix is None:
            lines.append(line)
            continue
        used[prefix] += 1
        lines.extend(line if new is None else new for new in QUIZS_INSTRUCTION_EDITS[prefix])
    stale = [prefix for prefix, count in used.items() if count != 1]
    if stale:
        raise RuntimeError("pi 的执行说明模板变了，Quizs 版对不上这几行：%s" % "、".join(stale))
    return "\n".join(lines)


QUIZS_INSTRUCTION_TEMPLATE = _quizs_instruction_template()
#: 安装依赖的检查（npm、pnpm、yarn、bun 的 ci、install、i）：Setup 已经在 prepare 里、在工作区以 Medium 跑过（执行域的 Low 令牌建不了
#: symlink），执行器不自检，摘要里写这一行
QUIZS_INSTALL_PROGRAMS, QUIZS_INSTALL_COMMANDS = ("npm", "pnpm", "yarn", "bun"), ("ci", "install", "i")
QUIZS_INSTALL_NOTE = "    已在派遣前装好，不自检"
#: 自检包装里那一行 Python（Quizs 以 -I -B -X utf8 起它，当前目录是工作目录的根）：argv[0] 是 python 的换成 sys.executable，别的照
#: shutil.which 找（npm 是 npm.cmd）；环境照内核跑检查时的缺省（child_env 与 _run_command_item：CI、不写 .pyc、UTF-8 模式，Quizs 给的
#: 环境里有就照它）再叠上检查自己的 env，stdin 接空设备；stdout、stderr 合在一起只印最后几行，退出码是被测程序自己的，时限取检查的。
#: 值照 repr 填进来；固定的部分没有反斜杠与双引号，放进 JSON 不用转义
QUIZS_SELF_CHECK_CODE = ("import os,shutil,subprocess,sys;a=%s;a[0]=sys.executable if a[0]=='python' else shutil.which(a[0]) or a[0];"
                         "p=subprocess.run(a,cwd=%s,env={'CI':'1','PYTHONDONTWRITEBYTECODE':'1','PYTHONUTF8':'1',**os.environ,**%s},"
                         "stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=%s);"
                         "print(chr(10).join(p.stdout.decode('utf-8','replace').splitlines()[-%d:]));sys.exit(p.returncode)")
#: system.md（交给 Quizs 的 --system-append）：固定的载体前言；执行器的 context_files 是 project 时再附上工作区自己的规则文件（照 Pi
#: 的优先次序取一个，见 _context_file_in）。Quizs 自己不读上下文文件；它读这份文件要求合法的 UTF-8、至多 4 MiB（main.ts 的 readExplicit）
QUIZS_SYSTEM_PREAMBLE = ("# 执行端的系统说明（调度器生成）\n\n"
                         "你是调度器派出的执行器，在 Quizs 的工作区模式下照已经审阅的任务合同修改代码。用户消息的前一部分是 plan.md（任务合同），"
                         "后一部分是执行说明。Quizs 工作区模式的工具是 read、grep、find、ls、edit、write 与收 argv 的 bash（没有 shell），"
                         "这一轮能用哪几个、怎么用，以执行说明为准。最后回答恰好是一个 JSON 代码块，就是执行报告。\n")
QUIZS_SYSTEM_RULES = ("\n## 仓库的规则文件（%s）\n\n"
                      "下面是工作目录里的规则文件，照常遵守；其中给 shell 的写法在这里不适用，以执行说明为准。\n\n")
QUIZS_SYSTEM_MAX_BYTES = 4194304


def render_quizs_instruction(meta: Dict[str, Any], contract: Dict[str, Any], executor: Dict[str, Any], timeout: int,
                             reserve_ms: int, extra_protected: Sequence[str] = (),
                             setup_results: Sequence[Dict[str, Any]] = (), measured: Optional[Dict[str, int]] = None,
                             previous_attempt: str = "") -> str:
    """Quizs 版执行说明的全文。timeout 是交给 Quizs 的截止（设计第 2 节的 E，秒）；reserve_ms 是 live plan 的
    final_response_reserve_ms，只剩这么多时 Quizs 收回工具、只收最后回答，说明里写成分钟（往上取整）。其余同 render_instruction。"""
    template = QUIZS_INSTRUCTION_TEMPLATE.replace("{reserve_minutes}", str(-(-reserve_ms // 60000)))
    return render_instruction(meta, contract, executor, timeout, extra_protected, setup_results, measured, previous_attempt,
                              template=template, self_check_line=quizs_self_check_line)


def quizs_self_check_line(check: Dict[str, Any], tools: Sequence[str], measured: Optional[Dict[str, int]]) -> Optional[str]:
    """Quizs 版机器合同摘要里每条检查下面那一行（machine_summary 的 self_check_line）：没有 bash 或没有自检授权（tools 是空的）时
    不写；安装依赖的检查写 QUIZS_INSTALL_NOTE；实测的长检查同 pi 只跑相关部分；其余给照抄的自检包装。"""
    if "bash" not in tools:
        return None
    if quizs_install_check(check):
        return QUIZS_INSTALL_NOTE
    if long_check(check, measured):
        return LONG_CHECK_NOTE % (measured or {}).get(check["id"])
    return "    自检照抄（bash 的 argv）：`%s`" % quizs_self_check(check)


def quizs_install_check(check: Dict[str, Any]) -> bool:
    """安装依赖的检查：程序是 npm、pnpm、yarn、bun（大小写不论，可以带 .cmd、.exe），-- 之前的参数里有 ci、install 或 i（`npm --prefix
    目录 ci` 也算）。"""
    argv = [str(a) for a in check["argv"]]
    name = argv[0].lower() if argv else ""
    if name.endswith((".cmd", ".exe")):
        name = name[:-4]
    words = argv[1:]
    if "--" in words:
        words = words[:words.index("--")]
    return name in QUIZS_INSTALL_PROGRAMS and any(word in QUIZS_INSTALL_COMMANDS for word in words)


def quizs_self_check(check: Dict[str, Any]) -> str:
    """自检包装：一个 JSON argv ["python","-c",一行代码]，照抄给 Quizs 的 bash，在检查的 cwd 用检查的 env 跑它的 argv（见
    QUIZS_SELF_CHECK_CODE）。值照 repr 写进代码，argv 照紧凑的 json.dumps 写、不转义中文：三套实现逐字节相同。"""
    env = check.get("env") or {}
    code = QUIZS_SELF_CHECK_CODE % (repr([str(a) for a in check["argv"]]), repr(str(check.get("cwd", ".")) or "."),
                                    repr({key: str(value) for key, value in sorted(env.items())}),
                                    repr(check["timeout_seconds"]), SELF_CHECK_TAIL_LINES)
    return json.dumps(["python", "-c", code], ensure_ascii=False, separators=(",", ":"))


def quizs_system_md(work_dir: Path, context_mode: str) -> str:
    """system.md 的全文。规则文件不是合法的 UTF-8、全文超过 QUIZS_SYSTEM_MAX_BYTES 时报 DispatchError，调用方当作预检问题处理。"""
    text = QUIZS_SYSTEM_PREAMBLE
    rules = _context_file_in(work_dir) if context_mode == "project" else None
    if rules is None:
        return text
    try:
        body = rules.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        raise DispatchError("规则文件 %s 不是合法的 UTF-8：Quizs 读不了 system.md" % rules.name) from None
    text += QUIZS_SYSTEM_RULES % rules.name + body
    size = len(text.encode("utf-8"))
    if size > QUIZS_SYSTEM_MAX_BYTES:
        raise DispatchError("system.md 有 %d 字节（规则文件 %s），超过 Quizs 读得进的 %d 字节" % (size, rules.name, QUIZS_SYSTEM_MAX_BYTES))
    return text


# ---------------------------------------------------------------------------
# 摘要
# ---------------------------------------------------------------------------

def write_summary(run_dir: Path, repo: Repo) -> None:
    meta = read_json_or(run_dir / "meta.json", {})
    state = get_state(run_dir)
    run = read_json_or(run_dir / "run.json", {})
    events = read_json_or(run_dir / "events-summary.json", {})
    report = read_json_or(run_dir / "report-status.json", {})
    candidate = read_json_or(run_dir / "candidate.json", {})
    scope = read_json_or(run_dir / "scope.json", {})
    extra = read_json_or(run_dir / "observations.json", {})
    executor = attempt_executor(run_dir, {})
    usage = events.get("usage", {})
    cost = events.get("cost", {})
    yes_no = lambda value: "是" if value else "否"  # noqa: E731
    lines = [
        "# Attempt 摘要：%s v%s · %s" % (meta.get("task_id"), meta.get("plan_version"), meta.get("attempt_id")),
        "",
        "- 状态：**%s**" % state,
        "- 基线：`%s`" % meta.get("base_sha"),
        # 换一台机器复审时，据此知道 attempt 从哪里来（2.4.0）。
        "- 派遣环境：%s · Python %s · 仓库 `%s`" % (meta.get("platform"), meta.get("python"), meta.get("repository")),
        "- 候选树：`%s`（补丁往返校验：%s）" % (candidate.get("tree"), yes_no(candidate.get("patch_roundtrip_verified"))),
        "- 要求的执行模型：%s/%s · thinking=%s · 工具=%s" % (
            executor.get("provider"), executor.get("model"), executor.get("thinking"),
            ",".join(executor.get("tools", []))),
        "- 执行模型来源：%s" % executor_source_text(run_dir, meta),
        "- 实际模型：%s（一致：%s）· 提供商回报的思考级别：%s" % (
            ", ".join("%s/%s" % (m.get("provider"), m.get("model")) for m in events.get("actual_models", [])) or "无",
            yes_no(events.get("model_match")),
            ",".join(events.get("provider_thinking_levels", [])) or "未回报（只能确认请求的级别；映射方式取决于协议）"),
        "- %s 退出码：%s · 用时 %ss / 上限 %ss · 超时：%s · 取消：%s · 残留进程：%s" % (
            carrier_label(run_dir), run.get("exit_code"), run.get("wall_seconds"), run.get("timeout_seconds"),
            yes_no(run.get("timed_out")), yes_no(run.get("interrupted")), run.get("stray_processes")),
        "- 事件流：完整=%s（%s）· 行数 %s · 最终 stopReason=%s · 工具错误 %s · 自动重试 %s · 压缩 %s" % (
            yes_no(events.get("complete")), events.get("terminal_event"), events.get("lines"),
            events.get("final_stop_reason"), events.get("tool_errors"), len(events.get("auto_retries", [])),
            events.get("compactions")),
    ] + quizs_summary_lines(events) + [
        "- 用量：input %s / output %s / cacheRead %s / cacheWrite %s · 费用 %s（%s）" % (
            usage.get("input"), usage.get("output"), usage.get("cacheRead"), usage.get("cacheWrite"),
            "未知" if cost.get("total") is None else cost.get("total"), cost.get("status")),
        "- 执行报告：%s（执行器自述状态：%s）" % (report.get("status"), report.get("executor_status")),
        "- 变更：%s · 越界 %d · 警告 %d" % (
            " ".join("%s%s" % (k, v) for k, v in scope.get("counts", {}).items()),
            len(scope.get("violations", [])), len(scope.get("warnings", []))),
        "",
    ]
    if events.get("problems"):
        lines += ["## 执行完整性问题", ""] + ["- %s" % p for p in events["problems"]] + [""]
    if scope.get("files"):
        lines += ["## 变更文件", "", "| 状态 | 路径 | 范围 |", "|---|---|---|"]
        lines += ["| %s | `%s` | %s |" % (f["status"], f["path"], f["scope"]) for f in scope["files"]]
        lines.append("")
    if scope.get("violations") or scope.get("warnings"):
        lines += ["## 越界与警告", ""]
        lines += ["- 越界 `%s`：%s（%s）" % (v["path"], v["kind"], v["detail"]) for v in scope.get("violations", [])]
        lines += ["- 警告 `%s`：%s（%s）" % (w["path"], w["kind"], w["detail"]) for w in scope.get("warnings", [])]
        lines.append("")
    attention: List[str] = []
    for item in events.get("suspicious_commands", []):
        if item.get("match"):
            attention.append("可疑命令（%s）：命令第 %s / %s 行 `%s`（事件流第 %s 行）"
                             % (item["label"], item["match_line"], item["command_lines"],
                                item["match"].replace("`", "'"), item["event_line"]))
        else:
            attention.append("可疑命令（%s）：`%s`" % (item["label"], item["command"].replace("`", "'")))
    temp_uses = events.get("temp_path_uses", [])
    if temp_uses:
        total_temp_uses = events.get("temp_path_use_count", len(temp_uses))
        attention.append("系统临时路径线索（%d 个命中片段）：逐项按 AGENTS.md 核对写法、用途和工具结果。"
                         "这些是事后扫描线索，不是命令阻断或违规裁定；清理输出或路径当前不存在，不能证明此前未覆盖既有内容"
                         % total_temp_uses)
        for item in temp_uses:
            attention.append("临时路径：事件流第 %s 行，命令第 %s 行 `%s`"
                             % (item["event_line"], item["match_line"], item["match"].replace("`", "'")))
        if total_temp_uses > len(temp_uses):
            attention.append("临时路径摘录已截断：另有 %d 个命中片段未展示，须继续核对 events.jsonl 原始命令；"
                             "events-summary.json 仅保留前 %d 条摘录"
                             % (total_temp_uses - len(temp_uses), len(temp_uses)))
    notes: List[str] = []
    caches = events.get("cache_dir_cleanups", [])
    if caches:
        notes.append("执行器删除了工作副本内的缓存目录（__pycache__ 等，%d 处，例如事件流第 %s 行 `%s`），"
                     "不列为可疑命令" % (len(caches), caches[0]["event_line"],
                                     caches[0]["command"].replace("`", "'")))
    for item in events.get("outside_worktree_paths", []):
        detail = [item["tool"]]
        if item.get("main_repo"):
            detail.append("位于主仓库，G2 不通过")
        if item.get("failed") is True:
            detail.append("调用失败")
        elif item.get("failed") is False:
            detail.append("调用成功")
        if item.get("exists") is False:
            detail.append("路径不存在，可能是手写绝对路径时拼错")
        if item.get("event_line"):
            detail.append("事件流第 %s 行" % item["event_line"])
        if (item.get("occurrences") or 0) > 1:
            detail.append("共 %d 条命令" % item["occurrences"])
        attention.append("工作副本外路径（%s）：`%s`" % ("，".join(detail), item["path"].replace("`", "'")))
    own_reads = sorted({item["path"] for item in events.get("own_run_paths", [])})
    if own_reads:
        notes.append("执行器访问了本 attempt 运行目录中的文件（合同与执行说明）：%s"
                     % "、".join("`%s`" % p for p in own_reads[:5]))
    for path in extra.get("new_ignored_paths", []):
        attention.append("新增被 Git 忽略的路径：`%s`" % path)
    for path in extra.get("unindexable_skipped", []):
        attention.append("候选没有收这个文件：`%s`（Windows 的保留设备名，git 打不开；多半是命令把输出写到了 nul、con "
                         "这类名字）" % path)
    changes = extra.get("main_repo_changes") or {}
    if changes.get("head_changed") and not changes.get("landed"):
        attention.append("运行期间主工作区 HEAD 由 `%s` 变为 `%s`：可能是规划器在批次运行期间集成了其他候选，"
                         "也可能是越界提交" % ((changes.get("head_before") or "?")[:12],
                                          (changes.get("head_after") or "?")[:12]))
    if changes.get("landed"):
        commits = [str(item).replace("`", "'") for item in changes.get("landed_commits") or []]
        notes.append("运行期间主工作区 HEAD 由 `%s` 快进到 `%s`（别的主任务落地或站主合入）：%s%s；随之变化、运行前后都与当时的 HEAD "
                     "一致的文件 %d 个，不是执行器写的" % ((changes.get("head_before") or "?")[:12], (changes.get("head_after") or "?")[:12],
                                               "、".join("`%s`" % item for item in commits[:5]), "等" if len(commits) > 5 else "",
                                               len(changes.get("landed_paths") or [])))
    if changes.get("other_paths"):
        attention.append("运行期间主工作区以下文件发生变化（不在规划路径内，需确认不是执行器写入）：%s"
                         % "、".join("`%s`" % p for p in changes["other_paths"][:10]))
    if changes.get("planner_paths"):
        notes.append("运行期间规划路径有变化（通常是规划器自己编辑合同或复审记录）：%s"
                     % "、".join("`%s`" % p for p in changes["planner_paths"][:10]))
    if extra.get("main_repo_changed") and (changes.get("diff_error") or not changes):
        attention.append("运行期间主工作区的 HEAD 或状态发生变化（可能是并发编辑，也可能是越界写入）；%s"
                         % (changes.get("diff_error") or "未能列出变化的路径"))
    hints = extra.get("review_hints", {})
    for marker in hints.get("skip_markers_added", []):
        attention.append("新增跳过/聚焦标记：`%s`" % marker.replace("`", "'"))
    if hints.get("assertion_lines_removed"):
        attention.append("删除了 %s 行含断言的代码（新增 %s 行）" % (
            hints["assertion_lines_removed"], hints.get("assertion_lines_added")))
    for flag in events.get("stderr_flags", []):
        attention.append("stderr 标记：%s" % flag)
    conflicts = report.get("contract_conflicts") or 0
    # 2.10.0：执行器列出的自定解读（interpretations）也算报告过的取舍。
    declared = conflicts + (report.get("unresolved_questions") or 0) + (report.get("interpretations") or 0)
    if conflicts:
        attention.append("执行器报告了 %d 处合同矛盾或含义不明（executor-report.json 的 contract_conflicts）："
                         "逐条裁定后再下结论；相关实现是执行器的临时选择" % conflicts)
    masked = events.get("masked_exit_commands") or []
    masked_checks = [item for item in masked if item.get("check")]
    if masked_checks:
        # 2.6.1：测试或检查命令的退出码被管道掩盖，报告里的 reported_exit_code 是推断值，复审要关注；
        # 验收证据仍是调度器在固定候选上的 check。
        attention.append("测试或检查命令的退出码被管道掩盖（%d 条，例如事件流第 %s 行 `%s`；另有 %d 条探索命令也如此）："
                         "执行器没有看到被检查程序的退出码，报告里的 reported_exit_code 是推断值，以 check 的结果为准"
                         "（2.10.0 起执行说明给了每条检查的自检照抄写法）"
                         % (len(masked_checks), masked_checks[0]["event_line"],
                            masked_checks[0]["match"].replace("`", "'"), len(masked) - len(masked_checks)))
    elif masked:
        notes.append("掩盖退出码的写法（%d 条命令，例如事件流第 %s 行 `%s`）：管道之后的退出码是最后一个命令的，"
                     "`|| true` 直接抹掉；都不是测试或检查命令"
                     % (len(masked), masked[0]["event_line"], masked[0]["match"].replace("`", "'")))
    leaks = events.get("temp_dirs_without_cleanup") or []
    if leaks:
        notes.append("创建了临时目录、同一条命令里没有清理（%d 条，例如事件流第 %s 行 `%s`）：核对它之后是否被删除"
                     % (len(leaks), leaks[0]["event_line"], leaks[0]["match"].replace("`", "'")))
    interpretation_count = events.get("interpretation_mention_count") or 0
    if interpretation_count:
        first_interpretation = (events.get("interpretation_mentions") or [{}])[0]
        text = "执行器自行宣布了 %d 处解读（例如事件流第 %s 行：“%s”）" % (
            interpretation_count, first_interpretation.get("line"),
            str(first_interpretation.get("excerpt", "")).replace("`", "'")[:160])
        if declared:
            notes.append(text + "；核对它们都在报告的 interpretations / contract_conflicts / unresolved_questions 里")
        else:
            attention.append(text + "；报告的 interpretations、contract_conflicts 与 unresolved_questions 都为空："
                             "这些解读没有被报告（全部摘录见 events-summary.json 的 interpretation_mentions）")
    if report.get("interpretations_missing"):
        notes.append("执行报告没有 interpretations 列表（2.10.0 起报告格式里有）：执行器自定的解读只能从事件流核对")
    mention_count = events.get("ambiguity_mention_count") or 0
    if mention_count:
        first = (events.get("ambiguity_mentions") or [{}])[0]
        text = "执行过程中有 %d 处提到合同的歧义、矛盾或一致性，可能只是在检查，需要核实（例如事件流第 %s 行：“%s”）" % (
            mention_count, first.get("line"), str(first.get("excerpt", "")).replace("`", "'")[:160])
        if declared:
            notes.append(text + "；报告列出了 interpretations / contract_conflicts / unresolved_questions，核对两者是否一致")
        else:
            attention.append(text + "；报告的 interpretations、contract_conflicts 与 unresolved_questions 都为空："
                             "核对执行器是否自行选定了某种解释（全部摘录见 events-summary.json 的 ambiguity_mentions）")
    quizs_attention, quizs_notes = quizs_summary_notes(events)  # 第 213 轮：pi 的摘要两样都是空的
    attention += quizs_attention
    notes += quizs_notes
    decision_lines, decision_attention = _decisions_summary(run_dir)
    attention += decision_attention
    if attention:
        lines += ["## 复审需要关注", ""] + ["- %s" % a for a in attention] + [""]
    if notes:
        lines += ["## 备注", ""] + ["- %s" % n for n in notes] + [""]
    if decision_lines:
        lines += ["## 决策", ""] + decision_lines + [""]
    rel = display_path(run_dir, repo.root)
    lines += ["## 下一步", "", "```bash",
              "bash scripts/dispatch-pi.sh check %s" % rel,
              "```", "",
              "证据文件：events.jsonl、stderr.log、run.json、events-summary.json、candidate.patch、scope.json、executor-report.md。",
              "进程退出码为 0 不代表任务通过；结论以独立检查与复审为准。", ""]
    write_text(run_dir / "summary.md", "\n".join(lines), exclusive=False)


# ---------------------------------------------------------------------------
# 子命令
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# 决策模型（2.6.0）：类型化问题交给 Jev，答案只作提示，门禁永远不读
# ---------------------------------------------------------------------------

#: 本工具所在的 kit 根目录：插件目录按它定位（目标仓库可以用绝对路径调用本工具）。
KIT_ROOT = Path(__file__).resolve().parent.parent
DECISIONS_PLUGIN_DIR = KIT_ROOT / "plugins" / "decisions"
DECISIONS_RECORD = "decisions.jsonl"
#: 发给决策模型的报告正文与事件尾部的上限（字符）；事件文件只读尾部这么多字节。
DECISIONS_REPORT_CHARS = 12000
DECISIONS_TAIL_CHARS = 3000
DECISIONS_TAIL_BYTES = 262144
RUN_HEALTH_ACTIONS = ("keep_waiting", "prepare_next_contract", "collect")


def _decisions_module():
    """scripts/codekit/decisions.py；不在本工具旁边时返回 None（决策功能等同 off，doctor 会说明）。"""
    # 接 ImportError，不只是 ModuleNotFoundError：codekit 包在、decisions.py 不在时，from codekit import decisions 报的是
    # “cannot import name”（ImportError），以前会让 doctor 整个崩掉（TS 迁移 ④b7d 查出）
    try:
        from codekit import decisions as module
    except ImportError:
        try:
            from scripts.codekit import decisions as module
        except ImportError:
            return None
    return module


def battery_link_problem() -> Optional[str]:
    """决策插件的问题清单读之前的链接检查：第一个链接或 junction 的那一级，没有则 None。

    3.0 第一轮（闸二 B1）在 kit_config 写成，用于配置校验、写入门禁与修复提示；运行时加载与 doctor、config show
    的展示也要先查（第一轮的残余，用户 2026-10-18 确认另立任务），所以挪到这里作为唯一实现。
    从 KIT_ROOT 往下逐级查（first_link_component），按字面求相对路径，不 resolve：resolve 会顺着链接走出去，漏掉链接那一级。
    """
    plugin_dir = Path(DECISIONS_PLUGIN_DIR)
    try:
        base: Optional[str] = plugin_dir.relative_to(Path(KIT_ROOT)).as_posix()
    except ValueError:
        base = None

    def first_link(rel: str) -> Optional[str]:
        if base is None:  # 插件目录不在 KIT_ROOT 之下：查插件目录本身与这一项
            for path in (plugin_dir, plugin_dir / rel):
                if is_link_or_junction(path):
                    return str(path)
            return None
        try:
            return first_link_component(Path(KIT_ROOT), "%s/%s" % (base, rel))
        except ValueError:
            return "%s/%s" % (base, rel)

    # 与 verify_battery_lock 的读取顺序相同（闸二第 2 轮 B1）：先读 manifest.json 与 lock.json，再列 questions/、
    # 读其中每个 *.json。每一项连同它的各级上级目录都在读或列之前查过，查过的上级目录不会先被跟随着列举。
    for rel in ("manifest.json", "lock.json", "questions"):
        link = first_link(rel)
        if link is not None:
            return link
    try:
        names = sorted(path.name for path in (plugin_dir / "questions").glob("*.json"))
    except OSError:
        return None  # 列不出来交给 verify_battery_lock 报 battery_drift
    for name in names:
        link = first_link("questions/%s" % name)
        if link is not None:
            return link
    return None


def describe_decisions(module: Any, settings: Any) -> Dict[str, Any]:
    """doctor 与 config show 的决策事实（module.describe）；问题清单经过链接时不读它，battery_lock 记 link。"""
    link = battery_link_problem()
    if link is None:
        return module.describe(settings, DECISIONS_PLUGIN_DIR)
    described = module.describe(settings, None)
    described.update(plugin_dir=str(DECISIONS_PLUGIN_DIR), battery_lock="link",
                     battery_problems=["问题清单经过链接，不读取：%s" % link])
    return described


def decisions_session(config: Dict[str, Any], agent_dir: Optional[Path], record_path: Optional[Path],
                      point: Optional[str] = None, *, strict: bool = False):
    """按 dispatch.config.json 的 decisions 建一个会话；模式 off、模块或插件缺失、决策点未启用时返回 None。

    配置写错是用法错误（DispatchError）：否则每条命令都会悄悄变成 off，而“日志安静”证明不了功能在跑。
    问题清单与插件内容锁不符（2.8.0）时：``strict``（prepare）同样是用法错误，规划端当场修；
    收集证据、变异、等待时本次不问，打印并记一条 ``battery_drift`` 无意见记录，命令照常完成。
    """
    module = _decisions_module()
    if module is None:
        return None
    secret = secret_config_error(config, "decisions")
    if secret is not None:  # 取值不进报错，也不拿去调用决策模型（3.0 第二轮 D9）
        raise DispatchError("dispatch.config.json 的 decisions 无效：%s" % secret, EXIT_USAGE)
    try:
        settings = module.settings_from_config(config, agent_dir, DECISIONS_PLUGIN_DIR)
    except module.DecisionError as exc:
        raise DispatchError("dispatch.config.json 的 decisions 无效：%s" % exc.detail, EXIT_USAGE)
    if not settings.active or (point is not None and point not in settings.points):
        return None
    link = battery_link_problem()
    if link is not None:  # 经过链接就不读，按“与内容锁不符”处理
        detail = "问题清单经过链接，不读取：%s" % link
        if strict:
            raise DispatchError("决策插件的问题清单无效：%s" % detail, EXIT_USAGE)
        _record_battery_drift(settings, record_path, point, detail)
        return None
    try:
        batteries = module.load_locked_batteries(DECISIONS_PLUGIN_DIR)
    except module.DecisionError as exc:
        if exc.code != "battery_drift" or strict:
            raise DispatchError("决策插件的问题清单无效：%s" % exc.detail, EXIT_USAGE)
        _record_battery_drift(settings, record_path, point, exc.detail)
        return None
    session = module.Session(settings, record_path)
    session.batteries = batteries
    return session


def _record_battery_drift(settings, record_path: Optional[Path], point: Optional[str], detail: str) -> None:
    """问题清单与内容锁不符、本次不问：打印一行，并在记录里留一条无意见（summary 与 replay 读得到）。"""
    print("NOTE  决策：问题清单与插件内容锁不符（battery_drift），本次不问决策模型：%s" % detail[:300], flush=True)
    if record_path is None:
        return
    record = {"at": utc_now(), "point": point or "-", "battery_version": None, "battery_sha256": None,
              "mode": settings.mode, "model": settings.model, "status": "no_opinion", "reason": "battery_drift",
              "detail": detail[:300], "answers": {}, "latency_ms": 0, "usage": {}}
    try:
        record_path.parent.mkdir(parents=True, exist_ok=True)
        with open(record_path, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False, sort_keys=True) + chr(10))
    except OSError:
        pass


def decide_report_screen(repo: "Repo", run_dir: Path, contract: Dict[str, Any], events: Dict[str, Any],
                         final_text: str, scope: Dict[str, Any], observations: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """D1：把执行报告、合同要点与调度器自己的观察交给决策模型筛查。只记录，summary 再读记录。"""
    session = decisions_session(repo.config(), repo.agent_dir, run_dir / DECISIONS_RECORD, "report-screen")
    if session is None:
        return None
    report = read_json_or(run_dir / "executor-report.json", {})
    if not isinstance(report, dict):
        report = {}
    plan_md = read_text_or(run_dir / "plan.md")
    dod = []
    for item in contract.get("definition_of_done", []):
        entry = {"id": item.get("id"), "text": item.get("text"), "evidence": item.get("evidence")}
        if item.get("intent"):
            entry["intent"] = item["intent"]
        dod.append(entry)
    scope_spec = contract.get("scope", {}) if isinstance(contract.get("scope"), dict) else {}
    state = {
        "contract_goal": (_md_section(plan_md, "Goal") or "").strip()[:2000],
        "contract_scope": {key: scope_spec.get(key) for key in ("allowed_modified_files", "allowed_new_files",
                                                                "allowed_deleted_files", "forbidden_paths")},
        "definition_of_done": dod,
        "executor_report": {
            "text": final_text[:DECISIONS_REPORT_CHARS],
            "executor_status": report.get("executor_status"),
            "contract_conflicts": len(report.get("contract_conflicts") or []),
            "unresolved_questions": len(report.get("unresolved_questions") or []),
            "interpretations": len(report["interpretations"]) if isinstance(report.get("interpretations"), list) else 0,
        },
        "observations": {
            "changed_files": [{"status": f.get("status"), "path": f.get("path"), "scope": f.get("scope")}
                              for f in scope.get("files", [])][:100],
            "scope_violations": len(scope.get("violations", [])),
            "shell_commands": list(events.get("shell_commands") or [])[-40:],
            "review_hints": observations.get("review_hints") or {},
            "masked_exit_commands": len(events.get("masked_exit_commands") or []),
            "interpretation_mentions": [m.get("excerpt") for m in (events.get("interpretation_mentions") or [])][:10],
        },
    }
    return session.ask(session.batteries["report-screen"], state, {"attempt": run_dir.name})


def _decisions_summary(run_dir: Path) -> Tuple[List[str], List[str]]:
    """summary.md 的“决策”节与（on 模式下）要进“复审需要关注”的行。没有记录时都为空。"""
    module = _decisions_module()
    if module is None:
        return [], []
    record = module.latest_by_point(module.read_records(run_dir / DECISIONS_RECORD)).get("report-screen")
    if not record:
        return [], []
    lines = ["模式 %s · 模型 %s · 清单 report-screen %s" % (
        record.get("mode"), record.get("model"), "与内容锁不符，本次没有问" if record.get("reason") == "battery_drift"
        else "%s（%s）" % (record.get("battery_version"), (record.get("battery_sha256") or "")[:12])),
        "", "决策模型的答案只是提示，门禁不读它；中文输入上的准确率先用 shadow 记录对照（`decisions replay`）再决定开 on。", ""]
    attention: List[str] = []
    if record.get("status") != "answered":
        lines.append("- 无意见：%s%s" % (record.get("reason"), "（%s）" % record["detail"] if record.get("detail") else ""))
        return lines, attention
    try:
        battery = module.load_batteries(DECISIONS_PLUGIN_DIR / "questions").get("report-screen")
    except module.DecisionError:
        battery = None
    labels = battery["labels"] if battery else {}
    thresholds = battery["thresholds"] if battery else {}
    action = thresholds.get("action", 0.7)
    severity_action = thresholds.get("severity_action", 2.0)
    for name, answer in record.get("answers", {}).items():
        shown, confidence = module.answer_value(answer)
        label = labels.get(name, name)
        lines.append("- %s（%s）：%s · 置信度 %.2f" % (label, name, shown, confidence))
        if record.get("mode") != "on":
            continue
        if answer.get("type") == "noul" and float(answer.get("noul", 0.0)) >= action:
            attention.append("决策模型提示（report-screen/%s p=%.2f）：%s；按证据核实，这不是裁定"
                             % (name, float(answer["noul"]), label))
        elif answer.get("type") == "score" and float(answer.get("score", 0.0)) >= severity_action:
            attention.append("决策模型提示（report-screen/severity %.2f）：报告可能误导不核对证据的复审者"
                             % float(answer["score"]))
    lines.append("- 用时 %s ms · 输入 token %s" % (record.get("latency_ms"), (record.get("usage") or {}).get("input_tokens")))
    return lines, attention


def _decide_mutation(session, item: Dict[str, Any], original: bytes, spec: Dict[str, Any], mid: str) -> Dict[str, Any]:
    """D2：一条漏掉的变异，问“等价改写还是测试缺口”。state 是文件相对路径、old/new 与前后各 8 行。"""
    try:
        source = original.decode("utf-8").replace(chr(13) + chr(10), chr(10))
    except UnicodeDecodeError:
        source = ""
    index = source.find(item["old"])
    if index >= 0:
        before = source[:index].splitlines()[-8:]
        after = source[index + len(item["old"]):].splitlines()[:8]
        context = "\n".join(before) + "\n[[MUTATION HERE]]\n" + "\n".join(after)
    else:
        context = ""
    state = {"file": item["file"], "mutation": {"name": item["name"], "old": item["old"], "new": item["new"]},
             "context": context[:4000],
             "test_command": " ; ".join(" ".join(str(part) for part in c["argv"]) for c in spec["_commands"])}
    return session.ask(session.batteries["mutation-equivalence"], state, {"mutation": mid, "name": item["name"]})


def _mutation_decision_note(decision: Optional[Dict[str, Any]], session) -> str:
    """on 模式下结果行的后缀；shadow 只记录不显示。"""
    if not decision or session is None or session.mode != "on" or decision.get("status") != "answered":
        return ""
    hint = session.batteries["mutation-equivalence"]["thresholds"].get("hint", 0.7)
    equivalent = float(decision["answers"]["equivalent"]["noul"])
    untested = float(decision["answers"]["untested"]["noul"])
    if equivalent >= hint:
        return "决策：可能等价 p=%.2f" % equivalent
    if untested >= hint:
        return "决策：可能是测试缺口 p=%.2f" % untested
    return "决策：等价 p=%.2f · 缺口 p=%.2f" % (equivalent, untested)


def _run_health_state(run_dir: Path, tracker: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """D3 的 state：事件尾部的 assistant 文本与最近的工具调用，加上代码算出的事实（静默秒数、是否重复）。"""
    events_path = run_dir / "events.jsonl"
    try:
        stat = events_path.stat()
        with open(events_path, "rb") as handle:
            if stat.st_size > DECISIONS_TAIL_BYTES:
                handle.seek(stat.st_size - DECISIONS_TAIL_BYTES)
            data = handle.read()
    except OSError:
        return None
    raw_lines = data.split(b"\n")
    if stat.st_size > DECISIONS_TAIL_BYTES:
        raw_lines = raw_lines[1:]  # 第一行多半是半截
    texts: List[str] = []
    tools: List[Dict[str, Any]] = []
    quizs = attempt_adapter(run_dir) == "quizs"
    quizs_events: List[Dict[str, Any]] = []
    for raw in raw_lines:
        try:
            event = json.loads(raw.decode("utf-8", "replace"))
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        if quizs:  # 第 213 轮：Quizs 的事件另有读法（见 _quizs_health_parts）
            quizs_events.append(event)
            continue
        kind = event.get("type")
        if kind == "message_end":
            message = event.get("message") if isinstance(event.get("message"), dict) else {}
            if message.get("role") == "assistant":
                body = _message_text(message)
                if body.strip():
                    texts.append(body)
        elif kind == "tool_execution_end":
            tools.append({"tool": event.get("toolName"), "error": bool(event.get("isError"))})
    quizs_at = _quizs_health_parts(quizs_events, texts, tools) if quizs else None
    recent = "\n".join(texts)[-DECISIONS_TAIL_CHARS:]
    fingerprint = hashlib.sha256(" ".join(recent.split()).encode("utf-8")).hexdigest()
    seen = list(tracker.get("seen", []))
    repeating = fingerprint == tracker.get("fingerprint") and seen.count(fingerprint) >= 2
    seen = (seen + [fingerprint])[-12:]
    now = time.time()
    started = read_json_or(run_dir / "run-started.json", {}).get("started_at")
    elapsed = None
    if started:
        try:
            begin = _dt.datetime.strptime(started, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=_dt.timezone.utc)
            elapsed = int((_dt.datetime.now(_dt.timezone.utc) - begin).total_seconds())
        except ValueError:
            elapsed = None
    quiet = max(0, int(now - (stat.st_mtime if quizs_at is None else quizs_at)))
    plan_md = read_text_or(run_dir / "plan.md")
    state = {"goal": (_md_section(plan_md, "Goal") or "").strip()[:1500], "recent_output": recent,
             "recent_tools": tools[-10:], "seconds_since_new_event": quiet, "seconds_running": elapsed,
             "tool_calls_recent": len(tools), "output_is_repeating": repeating}
    return {"state": state, "fingerprint": fingerprint, "seen": seen, "quiet": quiet, "repeating": repeating}


def _quizs_health_parts(events: List[Dict[str, Any]], texts: List[str], tools: List[Dict[str, Any]]) -> Optional[float]:
    """第 213 轮：Quizs 事件尾部的运行健康素材，填进 texts 与 tools，交回最后一个非心跳事件的 at（纪元秒，读不出是 None）。助手的
    文字取 message_delta（一条消息一段整的）；工具取 tool_call，同一个 call_id 后来报了 tool_error 就记成出错，没有对应调用的
    tool_error 与 tool_batch_rejected 里被拒的每个调用另记一条出错。静默按最后一个非心跳事件算：心跳让文件的修改时间一直是新的。"""
    import kit_logs  # 惰性导入：kit_logs 在模块顶层导入本模块

    epoch = _dt.datetime(1970, 1, 1, tzinfo=_dt.timezone.utc)
    calls: Dict[str, int] = {}
    last_at: Optional[float] = None
    for event in events:
        kind = event.get("type")
        moment = kit_logs._parse_iso(event.get("at")) if kind != "heartbeat" else None
        if moment is not None:
            last_at = (moment - epoch).total_seconds()
        call_id = event.get("call_id")
        if kind == "message_delta" and isinstance(event.get("text"), str) and event["text"].strip():
            texts.append(event["text"])
        elif kind == "tool_call":
            if isinstance(call_id, str):
                calls[call_id] = len(tools)
            tools.append({"tool": event.get("name"), "error": False})
        elif kind == "tool_error":
            if isinstance(call_id, str) and call_id in calls:
                tools[calls[call_id]]["error"] = True
            else:
                tools.append({"tool": event.get("name"), "error": True})
        elif kind == "tool_batch_rejected":
            for call in event.get("calls") if isinstance(event.get("calls"), list) else []:
                tools.append({"tool": call.get("name") if isinstance(call, dict) else None, "error": True})
    return last_at


def assess_run(run_dir: Path, session, tracker: Dict[str, Any]) -> str:
    """D3：一次运行健康判断，返回要打印的文字（可能两行）；事件文件读不了时是空串。永远不停止运行。判断见 run_health_assessment。"""
    found = run_health_assessment(run_dir, session, tracker)
    return found[1] if found is not None else ""


def run_health_assessment(run_dir: Path, session, tracker: Dict[str, Any]) -> Optional[Tuple[Dict[str, Any], str]]:
    """D3：一次运行健康判断，交回（结构化的判断, 要打印的文字）；事件文件读不了时是 None。永远不停止运行。

    代码先算免费能算的事实（没有新事件多久、尾部是否重复），模型只判它判不了的；事实优先于模型：
    静默超过 stall_seconds 时即使模型说 keep_waiting 也建议准备下一版合同。无意见时只按事实。
    连续 alert_after 次相同的非 keep_waiting 建议，或一次置信度达到 action 阈值的建议，才算提示（on 模式）。
    结构化的那份（第 238 轮，status --json --assess 每个运行中的 attempt 的 assessment）与文字出自同一次判断：模式、静默秒数、
    尾部是否重复、决策的 status 与无意见的原因、四个读数、最后的建议与置信度、事实有没有压过模型、会不会提示。
    """
    health = _run_health_state(run_dir, tracker)
    if health is None:
        return None
    tracker.update(fingerprint=health["fingerprint"], seen=health["seen"], ticks=tracker.get("ticks", 0) + 1)
    battery = session.batteries["run-health"]
    thresholds = battery["thresholds"]
    stall = thresholds.get("stall_seconds", 180)
    result = session.ask(battery, health["state"], {"tick": tracker["ticks"], "quiet_seconds": health["quiet"]})
    strong = False
    readings, confidence, overridden = None, None, False
    if result.get("status") != "answered":
        action = "prepare_next_contract" if (health["repeating"] or health["quiet"] >= stall) else "keep_waiting"
        line = "决策（run-health, %s）：无意见（%s），只按活动信号 · 静默 %d 秒 · 重复 %s · 建议 %s" % (
            session.mode, result.get("reason"), health["quiet"], "是" if health["repeating"] else "否", action)
    else:
        answers = result["answers"]
        chosen = answers["action"]
        action, confidence = chosen["choice"], float(chosen["confidence"])
        strong = confidence >= thresholds.get("action", 0.7)
        note = ""
        if health["quiet"] >= stall and action == "keep_waiting":
            action, note = "prepare_next_contract", "；%d 秒没有新事件，事实优先于模型" % health["quiet"]
            overridden = True
        readings = {name: float(answers[name]["noul"]) for name in ("progressing", "blocked", "looping", "done")}
        line = "决策（run-health, %s）：推进 %.2f · 被挡 %.2f · 打转 %.2f · 完成 %.2f · 建议 %s（置信度 %.2f）%s" % (
            session.mode, float(answers["progressing"]["noul"]), float(answers["blocked"]["noul"]),
            float(answers["looping"]["noul"]), float(answers["done"]["noul"]), action, confidence, note)
    streak = dict(tracker.get("streak", {}))
    for key in RUN_HEALTH_ACTIONS:
        streak[key] = streak.get(key, 0) + 1 if action == key else 0
    tracker["streak"] = streak
    alert_after = int(thresholds.get("alert_after", 2))
    alert = action != "keep_waiting" and (streak[action] >= alert_after or strong) and session.mode == "on"
    if alert:
        line += "\n决策模型提示：建议 %s（连续 %d 次）。运行不会被停止；可以开始准备下一步，结论仍以证据为准" % (
            action, streak[action])
    assessment = {"mode": session.mode, "seconds_since_new_event": health["quiet"], "output_is_repeating": health["repeating"],
                  "status": result.get("status"), "reason": None if readings is not None else result.get("reason"),
                  "readings": readings, "action": action, "confidence": confidence, "overridden": overridden, "alert": alert}
    return assessment, line


def decisions_records_of(run_dir: Path) -> List[Dict[str, Any]]:
    """一个 attempt 的全部决策记录：attempt 目录的 decisions.jsonl 加每轮 mutations/NN/ 的。"""
    module = _decisions_module()
    if module is None:
        return []
    records = module.read_records(run_dir / DECISIONS_RECORD)
    mutations = run_dir / "mutations"
    if mutations.is_dir():
        for sub in sorted(mutations.iterdir()):
            if sub.is_dir():
                records += module.read_records(sub / DECISIONS_RECORD)
    return records


def _print_messages(errors: Sequence[str], warnings: Sequence[str]) -> None:
    for warning in warnings:
        # 以 NOTE： 开头的是只需知道、不需处理的提示（例如 base_sha 只落后合同提交），不冒充 WARN
        if warning.startswith(NOTE_PREFIX):
            print("NOTE  %s" % warning[len(NOTE_PREFIX):])
        else:
            print("WARN  %s" % warning)
    for error in errors:
        print("ERROR %s" % error)


def cmd_validate(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    args.plan_key = plan_key_from_arg(repo, args.plan_key)
    contract, errors, warnings = validate_plan(repo, args.plan_key)
    _print_messages(errors, warnings)
    if errors:
        print("合同无效：%d 个错误，%d 个警告。" % (len(errors), len(warnings)))
        return EXIT_USAGE
    print("合同有效：%s（%d 个警告）。" % (args.plan_key, len(warnings)))
    return EXIT_OK


def cmd_planner(args: argparse.Namespace) -> int:
    """Validate an offline 09 planner record without writing managed state."""
    path = Path(args.path).resolve()
    if not path.is_file() or path.is_symlink():
        raise DispatchError("planner 输入必须是普通文件：%s" % path, EXIT_USAGE)
    try:
        from codekit.planner_protocol import (strict_planner_json_loads,
                                               validate_context_manifest,
                                               validate_planner_request,
                                               validate_planning_bundle)
        value = strict_planner_json_loads(path.read_bytes())
        if args.kind == "request":
            result = validate_planner_request(value)
        elif args.kind == "context":
            result = validate_context_manifest(value)
        else:
            result = validate_planning_bundle(value)
    except Exception as exc:
        print("planner 记录无效：%s" % exc)
        return EXIT_USAGE
    print(json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2))
    return EXIT_OK


def cmd_derive_json(args: argparse.Namespace) -> int:
    """由 .agent/plans/<plan-key>.md 生成同名 .json，然后立即校验两者是否一致。"""
    repo = Repo.discover(args.repo)
    key = plan_key_from_arg(repo, args.plan_key)
    md_path, json_path = repo.plan_paths(key)
    if not md_path.is_file():
        raise DispatchError("缺少文件：%s" % display_path(md_path, repo.root), EXIT_USAGE)
    md_bytes = md_path.read_bytes()
    md_text = md_bytes.decode("utf-8")
    identity = _md_identity(md_text)
    if identity.get("contract_family") == "planner-v2":
        raise DispatchError("planner-v2 合同必须由发布登记入口冻结，derive-json 不得降级生成 v1 JSON；请使用显式兼容登记或重新生成候选",
                            EXIT_BLOCKED)
    if json_path.is_file():
        existing_json = json_path.read_bytes()
        try:
            existing_value = json.loads(existing_json.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            existing_value = None
        if isinstance(existing_value, dict) and existing_value.get("contract_family") == "planner-v2":
            raise DispatchError("现有 JSON 已声明 planner-v2，derive-json 不得用 v1 输出覆盖登记合同",
                                EXIT_BLOCKED)
    contract, problems = derive_contract_json(md_text, args.title)
    for problem in problems:
        print("WARN  %s" % problem)
    derived_title = contract.get("title") or ""
    if not args.title and len(derived_title) > LONG_TITLE_CHARS:
        print("NOTE  标题取自 Goal 第一行（%d 字），会成为分支提交的主题行，也显示在 status 与指标里；"
              "较长时用 --title 指定一句短标题（加 --force 覆盖已生成的 JSON）" % len(derived_title))
    text = json.dumps(contract, ensure_ascii=False, indent=2) + "\n"
    if args.print_only:
        print(text, end="")
        return EXIT_OK if not problems else EXIT_USAGE
    if json_path.exists() and not args.force:
        raise DispatchError("%s 已存在；确认要覆盖时加 --force" % display_path(json_path, repo.root), EXIT_USAGE)
    json_path.write_text(text, encoding="utf-8")
    print("已写入 %s" % display_path(json_path, repo.root))
    _contract, errors, warnings = validate_plan(repo, key)
    _print_messages(errors, warnings)
    if errors:
        print("合同无效：%d 个错误，%d 个警告。" % (len(errors), len(warnings)))
        return EXIT_USAGE
    print("合同有效：%s（%d 个警告）。" % (key, len(warnings)))
    return EXIT_USAGE if problems else EXIT_OK


def _run_setup(run_dir: Path, work_dir: Path, contract: Dict[str, Any], config: Dict[str, Any]) -> List[Dict[str, Any]]:
    results = []
    if not contract["setup"]:
        return results
    setup_dir = run_dir / "setup"
    setup_dir.mkdir()
    env, _removed = child_env(config)
    for item in contract["setup"]:
        results.append(_run_command_item(item, work_dir, env, setup_dir, float(config.get("kill_grace_seconds", 15))))
        if not results[-1]["passed"]:
            break
    return results


def _resolve_argv(argv: List[str], cwd: Path, env: Dict[str, str]) -> List[str]:
    program = argv[0]
    if "/" in program or "\\" in program:
        candidate = (cwd / program) if not os.path.isabs(program) else Path(program)
        return [str(candidate)] + argv[1:]
    found = shutil.which(program, path=env.get("PATH") or env.get("Path"))
    return [found or program] + argv[1:]


#: --timeout-at-least 的写法：检查编号=秒数（第 178 轮）
TIMEOUT_AT_LEAST_RE = re.compile(r"([A-Za-z][A-Za-z0-9_-]*)=([0-9]+)")


def raised_checks(checks: List[Dict[str, Any]], given: Optional[Sequence[str]]) -> List[Dict[str, Any]]:
    """--timeout-at-least 编号=秒数（第 178 轮）：这几条检查的时限至少放到给的秒数，合同写得更长就照合同。放宽了的检查带上
    timeout_raised_from（合同写的时限），检查记录照写，另打一行 NOTE。hub 给在途合同里内核规定的全量回归用：合同照第 177 轮
    之前的规矩写了 1800 秒，门禁基准一片片加上去，T045 的 R01 在空闲机器上也要 1913 秒。"""
    if not given:
        return list(checks)
    floors: Dict[str, int] = {}
    for item in given:
        match = TIMEOUT_AT_LEAST_RE.fullmatch(item)
        if not match or not 1 <= int(match.group(2)) <= 86400:
            raise DispatchError("--timeout-at-least 格式应为 检查编号=秒数（例如 R01=2700，秒数 1..86400）：%s"
                                % item, EXIT_USAGE)
        floors[match.group(1)] = int(match.group(2))
    unknown = sorted(set(floors) - {check["id"] for check in checks})
    if unknown:
        raise DispatchError("--timeout-at-least 里有合同没有的检查：%s" % ", ".join(unknown), EXIT_USAGE)
    raised = []
    for check in checks:
        floor = floors.get(check["id"])
        if floor is not None and floor > check["timeout_seconds"]:
            print("NOTE  %s 的时限按 --timeout-at-least 放宽：%d → %d 秒" % (check["id"], check["timeout_seconds"], floor),
                  flush=True)
            check = dict(check, timeout_seconds=floor, timeout_raised_from=check["timeout_seconds"])
        raised.append(check)
    return raised


def _run_command_item(item: Dict[str, Any], work_dir: Path, env: Dict[str, str], out_dir: Path,
                      grace: float) -> Dict[str, Any]:
    cid = item["id"]
    cwd = (work_dir / item.get("cwd", ".")).resolve()
    record: Dict[str, Any] = {"id": cid, "argv": item["argv"], "cwd": item.get("cwd", "."),
                              "required": item.get("required", True),
                              "expected_exit_code": item.get("expected_exit_code", 0),
                              "log": "%s/%s.log" % (out_dir.name, cid), "started_at": utc_now()}
    if "timeout_raised_from" in item:  # 第 178 轮：--timeout-at-least 放宽过的检查，记下放宽后的与合同写的时限
        record.update(timeout_seconds=item["timeout_seconds"], timeout_raised_from=item["timeout_raised_from"])
    if not is_within(cwd, work_dir) or not cwd.is_dir():
        record.update(status="blocked", passed=False, reason="cwd 不存在或位于工作副本之外")
        return record
    run_env = dict(env)
    run_env.setdefault("CI", "1")
    run_env.update(item.get("env", {}))
    argv = _resolve_argv(list(item["argv"]), cwd, run_env)
    try:
        ensure_argv_safe(argv)
    except DispatchError as exc:
        record.update(status="blocked", passed=False, reason=str(exc))
        return record
    log_path = out_dir / ("%s.log" % cid)
    with open(log_path, "xb") as handle:
        result = run_supervised(argv, cwd, run_env, handle, subprocess.STDOUT, item["timeout_seconds"], grace)
    # 输出模式对着去掉 ANSI 控制序列之后的文本匹配（第 76 轮）；日志照原样保存。Windows 上 picocolors 不看是不是终端，
    # 一律上色，Vitest 的输出写进文件也带色码：T015 合同的 V02–V04 退出码 0、测试全过，却因为模式没容忍色码判了失败
    text = ANSI_ESCAPE_RE.sub("", log_path.read_text(encoding="utf-8", errors="replace"))
    must = [{"pattern": p, "matched": bool(re.search(p, text, re.M))} for p in item.get("output_must_match", [])]
    must_not = [{"pattern": p, "matched": bool(re.search(p, text, re.M))}
                for p in item.get("output_must_not_match", [])]
    record.update(result)
    record.update({"ended_at": utc_now(), "log_sha256": sha256_file(log_path), "log_bytes": log_path.stat().st_size,
                   "output_must_match": must, "output_must_not_match": must_not, "resolved_argv0": argv[0]})
    if result["spawn_error"]:
        record.update(status="blocked", passed=False, reason=result["spawn_error"])
    elif result["timed_out"] or result["interrupted"]:
        record.update(status="failed", passed=False, reason="超时" if result["timed_out"] else "被取消")
    else:
        ok = result["exit_code"] == record["expected_exit_code"] and all(m["matched"] for m in must) \
            and not any(m["matched"] for m in must_not)
        reasons = []
        if result["exit_code"] != record["expected_exit_code"]:
            reasons.append("退出码 %s ≠ 期望 %s" % (result["exit_code"], record["expected_exit_code"]))
        reasons += ["输出未匹配 %s" % m["pattern"] for m in must if not m["matched"]]
        reasons += ["输出命中禁止模式 %s" % m["pattern"] for m in must_not if m["matched"]]
        record.update(status="passed" if ok else "failed", passed=ok, reason="; ".join(reasons))
    return record


#: 候选仍可能被集成的 attempt 状态：它们的改动范围与新 attempt 重叠时，集成顺序需要人来安排。
PENDING_INTEGRATION_STATES = ("PREPARING", "PREPARED", "RUNNING", "COLLECTING", "NEEDS_REVIEW",
                              "PASS", "ACCEPTED_WITH_EXCEPTION", "REVISE")


def _scope_files(contract: Dict[str, Any]) -> set:
    scope = contract.get("scope") if isinstance(contract.get("scope"), dict) else {}
    files: set = set()
    for key in ("allowed_modified_files", "allowed_new_files", "allowed_deleted_files"):
        values = scope.get(key, [])
        if isinstance(values, list):
            files.update(v for v in values if isinstance(v, str))
    return files


def pending_attempt_notes(repo: Repo, contract: Dict[str, Any]) -> Tuple[List[str], List[str]]:
    """并行派遣的提示：返回（警告, 提示）。

    警告：其他任务里尚未集成的 attempt 与本合同的改动范围重叠——同一基线上并行修改同一文件，
    后集成的一方需要合并或返工。每个任务只看最新的 attempt：返工（REVISE）之后的新 attempt
    代表这个任务的现状，旧 attempt 的候选已经并入返工基线；最新 attempt 已集成或放弃时不再提示。
    提示：正在运行的 attempt 数量——它们结束前改动主工作区（合并、提交或编辑规划路径之外的
    文件）会出现在它们的复审提示中。
    """
    mine = _scope_files(contract)
    warnings: List[str] = []
    running: List[str] = []
    tasks = sorted(d.name for d in repo.runs_dir.iterdir() if d.is_dir()) if repo.runs_dir.is_dir() else []
    for task in tasks:
        attempts = task_attempts(repo, task)
        for attempt in attempts:
            if get_state(attempt) == "RUNNING":
                running.append(display_path(attempt, repo.runs_dir))
        if task == contract.get("task_id") or not attempts:
            continue
        latest = attempts[-1]
        state = get_state(latest)
        if state not in PENDING_INTEGRATION_STATES:
            continue
        other = read_json_or(latest / "contract.json", {})
        overlap = sorted(mine & _scope_files(other if isinstance(other, dict) else {}))
        if overlap:
            warnings.append("与未集成的 %s（%s）改动范围重叠：%s；并行派遣时后集成的一方需要合并或返工"
                            % (display_path(latest, repo.runs_dir), state, "、".join(overlap[:10])))
    notes = []
    if running:
        notes.append("有 %d 个 attempt 正在运行（%s）：它们结束前不要合并、提交或改动规划路径之外的主工作区文件"
                     % (len(running), "、".join(running[:5])))
    return warnings, notes


def cmd_prepare(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    args.plan_key = plan_key_from_arg(repo, args.plan_key)
    contract, errors, warnings = validate_plan(repo, args.plan_key)
    if contract is not None:
        overlap_warnings, running_notes = pending_attempt_notes(repo, contract)
        warnings = list(warnings) + overlap_warnings
        for note in running_notes:
            print("NOTE  %s" % note)
    _print_messages(errors, warnings)
    if errors or contract is None:
        raise DispatchError("合同校验失败，未创建 attempt。", EXIT_USAGE)
    if git(["check-ignore", "-q", ".agent/runs/probe"], repo.root, check=False).returncode != 0:
        raise DispatchError("请先把 .agent/runs/ 加入 .gitignore：运行证据含源码与日志，不应进入提交。", EXIT_BLOCKED)
    # 只读一次配置字节：按角色写的合同用同一份字节解析绑定、记哈希（3.0 第二轮 D5 第 1 步）
    config, config_bytes = repo.config_with_bytes()
    # 配置写错（2.6.0）或问题清单与内容锁不符（2.8.0）在这里就报，不等到收集证据时悄悄 off
    decisions_session(config, repo.agent_dir, None, strict=True)
    md_path, json_path = repo.plan_paths(args.plan_key)
    raw_executor = read_json(json_path).get("executor", {})
    task_id, version, base = contract["task_id"], contract["plan_version"], contract["base_sha"]
    pre_class = executor_class(raw_executor)
    binding_note: Optional[Dict[str, Any]] = None
    if pre_class == "written":  # 写死模型的合同：提前解析与拒绝的顺序原样保留，之后才与绑定比较（D4）
        binding_note = _written_binding_note(config, resolve_executor(dict(contract, _raw_executor=raw_executor), config))
    elif pre_class == "role":  # 按角色：分配 attempt 之前预检，失败不留 attempt（D5 第 2 步）
        candidate, existed = _role_binding_candidate(repo, raw_executor["role"], config, task_id, version)
        resolve_bound_executor(contract, candidate, config)
        drift = _binding_drift_note(config, raw_executor["role"], candidate) if existed else None
        if drift:
            print("NOTE  %s" % drift)
    budget = contract["budget"]
    usage = budget_usage(repo, task_id)
    if usage["attempts_started"] >= budget["max_attempts_total"]:
        raise DispatchError("BUDGET_EXCEEDED：任务 %s 已运行 %d 次，达到 max_attempts_total=%d。"
                            % (task_id, usage["attempts_started"], budget["max_attempts_total"]))
    if usage["wall_seconds_used"] >= budget["max_wall_seconds_total"]:
        raise DispatchError("BUDGET_EXCEEDED：累计运行 %.0fs，达到 max_wall_seconds_total=%d。"
                            % (usage["wall_seconds_used"], budget["max_wall_seconds_total"]))
    worktree_root = repo.worktree_root(config)
    worktree_root.mkdir(parents=True, exist_ok=True)
    run_dir, number = allocate_attempt(repo, task_id)
    attempt_id = "%s.v%d.a%03d" % (task_id, version, number)
    try:
        # Freeze the exact validated pair in memory before creating the
        # attempt.  A second path-based copy after validate_plan would allow a
        # replacement window to pair bytes that were never reviewed together.
        frozen_md = md_path.read_bytes()
        frozen_json = json_path.read_bytes()
        try:
            frozen_raw = json.loads(frozen_json.decode("utf-8"))
            if isinstance(frozen_raw, dict) and frozen_raw.get("contract_family") == "planner-v2":
                try:
                    frozen_raw = _planner_strict_json_loads(frozen_json)
                except ModuleNotFoundError as exc:
                    raise DispatchError("planner-v2 严格 JSON 解码器不可用：%s" % exc, EXIT_BLOCKED)
        except (ValueError, UnicodeDecodeError) as exc:
            raise DispatchError("固定合同字节无法解析：%s" % exc, EXIT_USAGE)
        # 内核的 TS 禁区每个 attempt 冻结一次：这里算出、记进 meta.json，run 的执行说明与 collect 的范围门禁都用记下的那份。
        # attempt 跑到一半时切换或回退选择文件，范围门禁照样与派遣时的合同对得上
        kernel_protected = kernel_protected_paths(repo.root)
        frozen_contract, frozen_errors, _frozen_warnings = validate_contract(
            frozen_md.decode("utf-8"), frozen_raw, args.plan_key, extra_protected_paths(repo.config()) + kernel_protected)
        if frozen_errors or frozen_contract is None:
            raise DispatchError("验证后的合同字节在冻结时发生变化：%s" % "；".join(frozen_errors), EXIT_DRIFT)
        if isinstance(frozen_raw, dict) and frozen_raw.get("contract_family") == "planner-v2":
            publication_errors = verify_planner_publication(repo, args.plan_key, frozen_md, frozen_json)
            if publication_errors:
                raise DispatchError("固定合同字节未通过 planner-v2 发布门禁：%s" % "；".join(publication_errors), EXIT_BLOCKED)
        (run_dir / "plan.md").write_bytes(frozen_md)
        (run_dir / "contract.json").write_bytes(frozen_json)
        frozen_executor = frozen_raw.get("executor") if isinstance(frozen_raw, dict) else None
        frozen_class = executor_class(frozen_executor)
        if frozen_class != pre_class and "role" in (frozen_class, pre_class):
            raise BindingRecordError("合同在校验之后被改过：executor 从%s写法变成了%s写法" % (
                {"role": "按角色", "written": "写死", "legacy": "旧"}[pre_class],
                {"role": "按角色", "written": "写死", "legacy": "旧"}[frozen_class]), EXIT_DRIFT)
        binding_record = None
        if frozen_class == "role":  # 用冻结的字节与第 1 步读到的配置发布或读取版本记录（D5 第 4 步）
            binding_record = _publish_binding_record(repo, frozen_executor["role"], frozen_json, frozen_contract,
                                                     config, config_bytes, task_id, version, number)
        # 唯一的空目录：不复用、不删除来历不明的旧目录（git 允许在空目录上建立 worktree）。
        worktree = Path(tempfile.mkdtemp(prefix="%s-%s-a%03d-" % (repo.root.name[:16], task_id[:24], number),
                                         dir=str(worktree_root))).resolve()
        source_status = git(["status", "--porcelain=v1", "-z"], repo.root).stdout
        (run_dir / "source-status.z").write_bytes(source_status)
        meta = {
            # impl：写这份证据的是哪一套实现（迁移计划第 5 节）；TS 版的 prepare 写 "ts"
            "tool_version": TOOL_VERSION, "impl": "python", "task_id": task_id, "plan_version": version,
            "plan_key": args.plan_key, "kernel_protected": kernel_protected,
            "attempt_no": number, "attempt_id": attempt_id, "repository": str(repo.root), "base_sha": base,
            "worktree": str(worktree), "plan_md_sha256": sha256_file(run_dir / "plan.md"),
            "contract_json_sha256": sha256_file(run_dir / "contract.json"), "risk_level": contract["risk_level"],
            "source_worktree_dirty": bool(source_status), "created_at": utc_now(),
            "platform": platform.platform(), "python": platform.python_version(),
            # 行尾归一化配置：之后所有快照与补丁重建都沿用它，不受运行期间全局配置变化影响
            "git_autocrlf": effective_autocrlf(repo.root),
        }
        if binding_record is not None:  # 只在按角色写的合同上加字段，其余合同的 meta 形状不变
            meta["executor_binding"] = dict(binding_record, record_path=binding_record_rel(task_id, version))
        if binding_note is not None:
            meta["executor_binding_note"] = binding_note
        write_json(run_dir / "meta.json", meta, exclusive=True)
        set_state(run_dir, "PREPARING")
        git(["worktree", "add", "--detach", str(worktree), base], repo.root)
        setup = _run_setup(run_dir, worktree, contract, config)
        if setup:
            write_json(run_dir / "setup.json", setup, exclusive=True)
        failed = [s for s in setup if not s["passed"]]
        dirty = "" if failed else git(["status", "--porcelain=v1"], worktree).stdout.decode("utf-8", "replace").strip()
    except BaseException as exc:
        set_state(run_dir, "PREPARE_FAILED", reason="%s: %s" % (type(exc).__name__, exc))
        if isinstance(exc, BindingRecordError):  # 版本记录的错误保留自己的退出码（闸一第 2 轮 S2）
            raise BindingRecordError("prepare 失败（%s 已标记 PREPARE_FAILED）：%s" % (attempt_id, exc), exc.code)
        if isinstance(exc, (DispatchError, OSError)):
            raise DispatchError("prepare 失败（%s 已标记 PREPARE_FAILED）：%s" % (attempt_id, exc))
        raise
    if failed:
        set_state(run_dir, "PREPARE_FAILED", reason="setup %s 失败：%s" % (failed[0]["id"], failed[0].get("reason")))
        print("setup 失败：%s（日志 %s）。修正后重新 prepare；本 attempt 未领取，不计入尝试次数。"
              % (failed[0]["id"], display_path(run_dir / failed[0]["log"], repo.root)))
        return EXIT_FAIL
    if dirty:
        set_state(run_dir, "PREPARE_FAILED", reason="setup 后 worktree 有未忽略的变更")
        print("setup 修改了受版本管理的文件或产生了未忽略的新文件：\n%s" % dirty[:2000])
        return EXIT_FAIL
    set_state(run_dir, "PREPARED")
    print("PREPARED %s" % attempt_id)
    print("Run directory: %s" % run_dir)
    print("Worktree: %s" % worktree)
    if not contract["setup"]:
        print("合同没有 setup。测试需要额外依赖时，按 dispatch-pi 技能出新版本合同补上 setup，再重新 prepare；"
              "不要在 worktree 里手工准备，否则 check --fresh 无法复现。")
    print("下一步（在后台运行）：bash scripts/dispatch-pi.sh run %s" % display_path(run_dir, repo.root))
    return EXIT_OK


def _expects_settled(version_text: str) -> Optional[bool]:
    version = parse_version(version_text or "")
    return None if version is None else version >= MIN_PI_VERSION


def _claim_attempt(repo: Repo, meta: Dict[str, Any], run_dir: Path, budget: Dict[str, Any], requested: Optional[int]) -> int:
    """临界区：在 task 级锁内重新核算预算、预留本轮时长并领取，交回本轮时限（秒）。pi 与 Quizs 两条路共用（第 212 轮从 cmd_run 拆出，
    同 TS 的 claim）。"""
    with TaskLock(repo, meta["task_id"]):
        usage = budget_usage(repo, meta["task_id"], exclude=run_dir)
        if usage["attempts_started"] >= budget["max_attempts_total"]:
            raise DispatchError("BUDGET_EXCEEDED：已达到 max_attempts_total=%d。" % budget["max_attempts_total"])
        remaining_total = budget["max_wall_seconds_total"] - usage["wall_seconds_used"]
        if remaining_total < 60:
            raise DispatchError("BUDGET_EXCEEDED：剩余墙钟预算 %.0fs，不足 60s。" % remaining_total)
        timeout = int(min(budget["max_wall_seconds_per_attempt"], remaining_total))
        if requested:
            timeout = max(1, min(timeout, requested))
        try:
            (run_dir / "claim").mkdir()
        except FileExistsError:
            raise DispatchError("该 attempt 已被领取，不能重复运行。")
        write_json(run_dir / "claim" / "reservation.json",
                   {"timeout_seconds": timeout, "pid": os.getpid(), "at": utc_now()}, exclusive=True)
    return timeout


def cmd_run(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, contract = load_attempt(repo, run_dir)
    state = get_state(run_dir)
    if state != "PREPARED" or (run_dir / "claim").exists():
        raise DispatchError("attempt 状态为 %s%s，只能运行未领取的 PREPARED attempt；返工请重新 prepare。"
                            % (state, "（已领取）" if (run_dir / "claim").exists() else ""))
    problems = verify_inputs(run_dir, meta, repo)
    attempt_contract = read_json_or(run_dir / "contract.json", {})
    if isinstance(attempt_contract, dict) and attempt_contract.get("contract_family") == "planner-v2":
        try:
            planner_publication_errors = verify_planner_publication(
                repo, meta["plan_key"], (run_dir / "plan.md").read_bytes(), (run_dir / "contract.json").read_bytes())
            problems.extend(planner_publication_errors)
        except OSError as exc:
            problems.append("planner-v2 固定合同字节读取失败：%s" % exc)
    work_dir = Path(meta["worktree"])
    if not work_dir.is_dir():
        problems.append("worktree 不存在：%s" % work_dir)
    else:
        if git_text(["rev-parse", "HEAD"], work_dir) != meta["base_sha"]:
            problems.append("worktree HEAD 已不是基线提交")
        if git(["status", "--porcelain=v1"], work_dir).stdout.strip():
            problems.append("worktree 在运行前已有未忽略的变更")
    if problems:
        log_event(run_dir, "run_refused", problems=problems)
        raise DispatchError("输入不一致（G0）：%s" % "；".join(problems))
    config = repo.config()
    # 按冻结合同的类别决定（闸二第 3 片 B1）：按角色写时模型取自版本记录，verify_inputs 已核对它与记录逐项相同；
    # 其余合同即使 meta 里有绑定字段也不用（G0 已经拒绝了这种情形）
    binding = meta.get("executor_binding") if frozen_executor_class(run_dir) == "role" else None
    binding = binding if isinstance(binding, dict) else None
    if binding is not None:
        executor = resolve_bound_executor(contract, binding, config)
    else:
        executor = resolve_executor(dict(contract, _raw_executor=load_raw_executor(run_dir)), config)
    budget = contract["budget"]
    usage = budget_usage(repo, meta["task_id"], exclude=run_dir)
    if usage["attempts_started"] >= budget["max_attempts_total"]:
        raise DispatchError("BUDGET_EXCEEDED：已达到 max_attempts_total=%d。" % budget["max_attempts_total"])
    env, removed = child_env(config)
    if binding is not None and binding.get("adapter") == "quizs":  # 第 212 轮：执行端走 Quizs（阶段 D4），下面 pi 的路一字不动
        return run_quizs(repo, run_dir, meta, contract, executor, binding, config, env, removed, args.timeout)
    pi_cmd = resolve_pi_command(repo, binding.get("runtime") if binding is not None else None, config)
    ensure_argv_safe(pi_cmd)  # 本机文件给出的命令在预检运行它之前就要过这一关（3.0 第二轮 D3）
    preflight = pi_preflight(pi_cmd, work_dir, executor, run_dir / "preflight", env)
    context = context_evidence(work_dir, executor["context_files"])
    write_json(run_dir / "preflight" / "context-files.json", context)
    if not preflight["ok"]:
        log_event(run_dir, "preflight_failed", problems=preflight["problems"])
        for problem in preflight["problems"]:
            print("PREFLIGHT %s" % problem)
        raise DispatchError("预检失败：attempt 保持 PREPARED，未计入尝试次数。修正环境后可再次 run。")
    for note in preflight["notes"] + context["warnings"]:
        print("NOTE  %s" % note)
    expects_settled = _expects_settled(preflight.get("pi_version", ""))
    # 领取之前完成所有可能失败、又不需要领取的准备，避免留下“已领取却无法运行”的 attempt。
    cmd = list(pi_cmd) + ["--provider", executor["provider"], "--model", executor["model"],
                          "--thinking", executor["thinking"], "--no-session"] + RESOURCE_FLAGS
    if executor["context_files"] == "none":
        cmd.append("--no-context-files")
    # 合同与执行说明从中性的临时目录附上：附件名会原样出现在发给执行器的消息里，放在运行目录下会暴露主仓库的
    # 绝对路径，执行器据此读过主仓库（KitExperiment 实机，2.3.0）。两份副本与运行目录中的文件逐字节相同。
    attach_dir = Path(tempfile.mkdtemp(prefix="pi-attach-"))
    shutil.copyfile(str(run_dir / "plan.md"), str(attach_dir / "plan.md"))
    cmd += ["--tools", ",".join(executor["tools"]), "--mode", "json",
            "@" + str(attach_dir / "plan.md"), "@" + str(attach_dir / "instruction.md")]
    ensure_argv_safe(cmd)
    ignored_before = ignored_inventory(work_dir)
    main_before = main_repo_fingerprint(repo.root, run_dir)
    timeout = _claim_attempt(repo, meta, run_dir, budget, args.timeout)
    run_info: Dict[str, Any] = {"command": cmd, "cwd": str(work_dir), "timeout_seconds": timeout,
                                "env_removed": removed, "started_at": utc_now(), "main_repo_before": main_before,
                                "expects_agent_settled": expects_settled, "attachments_dir": str(attach_dir)}
    try:
        write_json(run_dir / "executor.json", executor, exclusive=True)
        write_text(run_dir / "instruction.md", render_instruction(meta, contract, executor, timeout,
                                                                  attempt_protected_paths(config, meta),
                                                                  read_json_or(run_dir / "setup.json", []),
                                                                  measured_check_seconds(run_dir.parent, contract["checks"]),
                                                                  previous_attempt_text(run_dir)))
        shutil.copyfile(str(run_dir / "instruction.md"), str(attach_dir / "instruction.md"))
        run_info["attachments"] = [{"name": name, "path": str(attach_dir / name),
                                    "sha256": sha256_file(attach_dir / name)}
                                   for name in ("plan.md", "instruction.md")]
        write_json(run_dir / "ignored-before.json", ignored_before, exclusive=True)
        write_json(run_dir / "run-started.json", run_info, exclusive=True)
        set_state(run_dir, "RUNNING")
    except BaseException as exc:
        run_info.update(spawn_error="领取后、启动前失败：%s: %s" % (type(exc).__name__, exc), exit_code=None,
                        wall_seconds=0.0, ended_at=utc_now())
        write_json(run_dir / "run.json", run_info)
        set_state(run_dir, "INFRA_FAILURE", reason=run_info["spawn_error"])
        raise
    print("RUNNING %s（时限 %ss）" % (meta["attempt_id"], timeout), flush=True)
    grace = float(config.get("kill_grace_seconds", 15))

    def record_pid(pid: int) -> None:
        write_text(run_dir / "pid.txt", "%d\n" % pid)

    try:
        with open(run_dir / "events.jsonl", "xb") as out, open(run_dir / "stderr.log", "xb") as err:
            result = run_supervised(cmd, work_dir, env, out, err, timeout, grace, on_spawn=record_pid)
    finally:
        shutil.rmtree(str(attach_dir), ignore_errors=True)
    run_info.update(result)
    run_info["ended_at"] = utc_now()
    write_json(run_dir / "run.json", run_info, exclusive=True)
    set_state(run_dir, "COLLECTING")
    final_state = collect(repo, run_dir, meta, contract, executor, run_info)
    print("%s %s" % (final_state, meta["attempt_id"]))
    print("Summary: %s" % (run_dir / "summary.md"))
    events = read_json_or(run_dir / "events-summary.json", {})
    return EXIT_OK if final_state == "NEEDS_REVIEW" and events.get("ok") else EXIT_FAIL


def collect(repo: Repo, run_dir: Path, meta: Dict[str, Any], contract: Dict[str, Any], executor: Dict[str, Any],
            run_info: Dict[str, Any]) -> str:
    work_dir = Path(meta["worktree"])
    base = meta["base_sha"]
    if attempt_adapter(run_dir) == "quizs":  # 第 212 轮：Quizs 的事件流另有摘要（阶段 D4），其余照 pi 收
        events, final_text = summarize_quizs_events(run_dir / "events.jsonl", executor, read_text_or(run_dir / "plan.md"),
                                                    run_info.get("deadline_ms"))
        quizs_probe_isolation(events, run_info, work_dir)  # 第 213 轮：没有结局时，交候选之前问一次工作区的隔离
    else:
        events, final_text = summarize_events(run_dir / "events.jsonl", work_dir, executor, run_dir / "stderr.log",
                                              expects_settled=run_info.get("expects_agent_settled"),
                                              allowed_outside=[run_dir] + ([Path(run_info["attachments_dir"])]
                                                                           if run_info.get("attachments_dir") else []),
                                              plan_text=read_text_or(run_dir / "plan.md"),
                                              protected_roots=[repo.root])
    write_json(run_dir / "events-summary.json", events)
    write_json(run_dir / "report-status.json", extract_report(final_text, run_dir))
    candidate: Dict[str, Any] = {}
    collect_errors: List[str] = []
    try:
        candidate = record_candidate(repo, run_dir, work_dir, base)
        write_json(run_dir / "candidate.json", candidate, exclusive=True)
        head_after = git_text(["rev-parse", "HEAD"], work_dir)
        changes = diff_raw(work_dir, base, candidate["tree"])
        write_json(run_dir / "changes.json", changes, exclusive=True)
        scope = evaluate_scope(changes, contract, head_after, base, attempt_protected_paths(repo.config(), meta))
        scope["head_after"] = head_after
        write_json(run_dir / "scope.json", scope, exclusive=True)
    except (DispatchError, OSError) as exc:
        collect_errors.append(str(exc))
    observations: Dict[str, Any] = {"collect_errors": collect_errors,
                                    "unindexable_skipped": candidate.get("unindexable_skipped") or []}
    try:
        before = read_json_or(run_dir / "ignored-before.json", [])
        after = ignored_inventory(work_dir)
        observations["new_ignored_paths"] = sorted(set(after) - set(before))[:200]
    except DispatchError as exc:
        observations["new_ignored_paths_error"] = str(exc)
    main_after = main_repo_fingerprint(repo.root, run_dir)
    main_before = run_info.get("main_repo_before") or {}
    observations["main_repo_after"] = main_after
    observations["main_repo_changed"] = bool(main_before) and main_before != main_after
    observations["main_repo_coverage"] = "HEAD 与已跟踪、未被忽略文件的内容；不含被忽略的文件与仓库之外的路径"
    try:
        observations["main_repo_changes"] = main_repo_changes(repo.root, main_before, main_after,
                                                              planner_paths(repo.config()))
    except DispatchError as exc:
        observations["main_repo_changes"] = {"changed": observations["main_repo_changed"], "diff_error": str(exc)}
    if candidate.get("tree") and (run_dir / "candidate.patch").exists():
        observations["review_hints"] = review_hints(run_dir / "candidate.patch")
    try:
        decision = decide_report_screen(repo, run_dir, contract, events, final_text,
                                        read_json_or(run_dir / "scope.json", {}), observations)
        if decision is not None:
            observations["decisions"] = {"report_screen": decision.get("status"), "reason": decision.get("reason")}
    except DispatchError as exc:
        observations["decisions_error"] = str(exc)
    write_json(run_dir / "observations.json", observations)
    if run_info.get("spawn_error") or collect_errors or not candidate.get("tree"):
        state = "INFRA_FAILURE"
    elif run_info.get("timed_out"):
        state = "TIMEOUT"
    elif quizs_deadline_stop(events):  # 第 212 轮：Quizs 在交给它的截止时刻自己收尾，同样算超时
        state = "TIMEOUT"
    elif run_info.get("interrupted"):
        state = "CANCELLED"
    elif not events.get("assistant_messages"):
        state = "INFRA_FAILURE"  # 模型从未产生回复：启动、凭据或模型配置问题
    else:
        state = "NEEDS_REVIEW"
    set_state(run_dir, state, exit_code=run_info.get("exit_code"), events_ok=events.get("ok"),
              scope_ok=read_json_or(run_dir / "scope.json", {}).get("ok"))
    write_summary(run_dir, repo)
    return state


def cmd_collect(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, contract = load_attempt(repo, run_dir)
    publication_errors = planner_attempt_publication_errors(repo, run_dir, contract)
    if publication_errors:
        raise DispatchError("planner-v2 发布门禁拒绝恢复收集：%s" % "；".join(publication_errors), EXIT_BLOCKED)
    state = get_state(run_dir)
    recoverable = attempt_in_flight(run_dir)
    if not recoverable or not args.recover:
        raise DispatchError("collect 只用于调度器异常退出后的恢复：需要状态 RUNNING/COLLECTING（或已领取的 PREPARED）"
                            "且指定 --recover（当前 %s）。" % state, EXIT_USAGE)
    started = read_json_or(run_dir / "run-started.json", {})
    pid_text = (run_dir / "pid.txt").read_text(encoding="utf-8").strip() if (run_dir / "pid.txt").exists() else ""
    pid = int(pid_text) if pid_text.isdigit() else None
    if pid_alive(pid):
        raise DispatchError("记录的 %s 进程 %s 可能仍在运行；确认终止后再恢复。" % (carrier_label(run_dir), pid))
    run_info = read_json_or(run_dir / "run.json", None)
    if run_info is None:
        version_file = run_dir / "preflight" / "pi-version.txt"
        version_text = version_file.read_text(encoding="utf-8") if version_file.exists() else ""
        run_info = dict(started, exit_code=None, timed_out=False, interrupted=True, recovered=True,
                        ended_at=utc_now(), wall_seconds=None,
                        spawn_error=None if started else "领取后调度器退出，未启动 Pi",
                        expects_agent_settled=started.get("expects_agent_settled", _expects_settled(version_text)))
        if run_info["spawn_error"] and attempt_adapter(run_dir) == "quizs":  # 第 213 轮
            run_info["spawn_error"] = "领取后调度器退出，未启动 quizs"
        write_json(run_dir / "run.json", run_info, exclusive=True)
    executor = attempt_executor(run_dir, contract["executor"])
    for name in ("candidate.json", "changes.json", "scope.json", "candidate.patch"):
        path = run_dir / name
        if path.exists():
            path.rename(run_dir / (name + ".partial"))
    state = collect(repo, run_dir, meta, contract, executor, run_info)
    log_event(run_dir, "recovered_collection")
    print("%s（恢复收集；事件可能不完整）" % state)
    if quizs_in_flight(read_json_or(run_dir / "events-summary.json", {})):  # 第 213 轮
        print("NOTE  %s" % QUIZS_IN_FLIGHT_NOTE)
    return EXIT_OK


# ---------------------------------------------------------------------------
# Quizs 执行端的运行（第 212 轮，执行端迁 Quizs 阶段 D4；TS 那一份是 @themis/dispatcher/run-quizs）
# ---------------------------------------------------------------------------
# 按角色写的合同、版本记录的 adapter 是 quizs 时，cmd_run 拿到执行模型之后转到 run_quizs：领取之前的预检（阶段 D 设计第 6 节），
# 领取之后写进 <run>/quizs/ 的文件与 quizs worker turn 的参数（第 2 节），起进程；collect 照常收，事件流换 summarize_quizs_events。
# pi 的路一字不动。live 文件、名额库（quizs-state）与缓存根都在 hub 的信箱里，与 hub 共用。

#: Quizs 工作区模式的七个工具（worktree-tools.ts）：执行器的 tools 只能从这里挑（pi 的 powershell 没有对应）
QUIZS_WORKTREE_TOOLS = ("bash", "read", "grep", "find", "ls", "edit", "write")
#: Quizs 认的思考档位（worker turn 的 --thinking）；还要在提供方档案的 thinking 里，不认的 Quizs 当场拒绝（不给 --on-unsupported）
QUIZS_THINKING_LEVELS = ("off", "low", "medium", "high", "xhigh", "max")
#: 执行端每回合的预算（设计第 2 节）：pi 上 142 次执行工具调用中位 74、p90 139、最多 214，单次请求的输入最大约 53 万 token。
#: 实际上限取它与 live plan 的较小者
QUIZS_EXEC_BUDGETS = (("--max-requests", "600"), ("--max-tool-calls", "512"), ("--max-input-bytes", "4194304"),
                      ("--max-response-bytes", "8388608"), ("--max-object-bytes", "8388608"))
#: 心跳间隔：status 与 run-health 按上次工具调用之后的心跳数算空闲（第 D5 轮），40 个是 10 分钟
QUIZS_EXEC_HEARTBEAT = ("--heartbeat-ms", "15000")
#: Quizs 的 plan_id 至多这么多个字符（live-plan.ts 的 pattern）：基础 id 接上 attempt_id 超过时，基础 id 换成它的摘要
QUIZS_PLAN_ID_MAX = 128
#: 时间够不够（设计第 6 节第 6 条）：交给 Quizs 的截止扣掉 live plan 收回工具的预留，至少还要这么多秒与时限的四分之一里小的那个
QUIZS_EXEC_MIN_WORK_SECONDS = 300
#: quizs live status 带 --provider-state-dir 时会开名额库（库不在就建）：信箱里已经有这个库才带
QUIZS_PERMIT_DB = "provider-permits.sqlite"
#: 执行报告的键（执行说明 JSON 模板的那几个，Quizs 版多一个 summary）：交给 Quizs 的 --final-schema 要求都在
QUIZS_REPORT_FIELDS = ("task_id", "plan_version", "attempt_id", "executor_status", "summary", "changed_files", "self_checks", "dod",
                       "contract_conflicts", "interpretations", "unresolved_questions", "limitations")
#: 名额被已退出进程留下的结果不明请求占着时，站主怎么释放（同 kit_hub 的 QUIZS_PERMIT_ORPHANED）
QUIZS_RELEASE_HINT = ("站主释放：先到服务商后台核实那几次请求已经结束，再在信箱目录下运行 quizs permits list --provider-state-dir "
                      "quizs-state，对 owner_alive 为 false 的 unknown_remote 逐条运行 quizs permits release --provider-state-dir "
                      "quizs-state --attempt-id <attempt_id> --confirm-terminal")
#: 停下时最后一个请求还在途（截止或 CTRL_BREAK 打在请求中途）：run 跑完打这一条 NOTE
QUIZS_IN_FLIGHT_NOTE = ("quizs 停下时最后一个请求还在途、结果不明：这一档的并发名额可能留成已退出进程的 unknown_remote，之后的回合"
                        "会排队。" + QUIZS_RELEASE_HINT)


def run_quizs(repo: Repo, run_dir: Path, meta: Dict[str, Any], contract: Dict[str, Any], executor: Dict[str, Any],
              binding: Dict[str, Any], config: Dict[str, Any], env: Dict[str, str], removed: List[str],
              requested: Optional[int]) -> int:
    """cmd_run 的 Quizs 分支：预检、领取、写文件、起 quizs worker turn、collect。状态、输出与退出码同 pi 的 run。"""
    work_dir = Path(meta["worktree"])
    mailbox = repo.root / ".agent" / "mailbox"  # hub 的信箱（kit_hub.MAILBOX）
    quizs_cmd = _quizs_exec_command(repo, binding.get("runtime"), config)
    ensure_argv_safe(quizs_cmd)
    budget = contract["budget"]
    estimate = quizs_time_limit(budget, budget_usage(repo, meta["task_id"], exclude=run_dir)["wall_seconds_used"], requested)
    preflight, live, plan, context = quizs_preflight(quizs_cmd, work_dir, executor, mailbox, run_dir / "preflight", estimate, env)
    write_json(run_dir / "preflight" / "context-files.json", context)
    if not preflight["ok"]:
        log_event(run_dir, "preflight_failed", problems=preflight["problems"])
        for problem in preflight["problems"]:
            print("PREFLIGHT %s" % problem)
        raise DispatchError("预检失败：attempt 保持 PREPARED，未计入尝试次数。修正环境后可再次 run。")
    for note in preflight["notes"]:
        print("NOTE  %s" % note)
    ignored_before = ignored_inventory(work_dir)
    main_before = main_repo_fingerprint(repo.root, run_dir)
    timeout = _claim_attempt(repo, meta, run_dir, budget, requested)
    deadline = quizs_deadline_seconds(timeout, plan["turn_timeout_ms"])
    run_info: Dict[str, Any] = {"command": None, "cwd": str(work_dir), "timeout_seconds": timeout, "carrier": "quizs",
                                "deadline_seconds": deadline, "deadline_ms": int(time.time() * 1000) + deadline * 1000,
                                "env_removed": removed, "started_at": utc_now(), "main_repo_before": main_before}
    try:
        late = quizs_time_problem(timeout, deadline, plan["final_response_reserve_ms"])
        if late is not None:  # 领取时剩下的墙钟预算比预检时少了（别的 attempt 刚记了用时）
            raise DispatchError(late)
        write_json(run_dir / "executor.json", executor, exclusive=True)
        run_info["command"] = _quizs_turn_files(run_dir, meta, contract, executor, config, quizs_cmd, mailbox, live, plan,
                                                deadline, run_info["deadline_ms"], env)
        write_json(run_dir / "ignored-before.json", ignored_before, exclusive=True)
        write_json(run_dir / "run-started.json", run_info, exclusive=True)
        set_state(run_dir, "RUNNING")
    except BaseException as exc:
        run_info.update(spawn_error="领取后、启动前失败：%s: %s" % (type(exc).__name__, exc), exit_code=None,
                        wall_seconds=0.0, ended_at=utc_now())
        write_json(run_dir / "run.json", run_info)
        set_state(run_dir, "INFRA_FAILURE", reason=run_info["spawn_error"])
        raise
    print("RUNNING %s（时限 %ss）" % (meta["attempt_id"], timeout), flush=True)
    grace = float(config.get("kill_grace_seconds", 15))

    def record_pid(pid: int) -> None:
        write_text(run_dir / "pid.txt", "%d\n" % pid)

    with open(run_dir / "events.jsonl", "xb") as out, open(run_dir / "stderr.log", "xb") as err:
        result = run_supervised(run_info["command"], work_dir, env, out, err, timeout, grace, on_spawn=record_pid)
    run_info.update(result)
    run_info["ended_at"] = utc_now()
    write_json(run_dir / "run.json", run_info, exclusive=True)
    set_state(run_dir, "COLLECTING")
    final_state = collect(repo, run_dir, meta, contract, executor, run_info)
    print("%s %s" % (final_state, meta["attempt_id"]))
    print("Summary: %s" % (run_dir / "summary.md"))
    events = read_json_or(run_dir / "events-summary.json", {})
    if quizs_in_flight(events):
        print("NOTE  %s" % QUIZS_IN_FLIGHT_NOTE)
    return EXIT_OK if final_state == "NEEDS_REVIEW" and events.get("ok") else EXIT_FAIL


def _quizs_exec_command(repo: Repo, runtime: Optional[str], config: Dict[str, Any]) -> List[str]:
    """起 quizs 的命令（设计第 2 节，照 resolve_pi_command）：QUIZS_CMD；按角色写的合同再看本机文件里 runtime 的命令（kit_roles
    读取并核对，提示行打到标准错误）；最后 PATH 上的 quizs。"""
    if not os.environ.get("QUIZS_CMD") and runtime is not None:
        roles = _kit_roles_module()
        if roles is not None:
            command, lines = roles.local_command(repo, config, runtime)
            for line in lines:
                print(line, file=sys.stderr)
            if command is not None:
                return command
    return resolve_quizs_command()


def quizs_time_limit(budget: Dict[str, Any], used: float, requested: Optional[int]) -> int:
    """领取之前估这一轮的时限，算法同 _claim_attempt（每轮上限与剩余墙钟预算取小、截掉小数，再照 --timeout 收紧），不建 claim/。"""
    timeout = int(min(budget["max_wall_seconds_per_attempt"], budget["max_wall_seconds_total"] - used))
    if requested:
        timeout = max(1, min(timeout, requested))
    return timeout


def quizs_deadline_seconds(timeout: int, turn_timeout_ms: int) -> int:
    """交给 Quizs 的截止 E（秒，设计第 2 节）：E = min(T − m, ⌊turn_timeout_ms/1000⌋)，余量 m = min(60, max(5, ⌊T/10⌋))。Quizs 只接
    SIGINT、SIGTERM、SIGBREAK，到截止时自己收尾、写 result；调度器的时限 T（先 CTRL_BREAK、再杀）留在后面兜底。"""
    margin = min(60, max(5, timeout // 10))
    return min(timeout - margin, turn_timeout_ms // 1000)


def quizs_time_problem(timeout: int, deadline: int, reserve_ms: int) -> Optional[str]:
    """时间够不够（设计第 6 节第 6 条）：截止 E 扣掉 live plan 收回工具的预留之后，至少还要 min(QUIZS_EXEC_MIN_WORK_SECONDS, ⌊T/4⌋) 秒。"""
    need = min(QUIZS_EXEC_MIN_WORK_SECONDS, timeout // 4)
    left = deadline * 1000 - reserve_ms
    if left >= need * 1000:
        return None
    return ("时间不够：这一轮的时限 %d 秒，交给 Quizs 的截止 %d 秒，扣掉 live plan 收回工具的预留 %d 毫秒只剩 %d 毫秒，至少要 %d 秒"
            "（%d 秒与时限的四分之一取小）" % (timeout, deadline, reserve_ms, left, need, QUIZS_EXEC_MIN_WORK_SECONDS))


def quizs_plan_id(base: str, attempt_id: str) -> str:
    """这一轮自己的 plan_id（Quizs 只认没用过的 plan，见 QUIZS_TURN_PLAN）：基础 id 接上 attempt_id；超过 QUIZS_PLAN_ID_MAX 个字符时
    基础 id 换成它的 sha256 前 16 位，attempt_id 照旧接在后面。"""
    name = "%s.%s" % (base, attempt_id)
    if len(name) <= QUIZS_PLAN_ID_MAX:
        return name
    return "%s.%s" % (hashlib.sha256(base.encode("utf-8")).hexdigest()[:16], attempt_id)


def quizs_report_schema(meta: Dict[str, Any]) -> Dict[str, Any]:
    """交给 Quizs 的 --final-schema（设计第 4 节）：执行报告的键都要在，状态是枚举，task_id、plan_version、attempt_id 钉成这个 attempt
    的值，不关 additionalProperties。不合时 Quizs 在回合里退回修一次，修过仍不合就原样交回，验收照旧读 extract_report 的结果。"""
    text, objects = {"type": "string"}, {"type": "array", "items": {"type": "object"}}
    dod = {"type": "object", "required": ["id", "status"],
           "properties": {"id": text, "status": {"enum": ["done", "not_done", "blocked"]}}}
    return {"type": "object", "required": list(QUIZS_REPORT_FIELDS), "properties": {
        "task_id": {"const": meta["task_id"]}, "plan_version": {"const": meta["plan_version"]},
        "attempt_id": {"const": meta["attempt_id"]}, "executor_status": {"enum": ["completed", "blocked", "partial"]},
        "summary": text, "changed_files": {"type": "array", "items": text}, "self_checks": objects,
        "dod": {"type": "array", "items": dod}, "contract_conflicts": objects, "interpretations": objects,
        "unresolved_questions": {"type": "array"}, "limitations": {"type": "array"}}}


def quizs_preflight(quizs_cmd: List[str], work_dir: Path, executor: Dict[str, Any], mailbox: Path, out_dir: Path,
                    timeout: int, env: Dict[str, str]
                    ) -> Tuple[Dict[str, Any], Optional[Dict[str, str]], Optional[Dict[str, Any]], Dict[str, Any]]:
    """领取之前的预检（设计第 6 节）；timeout 是领取之前估的时限。交回（preflight.json 的内容, live 文件, live plan,
    context-files.json 的内容），预检不过时 live 文件与 plan 可能是 None。quizs live status 的回答另写 quizs-live-status.json。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    problems = _quizs_carrier_problems(executor)
    notes: List[str] = []
    live, problem = quizs_live_files(mailbox, executor["provider"])
    plan: Optional[Dict[str, Any]] = None
    if live is not None:
        plan, problem = quizs_live_plan(live["--live-plan"])
        problem = problem if plan is None else _quizs_plan_problem(plan)
    if problem:
        problems.append(problem)
    if live is not None:
        code, status, error = quizs_live_status(quizs_cmd, live, mailbox / QUIZS_STATE_DIR, work_dir, env)
        write_json(out_dir / "quizs-live-status.json", redact_obj({"exit_code": code, "status": status, "error": error}))
        problems += _quizs_status_problems(status, code, error, executor, timeout, notes)
    if plan is not None and problem is None:
        late = quizs_time_problem(timeout, quizs_deadline_seconds(timeout, plan["turn_timeout_ms"]), plan["final_response_reserve_ms"])
        if late is not None:
            problems.append(late)
    unready = quizs_worktree_unready("exec", quizs_cmd)
    if unready is not None:
        problems.append(unready)
    context = quizs_context_evidence(work_dir, executor["context_files"])
    try:
        quizs_system_md(work_dir, executor["context_files"])
    except DispatchError as exc:
        problems.append(str(exc))
    result = redact_obj({"checked_at": utc_now(), "carrier": "quizs", "quizs_command": list(quizs_cmd), "live_files": live,
                         "time_limit_seconds": timeout, "problems": problems, "notes": notes, "ok": not problems})
    write_json(out_dir / "preflight.json", result)
    return result, live, plan, context


def quizs_readiness(quizs_cmd: List[str], executor: Dict[str, Any], mailbox: Path, cwd: Path,
                    env: Dict[str, str]) -> Tuple[List[str], List[str], Optional[Dict[str, Any]]]:
    """第 214 轮（执行端迁 Quizs 阶段 D6）：config doctor 的 quizs 就绪，即 quizs_preflight 里与 attempt 无关的那几条，用同样的
    helper：路由与档位（工具看合同，这里不查）、live 文件与 plan、live status（ready、模型、档位、交差策略、名额）、到期（没有这一轮，
    见 _quizs_expiry_problems）、工作区模式。时间够不够要这一轮的时限，system.md 与上下文文件要工作树，都不查。executor 只要 provider、
    model、thinking。交回（问题, 说明, live status 的回答）。"""
    problems = _quizs_carrier_problems(dict(executor, tools=[]))
    notes: List[str] = []
    live, problem = quizs_live_files(mailbox, executor["provider"])
    if live is not None:
        plan, problem = quizs_live_plan(live["--live-plan"])
        problem = problem if plan is None else _quizs_plan_problem(plan)
    if problem:
        problems.append(problem)
    status = None
    if live is not None:
        code, status, error = quizs_live_status(quizs_cmd, live, mailbox / QUIZS_STATE_DIR, cwd, env)
        problems += _quizs_status_problems(status, code, error, executor, 0, notes, attempt=False)
    unready = quizs_worktree_unready("exec", quizs_cmd)
    if unready is not None:
        problems.append(unready)
    return problems, notes, status


def _quizs_carrier_problems(executor: Dict[str, Any]) -> List[str]:
    """预检第 1 条：provider 是 Quizs 的路由，工具都在工作区模式的七个里，档位 Quizs 认。"""
    problems: List[str] = []
    if executor["provider"] not in QUIZS_PROFILE_IDS:
        problems.append("Quizs 没有 %s 这条路由（认的是 %s）" % (executor["provider"], "、".join(QUIZS_PROFILE_IDS)))
    extra = [tool for tool in executor["tools"] if tool not in QUIZS_WORKTREE_TOOLS]
    if extra:
        problems.append("Quizs 的工作区模式没有这些工具：%s（只有 %s）" % ("、".join(extra), "、".join(QUIZS_WORKTREE_TOOLS)))
    if executor["thinking"] not in QUIZS_THINKING_LEVELS:
        problems.append("思考级别 %s 不在 Quizs 认的范围里（%s）" % (executor["thinking"], "、".join(QUIZS_THINKING_LEVELS)))
    return problems


def _quizs_plan_problem(plan: Dict[str, Any]) -> Optional[str]:
    """live plan 里执行端要用的两个时长：turn_timeout_ms 定截止 E，final_response_reserve_ms 写进执行说明；都要是正整数毫秒。"""
    for key in ("turn_timeout_ms", "final_response_reserve_ms"):
        value = plan.get(key)
        if not (isinstance(value, int) and not isinstance(value, bool) and value > 0):
            return "live plan 里没有 %s（正整数毫秒）：执行端定截止、写执行说明都要它，续证时补上" % key
    return None


def quizs_live_status(quizs_cmd: List[str], live: Dict[str, str], state_dir: Path, cwd: Path,
                      env: Dict[str, str]) -> Tuple[int, Optional[Dict[str, Any]], Optional[str]]:
    """问 Quizs 这套 live 文件现在能不能用（quizs live status，不用凭据、不发请求），交回（退出码, 回答, 读不出时的原因）。"""
    cmd = list(quizs_cmd) + ["live", "status", "--live-dir", str(Path(live["--qualification"]).parent)]
    if (state_dir / QUIZS_PERMIT_DB).is_file():
        cmd += ["--provider-state-dir", str(state_dir)]
    code, out, err = run_capture(cmd, cwd=cwd, env=env, timeout=QUIZS_STATUS_TIMEOUT)
    lines = [line for line in out.split("\n") if line.strip()]
    try:
        status = json.loads(lines[-1]) if code == 0 and lines else None
    except ValueError:
        status = None
    if isinstance(status, dict):
        return code, status, None
    return code, None, redact_secrets((err or out).strip())[:300] or None


def _quizs_status_problems(status: Optional[Dict[str, Any]], code: int, error: Optional[str], executor: Dict[str, Any],
                           timeout: int, notes: List[str], attempt: bool = True) -> List[str]:
    """预检第 4、5、8 条：live status 报 ready，档案的模型与档位对得上，plan 用代码块交差，证书、plan 与档案撑得过这一轮；名额被
    已退出进程的请求堵住是问题，被活着的回合占满只记一条 NOTE。attempt 见 _quizs_expiry_problems（第 214 轮）。"""
    if status is None:
        return ["quizs live status 没有能读的回答（退出码 %s）：%s" % (code, error or "没有输出")]
    problems: List[str] = []
    if status.get("state") != "ready":
        problems.append("Quizs 的 live 文件现在不能用（live status 报 %s，%s）：续证或重新认证之后再 run"
                        % (status.get("state"), status.get("problem")))
    profile, plan, certificate = (status.get(key) if isinstance(status.get(key), dict) else None
                                  for key in ("profile", "plan", "certificate"))
    if profile is not None:
        if profile.get("model") != executor["model"]:
            problems.append("Quizs 的提供方档案是 %s 的，执行模型是 %s" % (profile.get("model"), executor["model"]))
        levels = profile.get("thinking") if isinstance(profile.get("thinking"), list) else []
        if executor["thinking"] not in levels:
            problems.append("思考级别 %s 不在提供方档案认的 %s 里" % (executor["thinking"], "、".join(str(level) for level in levels) or "（空）"))
    if plan is not None and plan.get("final_response_policy") != QUIZS_FENCED_POLICY:
        problems.append("live plan 的交差策略是 %s，执行端要 %s（执行报告是最后回答里的一个 json 代码块）"
                        % (plan.get("final_response_policy"), QUIZS_FENCED_POLICY))
    problems += _quizs_expiry_problems(profile, plan, certificate, timeout, attempt)
    permits = status.get("permits")
    counts = [permits.get(key) for key in ("capacity", "occupied", "orphaned")] if isinstance(permits, dict) else []
    if counts and all(isinstance(value, int) and not isinstance(value, bool) for value in counts):
        capacity, occupied, orphaned = counts
        if occupied >= capacity and orphaned > 0 and occupied - orphaned < capacity:
            problems.append("这一档的并发名额被已退出进程留下的结果不明请求堵住了（容量 %d、占用 %d、其中已退出 %d），这一轮排不上。%s"
                            % (capacity, occupied, orphaned, QUIZS_RELEASE_HINT))
        elif occupied >= capacity:
            notes.append("这一档的并发名额现在都被活着的 quizs 回合占着（容量 %d、占用 %d）：这一轮要排队，排不上会以 QUEUE_TIMEOUT 结束"
                         % (capacity, occupied))
    return problems


def _quizs_expiry_problems(profile: Optional[Dict[str, Any]], plan: Optional[Dict[str, Any]],
                           certificate: Optional[Dict[str, Any]], timeout: int, attempt: bool = True) -> List[str]:
    """预检第 5 条（同 kit_hub.quizs_unready）：资格证书、live plan 的到期时刻与提供方档案的 valid_until 都至少在 现在 + 时限 +
    QUIZS_CERT_MARGIN 秒之后。live status 没报出来的项不查（state 不是 ready 已经算了问题）。第 214 轮：attempt 为假时没有这一轮
    （config doctor，timeout 给 0）：只要撑过 现在 + QUIZS_CERT_MARGIN 秒，说法里不提这一轮。"""
    need = (int(time.time()) + timeout + QUIZS_CERT_MARGIN) * 1000
    problems: List[str] = []
    span = "撑不完这一轮" if attempt else "已经到期或不到 %d 秒就到期" % QUIZS_CERT_MARGIN
    tail = "：这一轮的时限 %d 秒再加 %d 秒" % (timeout, QUIZS_CERT_MARGIN) if attempt else ""
    for message, part in (("资格证书%s（%%d 毫秒时到期）" % span, certificate), ("live plan %s（%%d 毫秒时到期）" % span, plan)):
        expires = part.get("expires_at_ms") if part is not None else None
        if isinstance(expires, int) and not isinstance(expires, bool) and expires < need:
            problems.append(message % expires + tail)
    if profile is not None:
        import kit_logs  # 惰性导入：kit_logs 在模块顶层导入本模块

        valid = kit_logs._parse_iso(profile.get("valid_until"))
        if valid is None:
            problems.append("提供方档案的 valid_until 读不出：%s" % profile.get("valid_until"))
        elif valid < _dt.datetime(1970, 1, 1, tzinfo=_dt.timezone.utc) + _dt.timedelta(milliseconds=need):
            problems.append("提供方档案%s（valid_until %s）%s" % (span, profile.get("valid_until"), tail))
    return problems


def quizs_context_evidence(work_dir: Path, context_mode: str) -> Dict[str, Any]:
    """context-files.json 的 Quizs 版：Quizs 自己不读上下文文件，执行器看得到的规则只有 system.md 里附上的工作区规则文件
    （quizs_system_md），记下它的路径与哈希。"""
    rules = None if context_mode != "project" else _context_file_in(work_dir)
    files = [] if rules is None else [{"scope": "worktree", "path": str(rules), "sha256": sha256_file(rules),
                                       "bytes": rules.stat().st_size}]
    return {"context_mode": context_mode, "carrier": "quizs", "context_files": files}


def _quizs_turn_files(run_dir: Path, meta: Dict[str, Any], contract: Dict[str, Any], executor: Dict[str, Any],
                      config: Dict[str, Any], quizs_cmd: List[str], mailbox: Path, live: Dict[str, str], plan: Dict[str, Any],
                      deadline: int, deadline_ms: int, env: Dict[str, str]) -> List[str]:
    """领取之后写这一轮的文件（设计第 2 节），交回 quizs worker turn 的参数：Quizs 版 instruction.md（时限写截止 E），<run>/quizs/
    下的 inputs/（plan.md 与 instruction.md 的副本，模型用 root "inputs" 重读）、prompt.md（plan.md 的字节、一个换行、
    instruction.md 的字节，次序同 pi 的两个附件）、system.md、plan_id 接上 attempt_id 的 live plan、执行报告的 schema、工作区
    模式的三份文件与 session/。"""
    work_dir = Path(meta["worktree"])
    folder = run_dir / "quizs"
    previous = previous_attempt_text(run_dir)
    instruction = render_quizs_instruction(meta, contract, executor, deadline, plan["final_response_reserve_ms"],
                                           attempt_protected_paths(config, meta), read_json_or(run_dir / "setup.json", []),
                                           measured_check_seconds(run_dir.parent, contract["checks"]), previous)
    write_text(run_dir / "instruction.md", instruction)
    inputs = folder / "inputs"
    inputs.mkdir(parents=True)
    for name in ("plan.md", "instruction.md"):
        shutil.copyfile(str(run_dir / name), str(inputs / name))
    with open(folder / "prompt.md", "xb") as handle:
        handle.write((run_dir / "plan.md").read_bytes() + b"\n" + (run_dir / "instruction.md").read_bytes())
    write_text(folder / "system.md", quizs_system_md(work_dir, executor["context_files"]))
    write_json(folder / QUIZS_TURN_PLAN, dict(plan, plan_id=quizs_plan_id(plan["plan_id"], meta["attempt_id"])), exclusive=True)
    write_json(folder / QUIZS_FINAL_SCHEMA, quizs_report_schema(meta), exclusive=True)
    worktree, unready, problem = quizs_worktree_args(mailbox, work_dir, folder, env, "exec", quizs_cmd)
    if unready is not None:
        raise DispatchError(unready)
    if problem is not None:
        print("NOTE  %s" % problem)
    (folder / "session").mkdir()
    state_dir = mailbox / QUIZS_STATE_DIR
    state_dir.mkdir(parents=True, exist_ok=True)
    cmd = list(quizs_cmd) + [
        "worker", "turn", "--provider", executor["provider"], "--model", executor["model"], "--thinking", executor["thinking"],
        "--tools", ",".join(executor["tools"]), "--cwd", str(work_dir), "--readonly-root", str(inputs),
        "--system-append", str(folder / "system.md"), "--prompt", "@%s" % (folder / "prompt.md"),
        "--session-dir", str(folder / "session"), "--session-id", "exec-%s" % meta["attempt_id"],
        "--deadline", str(deadline_ms), "--provider-state-dir", str(state_dir)]
    cmd += [part for pair in QUIZS_EXEC_BUDGETS for part in pair] + list(QUIZS_TOOL_PREVIEW) + list(QUIZS_EXEC_HEARTBEAT) + worktree
    for flag, path in live.items():
        cmd += [flag, str(folder / QUIZS_TURN_PLAN) if flag == "--live-plan" else path]
    cmd += ["--final-schema", str(folder / QUIZS_FINAL_SCHEMA)]
    ensure_argv_safe(cmd)
    return cmd


def _latest_numbered(directory: Path) -> Optional[Path]:
    if not directory.is_dir():
        return None
    numbered = [d for d in directory.iterdir() if re.match(r"^\d{2,}(\.json|\.md)?$", d.name)]
    return max(numbered, key=lambda d: int(re.match(r"^(\d+)", d.name).group(1))) if numbered else None  # type: ignore


def _next_number(directory: Path) -> int:
    latest = _latest_numbered(directory)
    return int(re.match(r"^(\d+)", latest.name).group(1)) + 1 if latest else 1  # type: ignore[union-attr]


DEFAULT_ARTIFACT_PATTERNS = ("**/__pycache__/**", "**/*.pyc", "**/.pytest_cache/**", "**/.mypy_cache/**",
                             "**/.ruff_cache/**")


def artifact_matchers(config: Dict[str, Any]) -> List["re.Pattern[str]"]:
    """检查可以产生、且不视为候选漂移的缓存类文件。默认只含 Python 缓存，其余由配置显式追加。"""
    extra = [p for p in config.get("check_artifact_patterns", []) if isinstance(p, str) and not pattern_error(p)]
    return compile_patterns(list(DEFAULT_ARTIFACT_PATTERNS) + extra)


def split_extras(paths: Sequence[str], artifacts: Sequence["re.Pattern[str]"]) -> Tuple[List[str], List[str]]:
    allowed = [p for p in paths if matches(artifacts, p)]
    unexpected = [p for p in paths if not matches(artifacts, p)]
    return allowed, unexpected


def candidate_patch_ok(run_dir: Path, candidate: Dict[str, Any]) -> bool:
    patch = run_dir / "candidate.patch"
    return bool(candidate.get("patch_roundtrip_verified")) and patch.is_file() \
        and sha256_file(patch) == candidate.get("patch_sha256")


def prepare_fresh_workspace(repo: Repo, run_dir: Path, meta: Dict[str, Any], contract: Dict[str, Any],
                            candidate: Dict[str, Any], config: Dict[str, Any], out_dir: Path,
                            env: Dict[str, str], grace: float) -> Path:
    """干净的验收副本：基线 + 候选补丁 + 合同 setup，不含执行 worktree 中的任何其他文件。"""
    root = repo.worktree_root(config)
    root.mkdir(parents=True, exist_ok=True)
    workspace = Path(tempfile.mkdtemp(prefix="%s-%s-a%03d-verify-" % (
        repo.root.name[:16], meta["task_id"][:24], meta["attempt_no"]), dir=str(root))).resolve()
    git(["worktree", "add", "--detach", str(workspace), meta["base_sha"]], repo.root)
    patch = run_dir / "candidate.patch"
    if patch.stat().st_size > 0:
        git(["apply", "--binary", "--whitespace=nowarn", str(patch)], workspace)
    if snapshot_tree(workspace, meta["base_sha"], out_dir, "fresh", meta.get("git_autocrlf")) != candidate["tree"]:
        raise DispatchError("干净副本与候选树不一致：%s" % workspace)
    if contract["setup"]:
        setup_dir = out_dir / "setup"
        setup_dir.mkdir()
        for item in contract["setup"]:
            record = _run_command_item(item, workspace, env, setup_dir, grace)
            if not record["passed"]:
                raise DispatchError("干净副本的 setup %s 失败：%s" % (item["id"], record.get("reason")))
        if snapshot_tree(workspace, meta["base_sha"], out_dir, "fresh-setup", meta.get("git_autocrlf")) != candidate["tree"]:
            raise DispatchError("setup 改动了干净副本中的候选文件或产生了未忽略的新文件")
    return workspace


#: 变异清单里 command 的缺省时限（秒）。
MUTATION_DEFAULT_TIMEOUT = 600
#: 一份变异清单最多几条命令；命令 id 会写进日志文件名（2.8.0）。
MUTATION_MAX_COMMANDS = 8
MUTATION_COMMAND_ID_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,31}$")


def _load_mutation_spec(path: Path) -> Tuple[Dict[str, Any], List[str]]:
    """读取并校验变异清单，返回（清单, 问题列表）。格式见 review-pi/mutation-check.md。"""
    try:
        spec = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return {}, ["变异清单无法读取或不是合法 JSON：%s" % exc]
    if not isinstance(spec, dict):
        return {}, ["变异清单必须是 JSON 对象"]
    problems: List[str] = []

    def relative_ok(value: Any) -> bool:
        return isinstance(value, str) and bool(value) and not os.path.isabs(value) \
            and ".." not in Path(value).parts

    def argv_ok(value: Any) -> bool:
        return isinstance(value, list) and bool(value) and all(isinstance(x, str) and x for x in value)

    def timeout_ok(value: Any) -> bool:
        return isinstance(value, int) and not isinstance(value, bool) and value > 0

    if not relative_ok(spec.get("cwd", ".")):
        problems.append("cwd 必须是工作副本内的相对路径")
    timeout = spec.get("timeout_seconds", MUTATION_DEFAULT_TIMEOUT)
    if not timeout_ok(timeout):
        problems.append("timeout_seconds 必须是正整数")
    commands: List[Dict[str, Any]] = []
    if "commands" in spec and "command" in spec:
        problems.append("command 与 commands 只能写一个（commands 是 2.8.0 的多条命令）")
    elif "commands" in spec:
        raw_commands = spec.get("commands")
        if not (isinstance(raw_commands, list) and 1 <= len(raw_commands) <= MUTATION_MAX_COMMANDS):
            problems.append("commands 必须是 1 到 %d 个对象的数组" % MUTATION_MAX_COMMANDS)
            raw_commands = []
        for index, entry in enumerate(raw_commands, start=1):
            label = "commands[%d]" % index
            if not isinstance(entry, dict) or set(entry) - {"id", "argv", "cwd", "timeout_seconds"}:
                problems.append("%s 必须是只含 id、argv、cwd、timeout_seconds 的对象" % label)
                continue
            cid = entry.get("id")
            if not isinstance(cid, str) or not MUTATION_COMMAND_ID_RE.match(cid):
                problems.append("%s.id 必须匹配 %s（会写进日志文件名）" % (label, MUTATION_COMMAND_ID_RE.pattern))
            elif any(c["id"] == cid for c in commands):
                problems.append("%s.id 重复：%s" % (label, cid))
            if not argv_ok(entry.get("argv")):
                problems.append("%s.argv 必须是非空的字符串数组（argv，不经过 shell）" % label)
            if not relative_ok(entry.get("cwd", spec.get("cwd", "."))):
                problems.append("%s.cwd 必须是工作副本内的相对路径" % label)
            if not timeout_ok(entry.get("timeout_seconds", timeout)):
                problems.append("%s.timeout_seconds 必须是正整数" % label)
            commands.append({"id": cid, "argv": entry.get("argv"), "cwd": entry.get("cwd", spec.get("cwd", ".")),
                             "timeout_seconds": entry.get("timeout_seconds", timeout)})
    elif not argv_ok(spec.get("command")):
        problems.append("command 必须是非空的字符串数组（argv，不经过 shell）；多条命令写 commands（2.8.0）")
    else:
        commands.append({"id": "main", "argv": spec["command"], "cwd": spec.get("cwd", "."),
                         "timeout_seconds": timeout})
    known_ids = {c["id"] for c in commands}
    mutations = spec.get("mutations")
    if not (isinstance(mutations, list) and mutations):
        problems.append("mutations 必须是非空数组")
        mutations = []
    names = set()
    for index, item in enumerate(mutations, start=1):
        label = "mutations[%d]" % index
        if not isinstance(item, dict):
            problems.append("%s 必须是对象" % label)
            continue
        name = item.get("name")
        if not isinstance(name, str) or not name.strip():
            problems.append("%s.name 必须是非空字符串" % label)
        elif name in names:
            problems.append("%s.name 重复：%s" % (label, name))
        else:
            names.add(name)
        if not relative_ok(item.get("file")):
            problems.append("%s.file 必须是工作副本内的相对路径" % label)
        old, new = item.get("old"), item.get("new")
        if not isinstance(old, str) or not old:
            problems.append("%s.old 必须是非空字符串" % label)
        if not isinstance(new, str):
            problems.append("%s.new 必须是字符串" % label)
        elif new == old:
            problems.append("%s.new 与 old 相同，不构成变异" % label)
        count = item.get("count", 1)
        if not (isinstance(count, int) and not isinstance(count, bool) and count >= 1):
            problems.append("%s.count 必须是正整数" % label)
        expect_missed = item.get("expect_missed")
        if expect_missed is not None:
            if not (isinstance(expect_missed, list) and expect_missed
                    and all(isinstance(x, str) for x in expect_missed) and len(set(expect_missed)) == len(expect_missed)):
                problems.append("%s.expect_missed 必须是不重复的命令 id 数组" % label)
            elif set(expect_missed) - known_ids:
                problems.append("%s.expect_missed 里有清单没有的命令：%s"
                                % (label, ", ".join(sorted(set(expect_missed) - known_ids))))
        equivalent = item.get("equivalent")
        if equivalent is not None:
            if not isinstance(equivalent, str) or not equivalent.strip():
                problems.append("%s.equivalent 必须是写明等价理由的非空字符串" % label)
            elif expect_missed is not None:
                problems.append("%s 同时写了 equivalent 与 expect_missed：等价已表示每条命令都预期漏掉" % label)
    if not problems:
        spec["_commands"] = commands
    return spec, problems


def _mutation_expected(item: Dict[str, Any], command_id: str) -> str:
    """这条变异在这条命令下预期的结果（2.8.0）：标了等价或列进 expect_missed 的预期漏掉，其余预期抓住。"""
    if item.get("equivalent") or command_id in (item.get("expect_missed") or []):
        return "missed"
    return "caught"


def _spec_has_expectations(spec: Dict[str, Any]) -> bool:
    return any(isinstance(item, dict) and (item.get("equivalent") or item.get("expect_missed"))
               for item in spec.get("mutations") or [])


def _insertion_only(item: Dict[str, Any]) -> bool:
    """new 包含完整的 old：原代码仍在，变异只是插入了新代码（2.4.2）。"""
    old, new = item.get("old"), item.get("new")
    return isinstance(old, str) and isinstance(new, str) and bool(old) and old in new


def _mutation_spec_warnings(spec: Dict[str, Any]) -> List[str]:
    """不阻止运行的清单提示（2.4.2）。

    只插入代码的变异，原有逻辑照样执行：插入的代码不改变被测行为时，结果必然是漏掉，
    却不说明缺少测试。KitExperiment 实机：一条“回收之前计算事实”的变异多算了一次，
    没有替换回收之后的那次计算，复审差点据此要求补一条本来就测不出的测试。
    """
    warnings: List[str] = []
    for index, item in enumerate(spec.get("mutations") or [], start=1):
        if isinstance(item, dict) and _insertion_only(item):
            warnings.append("M%02d %s：new 包含完整的 old，原代码仍在，只插入了新代码。插入的代码不改变被测行为时，"
                            "漏掉不说明缺少测试；确认它确实改变了行为（例如提前返回、改写结果）"
                            % (index, item.get("name")))
    return warnings


def _apply_mutation(path: Path, old: str, new: str, count: int) -> Tuple[bytes, int]:
    """把文件中的 old 全部换成 new，但只在它恰好出现 count 次时才写入。

    返回（原始字节, 实际出现次数），调用方用原始字节恢复文件。清单按 LF 书写即可：
    文件是 CRLF 换行时（例如 Windows 上 autocrlf 检出的副本），先按 LF 比对，写回时
    再换回 CRLF。文件不是 UTF-8 文本时抛 UnicodeDecodeError。
    old、new 里照文件原样抄来的 CRLF 也先换成 LF（第 107 轮）：不然 old 在归一过的文本里永远找不到
    （T017 战后门禁照 CRLF 的 events.ts 逐字抄，9 条锚点对不上，多返工一回合），new 写回时还会变成 CR CR LF。
    """
    original = path.read_bytes()
    text = original.decode("utf-8")
    crlf, lf = chr(13) + chr(10), chr(10)
    uses_crlf = crlf in text
    normalized = text.replace(crlf, lf) if uses_crlf else text
    old, new = old.replace(crlf, lf), new.replace(crlf, lf)
    found = normalized.count(old)
    if found == count:
        mutated = normalized.replace(old, new)
        if uses_crlf:
            mutated = mutated.replace(lf, crlf)
        path.write_bytes(mutated.encode("utf-8"))
    return original, found


def _session_aborted(log_path: Path, run: Dict[str, Any]) -> bool:
    """pytest 被 KeyboardInterrupt 打断整个会话：退出码 2，日志里有 `!!! KeyboardInterrupt !!!` 横幅。"""
    if run.get("exit_code") != 2:
        return False
    try:
        text = log_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return re.search(r"!{3,}\s*KeyboardInterrupt\s*!{3,}", text) is not None


def cmd_mutate(args: argparse.Namespace) -> int:
    """在干净副本（基线 + 候选补丁 + setup）上逐个套用最小变异，看测试能否抓住。

    先不做变异运行一次 command，必须通过；之后每个变异单独运行，command 失败（退出码
    非 0 或超时）记为“抓住”，通过记为“漏掉”，old 的出现次数与 count 不符记为“跳过”。
    每次运行后恢复原文件。记录写到 <run-dir>/mutations/NN/。
    ``--tree <路径>`` 对任意一棵树原地做同样的事（2.5.0，见 _mutate_tree）。
    """
    if args.tree:
        return _mutate_tree(args)
    if not args.run_dir:
        raise DispatchError("缺少 run_dir：对 attempt 给 run_dir，对草稿树用 --tree <路径>", EXIT_USAGE)
    if args.out or args.check_anchors:
        raise DispatchError("--out 与 --check-anchors 只在 --tree 模式下有效", EXIT_USAGE)
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, contract = load_attempt(repo, run_dir)
    publication_errors = planner_attempt_publication_errors(repo, run_dir, contract)
    if publication_errors:
        raise DispatchError("planner-v2 发布门禁拒绝变异检查：%s" % "；".join(publication_errors), EXIT_BLOCKED)
    state = get_state(run_dir)
    if state not in REVIEWABLE_STATES and state != "INTEGRATED":
        raise DispatchError("状态 %s 不能做变异检查" % state)
    candidate = read_json_or(run_dir / "candidate.json", {})
    if not candidate.get("tree") or not candidate_patch_ok(run_dir, candidate):
        raise DispatchError("候选补丁缺失、被改动或未通过往返校验，不能建立干净副本")
    spec_path = Path(args.spec)
    spec, problems = _load_mutation_spec(spec_path)
    if problems:
        for problem in problems:
            print("ERROR %s" % problem)
        raise DispatchError("变异清单无效：%d 个问题" % len(problems), EXIT_USAGE)
    warnings = _mutation_spec_warnings(spec)
    for warning in warnings:
        print("WARN  %s" % warning)
    config = repo.config()
    env, _removed = child_env(config)
    grace = float(config.get("kill_grace_seconds", 15))
    root = run_dir / "mutations"
    root.mkdir(exist_ok=True)
    number = _next_number(root)
    out_dir = root / ("%02d" % number)
    out_dir.mkdir()
    shutil.copyfile(str(spec_path), str(out_dir / "spec.json"))
    session = decisions_session(config, repo.agent_dir, out_dir / DECISIONS_RECORD, "mutation-equivalence")
    try:
        workspace = prepare_fresh_workspace(repo, run_dir, meta, contract, candidate, config, out_dir, env, grace)
    except (DispatchError, OSError) as exc:
        write_json(out_dir / "mutations.json", {"aborted": "fresh_workspace_failed", "error": str(exc),
                                                "at": utc_now()}, exclusive=True)
        raise DispatchError("无法建立干净副本：%s" % exc)
    results: List[Dict[str, Any]] = []
    baseline: Optional[Dict[str, Any]] = None
    drifted: List[str] = []
    started = utc_now()
    try:
        baseline, results = _run_mutation_rounds(spec, workspace, out_dir, env, grace, "mutations/", session)
        if not baseline["passed"]:
            write_json(out_dir / "mutations.json", {"aborted": "baseline_failed", "baseline": baseline,
                                                    "at": utc_now()}, exclusive=True)
            raise DispatchError("不做变异时 command 没有通过（%s），变异结果没有意义；先让它在候选上通过"
                                % (baseline.get("reason") or baseline.get("status")))
        tree_after = snapshot_tree(workspace, meta["base_sha"], out_dir, "after", meta.get("git_autocrlf"))
        drifted = tree_drift(workspace, candidate["tree"], tree_after)["modified"]
    finally:
        if not args.keep_workspace:
            remove_worktree(repo, workspace)
    counts = _mutation_counts(results, spec["_commands"][0]["id"] if len(spec["_commands"]) > 1 else None)
    payload = {"run": number, "started_at": started, "ended_at": utc_now(), "candidate_tree": candidate["tree"],
               "spec_sha256": sha256_file(out_dir / "spec.json"), "command": spec["_commands"][0]["argv"],
               "cwd": spec["_commands"][0]["cwd"], "commands": spec["_commands"], "workspace": str(workspace),
               "workspace_kept": bool(args.keep_workspace), "candidate_files_left_modified": drifted,
               "baseline": baseline, "counts": counts, "counts_by_command": _mutation_counts_by_command(results, spec),
               "not_run": _mutations_not_run(spec, results),
               "warnings": warnings, "results": results, "decisions": _mutation_decisions_payload(session)}
    write_json(out_dir / "mutations.json", payload, exclusive=True)
    log_event(run_dir, "mutations", run=number, commands=[c["id"] for c in spec["_commands"]], **counts)
    _print_mutation_totals(results, spec, display_path(out_dir / "mutations.json", repo.root))
    _print_mutation_decisions(session, out_dir / DECISIONS_RECORD)
    if drifted:
        print("WARN  变异后候选文件没有恢复原样：%s（记录仍有效，干净副本%s）"
              % (", ".join(drifted[:10]), "已保留" if args.keep_workspace else "已移除"))
    return EXIT_FAIL if payload["not_run"] else EXIT_OK


def _run_mutation_rounds(spec: Dict[str, Any], workspace: Path, out_dir: Path, env: Dict[str, str],
                         grace: float, log_prefix: str, session=None) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """先不做变异把每条命令各跑一次，再逐个套用变异、依次跑每条命令、恢复；返回（基线记录, 结果列表）。

    基线没有通过时结果列表为空，调用方决定怎么报告。判定与打印两个入口（attempt 与 --tree）完全相同：
    只有退出码非 0 或超时算抓住，会话中断记为出错，只插入代码的变异在结果行标出（2.5.0 抽出）。
    ``log_prefix`` 是结果行里日志路径前面的目录（attempt 模式是 ``mutations/``，--tree 模式为空）。
    ``session`` 是决策会话（2.6.0）：意外漏掉的变异问一次“等价改写还是测试缺口”，答案进记录的 ``decision``，
    on 模式下进结果行后缀；caught/missed/skipped/error 的判定与计数与它无关。

    2.8.0：清单可以有多条命令（``commands``），每条变异只套用一次、每条命令各跑一次，结果按命令记在
    ``commands`` 里（第一条命令的结果同时留在记录顶层，单命令清单的记录形状不变）；每条变异可标预期
    （``expect_missed`` / ``equivalent``），与预期不同的结果列进 ``unexpected``。
    """
    commands = spec["_commands"]
    multi = len(commands) > 1
    labelled = multi or _spec_has_expectations(spec)

    def run_id(base: str, command: Dict[str, Any]) -> str:
        return "%s-%s" % (base, command["id"]) if multi else base

    def item_for(command: Dict[str, Any], rid: str) -> Dict[str, Any]:
        return {"id": rid, "argv": command["argv"], "cwd": command["cwd"],
                "timeout_seconds": command["timeout_seconds"], "expected_exit_code": 0}

    results: List[Dict[str, Any]] = []
    print("MUTATE baseline ...", flush=True)
    baseline_runs: Dict[str, Dict[str, Any]] = {}
    for command in commands:
        baseline_runs[command["id"]] = _run_command_item(item_for(command, run_id("baseline", command)), workspace,
                                                         env, out_dir, grace)
        if not baseline_runs[command["id"]]["passed"]:
            break
    failed = next((cid for cid, run in baseline_runs.items() if not run["passed"]), None)
    baseline = dict(baseline_runs[failed] if failed else baseline_runs[commands[-1]["id"]])
    if multi:
        baseline["commands"] = baseline_runs
        if failed:
            baseline["failed_command"] = failed
            baseline["reason"] = "命令 %s：%s" % (failed, baseline.get("reason") or baseline.get("status"))
    if failed:
        return baseline, results
    for index, item in enumerate(spec["mutations"], start=1):
        mid = "M%02d" % index
        count = item.get("count", 1)
        record: Dict[str, Any] = {"id": mid, "name": item["name"], "file": item["file"],
                                  "count_expected": count, "insertion_only": _insertion_only(item)}
        for key in ("equivalent", "expect_missed"):
            if item.get(key):
                record[key] = item[key]
        runs: Dict[str, Dict[str, Any]] = {}
        original = b""
        path = workspace / item["file"]
        if not path.is_file() or not is_within(path.resolve(), workspace):
            record.update(status="skipped", reason="文件不存在或位于工作副本之外")
        else:
            try:
                original, found = _apply_mutation(path, item["old"], item["new"], count)
            except UnicodeDecodeError:
                record.update(status="skipped", reason="文件不是 UTF-8 文本")
            else:
                record["count_found"] = found
                if found != count:
                    record.update(status="skipped", reason="old 出现 %d 次，期望 %d 次" % (found, count))
                else:
                    try:
                        for command in commands:
                            rid = run_id(mid, command)
                            run = _run_command_item(item_for(command, rid), workspace, env, out_dir, grace)
                            runs[command["id"]] = _mutation_outcome(run, out_dir / ("%s.log" % rid))
                            if runs[command["id"]]["interrupted"]:
                                break
                    finally:
                        path.write_bytes(original)
        if runs:
            first = runs[commands[0]["id"]]
            record.update({key: first[key] for key in ("status", "exit_code", "timed_out", "log", "reason")})
            if multi:
                record["commands"] = runs
        statuses = {cid: run["status"] for cid, run in runs.items()} or {c["id"]: record["status"] for c in commands}
        record["unexpected"] = [cid for cid, status in statuses.items()
                                if status in ("caught", "missed") and status != _mutation_expected(item, cid)]
        if session is not None and any(statuses[cid] == "missed" for cid in record["unexpected"]):
            record["decision"] = _decide_mutation(session, item, original, spec, mid)
        results.append(record)
        _print_mutation_record(record, item, commands, runs, multi, labelled, log_prefix, session)
        if any(run["interrupted"] for run in runs.values()):
            # 文件已在上面恢复；没跑的变异由调用方记进 not_run（第 72 轮）
            print("MUTATE 被中断：后面 %d 条变异没有运行" % (len(spec["mutations"]) - index), flush=True)
            break
    return baseline, results


def _mutations_not_run(spec: Dict[str, Any], results: Sequence[Dict[str, Any]]) -> List[str]:
    """运行被中断时清单里没有轮到的变异（名称）；跑完时为空（第 72 轮）。"""
    return [item["name"] for item in spec["mutations"][len(results):]]


def _mutation_outcome(run: Dict[str, Any], log_path: Path) -> Dict[str, Any]:
    """一次变异运行的判定：只有退出码非 0 或超时算抓住；被拦下的命令、被中断的运行与中断的测试会话是出错。"""
    if run["status"] == "blocked":
        status = "error"
    elif run.get("interrupted"):
        # run_supervised 收到了 Ctrl+C、关闭控制台或控制台的 CTRL_BREAK（第 72 轮）：测试没有跑完，退出码不说明
        # 任何事。此前记成“被取消”却算抓住，mutate 还接着跑后面的变异，按 Ctrl+C 停不下来
        status = "error"
        run = dict(run, reason="命令被中断（Ctrl+C、关闭控制台或控制台的 CTRL_BREAK），测试没有跑完，不算抓住；"
                               "后面的变异不再运行")
    elif not run["passed"] and _session_aborted(log_path, run):
        # 变异让中断冒出了测试，整个 pytest 会话停在这里，后面的用例没有运行（2.3.0）
        status = "error"
        run = dict(run, reason="测试会话被 KeyboardInterrupt 中断（退出码 2），后面的用例没有运行，"
                               "不算抓住；让测试拦住冒出的中断后重跑")
    else:
        status = "missed" if run["passed"] else "caught"
    return {"status": status, "exit_code": run.get("exit_code"), "timed_out": bool(run.get("timed_out")),
            "interrupted": bool(run.get("interrupted")), "log": run.get("log"), "reason": run.get("reason") or ""}


def _print_mutation_record(record: Dict[str, Any], item: Dict[str, Any], commands: Sequence[Dict[str, Any]],
                           runs: Dict[str, Dict[str, Any]], multi: bool, labelled: bool, log_prefix: str,
                           session) -> None:
    """结果行。单命令、没有预期标注的清单与 2.7 一样一条一行；否则每条命令一行，带 [命令] 与预期（2.8.0）。

    日志按清单位置编号（M01…），与变异名称里自带的编号无关：每行写明位置编号与日志路径（2.4.1）。
    --tree 模式的记录目录没有固定名字：结果行只写日志文件名，attempt 模式照旧写 mutations/NN/Mxx.log。
    """
    def shown_log(log: Optional[str]) -> str:
        if not log:
            return ""
        return "日志 %s" % (log_prefix + log if log_prefix else log.rsplit("/", 1)[-1])

    note = _mutation_decision_note(record.get("decision"), session)
    rows = [(cid, runs[cid]) for cid in (c["id"] for c in commands) if cid in runs] or [(None, record)]
    for cid, run in rows:
        expectation = ""
        if labelled and cid is not None and run["status"] in ("caught", "missed"):
            expected = _mutation_expected(item, cid)
            if run["status"] == "missed" and expected == "missed":
                expectation = ("预期内：等价（%s）" % item["equivalent"] if item.get("equivalent")
                               else "预期内（expect_missed）")
            elif run["status"] == "missed":
                expectation = "意外漏掉"
            elif expected == "missed":
                expectation = "意外：标了预期漏掉，却被抓住"
        detail = [part for part in (run.get("reason") or "", expectation,
                                    "只插入代码" if record["insertion_only"] else "", shown_log(run.get("log")),
                                    note if run["status"] == "missed" and cid in record["unexpected"] + [None] else "")
                  if part]
        print("%-7s %s %s%s%s" % (run["status"].upper(), record["id"], item["name"],
                                  " [%s]" % cid if multi and cid is not None else "",
                                  "".join("  " + part for part in detail)), flush=True)


def _mutation_decisions_payload(session) -> Optional[Dict[str, Any]]:
    if session is None:
        return None
    module = _decisions_module()
    payload = {"mode": session.mode, "model": session.settings.model}
    payload.update(module.usage_totals(session.records))
    return payload


def _print_mutation_decisions(session, record_path: Path) -> None:
    if session is None:
        return
    totals = _mutation_decisions_payload(session) or {}
    print("决策（mutation-equivalence, %s）：%d 次调用，%d 次有答案 · 记录 %s" % (
        session.mode, totals.get("calls", 0), totals.get("answered", 0), record_path))


def _mutation_counts(results: Sequence[Dict[str, Any]], command_id: Optional[str] = None) -> Dict[str, int]:
    """计数；给了 command_id 时按那条命令的结果计（多命令清单，2.8.0），跳过的变异对每条命令都算跳过。"""
    def status_of(record: Dict[str, Any]) -> str:
        if command_id is not None and command_id in (record.get("commands") or {}):
            return record["commands"][command_id]["status"]
        return record["status"]
    return {status: sum(1 for r in results if status_of(r) == status)
            for status in ("caught", "missed", "skipped", "error")}


def _mutation_counts_by_command(results: Sequence[Dict[str, Any]], spec: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    """每条命令的计数，加上预期内与意外的条目（2.8.0）。"""
    out: Dict[str, Dict[str, Any]] = {}
    multi = len(spec["_commands"]) > 1
    for command in spec["_commands"]:
        cid = command["id"]
        counts: Dict[str, Any] = dict(_mutation_counts(results, cid if multi else None))
        counts["unexpected_missed"] = [r["id"] for r in results if cid in r.get("unexpected", [])
                                       and (r.get("commands", {}).get(cid, r))["status"] == "missed"]
        counts["unexpected_caught"] = [r["id"] for r in results if cid in r.get("unexpected", [])
                                       and (r.get("commands", {}).get(cid, r))["status"] == "caught"]
        counts["expected_missed"] = counts["missed"] - len(counts["unexpected_missed"])
        out[cid] = counts
    return out


def _print_mutation_totals(results: Sequence[Dict[str, Any]], spec: Dict[str, Any], record_path: str) -> None:
    not_run = _mutations_not_run(spec, results)
    if not_run:
        print("变异清单 %d 条，运行被中断，只跑了 %d 条，下面的计数不完整；没有运行：%s"
              % (len(spec["mutations"]), len(results), "、".join(not_run)))
    by_command = _mutation_counts_by_command(results, spec)
    labelled = len(spec["_commands"]) > 1 or _spec_has_expectations(spec)
    if not labelled:
        counts = by_command[spec["_commands"][0]["id"]]
        print("变异 %d 个：抓住 %d，漏掉 %d，跳过 %d，出错 %d · %s"
              % (len(results), counts["caught"], counts["missed"], counts["skipped"], counts["error"], record_path))
        if counts["missed"]:
            print("漏掉的变异说明没有测试覆盖对应规则：合同测试清单遗漏的，由规划端补测试并单独提交；"
                  "执行器少写的，记入复审（必要时 REVISE）。")
        return
    multi = len(spec["_commands"]) > 1
    for cid, counts in by_command.items():
        unexpected = counts["unexpected_missed"]
        surprise = counts["unexpected_caught"]
        print("变异 %d 个%s：抓住 %d，漏掉 %d（预期 %d，意外 %d%s），跳过 %d，出错 %d%s" % (
            len(results), " · %s" % cid if multi else "", counts["caught"], counts["missed"],
            counts["expected_missed"], len(unexpected), "：" + " ".join(unexpected) if unexpected else "",
            counts["skipped"], counts["error"],
            "；标了预期漏掉却被抓住 %d：%s" % (len(surprise), " ".join(surprise)) if surprise else ""))
    print("记录：%s" % record_path)
    if any(counts["unexpected_missed"] for counts in by_command.values()):
        print("意外漏掉的变异说明没有测试覆盖对应规则：合同测试清单遗漏的，由规划端补测试并单独提交；"
              "执行器少写的，记入复审（必要时 REVISE）。预期内的不用再判。")
    if any(counts["unexpected_caught"] for counts in by_command.values()):
        print("标了预期漏掉却被抓住：等价判断或“留给 oracle”的划分不对，复审记录里更正。")


def _anchor_count(path: Path, old: str) -> int:
    """old 在文件里的出现次数，按 _apply_mutation 的口径（文件与 old 的 CRLF 都先按 LF 比对）。"""
    crlf, lf = chr(13) + chr(10), chr(10)
    text = path.read_bytes().decode("utf-8")
    return text.replace(crlf, lf).count(old.replace(crlf, lf))


#: --check-anchors 的“最相近”提示：相似度不到这个值的行不列出。
ANCHOR_HINT_MIN_RATIO = 0.6


#: 字符级提示里，不同之处两边各带多少个字符的上下文
ANCHOR_DIFF_CONTEXT = 12


def _first_difference(wanted: str, actual: str, where: str = "old 首行") -> List[str]:
    """第一处不同在第几个字符、两边各是什么（第 85 轮）。T016 的 W-M20 与源码 99% 相似、只差一个 `[`，
    “最相近”那一行看不出差在哪，门禁端两回合都没改对。"""
    import difflib
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, wanted, actual, autojunk=False).get_opcodes():
        if tag == "equal" or (tag == "insert" and i1 in (0, len(wanted))):
            continue  # old 可以只是这一行的一段：文件那一行在它前后多出来的不算不同
        what = {"insert": "文件里多了「%s」" % actual[j1:j2][:40], "delete": "old 里多了「%s」" % wanted[i1:i2][:40],
                "replace": "old 是「%s」，文件是「%s」" % (wanted[i1:i2][:40], actual[j1:j2][:40])}[tag]
        return ["  第一处不同在 %s（去掉首尾空白）第 %d 个字符：%s；old …%s…，文件 …%s…" % (
            where, i1 + 1, what, wanted[max(0, i1 - ANCHOR_DIFF_CONTEXT):i2 + ANCHOR_DIFF_CONTEXT],
            actual[max(0, j1 - ANCHOR_DIFF_CONTEXT):j2 + ANCHOR_DIFF_CONTEXT])]
    return []


def _later_difference(old: str, lines: List[str], number: int) -> List[str]:
    """首行在文件第 number 行对上了（或只是那一行的一段）：逐行比 old 的后续行与文件里接着的行（第 86 轮）。
    themistally-15 实测：两行的 old 第二行是 `a + 2`、文件是 `a + 1`，只给“最相近 L2（100%）”，最像“已经对上了”。"""
    rest = old.split(chr(10))
    while rest and not rest[0].strip():
        rest.pop(0)
    rest = rest[1:]
    while rest and not rest[-1].strip():
        rest.pop()  # old 末尾的换行不算一行
    end = len(lines) - 1 if lines and lines[-1] == "" else len(lines)  # 文件以换行结尾时 split 多出的空串不算一行
    for offset, wanted in enumerate(rest, start=1):
        index = number - 1 + offset
        if index >= end:
            return ["  首行对上了；文件在 L%d 就结束了，old 还多 %d 行" % (end, len(rest) - offset + 1)]
        want, have = wanted.strip(), lines[index].strip()
        if want == have or (offset == len(rest) and have.startswith(want)):  # 末行可以只是那一行的开头
            continue
        return ["  首行对上了，old 第 %d 行与文件 L%d 不同" % (offset + 1, index + 1)] + _first_difference(
            want, have, "old 第 %d 行" % (offset + 1))
    return ["  逐行去掉首尾空白之后都对上了：差在缩进、行尾空白或换行"]


def _anchor_hints(path: Path, old: str, found: int) -> List[str]:
    """锚点对不上时该往哪里改（2.8.0）。

    出现 0 次：按 old 的第一个非空行，列出文件里最相近的至多 3 行（行号与原文）——常见原因是候选改了
    措辞、拆了句子或换了缩进。最相近的那一行下面再给第一处不同的字符位置与两边的片段（第 85 轮）。
    出现多次：列出每一处的起始行号与锚点之后的下一行，方便补一行上下文让它唯一。
    """
    import difflib
    lines = path.read_bytes().decode("utf-8").replace(chr(13) + chr(10), chr(10)).split(chr(10))
    old = old.replace(chr(13) + chr(10), chr(10))  # 与 _anchor_count 同一口径（第 107 轮）
    if found == 0:
        first = next((line.strip() for line in old.split(chr(10)) if line.strip()), "")
        if not first:
            return []
        scored = sorted(((difflib.SequenceMatcher(None, first, line.strip()).ratio(), number, line)
                         for number, line in enumerate(lines, start=1) if line.strip()), key=lambda x: (-x[0], x[1]))
        near = ["最相近 L%d（%.0f%%）：%s" % (number, ratio * 100, line.strip()[:160])
                for ratio, number, line in scored[:3] if ratio >= ANCHOR_HINT_MIN_RATIO]
        if not near:
            return ["文件里没有相近的行"]
        best = scored[0]
        return near[:1] + (_first_difference(first, best[2].strip()) or _later_difference(old, lines, best[1])) + near[1:]
    text = chr(10).join(lines)
    hints: List[str] = []
    start = text.find(old)
    while start != -1 and len(hints) < 5:
        line_no = text.count(chr(10), 0, start) + 1
        end_line = text.count(chr(10), 0, start + len(old)) + 1
        following = lines[end_line] if end_line < len(lines) else ""
        hints.append("出现在 L%d；锚点之后的下一行：%s" % (line_no, following.strip()[:160] or "（空行）"))
        start = text.find(old, start + 1)
    return hints


def _check_anchors(tree: Path, spec: Dict[str, Any]) -> int:
    """--check-anchors：只核对每条 old 的出现次数，不运行命令，不写任何文件（2.5.0）。"""
    mismatched = 0
    hints: List[str] = []
    for index, item in enumerate(spec["mutations"], start=1):
        mid = "M%02d" % index
        count = item.get("count", 1)
        path = tree / item["file"]
        if not path.is_file() or not is_within(path.resolve(), tree):
            status, detail = "MISSING", "文件不存在或位于树之外"
        else:
            try:
                found = _anchor_count(path, item["old"])
            except UnicodeDecodeError:
                status, detail = "MISSING", "文件不是 UTF-8 文本"
            else:
                status = "OK" if found == count else "MISMATCH"
                detail = "出现 %d 次" % found if found == count else "出现 %d 次，期望 %d 次" % (found, count)
                if found != count:
                    hints = _anchor_hints(path, item["old"], found)
        if status != "OK":
            mismatched += 1
        print("%-8s %s %s  %s" % (status, mid, item["name"], detail), flush=True)
        for hint in hints:
            print("         %s" % hint, flush=True)
        hints = []
    total = len(spec["mutations"])
    print("锚点核对：%d 条，%d 条不符" % (total, mismatched))
    return EXIT_OK if not mismatched else EXIT_FAIL


def _mutate_tree(args: argparse.Namespace) -> int:
    """mutate --tree：对任意一棵树（规划端的草稿 worktree）原地做变异，不要求 attempt（2.5.0）。

    判定与 attempt 模式是同一段代码；记录不写进被变异的树（默认系统临时目录，结束时打印），每条变异之后
    恢复原文件，结束时再核对清单里的每个文件与开始时逐字节相同。KitExperiment 的三轮反馈都点名要它：
    规划端此前每轮用临时脚本跑草稿变异，判定口径曾与 kit 不一致（任何非零退出码都算抓住，掩盖了会话中断）。
    """
    if args.run_dir:
        raise DispatchError("--tree 与 run_dir 二选一：对 attempt 用 run_dir，对草稿树用 --tree", EXIT_USAGE)
    tree = Path(args.tree).resolve()
    if not tree.is_dir():
        raise DispatchError("--tree 不是目录：%s" % tree, EXIT_USAGE)
    spec_path = Path(args.spec)
    spec, problems = _load_mutation_spec(spec_path)
    if problems:
        for problem in problems:
            print("ERROR %s" % problem)
        raise DispatchError("变异清单无效：%d 个问题" % len(problems), EXIT_USAGE)
    if args.check_anchors:
        return _check_anchors(tree, spec)
    warnings = _mutation_spec_warnings(spec)
    for warning in warnings:
        print("WARN  %s" % warning)
    repo_of_tree: Optional[Repo] = None
    try:
        repo_of_tree = Repo.discover(args.repo)
        config = repo_of_tree.config()
    except DispatchError:
        config = {}
    env, _removed = child_env(config)
    grace = float(config.get("kill_grace_seconds", 15))
    if args.out:
        out_dir = Path(args.out).resolve()
        if is_within(out_dir, tree):
            raise DispatchError("--out 不能在被变异的树里面：%s" % out_dir, EXIT_USAGE)
        if out_dir.exists() and any(out_dir.iterdir()):
            raise DispatchError("--out 目录已有内容：%s" % out_dir, EXIT_USAGE)
        out_dir.mkdir(parents=True, exist_ok=True)
    else:
        out_dir = Path(tempfile.mkdtemp(prefix="pi-mutate-tree-")).resolve()
    shutil.copyfile(str(spec_path), str(out_dir / "spec.json"))
    before: Dict[str, bytes] = {}
    for item in spec["mutations"]:
        path = tree / item["file"]
        if item["file"] not in before and path.is_file() and is_within(path.resolve(), tree):
            before[item["file"]] = path.read_bytes()
    started = utc_now()
    session = decisions_session(config, repo_of_tree.agent_dir if repo_of_tree else None,
                                out_dir / DECISIONS_RECORD, "mutation-equivalence")
    baseline, results = _run_mutation_rounds(spec, tree, out_dir, env, grace, "", session)
    left = [name for name, data in before.items() if (tree / name).read_bytes() != data]
    if not baseline["passed"]:
        write_json(out_dir / "mutations.json", {"aborted": "baseline_failed", "baseline": baseline, "tree": str(tree),
                                                "at": utc_now()}, exclusive=True)
        raise DispatchError("不做变异时 command 没有通过（%s），变异结果没有意义；先让它在这棵树上通过 · 记录 %s"
                            % (baseline.get("reason") or baseline.get("status"), out_dir / "mutations.json"))
    for record in results:
        for run in [record] + list((record.get("commands") or {}).values()):
            if run.get("log"):
                run["log"] = run["log"].rsplit("/", 1)[-1]
    counts = _mutation_counts(results, spec["_commands"][0]["id"] if len(spec["_commands"]) > 1 else None)
    payload = {"tree": str(tree), "started_at": started, "ended_at": utc_now(),
               "spec_sha256": sha256_file(out_dir / "spec.json"), "command": spec["_commands"][0]["argv"],
               "cwd": spec["_commands"][0]["cwd"], "commands": spec["_commands"], "files_left_modified": left,
               "baseline": baseline, "counts": counts, "counts_by_command": _mutation_counts_by_command(results, spec),
               "not_run": _mutations_not_run(spec, results),
               "warnings": warnings, "results": results, "decisions": _mutation_decisions_payload(session)}
    write_json(out_dir / "mutations.json", payload, exclusive=True)
    _print_mutation_totals(results, spec, str(out_dir / "mutations.json"))
    _print_mutation_decisions(session, out_dir / DECISIONS_RECORD)
    if left:
        print("WARN  变异后文件没有恢复原样：%s" % ", ".join(left[:10]))
    return EXIT_FAIL if payload["not_run"] else EXIT_OK


#: Codex 默认读取项目指令文件的上限（project_doc_max_bytes，字节）。
CODEX_PROJECT_DOC_MAX_BYTES = 32768
#: 技能的唯一来源（Codex 与 Pi 原生发现；执行器运行时由 --no-skills 屏蔽）。
SKILL_SOURCE_DIR = ".agents/skills"
#: Claude Code 只从这里发现技能：由 sync-adapters 从 SKILL_SOURCE_DIR 复制，不要手改。
CLAUDE_SKILL_DIR = ".claude/skills"
#: sync-adapters 负责同步的技能（只动这几个目录，不碰仓库自己的其他技能）。
KIT_SKILLS = ("check-pi-env", "plan-task", "dispatch-pi", "review-pi")


#: Windows 的 FILE_ATTRIBUTE_REPARSE_POINT：junction、符号链接等重解析点都带这个属性。
_FILE_ATTRIBUTE_REPARSE_POINT = 0x400


def is_link_or_junction(path: Any) -> bool:
    """符号链接、Windows junction 或其他重解析点；接受 str 或 Path。

    Python 3.12 之前 os.path.islink 不认 junction，os.walk(followlinks=False) 也会进入 junction，
    所以在 Windows 上另外检查重解析点属性。把所有重解析点都当作链接，是保守的做法。
    3.0 第一轮起公开，kit_logs、kit_plugins 只调用它，不另写同类实现。
    """
    if os.path.islink(path):
        return True
    isjunction = getattr(os.path, "isjunction", None)  # Python 3.12+
    if isjunction is not None and isjunction(path):
        return True
    if os.name == "nt":
        try:
            attributes = getattr(os.lstat(path), "st_file_attributes", 0)
        except (OSError, ValueError):  # ValueError：含 NUL 或编码不了的路径（os.path.islink 对它们返回 False）
            return False
        return bool(attributes & _FILE_ATTRIBUTE_REPARSE_POINT)
    return False


_is_link_or_junction = is_link_or_junction  # 旧名保留


def first_link_component(root: Path, rel: str) -> Optional[str]:
    """``root`` 之下 ``rel`` 从根往下第一个是链接或 junction 的那一级（相对 root 的 POSIX 路径），没有则 None。

    只查 rel 的各级，不查 root 本身。rel 必须是 root 之下不含 ``..`` 的相对路径（调用方先做词法规范化），
    否则 ValueError。与 kit_install._link_level 同义；3.0 第一轮起供 kit_logs、kit_plugins 共用。
    """
    text = rel.replace("\\", "/")
    parts = [part for part in text.split("/") if part not in ("", ".")]
    if text.startswith("/") or os.path.isabs(rel) or os.path.splitdrive(rel)[0] or ".." in parts:
        raise ValueError("first_link_component 需要 root 之下不含 .. 的相对路径：%r" % rel)
    current = Path(root)
    for index, part in enumerate(parts):
        current = current / part
        if is_link_or_junction(current):
            return "/".join(parts[:index + 1])
    return None


def _tree_files(root: Path) -> Dict[str, bytes]:
    """目录下全部普通文件的 {相对路径: 字节}。

    不跟随、也不收录符号链接与 Windows junction（见 _is_link_or_junction），跳过 __pycache__；
    目录不存在或本身是链接时为空。这样源目录中的链接不会把仓库之外的内容带进副本。
    """
    files: Dict[str, bytes] = {}
    if not root.is_dir() or _is_link_or_junction(str(root)):
        return files
    for dirpath, dirnames, filenames in os.walk(str(root), followlinks=False):
        dirnames[:] = sorted(name for name in dirnames
                             if name != "__pycache__" and not _is_link_or_junction(os.path.join(dirpath, name)))
        for filename in sorted(filenames):
            path = Path(dirpath) / filename
            if _is_link_or_junction(str(path)) or not path.is_file():
                continue
            files[path.relative_to(root).as_posix()] = path.read_bytes()
    return files


def _repo_local_path(repo_root: Path, rel: str, purpose: str) -> Path:
    """仓库相对路径 rel 的真实位置必须就是仓库内的预期位置。

    路径自身或任何上级目录是符号链接或 junction 时，解析后的位置与预期不同，抛 DispatchError。
    purpose 写进报错，说明为什么拒绝。
    """
    path = repo_root / rel
    expected = repo_root.resolve() / rel
    actual = path.resolve()
    if os.path.normcase(str(actual)) != os.path.normcase(str(expected)):
        raise DispatchError("%s 或其上级目录是符号链接或 junction（解析为 %s）：%s。先删去链接，改用真实目录"
                            % (rel, actual, purpose))
    return path


def skill_source(repo_root: Path, name: str) -> Path:
    """.agents/skills/<name> 的路径。它或上级目录是链接时拒绝读取，以免把仓库之外的内容复制进副本。"""
    return _repo_local_path(repo_root, "%s/%s" % (SKILL_SOURCE_DIR, name), "拒绝读取，以免把链接指向的内容复制进副本")


def claude_skill_target(repo_root: Path, name: str) -> Path:
    """.claude/skills/<name> 的路径，并确认它真的位于仓库内。

    它自身或上级目录（.claude、.claude/skills）是符号链接或 junction 时拒绝同步：否则删除旧副本时
    会删到链接指向的目录，可能在仓库之外，也可能正是 .agents/skills 中的源。
    """
    return _repo_local_path(repo_root, "%s/%s" % (CLAUDE_SKILL_DIR, name),
                            "拒绝同步，以免写入或删除链接指向的目录")


def claude_adapters_installed(repo_root: Path) -> bool:
    """仓库里是否装了 Claude Code 的技能副本（任一 Code-Kit 技能目录存在即算）；路径先经链接校验。"""
    return any(claude_skill_target(repo_root, name).exists() for name in KIT_SKILLS)


def adapter_drift(repo_root: Path) -> Tuple[List[str], List[str]]:
    """比较 .agents/skills 与 .claude/skills 中的 Code-Kit 技能。

    返回（源目录中缺少的技能, 副本与源不一致之处）。只比较 KIT_SKILLS，逐字节比较。源与副本都先经过
    链接校验（skill_source、claude_skill_target）：任何一侧指向仓库之外时抛 DispatchError，不读取其内容。
    """
    missing: List[str] = []
    drift: List[str] = []
    for name in KIT_SKILLS:
        source = _tree_files(skill_source(repo_root, name))
        copy_dir = claude_skill_target(repo_root, name)  # 源缺失时也先校验副本目录
        if "SKILL.md" not in source:
            missing.append(name)
            continue
        copy = _tree_files(copy_dir)
        for rel in sorted(set(source) | set(copy)):
            if rel not in copy:
                drift.append("%s/%s：副本缺失" % (name, rel))
            elif rel not in source:
                drift.append("%s/%s：副本多出（源中没有）" % (name, rel))
            elif source[rel] != copy[rel]:
                drift.append("%s/%s：内容不同" % (name, rel))
    return missing, drift


def sync_adapters(repo_root: Path) -> List[str]:
    """把 KIT_SKILLS 从 .agents/skills 整目录复制到 .claude/skills，返回实际更新的技能名。

    先校验全部目标路径（见 claude_skill_target），任何一个不安全就一个都不改。
    """
    targets = {name: claude_skill_target(repo_root, name) for name in KIT_SKILLS}
    changed: List[str] = []
    for name in KIT_SKILLS:
        source = _tree_files(skill_source(repo_root, name))
        if "SKILL.md" not in source:
            continue
        target_dir = targets[name]
        if _tree_files(target_dir) == source:
            continue
        if target_dir.exists():
            shutil.rmtree(str(target_dir))
        for rel, data in source.items():
            target = target_dir / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        changed.append(name)
    return changed


def planner_file_notes(repo_root: Path, facts: Dict[str, Any]) -> List[str]:
    """规划端读取的规则文件与技能副本的检查（doctor 用）。"""
    notes: List[str] = []
    base = repo_root.resolve()
    agents_md = repo_root / "AGENTS.md"
    if agents_md.is_file():
        if not is_within(agents_md.resolve(), base):
            notes.append("AGENTS.md 是指向仓库之外的链接（%s）：规划端与执行器读到的是仓库之外的内容，"
                         "而且 worktree 中不一定有同样的文件" % agents_md.resolve())
        size = agents_md.stat().st_size
        facts["agents_md_bytes"] = size
        if size > CODEX_PROJECT_DOC_MAX_BYTES:
            notes.append("AGENTS.md 有 %d 字节，超过 Codex 默认读取上限 %d 字节（project_doc_max_bytes）：超出部分不会被 "
                         "Codex 读取" % (size, CODEX_PROJECT_DOC_MAX_BYTES))
    else:
        notes.append("仓库根目录没有 AGENTS.md：规划端与执行器都读不到协作规则")
    claude_md = repo_root / "CLAUDE.md"
    if claude_md.is_file():
        target = claude_md.resolve()
        if not is_within(target, base):
            # 不读取仓库之外的内容，只提示。
            notes.append("CLAUDE.md 是指向仓库之外的链接（%s）：Claude Code 会读取该文件，而不是本仓库的 AGENTS.md" % target)
        elif os.path.normcase(str(target)) == os.path.normcase(str(base / "AGENTS.md")):
            pass  # CLAUDE.md 链接到 AGENTS.md：Claude Code 文档给出的合法做法，读到的就是 AGENTS.md
        elif "@AGENTS.md" not in claude_md.read_text(encoding="utf-8", errors="replace"):
            notes.append("仓库有 CLAUDE.md，但其中没有 @AGENTS.md：有 CLAUDE.md 时 Claude Code 只读 CLAUDE.md，"
                         "读不到 AGENTS.md 中的协作规则。在 CLAUDE.md 中加一行 @AGENTS.md，或删去 CLAUDE.md")
    try:
        missing, drift = adapter_drift(repo_root)
    except DispatchError as exc:
        facts["claude_skill_adapters"] = {"error": str(exc)}
        notes.append(str(exc))
        return notes
    installed = claude_adapters_installed(repo_root)
    # 只用 Codex 时可以不装 Claude Code 副本：没有任何副本时不算不一致。
    facts["claude_skill_adapters"] = {"installed": installed, "missing_sources": missing,
                                      "drift": drift[:50] if installed else []}
    if len(missing) == len(KIT_SKILLS):
        legacy = [name for name in KIT_SKILLS if (claude_skill_target(repo_root, name) / "SKILL.md").is_file()]
        if legacy:
            notes.append("技能仍只在 .claude/skills（1.x 布局）：Codex 读不到。按 README 的升级说明移到 .agents/skills，"
                         "再运行 sync-adapters")
        else:
            notes.append("没有找到 Code-Kit 技能（.agents/skills/%s 等）" % KIT_SKILLS[0])
    elif missing:
        notes.append(".agents/skills 中缺少技能：%s" % ", ".join(missing))
    if drift and installed:
        notes.append("Claude Code 的技能副本（.claude/skills）与 .agents/skills 不一致 %d 处：运行 "
                     "bash scripts/dispatch-pi.sh sync-adapters" % len(drift))
    return notes


def cmd_sync_adapters(args: argparse.Namespace) -> int:
    """.agents/skills 是技能的唯一来源；Claude Code 只读 .claude/skills，因此复制一份给它。"""
    repo = Repo.discover(args.repo)
    missing, drift = adapter_drift(repo.root)
    if len(missing) == len(KIT_SKILLS):
        raise DispatchError("没有找到 %s/<技能>/SKILL.md：仓库可能仍是 1.x 布局（技能在 .claude/skills），"
                            "见 README 的升级说明" % SKILL_SOURCE_DIR)
    for name in missing:
        print("WARN  %s/%s 缺少 SKILL.md，跳过" % (SKILL_SOURCE_DIR, name))
    if args.check:
        for item in drift:
            print("DRIFT %s" % item)
        if drift or missing:
            print("Claude Code 的技能副本与 %s 不一致：%d 处%s。补齐源文件后运行 bash scripts/dispatch-pi.sh "
                  "sync-adapters 同步。" % (SKILL_SOURCE_DIR, len(drift),
                                           "；另有 %d 个技能缺少源文件" % len(missing) if missing else ""))
            return EXIT_FAIL
        print("Claude Code 的技能副本（%s）与 %s 一致。" % (CLAUDE_SKILL_DIR, SKILL_SOURCE_DIR))
        return EXIT_OK
    changed = sync_adapters(repo.root)
    if changed:
        print("已同步到 %s：%s。请一并提交。" % (CLAUDE_SKILL_DIR, ", ".join(changed)))
    else:
        print("Claude Code 的技能副本已是最新，没有改动。")
    if missing:
        print("缺少源文件的技能没有同步：%s" % ", ".join(missing))
        return EXIT_FAIL
    return EXIT_OK


#: wait 视为“仍在进行”的状态。
WAIT_ACTIVE_STATES = ("PREPARING", "RUNNING", "COLLECTING")


def cmd_wait(args: argparse.Namespace) -> int:
    """阻塞等待 attempt 结束，给没有后台完成通知的规划端（如 Codex）轮询用。

    进入明确的结束状态（TERMINAL_STATES）时打印状态并退出 0；到时仍在运行时打印进度并退出 3，调用方
    可以再次调用。刚在后台启动的 run 可能还没来得及领取，所以 PREPARED 状态最多再等 60 秒，仍未开始
    时退出 3。state.json 缺失、损坏或状态未知时退出 1，不把它当成已结束。
    """
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    if args.timeout < 1:
        raise DispatchError("--timeout 必须是正整数（秒）", EXIT_USAGE)
    started = time.monotonic()
    shown = display_path(run_dir, repo.root)
    session = None
    if getattr(args, "assess", False):
        session = decisions_session(repo.config(), repo.agent_dir, run_dir / DECISIONS_RECORD, "run-health")
        if session is None:
            print("NOTE  --assess：决策模式为 off 或 run-health 未启用，只按状态等待")
    tracker: Dict[str, Any] = {}
    last_assessed = -1e9
    while True:
        state = get_state(run_dir)
        elapsed = time.monotonic() - started
        if session is not None and state == "RUNNING" and elapsed - last_assessed >= args.assess_interval:
            last_assessed = elapsed
            line = assess_run(run_dir, session, tracker)
            if line:
                print(line, flush=True)
        if state in WAIT_ACTIVE_STATES or (state == "PREPARED" and elapsed < min(60, args.timeout)):
            if elapsed >= args.timeout:
                progress = _live_progress(run_dir) if state == "RUNNING" else ""
                print("仍在运行：%s · %s%s。再次运行 wait 继续等待。" % (shown, state, " · " + progress if progress else ""))
                return EXIT_BLOCKED
            time.sleep(max(0.2, min(args.interval, args.timeout - elapsed)))
            continue
        if state == "PREPARED":
            print("attempt 仍是 PREPARED：run 没有开始（或启动前就失败了）。检查后台命令的输出：%s" % shown)
            return EXIT_BLOCKED
        if state not in TERMINAL_STATES:
            print("无法确定 attempt 的状态（%s）：state.json 缺失、损坏或状态未知。检查 %s" % (state, shown))
            return EXIT_FAIL
        print("已结束：%s · %s" % (shown, state))
        summary = run_dir / "summary.md"
        if summary.is_file():
            print("摘要：%s" % display_path(summary, repo.root))
        return EXIT_OK


def remove_worktree(repo: Repo, path: Path) -> None:
    git(["worktree", "remove", "--force", str(path)], repo.root, check=False)


def cmd_check(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, contract = load_attempt(repo, run_dir)
    publication_errors = planner_attempt_publication_errors(repo, run_dir, contract)
    if publication_errors:
        raise DispatchError("planner-v2 发布门禁拒绝验收检查：%s" % "；".join(publication_errors), EXIT_BLOCKED)
    state = get_state(run_dir)
    if state not in REVIEWABLE_STATES:
        raise DispatchError("状态 %s 不能运行验收检查" % state)
    origin_notes = attempt_origin_notes(repo, meta)
    for note in origin_notes:
        print("NOTE  %s" % note)
    candidate = read_json_or(run_dir / "candidate.json", {})
    if not candidate.get("tree"):
        raise DispatchError("没有候选记录（candidate.json），无法把检查绑定到确切内容")
    checks = raised_checks(contract["checks"], getattr(args, "timeout_at_least", None))
    if args.only:
        wanted = [x.strip() for x in args.only.split(",") if x.strip()]
        unknown = [x for x in wanted if x not in {c["id"] for c in checks}]
        if unknown:
            raise DispatchError("未知检查：%s" % ", ".join(unknown), EXIT_USAGE)
        checks = [c for c in checks if c["id"] in wanted]
    if not checks:
        raise DispatchError("合同没有可运行的检查", EXIT_USAGE)
    config = repo.config()
    env, removed = child_env(config)
    grace = float(config.get("kill_grace_seconds", 15))
    artifacts = artifact_matchers(config)
    checks_root = run_dir / "checks"
    checks_root.mkdir(exist_ok=True)
    number = _next_number(checks_root)
    out_dir = checks_root / ("%02d" % number)
    out_dir.mkdir()
    fresh_workspace: Optional[Path] = None
    if args.fresh:
        if not candidate_patch_ok(run_dir, candidate):
            raise DispatchError("候选补丁缺失、被改动或未通过往返校验，不能建立干净副本")
        try:
            fresh_workspace = prepare_fresh_workspace(repo, run_dir, meta, contract, candidate, config, out_dir,
                                                      env, grace)
        except (DispatchError, OSError) as exc:
            write_json(out_dir / "checks.json", {"aborted": "fresh_workspace_failed", "mode": "fresh",
                                                 "error": str(exc), "at": utc_now()}, exclusive=True)
            raise DispatchError("无法建立干净的验收副本：%s" % exc)
        work_dir = fresh_workspace
    else:
        work_dir = Path(meta["worktree"])
        if not work_dir.is_dir():
            raise DispatchError("worktree 已不存在：%s%s；可用 --fresh 在干净副本上验收"
                                % (work_dir, "（attempt 不在本机派遣）" if origin_notes else ""))
    try:
        tree_before = snapshot_tree(work_dir, meta["base_sha"], out_dir, "before", meta.get("git_autocrlf"))
        drift_before = tree_drift(work_dir, candidate["tree"], tree_before)
        pre_artifacts, pre_unexpected = split_extras(drift_before["added"], artifacts)
        if drift_before["modified"] or pre_unexpected:
            write_json(out_dir / "checks.json", {"aborted": "candidate_drift",
                                                 "mode": "fresh" if args.fresh else "in_place",
                                                 "tree_now": tree_before,
                                                 "candidate_tree": candidate["tree"],
                                                 "modified": drift_before["modified"],
                                                 "unexpected_files": pre_unexpected, "at": utc_now()},
                       exclusive=True)
            raise DispatchError(
                "工作副本与候选不一致，检查结果无法代表候选：被修改的候选文件 %s；候选之外的新文件 %s。"
                "删除这些额外文件、重新派遣以固定新候选，或用 --fresh 在干净副本上验收。"
                % (drift_before["modified"][:10] or "无", pre_unexpected[:10] or "无"), EXIT_DRIFT)
        started = utc_now()
        results = []
        for item in checks:
            print("CHECK %s ..." % item["id"], flush=True)
            record = _run_command_item(item, work_dir, env, out_dir, grace)
            results.append(record)
            print("CHECK %s %s %s" % (item["id"], record["status"], record.get("reason") or ""), flush=True)
        tree_after = snapshot_tree(work_dir, meta["base_sha"], out_dir, "after", meta.get("git_autocrlf"))
        drift_after = tree_drift(work_dir, candidate["tree"], tree_after)
        post_artifacts, post_unexpected = split_extras(drift_after["added"], artifacts)
    finally:
        if fresh_workspace is not None and not args.keep_workspace:
            remove_worktree(repo, fresh_workspace)
    all_ids = {c["id"] for c in contract["checks"] if c.get("required", True)}
    ran_ids = {r["id"] for r in results}
    required_ok = all(r["passed"] for r in results if r["required"])
    payload = {"run": number, "mode": "fresh" if args.fresh else "in_place", "workspace": str(work_dir),
               "workspace_kept": bool(args.fresh and args.keep_workspace),
               "started_at": started, "ended_at": utc_now(), "candidate_tree": candidate["tree"],
               "tree_before": tree_before, "tree_after": tree_after,
               "modified_by_checks": bool(drift_after["modified"]),
               "candidate_files_modified": drift_after["modified"],
               "unexpected_files_by_checks": post_unexpected[:200],
               "artifact_files": sorted(set(pre_artifacts) | set(post_artifacts))[:200],
               "covers_all_required": all_ids <= ran_ids, "all_required_passed": required_ok,
               "env_removed": removed, "results": results}
    write_json(out_dir / "checks.json", payload, exclusive=True)
    log_event(run_dir, "checks", run=number, mode=payload["mode"], passed=required_ok,
              covers_all_required=payload["covers_all_required"])
    if payload["modified_by_checks"]:
        print("WARN  检查修改了候选文件：%s（结果不能作为 PASS 证据）" % ", ".join(drift_after["modified"][:10]))
    if post_unexpected:
        print("WARN  检查产生了候选之外的新文件：%s。确属缓存或报告时，加入 .gitignore 或 "
              "dispatch.config.json 的 check_artifact_patterns。" % ", ".join(post_unexpected[:10]))
    print("检查结果（%s）：%s · %s" % (payload["mode"], "全部必要检查通过" if required_ok else "存在失败的必要检查",
                                   display_path(out_dir / "checks.json", repo.root)))
    clean = required_ok and not payload["modified_by_checks"] and not post_unexpected
    return EXIT_OK if clean else EXIT_FAIL


#: 检查日志里这些话说明“目标不存在”，而不是“行为不对”。只用来改写 baseline 的说明文字，不影响判定。
MISSING_TARGET_PATTERNS = (
    r"Could not find", r"no such file", r"ENOENT", r"no tests? (?:found|ran|collected)",
    r"No test files found", r"collected 0 items", r"is not recognized", r"cannot find module",
    r"找不到", r"不存在",
)


def _looks_like_missing_target(out_dir: Path, record: Dict[str, Any]) -> bool:
    """基线上失败的检查，其日志是否只是在说“文件 / 用例不存在”。"""
    log_path = out_dir / ("%s.log" % record.get("id"))
    try:
        text = log_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return any(re.search(pattern, text, re.I) for pattern in MISSING_TARGET_PATTERNS)


def cmd_baseline(args: argparse.Namespace) -> int:
    """派遣前在基线上运行合同检查：用来证明修复的探针应当在基线上失败，否则它区分不了修复前后。

    检查项可以用 expect_on_base 声明期望（fail / pass / any，缺省 any）。结果写入
    .agent/runs/<task-id>/baseline/NN/，不创建 attempt，不计入预算。
    """
    repo = Repo.discover(args.repo)
    key = plan_key_from_arg(repo, args.plan_key)
    contract, errors, warnings = validate_plan(repo, key)
    _print_messages(errors, warnings)
    if errors or contract is None:
        raise DispatchError("合同校验失败，无法运行基线检查。", EXIT_USAGE)
    # Freeze and revalidate the exact pair consumed by the baseline run.  A
    # replacement between validate_plan() and this point must not turn into a
    # valid but unreviewed contract execution.
    md_path, json_path = repo.plan_paths(key)
    try:
        frozen_md = md_path.read_bytes()
        frozen_json = json_path.read_bytes()
        frozen_text = frozen_md.decode("utf-8")
        frozen_contract, frozen_errors, _frozen_raw = _load_fixed_contract_pair(
            repo, key, frozen_md, frozen_json, frozen_text)
    except ModuleNotFoundError as exc:
        raise DispatchError("planner-v2 严格 JSON 解码器不可用：%s" % exc, EXIT_BLOCKED)
    except (OSError, ValueError, UnicodeDecodeError) as exc:
        raise DispatchError("基线合同固定字节无法重新校验：%s" % exc, EXIT_DRIFT)
    if frozen_errors or frozen_contract is None:
        raise DispatchError("基线合同固定字节未通过校验：%s" % "；".join(frozen_errors), EXIT_DRIFT)
    if frozen_contract != contract:
        raise DispatchError("合同在校验后发生变化，拒绝运行基线检查。", EXIT_DRIFT)
    contract = frozen_contract
    checks = contract["checks"]
    if args.only:
        wanted = [x.strip() for x in args.only.split(",") if x.strip()]
        unknown = [x for x in wanted if x not in {c["id"] for c in checks}]
        if unknown:
            raise DispatchError("未知检查：%s" % ", ".join(unknown), EXIT_USAGE)
        checks = [c for c in checks if c["id"] in wanted]
    if not checks:
        raise DispatchError("合同没有可运行的检查", EXIT_USAGE)
    config = repo.config()
    env, removed = child_env(config)
    grace = float(config.get("kill_grace_seconds", 15))
    out_root = repo.runs_dir / contract["task_id"] / "baseline"
    out_root.mkdir(parents=True, exist_ok=True)
    number = _next_number(out_root)
    out_dir = out_root / ("%02d" % number)
    out_dir.mkdir()
    root = repo.worktree_root(config)
    root.mkdir(parents=True, exist_ok=True)
    workspace = Path(tempfile.mkdtemp(prefix="%s-%s-baseline-" % (repo.root.name[:16], contract["task_id"][:24]),
                                      dir=str(root))).resolve()
    results: List[Dict[str, Any]] = []
    started = utc_now()
    try:
        git(["worktree", "add", "--detach", str(workspace), contract["base_sha"]], repo.root)
        for item in contract["setup"]:
            record = _run_command_item(item, workspace, env, out_dir, grace)
            if not record["passed"]:
                raise DispatchError("基线副本的 setup %s 失败：%s" % (item["id"], record.get("reason")))
        for item in checks:
            print("BASELINE %s ..." % item["id"], flush=True)
            results.append(_run_command_item(item, workspace, env, out_dir, grace))
    finally:
        if not args.keep_workspace:
            remove_worktree(repo, workspace)
    mismatches: List[str] = []
    rows: List[Tuple[str, str, str, str]] = []
    expectations = {c["id"]: c.get("expect_on_base", "any") for c in contract["checks"]}
    for record in results:
        expect = expectations.get(record["id"], "any")
        outcome = "passed" if record["passed"] else record["status"]
        if expect == "fail" and record["passed"]:
            note = "不符：期望在基线上失败，实际已通过——这个探针区分不了修复前后"
            mismatches.append(record["id"])
        elif expect == "pass" and not record["passed"]:
            note = "不符：期望在基线上通过（回归保护），实际未通过——检查本身或基线有问题"
            mismatches.append(record["id"])
        elif expect == "any" and record["passed"]:
            note = "基线上已通过（回归保护属正常；若用来证明修复，标注 expect_on_base: fail 并改写）"
        else:
            note = "符合预期" if expect != "any" else "基线上未通过（修复后应通过）"
            if expect == "any" and _looks_like_missing_target(out_dir, record):
                note = ("基线上未通过：输出显示找不到文件或用例——只新增测试文件的合同在基线上本就如此，属正常；"
                        "有效性改用变异检查证明")
        rows.append((record["id"], expect, outcome, note))
    payload = {"plan_key": key, "base_sha": contract["base_sha"], "started_at": started, "ended_at": utc_now(),
               "workspace": str(workspace), "workspace_kept": bool(args.keep_workspace), "env_removed": removed,
               "mismatches": mismatches, "results": results}
    write_json(out_dir / "checks.json", payload, exclusive=True)
    widths = [max(len(r[i]) for r in rows + [("CHECK", "EXPECT", "BASE", "")]) for i in range(3)]
    print("  ".join(h.ljust(widths[i]) for i, h in enumerate(("CHECK", "EXPECT", "BASE"))) + "  NOTE")
    for row in rows:
        print("  ".join(row[i].ljust(widths[i]) for i in range(3)) + "  " + row[3])
    print("基线检查记录：%s" % display_path(out_dir / "checks.json", repo.root))
    return EXIT_FAIL if mismatches else EXIT_OK


def evaluate_gates(repo: Repo, run_dir: Path, meta: Dict[str, Any], contract: Dict[str, Any]) -> Dict[str, Any]:
    gates: Dict[str, Dict[str, Any]] = {g: {"passed": True, "problems": [], "notes": []} for g in GATES}
    gates["G5"]["notes"].append("质量复审（测试是否弱化、兼容性、残余风险）由复审报告负责，工具不做机械判断")

    def fail(gate: str, message: str) -> None:
        gates[gate]["passed"] = False
        gates[gate]["problems"].append(message)

    for problem in planner_attempt_publication_errors(repo, run_dir, contract):
        fail("G0", problem)

    for problem in verify_inputs(run_dir, meta, repo):
        fail("G0", problem)
    if resolve_commit(repo.root, meta["base_sha"]) != meta["base_sha"]:
        fail("G0", "基线提交不可用")
    gates["G0"]["notes"].extend(attempt_origin_notes(repo, meta))
    state = get_state(run_dir)
    run = read_json_or(run_dir / "run.json", {})
    events = read_json_or(run_dir / "events-summary.json", {})
    if not run:
        fail("G1", "缺少 run.json")
    if run.get("timed_out"):
        fail("G1", "运行超时")
    if run.get("interrupted"):
        fail("G1", "运行被取消或调度器中断")
    if run.get("exit_code") != 0:
        fail("G1", "%s 退出码为 %s" % (carrier_label(run_dir), run.get("exit_code")))
    for problem in events.get("problems", ["缺少事件摘要"]):
        fail("G1", problem)
    if events and not events.get("provider_thinking_levels"):
        gates["G1"]["notes"].append("提供商未回报思考级别：只能确认请求的级别（%s）"
                                    % (events.get("requested_model") or {}).get("thinking"))
    report = read_json_or(run_dir / "report-status.json", {})
    if report.get("status") != "json_ok":  # 执行器自述是最低优先级证据，缺失只作提示
        gates["G1"]["notes"].append("执行报告状态：%s" % report.get("status"))
    if report.get("contract_conflicts"):
        gates["G3"]["notes"].append("执行报告列出了 %d 处合同矛盾：PASS 前在复审中逐条裁定"
                                    % report["contract_conflicts"])
    elif (events.get("ambiguity_mention_count") and not report.get("unresolved_questions")
          and not report.get("interpretations")):
        gates["G3"]["notes"].append("执行过程中提到合同的歧义、矛盾或一致性，报告没有列出：复审时核对（见 summary.md）")
    scope = read_json_or(run_dir / "scope.json", None)
    if scope is None:
        fail("G2", "缺少 scope.json")
    else:
        for violation in scope.get("violations", []):
            fail("G2", "%s %s" % (violation["kind"], violation["path"]))
    changes = read_json_or(run_dir / "observations.json", {}).get("main_repo_changes") or {}
    if (changes.get("head_changed") and not changes.get("landed")) or changes.get("other_paths"):
        gates["G2"]["notes"].append("运行期间主工作区有规划路径之外的变化，复审时确认来源（见 summary.md）")
    for item in events.get("outside_worktree_paths", []):
        shell = item.get("tool") in ("bash", "powershell")
        if item.get("main_repo") and (shell or item.get("failed") is not True):
            # 主仓库是规划端的工作区：执行器读写它，会把未提交的内容带进候选，或改动规划端的状态（2.3.0）。
            fail("G2", "执行器访问了主仓库：%s（%s）" % (item.get("path"), item.get("tool")))
        elif shell:
            # 命令失败不代表没有读到路径（2.4.0）。
            gates["G2"]["notes"].append("执行器的命令里出现工作副本外路径：%s（%s，事件流第 %s 行）"
                                        % (item.get("path"), item.get("tool"), item.get("event_line")))
        elif item.get("failed") is not True:
            gates["G2"]["notes"].append("执行器访问了工作副本外路径：%s（%s）" % (item.get("path"), item.get("tool")))
    candidate = read_json_or(run_dir / "candidate.json", {})
    latest = _latest_numbered(run_dir / "checks")
    checks = read_json_or(latest / "checks.json", None) if latest else None
    if not checks or checks.get("aborted"):
        fail("G3", "没有有效的独立检查记录")
        fail("G4", "没有有效的独立检查记录")
    else:
        results = {r["id"]: r for r in checks.get("results", [])}
        if checks.get("candidate_tree") != candidate.get("tree"):
            fail("G4", "最近一次检查不是针对当前候选")
        if not checks.get("covers_all_required"):
            fail("G4", "最近一次检查没有覆盖全部必要检查（使用了 --only？）")
        if checks.get("modified_by_checks"):
            fail("G4", "检查过程修改了候选文件：%s" % ", ".join(checks.get("candidate_files_modified", [])[:10]))
        if checks.get("unexpected_files_by_checks"):
            fail("G4", "检查产生了候选之外的新文件：%s" % ", ".join(checks["unexpected_files_by_checks"][:10]))
        if checks.get("artifact_files"):
            gates["G4"]["notes"].append("忽略的缓存文件：%s" % ", ".join(checks["artifact_files"][:10]))
        if checks.get("mode") == "fresh":
            gates["G4"]["notes"].append("检查在干净副本（基线 + 候选补丁 + setup）上运行")
        else:
            gates["G4"]["notes"].append("检查在执行 worktree 中运行：被 .gitignore 忽略的文件（依赖、构建产物）"
                                        "也可能影响结果；中高风险任务建议 check --fresh")
        for check in contract["checks"]:
            if check.get("required", True):
                record = results.get(check["id"])
                if not record or not record.get("passed"):
                    fail("G4", "必要检查 %s：%s" % (check["id"], record.get("status") if record else "not_run"))
        for item in contract["definition_of_done"]:
            for ref in item.get("evidence", []):
                if ref == "scope":
                    if scope is None or scope.get("violations"):
                        fail("G3", "%s 依赖的范围证据未通过" % item["id"])
                elif ref != "review":
                    record = results.get(ref)
                    if not record or not record.get("passed"):
                        fail("G3", "%s 依赖的 %s 未通过或未运行" % (item["id"], ref))
    work_dir = Path(meta["worktree"])
    if candidate.get("tree") and work_dir.is_dir():
        try:
            now = snapshot_tree(work_dir, meta["base_sha"], run_dir, "gate", meta.get("git_autocrlf"))
            drift = tree_drift(work_dir, candidate["tree"], now)
            if drift["modified"]:
                if line_endings_only(work_dir, candidate["tree"], now):
                    fail("G6", "候选文件与记录只差行尾（CRLF / LF）：%d 个文件。多半是 core.autocrlf 在运行后被改动"
                                "（prepare 时记录 %s，现在 %s）；先恢复配置再重新 verdict"
                         % (len(drift["modified"]), meta.get("git_autocrlf", "未记录"), effective_autocrlf(repo.root)))
                else:
                    fail("G6", "候选文件在记录后被修改：%s" % ", ".join(drift["modified"][:10]))
            if drift["added"]:
                gates["G6"]["notes"].append("工作副本有候选之外的新文件（不会被集成）：%s"
                                            % ", ".join(drift["added"][:10]))
        except DispatchError as exc:
            fail("G6", "无法重新快照：%s" % exc)
    elif candidate.get("tree"):
        # 以前这里静默跳过，复审者看不出 G6 少了一项依据（跨机器复审实机，2.4.0）。
        gates["G6"]["notes"].append("执行 worktree 不存在（已清理，或在派遣 attempt 的另一台机器上）：%s。"
                                    "没有重新快照，G6 只凭候选补丁的往返校验" % work_dir)
    if not candidate_patch_ok(run_dir, candidate):
        fail("G6", "候选补丁缺失、被改动或未通过往返校验")
    return {"state_at_review": state, "gates": gates}


def cmd_verdict(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, contract = load_attempt(repo, run_dir)
    state = get_state(run_dir)
    if state not in REVIEWABLE_STATES:
        raise DispatchError("状态 %s 不能记录验收结论" % state)
    verdict = args.verdict
    review_path = Path(args.review)
    if not review_path.is_file() or review_path.stat().st_size == 0:
        raise DispatchError("找不到复审报告：%s" % review_path, EXIT_USAGE)
    review_text = review_path.read_text(encoding="utf-8")
    unfilled = [line.strip() for line in review_text.splitlines() if PLACEHOLDER_RE.search(line)]
    if unfilled:
        raise DispatchError("复审报告还有 %d 处【待填】（review-draft 生成的骨架要填完再交），第一处：%s"
                            % (len(unfilled), unfilled[0][:160]), EXIT_USAGE)
    declared = re.search(r"^\s*Verdict:\s*([A-Z_]+)\s*$", review_text, re.M)
    if not declared or declared.group(1) != verdict:
        raise DispatchError("复审报告中的 'Verdict:' 行必须恰好是 %s" % verdict, EXIT_USAGE)
    waivers: Dict[str, str] = {}
    for item in args.waive or []:
        gate, _, reason = item.partition("=")
        if gate not in GATES or not reason.strip():
            raise DispatchError("--waive 格式应为 G2=原因", EXIT_USAGE)
        waivers[gate] = reason.strip()
    evaluation = evaluate_gates(repo, run_dir, meta, contract)
    failed = [g for g, info in evaluation["gates"].items() if not info["passed"]]
    for gate in ("G0", "G3", "G6"):  # 来源、合同矛盾与快照依据一类的提示：下结论前应已在复审中核对
        for note in evaluation["gates"][gate]["notes"]:
            print("NOTE  %s %s" % (gate, note))
    if verdict == "PASS":
        if failed:
            for gate in failed:
                for problem in evaluation["gates"][gate]["problems"]:
                    print("GATE %s %s" % (gate, problem))
            raise DispatchError("PASS 被拒绝：门禁 %s 未通过。修正后重新验收，或按授权使用 "
                                "ACCEPTED_WITH_EXCEPTION 并逐项豁免。" % ", ".join(failed), EXIT_FAIL)
        if waivers:
            raise DispatchError("PASS 不接受豁免；有豁免时使用 ACCEPTED_WITH_EXCEPTION", EXIT_USAGE)
    elif verdict == "ACCEPTED_WITH_EXCEPTION":
        missing = [g for g in failed if g not in waivers]
        if missing:
            raise DispatchError("以下失败门禁没有豁免理由：%s" % ", ".join(missing), EXIT_USAGE)
        if not waivers or not args.decided_by:
            raise DispatchError("ACCEPTED_WITH_EXCEPTION 需要至少一项 --waive 与 --decided-by", EXIT_USAGE)
    elif not args.failure_class:
        raise DispatchError("%s 需要 --class（%s）" % (verdict, ", ".join(FAILURE_CLASSES)), EXIT_USAGE)
    verdict_dir = run_dir / "verdicts"
    verdict_dir.mkdir(exist_ok=True)
    number = _next_number(verdict_dir)
    review_copy = verdict_dir / ("%02d.md" % number)
    shutil.copyfile(str(review_path), str(review_copy))
    record = {"number": number, "verdict": verdict, "failure_class": args.failure_class,
              "decided_by": args.decided_by, "waivers": waivers, "human_minutes": args.human_minutes,
              "note": args.note, "review_source": str(review_path), "review_sha256": sha256_file(review_copy),
              "candidate_tree": read_json_or(run_dir / "candidate.json", {}).get("tree"),
              "gates": evaluation["gates"], "state_before": state, "recorded_at": utc_now()}
    write_json(verdict_dir / ("%02d.json" % number), record, exclusive=True)
    set_state(run_dir, verdict, verdict_no=number, failure_class=args.failure_class)
    print("%s 已记录（%s）。" % (verdict, display_path(verdict_dir / ("%02d.json" % number), repo.root)))
    if failed and verdict != "PASS":
        print("未通过的门禁：%s" % ", ".join(failed))
    return EXIT_OK


def latest_verdict(run_dir: Path) -> Dict[str, Any]:
    directory = run_dir / "verdicts"
    if not directory.is_dir():
        return {}
    files = sorted(directory.glob("*.json"), key=lambda p: int(p.stem))
    return read_json_or(files[-1], {}) if files else {}


def _branch_trailers(repo: Repo, args: argparse.Namespace) -> List[str]:
    """候选提交的尾注：dispatch.config.json 的 commit_trailers（--no-config-trailers 去掉）加上 --trailer。"""
    trailers = [] if args.no_config_trailers else commit_trailers(repo.config())
    for extra in args.trailer or []:
        if not valid_trailer(extra):
            raise DispatchError("--trailer 必须是单行 `Key: value`，不能含回车、换行等控制字符：%r" % extra, EXIT_USAGE)
        trailers.append(extra)
    return trailers


def _candidate_commit(repo: Repo, run_dir: Path, meta: Dict[str, Any], verdict: str, *, name: Optional[str],
                      rework: bool, trailers: Sequence[str], create_ref: bool = True,
                      reuse: bool = False) -> Dict[str, Any]:
    """按候选树建提交（父提交是基线），``create_ref`` 时再建本地分支并留记录；branch 与 integrate 共用（2.8.0 抽出）。

    ``reuse``：同名分支已指向这个候选（树相同、父提交是基线）时直接复用，不再建新提交。
    调用方先核对授权、结论与 Git 身份。
    """
    candidate = read_json_or(run_dir / "candidate.json", {})
    tree = candidate.get("tree")
    if not tree:
        raise DispatchError("缺少候选记录")
    if git(["cat-file", "-e", tree + "^{tree}"], repo.root, check=False).returncode != 0:
        rebuilt = tree_from_patch(repo.root, meta["base_sha"], run_dir / "candidate.patch", run_dir,
                                  meta.get("git_autocrlf"))
        if rebuilt != tree:
            raise DispatchError("候选树对象已丢失，且补丁重建结果不一致")
    prefix = "pi-rework" if rework else "pi"
    name = name or "%s/%s-v%s-a%03d" % (prefix, meta["task_id"], meta["plan_version"], meta["attempt_no"])
    if git(["check-ref-format", "--branch", name], repo.root, check=False).returncode != 0:
        raise DispatchError("分支名不合法：%s" % name, EXIT_USAGE)
    existing = git(["rev-parse", "--verify", "--quiet", "refs/heads/" + name], repo.root, check=False)
    if create_ref and existing.returncode == 0:
        commit = existing.stdout.decode("utf-8", "replace").strip()
        same = (git_text(["rev-parse", commit + "^{tree}"], repo.root) == tree
                and git(["rev-parse", "--verify", "--quiet", commit + "^"], repo.root,
                        check=False).stdout.decode().strip() == meta["base_sha"])
        if reuse and same:
            return {"branch": name, "commit": commit, "tree": tree, "verdict": verdict, "rework": rework,
                    "reused": True}
        raise DispatchError("分支已存在：%s%s" % (name, "" if same else "（指向的不是这个候选）"))
    raw_contract = read_json_or(run_dir / "contract.json", {})
    title = raw_contract.get("title") if isinstance(raw_contract, dict) else None
    executor = attempt_executor(run_dir, {})
    subject = branch_subject(meta["task_id"], title, meta["plan_version"], meta["attempt_no"])
    lines = [subject, "",
             "Pi-Dispatch-Attempt: %s" % meta["attempt_id"],
             "Pi-Executor: %s/%s (thinking %s)" % (executor.get("provider"), executor.get("model"),
                                                   executor.get("thinking")),
             "Candidate-Tree: %s" % tree,
             "Verdict: %s" % verdict]
    if trailers:
        lines += [""] + list(trailers)
    message = "\n".join(lines) + "\n"
    message_file = run_dir / "branch-message.txt"
    # 以字节写入：Windows 的文本模式会把换行写成 CRLF，commit-tree 会原样写进提交说明。
    message_file.write_bytes(message.encode("utf-8"))
    commit = git_text(["commit-tree", tree, "-p", meta["base_sha"], "-F", str(message_file)], repo.root)
    record = {"branch": name if create_ref else None, "commit": commit, "tree": tree, "verdict": verdict,
              "rework": bool(rework), "created_at": utc_now(), "reused": False}
    if create_ref:
        git(["branch", name, commit], repo.root)
        write_json(run_dir / ("branch-%s.json" % re.sub(r"[^A-Za-z0-9._-]", "_", name)), record)
        log_event(run_dir, "branch_created", **record)
    return record


def cmd_branch(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, contract = load_attempt(repo, run_dir)
    publication_errors = planner_attempt_publication_errors(repo, run_dir, contract)
    if publication_errors:
        raise DispatchError("planner-v2 发布门禁拒绝创建分支：%s" % "；".join(publication_errors), EXIT_BLOCKED)
    problems = verify_inputs(run_dir, meta, repo)
    if problems:
        raise DispatchError("输入不一致（G0）：%s" % "；".join(problems))
    require_authorized_action(contract, "local_branch", integration=True)
    verdict = latest_verdict(run_dir).get("verdict")
    if verdict not in PASSING_VERDICTS and not (args.rework and verdict == "REVISE"):
        raise DispatchError("最新结论为 %s：只有 PASS / ACCEPTED_WITH_EXCEPTION（或 --rework 时的 REVISE）"
                            "可以建分支。" % verdict)
    # 身份与尾注先核对：之后才会按补丁重建候选树、写 Git 对象、建分支。
    identity = git_identity_problem(repo.root)
    if identity:
        raise DispatchError(identity)
    trailers = _branch_trailers(repo, args)
    record = _candidate_commit(repo, run_dir, meta, verdict, name=args.name, rework=bool(args.rework),
                               trailers=trailers)
    name, commit = record["branch"], record["commit"]
    print("已创建本地分支 %s → %s（未推送）。" % (name, commit))
    print("commit=%s branch=%s" % (commit, name))
    if args.rework:
        print("返工合同可把 base_sha 设为 %s，从该候选继续。" % commit)
    else:
        head = git_text(["rev-parse", "HEAD"], repo.root)
        if head == meta["base_sha"]:
            print("集成：HEAD 仍是基线，可以 git merge --ff-only %s；或用 integrate 在当前末端上验证后落地（2.8.0）" % name)
        else:
            print("集成：HEAD（%s）已比基线前进，用 integrate 在当前末端上验证后落地（2.8.0），"
                  "或 git cherry-pick %s（父提交是基线，不能 ff-only）" % (head[:12], commit[:12]))
    return EXIT_OK


#: review-draft 里给复审判断留的占位；verdict 拒收仍含它的复审记录（PLACEHOLDER_RE）。
REVIEW_TODO = "【待填】"
GATE_LABELS = (("G0", "输入一致"), ("G1", "执行完整"), ("G2", "范围合规"), ("G3", "行为正确"), ("G4", "回归检查"),
               ("G5", "质量复审"), ("G6", "可集成"))


def _cell(value: Any, limit: int = 400) -> str:
    """表格单元：单行、不含竖线、截断。"""
    text = re.sub(r"\s+", " ", str(value)).replace("|", "/").strip()
    return text if len(text) <= limit else text[:limit - 1] + "…"


def _summary_section(summary_text: str, heading: str) -> List[str]:
    """summary.md 里某一节的非空行（到下一个二级标题为止）。"""
    lines = summary_text.splitlines()
    if "## " + heading not in lines:
        return []
    out: List[str] = []
    for line in lines[lines.index("## " + heading) + 1:]:
        if line.startswith("## "):
            break
        if line.strip():
            out.append(line.rstrip())
    return out


def _mutation_review_lines(run_dir: Path) -> Tuple[List[str], List[str]]:
    """复审记录的变异一节与简报里的意外漏掉（2.8.0）。

    每轮每条命令一行计数；意外漏掉的逐条写成复审模板的固定格式，归因与处理留【待填】；标了等价的预填
    “等价变异”；列进 expect_missed 的合并成一行“预期内”。2.8 之前的记录没有预期标注，漏掉的都算意外。
    """
    lines: List[str] = []
    brief: List[str] = []
    root = run_dir / "mutations"
    for path in sorted(root.glob("*/mutations.json")) if root.is_dir() else []:
        data = read_json_or(path, None)
        label = "mutations/%s" % path.parent.name
        if not isinstance(data, dict) or data.get("aborted"):
            lines.append("- %s：没有结果（%s）" % (label, data.get("aborted") if isinstance(data, dict) else "记录无法读取"))
            continue
        results = [r for r in data.get("results") or [] if isinstance(r, dict)]
        commands = [c.get("id") for c in data.get("commands") or [] if isinstance(c, dict)] or ["main"]
        multi = len(commands) > 1

        def status_under(record: Dict[str, Any], cid: str) -> str:
            runs = record.get("commands") or {}
            return (runs.get(cid) or {}).get("status") or record.get("status") if multi else record.get("status")

        def unexpected_missed(record: Dict[str, Any]) -> List[str]:
            listed = record["unexpected"] if "unexpected" in record else commands
            return [cid for cid in listed if status_under(record, cid) == "missed"]

        lines.append("- %s：%d 条%s" % (label, len(results), "，命令 " + "、".join(commands) if multi else ""))
        for cid in commands:
            counts = {status: sum(1 for r in results if status_under(r, cid) == status)
                      for status in ("caught", "missed", "skipped", "error")}
            surprise = [r["id"] for r in results if cid in unexpected_missed(r)]
            caught_anyway = [r["id"] for r in results if cid in (r.get("unexpected") or [])
                             and status_under(r, cid) == "caught"]
            lines.append("  - %s抓住 %d，漏掉 %d（意外 %d%s），跳过 %d，出错 %d%s" % (
                "%s：" % cid if multi else "", counts["caught"], counts["missed"], len(surprise),
                "：" + " ".join(surprise) if surprise else "", counts["skipped"], counts["error"],
                "；标了预期漏掉却被抓住：%s" % " ".join(caught_anyway) if caught_anyway else ""))
        owned: List[str] = []
        for record in results:
            name = str(record.get("name") or "")
            shown = name if name.startswith(str(record.get("id"))) else "%s %s" % (record.get("id"), name)
            missed_unexpected = unexpected_missed(record)
            if missed_unexpected:
                lines.append("  - `%s`%s → 归因：%s（合同遗漏 | 执行器少写 | 等价变异 | 输入观察不到） → 处理：%s"
                             "（规划端补测 <提交> | REVISE | 注明 | 探针实测）"
                             % (shown, "（%s 意外漏掉）" % "、".join(missed_unexpected) if multi else "",
                                REVIEW_TODO, REVIEW_TODO))
                brief.append("%s（%s，%s）" % (shown, record.get("file"), label))
            elif record.get("equivalent") and any(status_under(record, cid) == "missed" for cid in commands):
                lines.append("  - `%s` → 归因：等价变异（%s） → 处理：注明" % (shown, record["equivalent"]))
            elif record.get("expect_missed") and any(status_under(record, cid) == "missed" for cid in commands):
                owned.append(str(record.get("id")))
        if owned:
            lines.append("  - 预期内的漏掉（expect_missed：合同交给其他命令覆盖的规则）：%s → 处理：注明" % " ".join(owned))
    return lines, brief


#: 复审骨架与简报照录的执行报告字段（2.10.0 加了 interpretations）。
REPORT_STATEMENTS = (("contract_conflicts", "合同矛盾"), ("interpretations", "自定解读"), ("limitations", "限制与取舍"),
                     ("unresolved_questions", "未决问题"))
#: 复审骨架列出的解读线索条数上限。
REVIEW_CLUE_LIMIT = 10


def _interpretation_clue_lines(events: Dict[str, Any]) -> List[str]:
    """事件流里执行器自己宣布裁定的句子（2.5.0 的 interpretation_mentions），按行号与摘录列出（2.10.0）。"""
    clues = [item for item in events.get("interpretation_mentions") or [] if isinstance(item, dict)]
    lines = ["  - 第 %s 行（%s）：%s" % (item.get("line"), item.get("kind"), _cell(item.get("excerpt", ""), 300))
             for item in clues[:REVIEW_CLUE_LIMIT]]
    total = events.get("interpretation_mention_count") or len(clues)
    if total > len(lines) and lines:
        lines.append("  - 另有 %d 处，见 events-summary.json 的 interpretation_mentions" % (total - len(lines)))
    return lines


def cmd_review_draft(args: argparse.Namespace) -> int:
    """按证据生成复审记录骨架与独立复审简报（2.8.0）。

    能从证据里取的都填好（基线、候选、模型、用时、token、门禁的机械部分、DoD 的检查结果与目的、各轮变异、
    执行报告的自述、摘要的关注项），判断留【待填】；verdict 拒收仍有【待填】的记录。简报写到
    <run-dir>/review-brief.md，交给 pi-reviewer 或另一家厂商的只读 CLI。
    """
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, contract = load_attempt(repo, run_dir)
    state = get_state(run_dir)
    if state in ("PREPARING", "PREPARED", "RUNNING", "COLLECTING"):
        raise DispatchError("attempt 处于 %s：运行结束、证据收集完之后再生成复审骨架" % state, EXIT_USAGE)
    out_path = Path(args.out).resolve() if args.out else repo.reviews_dir / meta["task_id"] / ("%s.md" % run_dir.name)
    if out_path.exists() and not args.force:
        raise DispatchError("%s 已存在：确认要覆盖（例如重新生成骨架）时加 --force" % display_path(out_path, repo.root),
                            EXIT_USAGE)
    executor = attempt_executor(run_dir, {})
    events = read_json_or(run_dir / "events-summary.json", {})
    run = read_json_or(run_dir / "run.json", {})
    candidate = read_json_or(run_dir / "candidate.json", {})
    scope = read_json_or(run_dir / "scope.json", {}) or {}
    report = read_json_or(run_dir / "executor-report.json", {})
    report = report if isinstance(report, dict) else {}
    report_status = read_json_or(run_dir / "report-status.json", {}).get("status")
    summary_text = read_text_or(run_dir / "summary.md")
    usage, cost = events.get("usage") or {}, events.get("cost") or {}
    budget = contract.get("budget") or {}
    stat_lines = read_text_or(run_dir / "candidate.stat.txt").strip().splitlines()
    latest = _latest_numbered(run_dir / "checks")
    checks = read_json_or(latest / "checks.json", {}) if latest else {}
    check_results = {r["id"]: r for r in checks.get("results", [])} if not checks.get("aborted") else {}
    ran = list(check_results.values())
    checks_line = ("checks/%s（%s，%d/%d 通过）" % (latest.name, checks.get("mode"), sum(1 for r in ran if r.get("passed")),
                                               len(ran)) if latest and not checks.get("aborted") else "没有有效的检查记录")
    gates = evaluate_gates(repo, run_dir, meta, contract)["gates"]
    actual = "、".join("%s/%s" % (m.get("provider"), m.get("model")) for m in events.get("actual_models") or []) or "未知"
    levels = "、".join(str(x) for x in events.get("provider_thinking_levels") or []) or "未回报"
    ending = "超时" if run.get("timed_out") else ("取消" if run.get("interrupted") else "正常结束")
    cost_text = ("%s（%s）" % (cost.get("total"), cost.get("status")) if cost.get("total") is not None
                 else "unknown（%s）" % cost.get("status", "无记录"))
    lines = ["# REVIEW：%s v%s · %s" % (meta["task_id"], meta["plan_version"], run_dir.name), "",
             "Verdict: %s（PASS / ACCEPTED_WITH_EXCEPTION / REVISE / BLOCKED / ESCALATE 中的一个）" % REVIEW_TODO, "",
             # 说明里不能出现占位记号本身：verdict 按行拒收含它的记录，填完判断也交不上（2.9.0，kit-install 实机）。
             "<!-- review-draft 生成（%s，调度工具 %s）：事实取自 %s；标着“待填”的地方是复审判断，全部填完 verdict 才收。"
             % (utc_now(), TOOL_VERSION, display_path(run_dir, repo.root)),
             "     Verdict 行只能写一个结论，并与 verdict 命令的 --verdict 一致。 -->", "",
             "## 基本信息",
             "- 基线：`%s`" % meta["base_sha"],
             "- 候选树：`%s`（补丁往返校验%s；%s）" % (candidate.get("tree"), "通过" if candidate.get("patch_roundtrip_verified")
                                                 else "未通过", stat_lines[-1].strip() if stat_lines else "无改动"),
             "- 要求的执行模型：%s/%s · thinking %s" % (executor.get("provider"), executor.get("model"), executor.get("thinking")),
             "- 实际模型：%s；providerThinkingLevel：%s" % (actual, levels),
             "- 运行%s：退出码 %s · 用时 %s s / 上限 %s s · %s · 工具错误 %s" % (
                 "（quizs）" if attempt_adapter(run_dir) == "quizs" else "", run.get("exit_code"), run.get("wall_seconds"),
                 budget.get("max_wall_seconds_per_attempt"), ending, events.get("tool_errors"))] + quizs_summary_lines(events) + [
             "- token：输入 %s · 输出 %s · 缓存读 %s · 缓存写 %s；费用 %s" % (
                 usage.get("input"), usage.get("output"), usage.get("cacheRead"), usage.get("cacheWrite"), cost_text),
             "- 复审者：%s（规划/验收会话；中高风险写明独立复审者的工具与模型，换一家审查时写厂商）" % REVIEW_TODO, "",
             "## 门禁", "", "| 门禁 | 结果 | 说明 |", "|---|---|---|"]
    for gate, label in GATE_LABELS:
        info = gates[gate]
        mechanical = "工具：%s" % ("通过" if info["passed"] else "不通过")
        detail = "；".join(info["problems"] + info["notes"])
        if gate == "G4":
            detail = "检查记录：%s%s" % (checks_line, "；" + detail if detail else "")
        result = REVIEW_TODO if gate in ("G3", "G5") else ("passed" if info["passed"] else "failed")
        lines.append("| %s %s | %s | %s |" % (gate, label, result, _cell("%s%s" % (mechanical, "；" + detail if detail else ""))))
    lines += ["", "## DoD 映射", "", "| DoD | 结果 | 证据 | 说明 |", "|---|---|---|---|"]
    violations = scope.get("violations", [])
    for item in contract.get("definition_of_done", []):
        evidence = []
        for ref in item.get("evidence", []):
            if ref == "scope":
                evidence.append("scope（越界 %d）" % len(violations))
            elif ref == "review":
                evidence.append("复审")
            else:
                record = check_results.get(ref)
                evidence.append("%s %s" % (ref, record.get("status") if record else "未运行"))
        note = str(item.get("text") or "") + ("；目的：%s" % item["intent"] if item.get("intent") else "")
        lines.append("| %s | %s | %s | %s |" % (item.get("id"), REVIEW_TODO, _cell("、".join(evidence)), _cell(note)))
    mutation_lines, surprising = _mutation_review_lines(run_dir)
    lines += ["", "## 范围与质量",
              "- 越界与警告：越界 %d、警告 %d%s" % (len(violations), len(scope.get("warnings", [])),
                                             "：" + "；".join("%s %s" % (v.get("kind"), v.get("path")) for v in violations[:10])
                                             if violations else ""),
              "- 测试可信度：%s（用例数量、能否在旧实现上失败、有无 skip 或弱化）" % REVIEW_TODO]
    if mutation_lines:
        lines += ["- 变异检查："] + ["  " + line for line in mutation_lines]
    else:
        lines.append("- 变异检查：没有记录（中高风险任务要做一轮，见 review-pi/mutation-check.md）")
    lines += ["- 兼容性与残余风险：%s" % REVIEW_TODO,
              "- 执行器自述与证据是否一致：%s" % REVIEW_TODO,
              "  - 执行报告：%s（executor_status %s）" % (report_status, report.get("executor_status"))]
    for key, label in REPORT_STATEMENTS:
        values = report.get(key) or []
        if key == "interpretations" and report_status == "json_ok" and not isinstance(report.get(key), list):
            lines.append("  - %s：报告没有这个列表（2.10.0 起报告格式里有）" % label)
            continue
        if not values:
            lines.append("  - %s：无" % label)
            continue
        lines.append("  - %s（%d，原文）：" % (label, len(values)))
        for value in values:
            shown = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
            lines.append("    - %s" % _cell(shown, 1200))
    clues = _interpretation_clue_lines(events)
    lines += ["  - 事件流里的解读线索（逐条核对是否都在上面的自定解读、合同矛盾或未决问题里）："
              if clues else "  - 事件流里的解读线索：无"] + ["  " + line for line in clues]
    attention = _summary_section(summary_text, "复审需要关注")
    lines += ["- 摘要里的“复审需要关注”（原文）："] + (["  " + line for line in attention] or ["  - 无"])
    integration = (contract.get("authorization") or {}).get("integration") or []
    if "local_branch" in integration and "merge" in integration:
        action = "local_branch、merge：`bash scripts/dispatch-pi.sh integrate %s`（当前末端上验证后落地）" % display_path(run_dir, repo.root)
    elif "local_branch" in integration:
        action = ("local_branch：`integrate %s` 只验证并打印落地命令（合同没有 merge），或 `branch %s`"
                  % (display_path(run_dir, repo.root), display_path(run_dir, repo.root)))
    else:
        action = "合同没有授权集成动作：交付候选，等待决定"
    lines += ["", "## 结论理由", REVIEW_TODO, "",
              "## 后续动作",
              "- 需要修正的具体差异（REVISE）：%s（没有写“无”）" % REVIEW_TODO,
              "- 待决的业务或环境问题（BLOCKED / ESCALATE）：%s（没有写“无”）" % REVIEW_TODO,
              "- 已授权且可以继续的集成动作：%s" % action,
              "- 人工介入：%s（分钟数与原因，用于 --human-minutes）" % REVIEW_TODO, ""]
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(("\n".join(lines)).encode("utf-8"))
    worktree = Path(meta["worktree"])
    brief = ["# 独立复审简报：%s v%s · %s" % (meta["task_id"], meta["plan_version"], run_dir.name), "",
             "按 `.agents/skills/review-pi/independent-review.md` 复审：只读，不修改任何文件，只输出结论与发现。", "",
             "- RUN：`%s`" % run_dir,
             "- 合同：RUN/plan.md；候选：RUN/candidate.patch；检查：%s" % checks_line,
             "- worktree：`%s`%s" % (worktree, "" if worktree.is_dir() else "（已清理：用 git show %s:<路径> 对照补丁）"
                                    % meta["base_sha"][:12]), "",
             "## 重点", "", "- 每条 DoD 的目的（检查通过而目的没有保住，就是不满足）："]
    for item in contract.get("definition_of_done", []):
        brief.append("  - %s：%s" % (item.get("id"), _cell(item.get("intent") or item.get("text") or "", 600)))
    brief += ["- 摘要里的“复审需要关注”："] + (["  " + line for line in attention] or ["  - 无"])
    brief += ["- 意外漏掉的变异（测试可能有缺口，或是等价改写）："] + (["  - %s" % item for item in surprising] or ["  - 无"])
    stated = [(label, report.get(key) if isinstance(report.get(key), list) else [])
              for key, label in REPORT_STATEMENTS]
    brief += ["- 执行器自述的取舍（核对是否越出合同字面）："] + (
        ["  - %s：%s" % (label, _cell(v if isinstance(v, str) else json.dumps(v, ensure_ascii=False), 600))
         for label, values in stated for v in values] or ["  - 无"])
    brief += ["- 事件流里的解读线索（核对是否都已写进报告；没写的就是没有报告的自定解读）："] + (clues or ["  - 无"])
    brief += ["- 规划端补充的风险：（交给复审者前在这里补充）", "",
              "## 输出", "",
              "按 independent-review.md 的“输出”一节：建议结论、按严重度排序的发现（文件:行、问题、证据、建议的修正）、"
              "无法判断的项以及需要主会话补跑的检查。", ""]
    (run_dir / "review-brief.md").write_bytes("\n".join(brief).encode("utf-8"))
    log_event(run_dir, "review_draft", path=str(out_path))
    todo = sum(1 for line in lines if REVIEW_TODO in line)
    print("已写复审记录骨架：%s（%d 处%s）" % (display_path(out_path, repo.root), todo, REVIEW_TODO))
    print("独立复审简报：%s（交给 pi-reviewer，或另一家厂商的只读 CLI）" % display_path(run_dir / "review-brief.md", repo.root))
    return EXIT_OK


def _running_attempts(repo: Repo) -> List[str]:
    """正在运行或收集的 attempt：落地会改动主工作区，它们的复审会把这次改动列为主工作区变化。"""
    found: List[str] = []
    tasks = sorted(d.name for d in repo.runs_dir.iterdir() if d.is_dir()) if repo.runs_dir.is_dir() else []
    for task in tasks:
        for attempt in task_attempts(repo, task):
            if get_state(attempt) in ("RUNNING", "COLLECTING"):
                found.append(display_path(attempt, repo.runs_dir))
    return found


def _merge_preview(repo: Repo, base: str, head: str, commit: str) -> Tuple[Optional[str], List[str]]:
    """在对象库里预演“基线→候选”合并到 head，不碰任何工作区：返回（合并后的树, 冲突文件）。"""
    proc = git(["merge-tree", "--write-tree", "--name-only", "--merge-base=%s" % base, head, commit], repo.root,
               check=False)
    lines = proc.stdout.decode("utf-8", "replace").splitlines()
    if proc.returncode not in (0, 1) or not lines or not SHA_RE.match(lines[0].strip()):
        raise DispatchError("git merge-tree --write-tree 失败（需要 Git 2.40 以上）：%s"
                            % (proc.stderr.decode("utf-8", "replace").strip() or proc.returncode))
    if proc.returncode == 0:
        return lines[0].strip(), []
    conflicts: List[str] = []
    for line in lines[1:]:
        if not line.strip():
            break
        conflicts.append(line.strip())
    return None, sorted(set(conflicts))


def _commit_message_bytes(repo: Repo, commit: str) -> bytes:
    """提交说明的原始字节（cat-file，不经 log 的格式化，末尾换行不多不少）。"""
    raw = git(["cat-file", "commit", commit], repo.root).stdout
    return raw.split(b"\n\n", 1)[1] if b"\n\n" in raw else b""


def _fresh_check_reuse(repo: Repo, run_dir: Path, contract: Dict[str, Any], candidate_tree: str,
                       merged_tree: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """integrate 能否沿用最近一次 check --fresh 的结果（2.10.0）：返回（沿用信息, 不能沿用的原因）。

    那次记录要干净：没有中止，测的是同一棵候选树，合同的每条检查都跑过（包括非必要的），必要检查全过，没有
    改动候选文件或产生新文件。合并后的树相对候选树只能在规划路径（planner_paths）下有差异：合同、复审记录、
    设计说明不进检查。只看内容，不看时间：环境变了要重测，用 --recheck。
    """
    checks_root = run_dir / "checks"
    numbered = sorted((p for p in checks_root.iterdir() if p.is_dir() and p.name.isdigit()),
                      key=lambda p: int(p.name), reverse=True) if checks_root.is_dir() else []
    latest: Optional[Tuple[Path, Dict[str, Any]]] = None
    for folder in numbered:
        data = read_json_or(folder / "checks.json", None)
        if not isinstance(data, dict):
            continue
        # 2.10.0 之前中止的记录没有 mode：建不起干净副本的那种只会出自 --fresh。
        if data.get("mode") == "fresh" or (not data.get("mode") and data.get("aborted") == "fresh_workspace_failed"):
            latest = (folder, data)
            break
    if latest is None:
        return None, "没有 check --fresh 的记录"
    folder, data = latest
    label = "checks/%s" % folder.name
    if data.get("aborted"):
        return None, "最近一次 check --fresh（%s）中止了：%s" % (label, data["aborted"])
    if data.get("candidate_tree") != candidate_tree:
        return None, "%s 测的不是这个候选树" % label
    results = [r for r in data.get("results") or [] if isinstance(r, dict)]
    ran = {r.get("id") for r in results}
    missing = [c["id"] for c in contract["checks"] if c["id"] not in ran]
    if missing:
        return None, "%s 没有跑 %s" % (label, ", ".join(missing))
    failed = [str(r.get("id")) for r in results if r.get("required", True) and not r.get("passed")]
    if failed or not data.get("all_required_passed"):
        return None, "%s 的必要检查没有全过（%s）" % (label, ", ".join(failed) or "all_required_passed 为假")
    if data.get("modified_by_checks") or data.get("unexpected_files_by_checks"):
        return None, "%s 的检查改动了候选文件或产生了新文件" % label
    extra: List[str] = []
    if merged_tree != candidate_tree:
        raw = git(["diff-tree", "-r", "--no-renames", "--name-only", "-z", candidate_tree, merged_tree], repo.root).stdout
        extra = [p for p in raw.decode("utf-8", "replace").split("\0") if p]
        compiled = compile_patterns(planner_paths(repo.config()), ignore_case=IS_WINDOWS)
        outside = [p for p in extra if not matches(compiled, p)]
        if outside:
            return None, "当前末端相对候选多了规划路径之外的改动：%s%s" % (
                "、".join(outside[:5]), " 等 %d 个" % len(outside) if len(outside) > 5 else "")
    return {"record": label, "ended_at": data.get("ended_at"), "planner_paths": extra[:200], "results": results}, ""


def cmd_integrate(args: argparse.Namespace) -> int:
    """验证后落地（2.8.0）：建分支 → 预演合并到当前分支末端 → 干净副本上跑合同检查 → 快进 → 标记 → 清理。

    主工作区从头到尾不停在 cherry-pick 的中间状态：合并在 git merge-tree 里预演，检查在临时 worktree
    里跑（末端 + 候选改动未暂存，与 check --fresh 同一布局），主工作区只做最后一步 git merge --ff-only——
    有会被覆盖的本地改动时 git 拒绝，干净失败。落地要合同 integration 含 merge（建分支要 local_branch）；
    没有 merge 时做到验证为止，建好提交并打印落地命令，退出码 3。

    2.10.0：最近一次 check --fresh 干净、要落地的树相对它只多了规划路径下的文件时，沿用那次的结果，不建验证
    副本、不重跑（--recheck 强制重跑；--skip 也意味着重跑）。

    --skip-if-tree（第 172 轮）：豁免只在合并后的树就是给的那棵时生效。hub 的落地预演已在那棵树上跑过全部
    门禁基准，落地检查不必再跑一遍全量回归；树不是那棵就当没有 --skip。

    第 240 轮：
    - --json（界面的落地预演用）只与 --dry-run 一起用：不打进度，stdout 只交一份 integration-preview.v1；通过退出 0，
      冲突、检查没过、验证副本建不起来都是 ok 为假、退出 1。开跑之前的拒绝照旧是 stderr 上的 ERROR。
    - --dry-run 不碰 hub 的事：hub 登记的 attempt 不预演，hub 的落地锁被拿着时也不预演（都在写任何东西之前拒绝）。
      hub 自己结项落地不带 --dry-run，拿着落地锁调 integrate，不受这两条约束。
    - --merge-base：合并预演用给的提交当基线，把它到候选的净改动合到当前末端（hub 的落地按净改动兜底用）。
    """
    integrate_mode(args)
    if not args.json:
        return _integrate(args, None)
    preview: Dict[str, Any] = {}
    with contextlib.redirect_stdout(io.StringIO()):
        _integrate(args, preview)
    print(json.dumps(preview, ensure_ascii=False, indent=2))
    return EXIT_OK if preview["ok"] else EXIT_FAIL


def integrate_mode(args: argparse.Namespace) -> None:
    """--json 的规矩（第 240 轮，照配置中心写命令的说法）：只与 --dry-run 一起用。在找仓库之前报。"""
    if args.json and not args.dry_run:
        raise DispatchError("--json 只与 --dry-run 一起用", EXIT_USAGE)


def _integrate(args: argparse.Namespace, preview: Optional[Dict[str, Any]]) -> int:
    """integrate 的正文；preview 不是 None 时（--json）每次写完记录都把 integration-preview.v1 填进去。"""
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, contract = load_attempt(repo, run_dir)
    if args.dry_run:
        _refuse_hub_business(repo, run_dir, meta)
    publication_errors = planner_attempt_publication_errors(repo, run_dir, contract)
    if publication_errors:
        raise DispatchError("planner-v2 发布门禁拒绝集成：%s" % "；".join(publication_errors), EXIT_BLOCKED)
    problems = verify_inputs(run_dir, meta, repo)
    if problems:
        raise DispatchError("输入不一致（G0）：%s" % "；".join(problems))
    require_authorized_action(contract, "local_branch", integration=True)
    may_land = "merge" in contract["authorization"]["integration"]
    state = get_state(run_dir)
    verdict = latest_verdict(run_dir).get("verdict")
    if state == "INTEGRATED":
        raise DispatchError("attempt 已集成（ref %s）" % read_json_or(run_dir / "state.json", {}).get("ref"), EXIT_USAGE)
    if verdict not in PASSING_VERDICTS or state not in PASSING_VERDICTS:
        raise DispatchError("最新结论为 %s（状态 %s）：只有 PASS / ACCEPTED_WITH_EXCEPTION 可以 integrate；返工或"
                            "规划端补完的候选照旧 branch --rework、手工集成，再 mark SUPERSEDED" % (verdict, state),
                            EXIT_BLOCKED)
    skip = [x.strip() for x in (args.skip or "").split(",") if x.strip()]
    unknown = sorted(set(skip) - {c["id"] for c in contract["checks"]})
    if unknown:
        raise DispatchError("未知检查：%s" % ", ".join(unknown), EXIT_USAGE)
    if skip and not (args.reason or "").strip():
        raise DispatchError("--skip 需要 --reason：写明这项检查为什么在当前末端上不成立（例如只对基线成立）", EXIT_USAGE)
    if args.skip_if_tree and not skip:
        raise DispatchError("--skip-if-tree 需要 --skip：它只决定豁免在哪棵树上生效", EXIT_USAGE)
    merge_base = resolve_commit(repo.root, args.merge_base) if args.merge_base is not None else None
    if args.merge_base is not None and merge_base is None:
        raise DispatchError("--merge-base %s 不是这个仓库里的提交" % args.merge_base, EXIT_USAGE)
    raised = raised_checks(contract["checks"], getattr(args, "timeout_at_least", None))
    symbolic = git(["symbolic-ref", "-q", "HEAD"], repo.root, check=False)
    if symbolic.returncode != 0:
        raise DispatchError("主工作区是游离 HEAD：integrate 只落到当前分支，先切到要集成的分支", EXIT_USAGE)
    target = symbolic.stdout.decode("utf-8", "replace").strip()
    head = git_text(["rev-parse", "HEAD"], repo.root)
    if may_land and not args.dry_run and not args.while_running:
        running = _running_attempts(repo)
        if running:
            raise DispatchError("有 attempt 正在运行或收集：%s。落地会改动主工作区，它们的复审会把这次改动列为主工作区"
                                "变化；等它们结束再集成（调度器已退出的先 collect --recover），或加 --while-running "
                                "明确接受" % ", ".join(running[:5]), EXIT_BLOCKED)
    identity = git_identity_problem(repo.root)
    if identity:
        raise DispatchError(identity)
    trailers = _branch_trailers(repo, args)
    branch = _candidate_commit(repo, run_dir, meta, verdict, name=args.name, rework=False, trailers=trailers,
                               create_ref=not args.dry_run, reuse=True)
    if branch["branch"]:
        print("分支 %s → %s%s" % (branch["branch"], branch["commit"][:12], "（复用已有分支）" if branch["reused"] else ""))
    base = merge_base or meta["base_sha"]
    if merge_base:
        print("NOTE  按 --merge-base 合并：%s 到候选的净改动合到当前末端（合同基线 %s）" % (merge_base[:12], meta["base_sha"][:12]))
    if git(["merge-base", "--is-ancestor", base, head], repo.root, check=False).returncode != 0:
        print("NOTE  基线 %s 不在当前分支的历史里：按“基线→候选”的改动挑入当前末端（等同 cherry-pick）" % base[:12])
    integrations = run_dir / "integrations"
    integrations.mkdir(exist_ok=True)
    number = _next_number(integrations)
    out_dir = integrations / ("%02d" % number)
    out_dir.mkdir()
    record: Dict[str, Any] = {
        "run": number, "started_at": utc_now(), "target": target, "head": head, "base_sha": meta["base_sha"],
        "branch": branch["branch"], "candidate_commit": branch["commit"], "candidate_tree": branch["tree"],
        "merge_authorized": may_land, "dry_run": bool(args.dry_run), "skipped_checks": skip,
        "skip_reason": args.reason if skip else None, "landed": False}
    if merge_base:
        record["merge_base"] = merge_base

    def finish(outcome: str, **extra: Any) -> None:
        record.update(extra, outcome=outcome, ended_at=utc_now())
        write_json(out_dir / "integration.json", record, exclusive=True)
        log_event(run_dir, "integration", run=number, outcome=outcome, head=head, commit=record.get("commit"),
                  target=target)
        if preview is not None:
            preview.update(_integration_preview(repo, run_dir, meta, out_dir, record))

    merged_tree, conflicts = _merge_preview(repo, base, head, branch["commit"])
    if merged_tree is None:
        finish("conflict", conflicts=conflicts)
        print("CONFLICT 候选与当前末端 %s 冲突：%s" % (head[:12], ", ".join(conflicts[:20])))
        print("什么都没落地%s。以当前末端为基线出返工合同，或规划端手工合并后 mark SUPERSEDED。"
              % ("（只多了本地分支 %s）" % branch["branch"] if branch["branch"] else ""))
        return EXIT_FAIL
    record["merged_tree"] = merged_tree
    if args.skip_if_tree:
        applied = merged_tree == args.skip_if_tree
        record["skip_if_tree"] = {"tree": args.skip_if_tree, "applied": applied}
        if not applied:
            # 豁免的理由是“这几条已在那棵树上跑过”：要落地的不是那棵树，理由就不成立
            skip = []
            record.update(skipped_checks=[], skip_reason=None)
            print("NOTE  合并后的树 %s 不是 --skip-if-tree 给的 %s：豁免不生效，照常全跑" % (
                merged_tree[:12], args.skip_if_tree[:12]), flush=True)
    config = repo.config()
    env, removed = child_env(config)
    grace = float(config.get("kill_grace_seconds", 15))
    artifacts = artifact_matchers(config)
    reuse: Optional[Dict[str, Any]] = None
    if args.recheck:
        reuse_reason = "加了 --recheck"
    elif skip:
        reuse_reason = "加了 --skip：豁免只在重跑时成立"
    else:
        reuse, reuse_reason = _fresh_check_reuse(repo, run_dir, contract, branch["tree"], merged_tree)
    results: List[Dict[str, Any]] = []
    workspace: Optional[Path] = None
    if reuse is not None:
        # 2.10.0：要落地的树与最近一次 check --fresh 测过的树只差规划文件，沿用那次的结果，不再把全量重跑一遍
        # （kit-install 那一轮 check --fresh 368 秒、integrate 370 秒，两次测的是同一份代码）。
        results = [dict(item, reused_from=reuse["record"]) for item in reuse["results"]]
        modified, unexpected = [], []
        record["checks_reused"] = {key: reuse[key] for key in ("record", "ended_at", "planner_paths")}
        print("检查沿用 %s（check --fresh，%s 结束）：当前末端 + 候选与那次测过的树%s" % (
            reuse["record"], reuse["ended_at"] or "时间未知",
            "只差规划文件 %s" % "、".join(reuse["planner_paths"][:5]) if reuse["planner_paths"] else "完全相同"),
            flush=True)
    else:
        print("NOTE  在当前末端上重跑检查：%s" % reuse_reason, flush=True)
        worktree_root = repo.worktree_root(config)
        worktree_root.mkdir(parents=True, exist_ok=True)
        workspace = Path(tempfile.mkdtemp(prefix="%s-%s-a%03d-integrate-" % (
            repo.root.name[:16], meta["task_id"][:24], meta["attempt_no"]), dir=str(worktree_root))).resolve()
        try:
            git(["worktree", "add", "--detach", str(workspace), head], repo.root)
            patch = out_dir / "integration.patch"
            patch.write_bytes(git(["diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-renames", "--full-index",
                                   "--src-prefix=a/", "--dst-prefix=b/", head, merged_tree], repo.root).stdout)
            if patch.stat().st_size > 0:
                git(["apply", "--binary", "--whitespace=nowarn", str(patch)], workspace)
            if snapshot_tree(workspace, head, out_dir, "integrate", meta.get("git_autocrlf")) != merged_tree:
                raise DispatchError("验证副本与合并结果不一致：%s" % workspace)
            if contract["setup"]:
                setup_dir = out_dir / "setup"
                setup_dir.mkdir()
                for item in contract["setup"]:
                    setup = _run_command_item(item, workspace, env, setup_dir, grace)
                    if not setup["passed"]:
                        raise DispatchError("验证副本的 setup %s 失败：%s" % (item["id"], setup.get("reason")))
                if snapshot_tree(workspace, head, out_dir, "integrate-setup", meta.get("git_autocrlf")) != merged_tree:
                    raise DispatchError("setup 改动了验证副本中的文件或产生了未忽略的新文件")
            for item in raised:
                if item["id"] in skip:
                    results.append({"id": item["id"], "required": item.get("required", True), "status": "skipped",
                                    "passed": None, "reason": args.reason})
                    print("CHECK %s skipped（%s）" % (item["id"], args.reason), flush=True)
                    continue
                print("CHECK %s ..." % item["id"], flush=True)
                result = _run_command_item(item, workspace, env, out_dir, grace)
                results.append(result)
                print("CHECK %s %s %s" % (item["id"], result["status"], result.get("reason") or ""), flush=True)
            after = snapshot_tree(workspace, head, out_dir, "integrate-after", meta.get("git_autocrlf"))
            drift = tree_drift(workspace, merged_tree, after)
            _artifact_files, unexpected = split_extras(drift["added"], artifacts)
            modified = drift["modified"]
        except (DispatchError, OSError) as exc:
            finish("workspace_failed", error=str(exc), results=results)
            if preview is not None:
                return EXIT_FAIL
            raise DispatchError("无法在当前末端上验证（什么都没落地）：%s" % exc)
        finally:
            if not args.keep_workspace:
                remove_worktree(repo, workspace)
    ran = [r for r in results if r["status"] != "skipped"]
    checks_ok = all(r["passed"] for r in ran if r.get("required", True))
    passed = checks_ok and not modified and not unexpected
    shown = "%d/%d%s%s" % (sum(1 for r in ran if r["passed"]), len(ran), "，豁免 %s" % ",".join(skip) if skip else "",
                           "，沿用 %s" % reuse["record"] if reuse else "")
    record.update(results=results, checks_passed=checks_ok, modified_by_checks=modified,
                  unexpected_files_by_checks=unexpected[:200], workspace=str(workspace) if workspace else None,
                  workspace_kept=bool(args.keep_workspace and workspace), env_removed=removed)
    if not passed:
        finish("checks_failed")
        if modified:
            print("WARN  检查修改了文件：%s" % ", ".join(modified[:10]))
        if unexpected:
            print("WARN  检查产生了新文件：%s（缓存或报告类加入 .gitignore 或 check_artifact_patterns）"
                  % ", ".join(unexpected[:10]))
        print("当前末端 %s + 候选上的检查没有全部通过（%s）：什么都没落地 · %s"
              % (head[:12], shown, display_path(out_dir / "integration.json", repo.root)))
        return EXIT_FAIL
    if args.dry_run:
        finish("verified")
        print("验证通过（dry-run，没有建提交、没有落地）：当前末端 %s + 候选，检查 %s · %s"
              % (head[:12], shown, display_path(out_dir / "integration.json", repo.root)))
        return EXIT_OK
    message_file = out_dir / "message.txt"
    message_file.write_bytes(_commit_message_bytes(repo, branch["commit"]))
    commit = git_text(["commit-tree", merged_tree, "-p", head, "-F", str(message_file)], repo.root)
    record["commit"] = commit
    shown_run = display_path(run_dir, repo.root)
    if not may_land:
        finish("verified_not_authorized")
        print("验证通过（检查 %s），但合同 integration 没有 merge：没有落地。提交 %s 已建好，落地命令：" % (shown, commit[:12]))
        print("  git merge --ff-only %s" % commit)
        print("  bash scripts/dispatch-pi.sh mark %s INTEGRATED --ref %s" % (shown_run, commit))
        return EXIT_BLOCKED
    now_target = git(["symbolic-ref", "-q", "HEAD"], repo.root, check=False).stdout.decode("utf-8", "replace").strip()
    now_head = git(["rev-parse", "--verify", "--quiet", "HEAD"], repo.root, check=False).stdout.decode().strip()
    if now_target != target or now_head != head:
        finish("head_moved", now_head=now_head, now_target=now_target)
        print("分支末端在验证期间变了（%s → %s）：什么都没落地，重跑 integrate。" % (head[:12], (now_head or "?")[:12]))
        return EXIT_FAIL
    ff = git(["merge", "--ff-only", commit], repo.root, check=False)
    if ff.returncode != 0:
        error = (ff.stderr.decode("utf-8", "replace") or ff.stdout.decode("utf-8", "replace")).strip()
        finish("ff_refused", error=error[-2000:])
        print("快进被拒：%s" % error[-600:])
        print("什么都没落地。提交 %s 已建好：处理主工作区（例如只差换行符的文件按约定统一）之后 git merge --ff-only %s，"
              "再 mark %s INTEGRATED --ref %s" % (commit[:12], commit, shown_run, commit))
        return EXIT_FAIL
    record["landed"] = True
    finish("landed")
    set_state(run_dir, "INTEGRATED", ref=commit, reason="integrate %02d" % number, previous_state=state)
    print("已集成 %s → %s %s（基于 %s，检查 %s，分支 %s）" % (
        display_path(run_dir, repo.runs_dir), target[len("refs/heads/"):] if target.startswith("refs/heads/") else target,
        commit[:12], head[:12], shown, branch["branch"]))
    if not args.keep_worktree:
        try:
            cmd_cleanup(argparse.Namespace(repo=args.repo, run_dir=str(run_dir), force=False))
        except DispatchError as exc:
            print("NOTE  集成已完成；attempt 的 worktree 没有清理：%s" % exc)
    return EXIT_OK


INTEGRATION_PREVIEW_SCHEMA = "integration-preview.v1"


def _refuse_hub_business(repo: Repo, run_dir: Path, meta: Dict[str, Any]) -> None:
    """--dry-run 的两条拒绝（第 240 轮，路线图 D4 第 4 项）：只读信箱，不拿锁。
    - hub 登记的 attempt：合同任务（runs/<task_id>/）是某个主任务的 contract_task（kit_hub.retire_attempts 把这个目录下的
      attempt 都算作它的），或者路径就是它记的 exec.run_dir。没有账本就不是；账本读不了分不清，照拒绝。
    - hub 的落地锁 .land 有活着的持有者（判法同 kit_hub.lock_alive：owner.json 还没写好也算拿着）。"""
    ledger = repo.agent_dir / "mailbox" / "ledger" / "state.json"
    if ledger.exists():
        data = read_json_or(ledger, None)
        tasks = data.get("tasks", {}) if isinstance(data, dict) else None
        if not isinstance(tasks, dict):
            raise DispatchError("hub 的账本 %s 读不了或不是账本的样子：分不清这个 attempt 归不归 hub 管，先不预演"
                                % display_path(ledger, repo.root), EXIT_BLOCKED)
        own = os.path.normcase(str(run_dir.resolve()))
        for name, ts in tasks.items():
            if not isinstance(ts, dict):
                continue
            recorded = ts["exec"].get("run_dir") if isinstance(ts.get("exec"), dict) else None
            if ts.get("contract_task") == meta["task_id"] or (
                    isinstance(recorded, str) and os.path.normcase(str(Path(recorded).resolve())) == own):
                raise DispatchError("这个 attempt 由 hub 管，落地由 hub 做（主任务 %s）" % name, EXIT_BLOCKED)
    lock = repo.agent_dir / "mailbox" / ".land"
    if lock.is_dir():
        owner = read_json_or(lock / "owner.json", {})
        owner = owner if isinstance(owner, dict) else {}
        pid = owner.get("pid")
        if not (type(pid) is int and pid_alive(pid) is False):
            raise DispatchError("hub 的落地锁 %s 有人拿着（pid %s，%s 起）：主任务结项落地与站主的 exclusive 都拿这把锁，"
                                "等它放开再预演" % (display_path(lock, repo.root), pid or "未知", owner.get("at") or "时间未知"),
                                EXIT_BLOCKED)


def _integration_preview(repo: Repo, run_dir: Path, meta: Dict[str, Any], out_dir: Path,
                         record: Dict[str, Any]) -> Dict[str, Any]:
    """integrate --dry-run --json 交的 integration-preview.v1（第 240 轮），由刚写下的记录得出。merge_base 是实际用的基线
    （没给 --merge-base 就是合同基线）；检查只给日志路径，不给日志内容。"""
    merge_base = record.get("merge_base") or record["base_sha"]
    reused = record.get("checks_reused")
    return {
        "schema_version": INTEGRATION_PREVIEW_SCHEMA, "attempt": display_path(run_dir, repo.runs_dir),
        "run_dir": display_path(run_dir, repo.root), "contract": "%s.v%s" % (meta["task_id"], meta["plan_version"]),
        "target": record["target"], "base": record["base_sha"], "head": record["head"], "merge_base": merge_base,
        "landing": _landing(repo, merge_base, record["head"]), "candidate_tree": record["candidate_tree"],
        "merged_tree": record.get("merged_tree"), "conflicts": record.get("conflicts", []),
        "checks_reused": {"record": reused["record"], "ended_at": reused["ended_at"]} if reused else None,
        "checks": [_preview_check(repo, run_dir, item) for item in record.get("results", [])],
        "modified_by_checks": record.get("modified_by_checks", []),
        "unexpected_files_by_checks": record.get("unexpected_files_by_checks", []),
        "ok": record["outcome"] == "verified", "reasons": _preview_reasons(record),
        "record": display_path(out_dir / "integration.json", repo.root)}


def _landing(repo: Repo, base: str, head: str) -> str:
    """ff：末端就是基线或在它之前，合并结果就是候选；merge：基线在末端的历史里，三方合并；cherry-pick：不在，挑入。"""
    if git(["merge-base", "--is-ancestor", head, base], repo.root, check=False).returncode == 0:
        return "ff"
    if git(["merge-base", "--is-ancestor", base, head], repo.root, check=False).returncode == 0:
        return "merge"
    return "cherry-pick"


def _preview_check(repo: Repo, run_dir: Path, item: Dict[str, Any]) -> Dict[str, Any]:
    """一条检查的结论。日志路径相对仓库根：沿用的 check --fresh 记在 checks/ 下，重跑的记在 integrations/ 下。"""
    log = item.get("log")
    folder = run_dir / ("checks" if item.get("reused_from") else "integrations")
    return {"id": item.get("id"), "required": item.get("required", True), "status": item.get("status"),
            "passed": item.get("passed"), "seconds": item.get("wall_seconds"),
            "log": display_path(folder / log, repo.root) if isinstance(log, str) else None,
            "reused_from": item.get("reused_from")}


def _preview_reasons(record: Dict[str, Any]) -> List[str]:
    """没过的原因，与文字输出说的一样：冲突的文件、验证副本的错误，或没过的必要检查与检查改动的文件。"""
    if record["outcome"] == "conflict":
        return ["候选与当前末端 %s 冲突：%s" % (record["head"][:12], ", ".join(record["conflicts"][:20]))]
    if record["outcome"] == "workspace_failed":
        return ["无法在当前末端上验证：%s" % record["error"]]
    reasons = ["检查 %s %s%s" % (item["id"], item["status"], "：%s" % item["reason"] if item.get("reason") else "")
               for item in record.get("results", [])
               if item["status"] != "skipped" and item.get("required", True) and not item["passed"]]
    if record.get("modified_by_checks"):
        reasons.append("检查修改了文件：%s" % ", ".join(record["modified_by_checks"][:10]))
    if record.get("unexpected_files_by_checks"):
        reasons.append("检查产生了新文件：%s" % ", ".join(record["unexpected_files_by_checks"][:10]))
    return reasons


def cmd_mark(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    state = get_state(run_dir)
    if args.state == "INTEGRATED":
        if latest_verdict(run_dir).get("verdict") not in PASSING_VERDICTS:
            raise DispatchError("只有通过验收的候选可以标记为 INTEGRATED；候选已并入后续提交（返工或规划器补齐）"
                                "时用 SUPERSEDED")
        if not args.ref:
            raise DispatchError("INTEGRATED 需要 --ref（提交、PR 或合并记录）", EXIT_USAGE)
    elif args.state == "SUPERSEDED":
        # 候选没有单独通过验收，但已经并入后续提交：例如返工基线上的新版本通过后一起集成，
        # 或预算用尽后由规划器补齐剩余部分再集成。它不再是“待集成”，也不是被放弃。
        if state not in ("REVISE", "ESCALATE", "BLOCKED", "NEEDS_REVIEW", "TIMEOUT", "CANCELLED", "INFRA_FAILURE"):
            raise DispatchError("SUPERSEDED 只用于已结束、尚未集成的 attempt（当前 %s）" % state, EXIT_USAGE)
        if not args.ref or not args.reason:
            raise DispatchError("SUPERSEDED 需要 --ref（包含该候选的提交）与 --reason（由谁、怎样收尾）", EXIT_USAGE)
    elif state in ("RUNNING", "COLLECTING", "PREPARING"):
        # 调度器异常退出后可能停在这些状态；只有确认没有进程在运行时才允许放弃。
        if not args.force:
            raise DispatchError("attempt 处于 %s；如果确认调度器已退出，可加 --force 放弃" % state)
        pid_file = run_dir / "pid.txt"
        pid_text = pid_file.read_text(encoding="utf-8").strip() if pid_file.exists() else ""
        if pid_text.isdigit() and pid_alive(int(pid_text)):
            raise DispatchError("记录的 Pi 进程 %s 仍在运行，不能放弃" % pid_text)
    set_state(run_dir, args.state, ref=args.ref, reason=args.reason, previous_state=state)
    print("%s 已标记为 %s。" % (display_path(run_dir, repo.root), args.state))
    return EXIT_OK


def _registered_worktrees(repo: Repo) -> List[str]:
    listing = git(["worktree", "list", "--porcelain"], repo.root).stdout.decode("utf-8", "replace")
    return [line[len("worktree "):] for line in listing.splitlines() if line.startswith("worktree ")]


def cmd_cleanup(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    run_dir = resolve_run_dir(repo, args.run_dir)
    meta, _contract = load_attempt(repo, run_dir)
    state = get_state(run_dir)
    if state in ("RUNNING", "COLLECTING"):
        raise DispatchError("attempt 正在运行或收集（%s），不能清理；调度器已退出时先 collect --recover" % state)
    if state in ("PREPARED", "PREPARING") and not args.force:
        raise DispatchError("attempt 尚未运行（%s）；确定放弃请加 --force" % state)
    registered = _registered_worktrees(repo)

    def is_registered(path: Path) -> bool:
        return any(norm_case(item) == norm_case(str(path)) for item in registered)

    work_dir = Path(meta["worktree"])
    lost: List[str] = []
    if is_registered(work_dir):
        candidate = read_json_or(run_dir / "candidate.json", {})
        if not candidate.get("tree"):
            lost.append("没有候选记录：worktree 中的全部改动都会丢失")
        else:
            if not candidate_patch_ok(run_dir, candidate):
                lost.append("候选补丁缺失、被改动或未通过往返校验：删除后无法重建候选")
            try:
                now = snapshot_tree(work_dir, meta["base_sha"], run_dir, "cleanup", meta.get("git_autocrlf"))
                drift = tree_drift(work_dir, candidate["tree"], now)
                _artifacts, unexpected = split_extras(drift["added"], artifact_matchers(repo.config()))
                if drift["modified"]:
                    lost.append("候选记录之后被修改的文件：%s" % ", ".join(drift["modified"][:20]))
                if unexpected:
                    lost.append("候选之外的新文件：%s" % ", ".join(unexpected[:20]))
            except DispatchError as exc:
                lost.append("无法核对 worktree 内容：%s" % exc)
        if lost and not args.force:
            for item in lost:
                print("LOSS  %s" % item)
            raise DispatchError("拒绝清理：以上内容不在已保存的候选中，删除 worktree 会丢失它们。"
                                "先保存需要的内容；确认放弃请加 --force。")
        git(["worktree", "remove", "--force", str(work_dir)], repo.root)
        print("已移除 worktree：%s" % work_dir)
    elif work_dir.exists() and any(work_dir.iterdir()):
        raise DispatchError("%s 存在但不是本仓库登记的 worktree，拒绝删除" % work_dir)
    else:
        print("worktree 已不存在或未创建：%s" % work_dir)
    # 保留下来的干净验收副本（check --fresh --keep-workspace）不含独有内容，一并移除。
    for checks_file in sorted((run_dir / "checks").glob("*/checks.json")) if (run_dir / "checks").is_dir() else []:
        record = read_json_or(checks_file, {})
        workspace = Path(record.get("workspace", "")) if record.get("workspace_kept") else None
        if workspace is not None and is_registered(workspace):
            remove_worktree(repo, workspace)
            print("已移除验收副本：%s" % workspace)
    log_event(run_dir, "cleanup", worktree=str(work_dir), state=state, forced=bool(args.force), discarded=lost)
    return EXIT_OK


def _attempt_row(repo: Repo, run_dir: Path) -> Dict[str, Any]:
    meta = read_json_or(run_dir / "meta.json", {})
    run = read_json_or(run_dir / "run.json", {})
    events = read_json_or(run_dir / "events-summary.json", {})
    scope = read_json_or(run_dir / "scope.json", {})
    latest = _latest_numbered(run_dir / "checks")
    checks = read_json_or(latest / "checks.json", {}) if latest else {}
    results = checks.get("results", [])
    verdict = latest_verdict(run_dir)
    cost = events.get("cost") or {}
    state = get_state(run_dir)
    return {
        "attempt": display_path(run_dir, repo.runs_dir), "task_id": meta.get("task_id"),
        "plan_version": meta.get("plan_version"), "attempt_no": meta.get("attempt_no"),
        "state": state, "started": (run_dir / "claim").is_dir(), "exit_code": run.get("exit_code"),
        "wall_seconds": run.get("wall_seconds"), "events_ok": events.get("ok"),
        "violations": len(scope.get("violations", [])) if scope else None,
        "checks": "%d/%d" % (sum(1 for r in results if r.get("passed")), len(results)) if results else "-",
        "check_mode": checks.get("mode"),
        "verdict": verdict.get("verdict"), "failure_class": verdict.get("failure_class"),
        "human_minutes": verdict.get("human_minutes"),
        "tokens": (events.get("usage") or {}).get("totalTokens"),
        "cost": cost.get("total"), "cost_status": cost.get("status") if events else None,
        # 第 224 轮（桌面端 D11）：每一行都有这两个键，界面按有没有键分出“未知”；运行中的 attempt 还没有生效档位
        "effort_requested": _requested_effort(run_dir, meta, events),
        "effort_effective": None if state == "RUNNING" else _effective_effort(events),
    }


def _effort_level(value: Any) -> Optional[str]:
    """第 224 轮：思考档位的取值：非空字符串原样，别的都当作没有（None）。"""
    return value if isinstance(value, str) and value else None


def _requested_effort(run_dir: Path, meta: Dict[str, Any], events: Dict[str, Any]) -> Optional[str]:
    """第 224 轮：status 每行的 effort_requested，attempt 要求的思考档位。先看 events-summary.json 的 requested_model.thinking
    （collect 之后才有）；没有就看 prepare 记下的：冻结合同（contract.json）按角色写时是 meta.json 里版本记录副本 executor_binding
    的 thinking，别的合同是 contract.json 里 executor 写明的 thinking（没写的要到 run 才由 PI_EXEC_THINKING 或缺省补上，这里不猜）。
    哪一处不是非空字符串就看下一处，都没有是 None。"""
    requested = events.get("requested_model")
    level = _effort_level(requested.get("thinking") if isinstance(requested, dict) else None)
    if level is not None:
        return level
    executor = load_raw_executor(run_dir)
    if executor_class(executor) == "role":
        binding = meta.get("executor_binding")
        return _effort_level(binding.get("thinking") if isinstance(binding, dict) else None)
    return _effort_level(executor.get("thinking") if isinstance(executor, dict) else None)


def _effective_effort(events: Dict[str, Any]) -> Optional[str]:
    """第 224 轮：status 每行的 effort_effective。只取内核记下、collect 写进 events-summary.json 的值，不拿要求的档位或提供方回报的
    档位（pi 的 providerThinkingLevel、Quizs 的 thinking.effective）顶替。pi 是 assistant 消息的 thinkingLevel（assistant_thinking_levels，
    collect 已按首次出现的次序去重），有几个就用逗号连起来；Quizs 的摘要（carrier 是 quizs）是 quizs.thinking.mapped，Quizs 照提供方
    档案映射之后实际发出的档位。第 224 轮之前收集的 pi 摘要没有 assistant_thinking_levels，还没收集的没有摘要，都是 None。"""
    if events.get("carrier") == "quizs":
        block = events.get("quizs")
        thinking = block.get("thinking") if isinstance(block, dict) else None
        return _effort_level(thinking.get("mapped") if isinstance(thinking, dict) else None)
    levels = events.get("assistant_thinking_levels")
    shown = [level for level in levels if _effort_level(level)] if isinstance(levels, list) else []
    return ",".join(shown) or None


def _format_cost(row: Dict[str, Any]) -> str:
    if row["cost_status"] is None:
        return "-"
    if row["cost"] is None:
        return "unknown"
    return "%s(%s)" % (row["cost"], row["cost_status"])


#: 上次工具调用之后的消息增量事件达到该数时，live 状态提示“长时间没有工具调用”。
#: 按 45 次实机运行标定：这类长段几乎全是思考增量；正常运行中最长的一段在 4200 个以内，
#: 超过 6000 的 4 次都是用时最长的运行（1200 秒以上），其中 2 次超时。原阈值 2000 在
#: 大多数运行里都会出现，开跑两分钟的正常思考也会被提示。
LONG_THINKING_DELTAS = 6000
#: 第 213 轮：Quizs 执行端上次工具调用之后的心跳达到这么多个，同样提示“长时间没有工具调用”：心跳 15 秒一个（QUIZS_EXEC_HEARTBEAT），
#: 40 个是 10 分钟
QUIZS_IDLE_HEARTBEATS = 40


def _live_facts(run_dir: Path) -> Dict[str, Any]:
    """运行中的 attempt 的进度事实（只读事件文件，不解析 JSON）：`status --json` 的 `live` 与文本里的 live 片段
    同一个来源（3.0 桌面端 D7）。elapsed_seconds 在没有 run-started.json 或时间读不出时为 None。"""
    try:
        data = (run_dir / "events.jsonl").read_bytes()
    except OSError:
        data = b""
    started = read_json_or(run_dir / "run-started.json", {}).get("started_at")
    elapsed: Optional[int] = None
    if started:
        try:
            begin = _dt.datetime.strptime(started, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=_dt.timezone.utc)
            elapsed = int((_dt.datetime.now(_dt.timezone.utc) - begin).total_seconds())
        except ValueError:
            elapsed = None
    if attempt_adapter(run_dir) == "quizs":  # 第 213 轮：数 tool_call 与它之后的心跳；键照旧（status-v1 的 live 只认这四个）
        calls = data.rfind(b'"type":"tool_call"')
        beats = (data[calls:] if calls >= 0 else data).count(b'"type":"heartbeat"')
        return {"tool_calls": data.count(b'"type":"tool_call"'), "elapsed_seconds": elapsed, "deltas_since_last_tool": beats,
                "long_idle": beats >= QUIZS_IDLE_HEARTBEATS}
    marker = b'"type":"tool_execution_end"'
    last_tool = data.rfind(marker)
    tail = data[last_tool:] if last_tool >= 0 else data
    deltas = tail.count(b'"type":"message_update"')
    return {"tool_calls": data.count(marker), "elapsed_seconds": elapsed, "deltas_since_last_tool": deltas,
            "long_idle": deltas >= LONG_THINKING_DELTAS}


def _live_progress(run_dir: Path) -> Optional[str]:
    """运行中的 attempt：已完成的工具调用次数与已用时间（只读事件文件，不解析 JSON）。

    上次工具调用之后的消息增量事件很多时，另外提示“长时间没有工具调用”：执行器可能
    在长时间思考或输出，运行中无法干预，但可以据此预估是否会超时、准备下一版合同。
    """
    return _live_text(_live_facts(run_dir), attempt_adapter(run_dir))


def _live_text(facts: Dict[str, Any], carrier: str = "pi") -> str:
    """第 213 轮：carrier 是 quizs 时，空闲数的是心跳（见 QUIZS_IDLE_HEARTBEATS），文字写“个心跳”；pi 一字不变。"""
    elapsed = " %ds" % facts["elapsed_seconds"] if facts["elapsed_seconds"] is not None else ""
    unit = "心跳" if carrier == "quizs" else "增量"
    quiet = " 长时间没有工具调用（%d 个%s）" % (facts["deltas_since_last_tool"], unit) if facts["long_idle"] else ""
    return "live:%dt%s%s" % (facts["tool_calls"], elapsed, quiet)


def cmd_status(args: argparse.Namespace) -> int:
    repo = Repo.discover(args.repo)
    target = args.task_id
    if target and not TASK_ID_RE.match(target):
        # attempt 路径、task-id/attempt-NNN 或 task-id.vN：只显示解析到的那一个 attempt。
        attempts = [resolve_run_dir(repo, target)]
    else:
        tasks = [target] if target else (
            sorted(d.name for d in repo.runs_dir.iterdir() if d.is_dir()) if repo.runs_dir.is_dir() else [])
        attempts = [attempt for task in tasks for attempt in task_attempts(repo, task)]
    rows = [_attempt_row(repo, attempt) for attempt in attempts]
    assessments: List[str] = []
    for row, attempt in zip(rows, attempts):
        if row["state"] == "RUNNING":
            facts = _live_facts(attempt)
            row["events_ok"] = _live_text(facts, attempt_adapter(attempt))  # 现有字段照旧（文本形式）
            row["live"] = facts  # 3.0 桌面端 D7：同一份事实的结构化版本，只有运行中的行有
            if getattr(args, "assess", False):
                # 第 238 轮：判断也记进这一行的 assessment（--json 只交它，不另打文字）；决策没开、事件文件读不了时是 null
                row["assessment"] = None
                session = decisions_session(repo.config(), repo.agent_dir, attempt / DECISIONS_RECORD, "run-health")
                found = run_health_assessment(attempt, session, {}) if session is not None else None
                if found is not None:
                    row["assessment"] = found[0]
                    assessments.append("%s：%s" % (row["attempt"], found[1]))
    # 第 215 轮（执行端迁 Quizs 阶段 D7）：执行载体是 Quizs 的 attempt 在行末标出 carrier（live 里数的是心跳，界面要分得出）；
    # 绑定在 prepare 时就记下了，还没 run 的也认得出。pi 的行没有这个键
    for row, attempt in zip(rows, attempts):
        if attempt_adapter(attempt) == "quizs":
            row["carrier"] = "quizs"
    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return EXIT_OK
    if not rows:
        print("没有 attempt 记录。")
        return EXIT_OK
    header = ("ATTEMPT", "STATE", "EXIT", "EVENTS", "VIOL", "CHECKS", "VERDICT", "WALL(s)", "COST")
    table = [header] + [(r["attempt"], r["state"], str(r["exit_code"]), str(r["events_ok"]), str(r["violations"]),
                         r["checks"], str(r["verdict"] or "-"), str(r["wall_seconds"] or "-"), _format_cost(r))
                        for r in rows]
    widths = [max(len(str(row[i])) for row in table) for i in range(len(header))]
    for row in table:
        print("  ".join(str(cell).ljust(widths[i]) for i, cell in enumerate(row)))
    for line in assessments:
        print(line)
    return EXIT_OK


def cmd_ui(args: argparse.Namespace) -> int:
    """桌面端的本机服务（桌面端设计 §5.1，第 7 版 T6）：只有 TS 实现（@themis/ui）。这里只解析参数、找仓库（报错照
    调度器的原文），然后无条件转交；--desktop、--assets 与 --idle-timeout 的检查在 TS 里（桌面应用直接起打包好的
    程序，不经这里）。交给 TS 的 repo 是仓库根目录；python、kernel 是服务起子进程回调内核用的解释器与本文件（T2）。"""
    repo = Repo.discover(args.repo)
    pyargs: Dict[str, Any] = {"command": ["ui"], "repo": str(repo.root)}
    pyargs.update((key, getattr(args, key)) for key in TS_ONLY_COMMANDS[("ui",)])
    pyargs["transcript"] = list(args.transcript or [])
    pyargs.update(python=sys.executable, kernel=str(Path(__file__).resolve()))
    return run_handoff(ts_launch_command(pyargs))


def safe_output_path(args: argparse.Namespace) -> Optional[Path]:
    """--out 只能写到 .agent/runs/_env/ 或 .agent/runs/_reports/ 下，不能覆盖仓库文件或 attempt 证据。"""
    if not getattr(args, "out", None):
        return None
    repo = Repo.discover(args.repo)
    target = Path(args.out)
    target = (target if target.is_absolute() else Path.cwd() / target).resolve()
    allowed = [(repo.runs_dir / "_env").resolve(), (repo.runs_dir / "_reports").resolve()]
    if not any(is_within(target, root) and norm_case(str(target)) != norm_case(str(root)) for root in allowed):
        raise DispatchError("--out 只能指向 .agent/runs/_env/ 或 .agent/runs/_reports/ 下的文件：%s" % target,
                            EXIT_USAGE)
    target.parent.mkdir(parents=True, exist_ok=True)
    return target


#: metrics 的最终去向（2.8.0）：按各 attempt 的 state.json，而不是只看验收结论。
FINAL_OUTCOMES = (("integrated", "直接集成"), ("superseded", "补完后集成"), ("abandoned", "放弃"), ("pending", "未定"))


def _final_outcome(attempts: Sequence[Path]) -> Tuple[str, Optional[str]]:
    """一个任务的最终去向与集成提交：有 INTEGRATED 是直接集成；没有而有带 ref 的 SUPERSEDED 是补完后集成
    （返工或规划端补完之后集成）；最后一个 attempt 是 ABANDONED 是放弃；其余（待集成、待返工、在跑）未定。"""
    states = [read_json_or(a / "state.json", {}) for a in attempts]
    integrated = [s for s in states if s.get("state") == "INTEGRATED"]
    if integrated:
        return "integrated", integrated[-1].get("ref")
    superseded = [s for s in states if s.get("state") == "SUPERSEDED" and s.get("ref")]
    if superseded:
        return "superseded", superseded[-1].get("ref")
    if states and states[-1].get("state") == "ABANDONED":
        return "abandoned", None
    return "pending", None


def _priced_attempt(run_dir: Path, pricing: Dict[str, Dict[str, Any]]) -> Tuple[Optional[str], Optional[float]]:
    """（币种, 按配置价格估算的费用）；这一轮的执行模型没有价格或 token 不全时费用为 None。"""
    executor = attempt_executor(run_dir, {})
    price = pricing.get("%s/%s" % (executor.get("provider"), executor.get("model")))
    if not price:
        return None, None
    usage = (read_json_or(run_dir / "events-summary.json", {}) or {}).get("usage")
    return price["currency"], estimate_cost(usage, price)


def cmd_metrics(args: argparse.Namespace) -> int:
    out_path = safe_output_path(args)
    repo = Repo.discover(args.repo)
    pricing = pricing_table(repo.config())
    tasks = sorted(d.name for d in repo.runs_dir.iterdir() if d.is_dir()) if repo.runs_dir.is_dir() else []
    per_task = []
    for task in tasks:
        attempts = task_attempts(repo, task)
        rows = [_attempt_row(repo, a) for a in attempts]
        started = [r for r in rows if r["started"]]
        if not started:
            continue
        verdicts = [r["verdict"] for r in started]
        known_costs = [r["cost"] for r in started if r["cost"] is not None]
        final, final_ref = _final_outcome(attempts)
        priced: Dict[str, float] = {}
        unpriced = 0
        for attempt, row in zip(attempts, rows):
            if not row["started"]:
                continue
            currency, value = _priced_attempt(attempt, pricing)
            if value is None:
                unpriced += 1
            else:
                priced[currency] = round(priced.get(currency, 0.0) + value, 6)
        per_task.append({
            "final": final, "final_ref": final_ref, "priced_cost": priced, "unpriced_attempts": unpriced,
            "task_id": task, "attempts": len(started),
            "first_attempt_pass": verdicts[0] == "PASS",
            "passed": "PASS" in verdicts,
            "accepted_with_exception": "PASS" not in verdicts and "ACCEPTED_WITH_EXCEPTION" in verdicts,
            "violation_any": any((r["violations"] or 0) > 0 for r in started),
            "wall_seconds": round(sum(r["wall_seconds"] or 0 for r in started), 1),
            "tokens": sum(r["tokens"] or 0 for r in started),
            "known_cost": round(sum(known_costs), 6) if known_costs else None,
            "unknown_cost_attempts": sum(1 for r in started if r["cost"] is None or r["cost_status"] != "estimated"),
            "human_minutes": sum(r["human_minutes"] or 0 for r in started),
            "failure_classes": sorted({r["failure_class"] for r in started if r["failure_class"]}),
        })
    decision_records = [record for task in tasks for attempt in task_attempts(repo, task)
                        for record in decisions_records_of(attempt)]
    decisions_module = _decisions_module()
    decision_totals = decisions_module.usage_totals(decision_records) if decisions_module and decision_records else None
    total = len(per_task)
    rate = lambda n: "%.0f%%" % (100.0 * n / total) if total else "-"  # noqa: E731
    known_total = sum(t["known_cost"] or 0 for t in per_task)
    unknown_attempts = sum(t["unknown_cost_attempts"] for t in per_task)
    finals = {key: sum(1 for t in per_task if t["final"] == key) for key, _label in FINAL_OUTCOMES}
    priced_total: Dict[str, float] = {}
    for t in per_task:
        for currency, value in t["priced_cost"].items():
            priced_total[currency] = round(priced_total.get(currency, 0.0) + value, 6)
    unpriced_total = sum(t["unpriced_attempts"] for t in per_task)
    if pricing:
        priced_text = "%s%s；单价来源：%s" % (
            " + ".join("%.4f %s" % (value, currency) for currency, value in sorted(priced_total.items())) or "0",
            "（另有 %d 轮没有价格或 token 不全）" % unpriced_total if unpriced_total else "",
            "；".join("%s %s（%s）" % (key, price["source"], price["as_of"]) for key, price in sorted(pricing.items())))
    else:
        priced_text = "没有配置价格（单价由用户填：config set pricing.<provider>/<model> …）"
    lines = ["# Pi 执行试运行指标", "", "生成时间：%s · 任务数：%d" % (utc_now(), total), "",
             "PASS 与 ACCEPTED_WITH_EXCEPTION 分开统计：通过率只计 PASS。", "",
             "| 指标 | 数值 |", "|---|---|",
             "| 首次验收通过率（PASS） | %s |" % rate(sum(t["first_attempt_pass"] for t in per_task)),
             "| 有限重试内通过率（PASS） | %s |" % rate(sum(t["passed"] for t in per_task)),
             "| 豁免接受（ACCEPTED_WITH_EXCEPTION）任务 | %d |" % sum(t["accepted_with_exception"] for t in per_task),
             "| 验收未通过任务（最终去向见下两行） | %d |" % sum(1 for t in per_task
                                                     if not t["passed"] and not t["accepted_with_exception"]),
             "| 最终集成率（直接集成 + 补完后集成，2.8.0） | %s |" % rate(finals["integrated"] + finals["superseded"]),
             "| 最终去向 | %s |" % " · ".join("%s %d" % (label, finals[key]) for key, label in FINAL_OUTCOMES),
             "| 越界率 | %s |" % rate(sum(t["violation_any"] for t in per_task)),
             "| 执行轮次合计 | %d |" % sum(t["attempts"] for t in per_task),
             "| 已知执行费用（估算，仅 Pi 执行端） | %.4f%s |" % (
                 known_total, "（另有 %d 轮费用未知或不完整，实际更高）" % unknown_attempts if unknown_attempts else ""),
             "| 执行费用（按配置价格估算，2.8.0） | %s |" % priced_text,
             "| 人工介入分钟 | %s |" % sum(t["human_minutes"] for t in per_task),
             "| 决策调用（Jev，2.6.0） | %s |" % (
                 "%d 次，有答案 %d · 输入 token %d · 估算费用 %.4f 美元" % (
                     decision_totals["calls"], decision_totals["answered"], decision_totals["input_tokens"],
                     decision_totals["estimated_cost_usd"]) if decision_totals else "无记录"), "",
             "规划与复审（规划端）费用不在此表，请按同一口径另行记录后再比较（方案第 13 节）。", "",
             "| 任务 | 轮次 | 首轮 PASS | 验收结论 | 最终 | 越界 | 墙钟(s) | tokens | 已知费用 | 价格估算 | 失败分类 |",
             "|---|---|---|---|---|---|---|---|---|---|---|"]
    labels = dict(FINAL_OUTCOMES)
    for t in per_task:
        outcome = "PASS" if t["passed"] else ("豁免接受" if t["accepted_with_exception"] else "未通过")
        cost_text = "unknown" if t["known_cost"] is None else "%s%s" % (
            t["known_cost"], "（不完整）" if t["unknown_cost_attempts"] else "")
        final_text = labels[t["final"]] + (" `%s`" % str(t["final_ref"])[:12] if t["final_ref"] else "")
        priced_cell = (" + ".join("%.4f %s" % (v, c) for c, v in sorted(t["priced_cost"].items()))
                       + ("（%d 轮无价）" % t["unpriced_attempts"] if t["unpriced_attempts"] else "")
                       if t["priced_cost"] else "-")
        lines.append("| %s | %d | %s | %s | %s | %s | %s | %s | %s | %s | %s |" % (
            t["task_id"], t["attempts"], "是" if t["first_attempt_pass"] else "否", outcome, final_text,
            "是" if t["violation_any"] else "否", t["wall_seconds"], t["tokens"], cost_text, priced_cell,
            ", ".join(t["failure_classes"]) or "-"))
    text = "\n".join(lines) + "\n"
    if out_path is not None:
        out_path.write_text(text, encoding="utf-8")
        print("已写入 %s" % out_path)
    else:
        print(text)
    return EXIT_OK


def pi_model_readiness(pi_cmd: List[str], provider: str, model: str, thinking: Optional[str],
                       thinking_levels: Sequence[str], env: Optional[Dict[str, str]]) -> Tuple[Dict[str, Any], List[str]]:
    """一个执行模型的就绪事实：列模型（--list-models <模型>）、auth check --no-refresh 与思考级别（3.0 第二轮 D10）。

    doctor 与 config doctor 共用这一个函数。env 显式给出：doctor 传 None（照旧继承当前环境），config doctor 传
    child_env(config)。返回（事实, 问题）；事实的键与 doctor 原来的输出相同（executor_model_list、
    executor_model_listed、executor_auth_check），问题的文字与顺序也不变。不调用模型。
    """
    facts: Dict[str, Any] = {}
    problems: List[str] = []
    list_cmd = pi_cmd + RESOURCE_FLAGS + ["--list-models", model]
    auth_cmd = pi_cmd + ["auth", "check", "--provider", provider, "--model", model, "--json", "--no-refresh"]
    for cmd in (list_cmd, auth_cmd):  # 批处理包装：模型等参数含特殊字符时不运行（闸二第 4 片 B1）
        ensure_argv_safe(cmd)
    code, out, err = run_capture(list_cmd, env=env, timeout=90)
    rows = list_models_rows(out)
    empty = None if rows else list_models_empty_reason(out)
    # 错误输出先脱敏再截取：Pi 转述 models.json 的解析错误时可能带出其中的凭据。
    facts["executor_model_list"] = {"exit_code": code, "rows": len(rows), "empty_reason": empty,
                                    "stderr_tail": redact_secrets((err or "").strip())[-300:]}
    if code != 0:
        facts["executor_model_listed"] = None
        problems.append("pi --list-models 执行失败（退出码 %s）：%s。在 Codex 等沙箱中运行时，沙箱可能阻止了 pi "
                        "读取配置或联网：改在沙箱外运行 doctor 再判断"
                        % (code, redact_secrets((err or out).strip())[:200]))
    else:
        facts["executor_model_listed"] = (provider, model) in rows
        if not facts["executor_model_listed"]:
            problems.append("执行模型 %s/%s 不在可用模型列表中%s" % (provider, model, {
                "no_models": "（pi 没有任何可用模型：可能读不到 ~/.pi/agent 的配置或凭据，例如在沙箱中运行；"
                             "改在沙箱外运行 doctor 再判断）",
                "no_match": "（pi 有可用模型，但没有与 %s 匹配的）" % model,
            }.get(empty or "", "")))
    # --no-refresh：doctor 不刷新、不改写凭据；过期的 OAuth 令牌会在真正运行时刷新。
    code, out, err = run_capture(auth_cmd, env=env, timeout=90)
    facts["executor_auth_check"] = {"exit_code": code, "output": redact_secrets((out or err).strip())[:2000],
                                    "refresh": False}
    if code != 0:
        problems.append("执行模型凭据未就绪（pi auth check --no-refresh 退出码 %s）" % code)
    if thinking and thinking not in thinking_levels:
        problems.append("思考级别 %s 不受本机 pi 支持" % thinking)
    return facts, problems


def cmd_doctor(args: argparse.Namespace) -> int:
    """环境事实。不调用模型，不修改仓库；--out 只能写到 .agent/runs/_env/ 或 _reports/。"""
    out_path = safe_output_path(args)
    facts: Dict[str, Any] = {"generated_at": utc_now(), "tool_version": TOOL_VERSION,
                             "platform": platform.platform(), "machine": platform.machine(),
                             "python": platform.python_version()}
    problems: List[str] = []
    notes: List[str] = []
    code, out, err = run_capture(["git", "--version"])
    facts["git"] = out.strip() or err.strip()
    if code != 0:
        problems.append("git 不可用")
    planners = {}
    for tool_name, fact_key in (("claude", "claude_code"), ("codex", "codex")):
        tool_path = shutil.which(tool_name)
        if tool_path:
            planners[fact_key] = run_capture([tool_path, "--version"], timeout=30)[1].strip()
    facts.update(planners)
    if not planners:
        notes.append("PATH 中没有 claude 或 codex（在规划端会话内运行时可忽略）")
    pi_bin = pi_agent_dir() / "bin"
    for tool in ("rg", "fd"):
        if not shutil.which(tool) and not any((pi_bin / name).is_file() for name in (tool, tool + ".exe")):
            notes.append("未找到 %s：Pi 的 grep/find 工具首次使用时会从 GitHub 下载到 ~/.pi/agent/bin" % tool)
    try:
        pi_cmd = resolve_pi_command()
        facts["pi_command"] = pi_cmd
        code, out, err = run_capture(pi_cmd + ["--version"], timeout=60)
        facts["pi_version"] = (out or err).strip()
        version = parse_version(facts["pi_version"])
        if not version:
            problems.append("无法读取 pi 版本")
        elif version < MIN_PI_VERSION:
            notes.append("pi 版本低于 %s，建议升级" % ".".join(map(str, MIN_PI_VERSION)))
        code, out, err = run_capture(pi_cmd + RESOURCE_FLAGS + ["--help"], timeout=90)
        info = parse_help(out + err)
        facts["pi_help"] = {"thinking_levels": info["thinking_levels"], "builtin_tools": info["builtin_tools"],
                            "required_flags_missing": [f for f in REQUIRED_PI_FLAGS + ["--no-context-files"]
                                                       if f not in info["flags"]]}
        if facts["pi_help"]["required_flags_missing"]:
            problems.append("pi 缺少参数：%s" % ", ".join(facts["pi_help"]["required_flags_missing"]))
        if args.provider and args.model:
            readiness, found = pi_model_readiness(pi_cmd, args.provider, args.model, args.thinking,
                                                  info["thinking_levels"], None)
            facts.update(readiness)
            problems.extend(found)
        else:
            # 2.5.0：技能写了要带参数，但容易漏；没有 executor_* 三个键的输出要自己说明。
            notes.append("未检查执行模型与凭据：带 --provider 与 --model（可加 --thinking）再运行 doctor，"
                         "才会核对 pi 的模型列表、auth check 与思考级别")
    except DispatchError as exc:
        problems.append(str(exc))
    try:
        repo = Repo.discover(args.repo)
        root = repo.root
        head = git_text(["rev-parse", "HEAD"], root)
        facts["repository"] = {
            "root": str(root), "head": head,
            "dirty_entries": len([x for x in git(["status", "--porcelain=v1", "-z"], root).stdout.split(b"\0") if x]),
            "runs_ignored": git(["check-ignore", "-q", ".agent/runs/probe"], root, check=False).returncode == 0,
            "git_autocrlf": effective_autocrlf(root),
        }
        for name in ("AGENTS.md", "CLAUDE.md"):
            in_head = git(["cat-file", "-e", "HEAD:%s" % name], root, check=False).returncode == 0
            facts["repository"][name] = {"working_tree": (root / name).is_file(), "committed_at_head": in_head}
            if (root / name).is_file() and not in_head:
                notes.append("%s 尚未提交：worktree 基于提交创建，执行器看不到未提交的规则" % name)
        if not facts["repository"]["runs_ignored"]:
            problems.append(".agent/runs/ 未被 .gitignore 忽略")
        notes.extend(planner_file_notes(root, facts["repository"]))
        identity = git_identity_problem(root)
        facts["repository"]["git_identity"] = identity is None
        if identity:
            notes.append(identity)
        facts["pi_context_from_repo_root"] = context_evidence(root, "project")
        notes.extend(facts["pi_context_from_repo_root"]["warnings"])
    except DispatchError as exc:
        notes.append("未在 Git 仓库中运行：%s" % exc)
    try:
        kit_repo: Optional[Repo] = Repo.discover(args.repo)
    except DispatchError:
        kit_repo = None
    _doctor_kit(kit_repo, facts, notes)
    _doctor_decisions(args, facts, problems, notes)
    facts["problems"] = problems
    facts["notes"] = notes
    facts["ok"] = not problems
    text = json.dumps(redact_obj(facts), ensure_ascii=False, indent=2)
    if out_path is not None:
        out_path.write_text(text + "\n", encoding="utf-8")
    print(text)
    return EXIT_OK if not problems else EXIT_FAIL


#: kit_install.py 在目标仓库里写的安装记录（2.9.0）。
KIT_INSTALL_RECORD = ".agent/kit-install.json"


def kit_layout(repo_root: Optional[Path]) -> str:
    """调度器与仓库的关系（2.9.0）。

    ``source``：本仓库就是 kit（有 ``scripts/kit_install.py``）；``installed``：kit 装在本仓库的 ``scripts/`` 里；
    ``external``：调度器从仓库之外的 kit 目录运行（KitExperiment 的用法，不需要安装）；``unknown``：不在仓库里。
    """
    if repo_root is None:
        return "unknown"
    if norm_case(str(KIT_ROOT)) != norm_case(str(Path(repo_root).resolve())):
        return "external"
    return "source" if (KIT_ROOT / "scripts" / "kit_install.py").is_file() else "installed"


def _doctor_kit(repo: Optional["Repo"], facts: Dict[str, Any], notes: List[str]) -> None:
    """kit 是否齐全、是哪种布局、装进来的文件在安装之后有没有变化（2.9.0）。

    只作提示：缺文件时调度照常，只是决策、配置管理器等功能不可用；本地改过的文件 update 时列为 KEEP，不会被覆盖。
    """
    needed = ["scripts/pi_dispatch.py", "scripts/dispatch-pi.sh"] + list(KIT_LOADED_FILES)
    missing = [rel for rel in needed if not ((KIT_ROOT / rel[:-3]).is_dir() if rel.endswith("/**")
                                             else (KIT_ROOT / rel).is_file())]
    layout = kit_layout(repo.root if repo is not None else None)
    kit: Dict[str, Any] = {"root": str(KIT_ROOT), "layout": layout, "missing": missing}
    if missing:
        notes.append("kit 不完整（%s 下缺少 %s）：决策与配置管理器等功能不可用。从 kit 目录运行 "
                     "`python <kit>/scripts/kit_install.py update <本仓库>` 补齐（2.9.0）" % (KIT_ROOT, "、".join(missing[:8])))
    if layout == "installed" and repo is not None:
        record = read_json_or(repo.root / KIT_INSTALL_RECORD, None)
        if not isinstance(record, dict) or not isinstance(record.get("files"), dict):
            notes.append("kit 装在本仓库里，但没有安装记录 %s：多半是手工复制的。用 kit 目录的 kit_install.py install 登记"
                         "（已有的文件会列为 CONFLICT，核对后加 --force）" % KIT_INSTALL_RECORD)
        else:
            changed: List[str] = []
            gone: List[str] = []
            for rel, digest in sorted(record["files"].items()):
                path = repo.root / rel
                if not path.is_file():
                    gone.append(rel)
                elif sha256_file(path) != digest:
                    changed.append(rel)
            kit["record"] = {"kit_version": record.get("kit_version"), "kit_commit": record.get("kit_commit"),
                             "changed": changed[:50], "missing": gone[:50]}
            if changed or gone:
                notes.append("kit 文件在安装之后有变化：改过 %d 个、缺 %d 个（%s）。update 时改过的列为 KEEP，不会被覆盖；"
                             "缺的会补回" % (len(changed), len(gone), "、".join((changed + gone)[:6])))
    facts["kit"] = kit


def _doctor_decisions(args: argparse.Namespace, facts: Dict[str, Any], problems: List[str], notes: List[str]) -> None:
    """doctor 的 decisions 块：生效模式与原因、凭据环境变量名与是否已设置（只记布尔值）、清单摘要（2.6.0）。

    ``--probe-decisions`` 另外发一次最小请求（会联网、会花钱，只在用户批准后使用）：这是“在它真正运行的
    地方验证”——环境变量在这个会话里是否可见、端点是否应答、回复形状是否与本工具一致。
    """
    module = _decisions_module()
    if module is None:
        facts["decisions"] = {"mode": "off", "reason": "module_missing"}
        notes.append("决策模块不可用：scripts/codekit/decisions.py 不在本工具旁边，决策功能等同 off")
        return
    try:
        repo = Repo.discover(args.repo)
        config, agent_dir = repo.config(), repo.agent_dir
    except ConfigSecretError as exc:  # 照实报告，不当作没有配置（D9）
        facts["decisions"] = {"mode": "off", "reason": "config_invalid"}
        problems.append(str(exc))
        return
    except DispatchError:
        config, agent_dir = {}, None
    secret = secret_config_error(config, "decisions")
    if secret is not None:  # 与 decisions_session 相同：有疑似凭据就不解析（3.0 第二轮 D9）
        facts["decisions"] = {"mode": "off", "reason": "config_invalid"}
        problems.append("dispatch.config.json 的 decisions 无效：%s" % secret)
        return
    try:
        settings = module.settings_from_config(config, agent_dir, DECISIONS_PLUGIN_DIR)
    except module.DecisionError as exc:
        facts["decisions"] = {"mode": "off", "reason": "config_invalid"}
        problems.append("dispatch.config.json 的 decisions 无效：%s" % exc.detail)
        return
    described = describe_decisions(module, settings)
    # 键名避开 redact_obj 会遮蔽的“api_key”写法：这里记的是环境变量的名字与有无，不是值。
    facts["decisions"] = {
        "mode": described["mode"], "configured_mode": described["configured_mode"], "reason": described["reason"],
        "env_var_name": described["api_key_env"], "env_var_set": described["api_key_set"],
        "secret_source": described.get("api_key_source"), "secret_store_mode": described.get("secret_store_mode"),
        "base_url": described["base_url"], "official_endpoint": described["official_endpoint"],
        "model": described["model"], "points": described["points"], "marker_present": described["marker_present"],
        "plugin_dir": described["plugin_dir"], "batteries": described["batteries"],
        "battery_lock": described.get("battery_lock"), "sdk_reference": described["sdk_reference"],
    }
    problems.extend("决策插件的问题清单无效：%s" % item for item in described["battery_problems"])
    if settings.configured_mode != "off" and not settings.active:
        notes.append("决策配置为 %s，实际生效 off：%s" % (settings.configured_mode, settings.reason))
    if settings.active and described.get("api_key_source") == "none":
        notes.append("决策模式为 %s，但凭据 %s 既不在环境变量也不在凭据库里：%s（用 `config secret set %s` 存入）" % (
            settings.mode, settings.api_key_env,
            "每次调用都会记为无意见（no_key）" if settings.official else "自定义端点将不带凭据头调用",
            settings.api_key_env))
    if settings.active:
        notes.append("决策功能生效（%s）：先用 shadow 记录对照 verdict 与复审记录（decisions replay），再决定开 on"
                     % settings.mode)
    if getattr(args, "probe_decisions", False):
        if settings.official and described.get("api_key_source") == "none":
            problems.append("--probe-decisions：凭据 %s 既不在环境变量也不在凭据库里，无法探测" % settings.api_key_env)
        else:
            result = module.probe(settings)
            facts["decisions"]["probe"] = result
            if not result["ok"]:
                problems.append("决策探测失败：%s%s" % (result["reason"], "（%s）" % result["detail"] if result.get("detail") else ""))
    else:
        facts["decisions"]["probe"] = None


def cmd_config(args: argparse.Namespace) -> int:
    """config …：转发给 scripts/kit_config.py（配置管理器，2.7.0）；参数原样传过去，--repo 一并传。"""
    try:
        import kit_config
    except ModuleNotFoundError:
        raise DispatchError("配置管理器不可用：scripts/kit_config.py 不在本工具旁边", EXIT_USAGE)
    return kit_config.main(list(args.args), repo=args.repo)


def cmd_logs(args: argparse.Namespace) -> int:
    """logs …：转发给 scripts/kit_logs.py（只读的日志管理，3.0）；由 main 在 argparse 之前截获，参数原样传过去。"""
    try:
        import kit_logs
    except ModuleNotFoundError:
        raise DispatchError("日志管理不可用：scripts/kit_logs.py 不在本工具旁边", EXIT_USAGE)
    return kit_logs.main(list(args.args), repo=args.repo)


def cmd_plugins(args: argparse.Namespace) -> int:
    """plugins …：转发给 scripts/kit_plugins.py（插件管理，3.0）；由 main 在 argparse 之前截获，参数原样传过去。"""
    try:
        import kit_plugins
    except ModuleNotFoundError:
        raise DispatchError("插件管理不可用：scripts/kit_plugins.py 不在本工具旁边", EXIT_USAGE)
    return kit_plugins.main(list(args.args), repo=args.repo)


#: 在 argparse 之前截获、整段转发的子命令（3.0 第一轮 D8）。argparse 的 REMAINDER 收不进以 - 开头的第一个参数，
#: `plugins --help`、`logs --repo <路径> list` 经子解析器会被外层截走或报未识别参数。
FORWARDED_COMMANDS = {"logs": cmd_logs, "plugins": cmd_plugins}


def forwarded_command(argv: Sequence[str]) -> Optional[argparse.Namespace]:
    """argv 的子命令是 logs 或 plugins 时，返回交给 cmd_logs / cmd_plugins 的参数；否则 None，由 argparse 解析。

    从头扫描，只消费完整合法的全局 `--repo <值>` / `--repo=<值>`（值非空、不以 - 开头）。遇到其他任何以 - 开头的词
    （`--`、`-h`、`--help`、`--version`、未知选项、缩写）或 `--repo` 缺值，立即返回 None，完整的原始 argv
    交给 argparse，不再寻找。第一个不以 - 开头的词是 logs 或 plugins 时，其后的全部参数原样转发；是别的词
    （例如 `doctor --out plugins` 的 doctor）就返回 None。下游参数里自己的 --repo 优先，由下游的 main 处理。
    """
    repo: Optional[str] = None
    index = 0
    while index < len(argv):
        word = argv[index]
        if word == "--repo":
            if index + 1 >= len(argv):
                return None
            value, step = argv[index + 1], 2
        elif word.startswith("--repo="):
            value, step = word[len("--repo="):], 1
        elif word.startswith("-"):
            return None
        else:
            func = FORWARDED_COMMANDS.get(word)
            if func is None:
                return None
            return argparse.Namespace(command=word, args=list(argv[index + 1:]), repo=repo, func=func)
        if not value or value.startswith("-"):
            return None
        repo = value
        index += step
    return None


def cmd_decisions(args: argparse.Namespace) -> int:
    """decisions replay：把 shadow / on 的记录与后来的事实并排——D1 对 verdict，D2 按变异列出，D3 按 tick 统计。"""
    if args.decisions_cmd != "replay":
        raise DispatchError("decisions 需要子命令 replay", EXIT_USAGE)
    out_path = safe_output_path(args)
    repo = Repo.discover(args.repo)
    module = _decisions_module()
    if module is None:
        raise DispatchError("决策模块不可用：scripts/codekit/decisions.py 不在本工具旁边", EXIT_USAGE)
    tasks = [args.task_id] if args.task_id else (
        sorted(d.name for d in repo.runs_dir.iterdir() if d.is_dir()) if repo.runs_dir.is_dir() else [])
    screen_rows: List[Dict[str, Any]] = []
    mutation_rows: List[Dict[str, Any]] = []
    health_rows: List[Dict[str, Any]] = []
    all_records: List[Dict[str, Any]] = []
    for task in tasks:
        for attempt in task_attempts(repo, task):
            records = decisions_records_of(attempt)
            if not records:
                continue
            all_records += records
            name = display_path(attempt, repo.runs_dir)
            verdict = latest_verdict(attempt).get("verdict")
            latest = module.latest_by_point(records)
            screen = latest.get("report-screen")
            if screen and screen.get("status") == "answered":
                row = {"attempt": name, "verdict": verdict, "mode": screen.get("mode")}
                for question, answer in screen["answers"].items():
                    row[question] = round(float(answer.get("noul")), 2) if answer.get("type") == "noul" else (
                        round(float(answer.get("score")), 2) if answer.get("type") == "score" else answer.get("choice"))
                screen_rows.append(row)
            for record in records:
                if record.get("point") == "mutation-equivalence" and record.get("status") == "answered":
                    mutation_rows.append({"attempt": name, "mutation": (record.get("context") or {}).get("mutation"),
                                          "name": (record.get("context") or {}).get("name"),
                                          "equivalent": round(float(record["answers"]["equivalent"]["noul"]), 2),
                                          "untested": round(float(record["answers"]["untested"]["noul"]), 2)})
            ticks = [r for r in records if r.get("point") == "run-health"]
            if ticks:
                actions: Dict[str, int] = {}
                for record in ticks:
                    choice_ = (record.get("answers") or {}).get("action", {}).get("choice") if record.get("status") == "answered" else "无意见"
                    actions[str(choice_)] = actions.get(str(choice_), 0) + 1
                health_rows.append({"attempt": name, "ticks": len(ticks), "actions": actions})
    totals = module.usage_totals(all_records)
    if args.json:
        payload = {"generated_at": utc_now(), "totals": totals, "report_screen": screen_rows,
                   "mutation_equivalence": mutation_rows, "run_health": health_rows}
        text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    else:
        lines = ["# 决策回放", "", "生成时间：%s · 记录 %d 条，有答案 %d · 输入 token %d · 估算费用 %.4f 美元" % (
            utc_now(), totals["calls"], totals["answered"], totals["input_tokens"], totals["estimated_cost_usd"]), ""]
        if totals["no_opinion_reasons"]:
            lines += ["无意见的原因：" + "，".join("%s %d" % (k, v) for k, v in sorted(totals["no_opinion_reasons"].items())), ""]
        questions = ["claims_unsupported", "chose_interpretation", "scope_creep", "weakened_tests", "severity"]
        lines += ["## report-screen（对照 verdict）", ""]
        if screen_rows:
            lines += ["| attempt | verdict | 模式 | " + " | ".join(questions) + " |", "|---|---|---|" + "---|" * len(questions)]
            for row in screen_rows:
                lines.append("| %s | %s | %s | %s |" % (row["attempt"], row.get("verdict") or "-", row.get("mode"),
                                                       " | ".join(str(row.get(q, "-")) for q in questions)))
            passing = [r for r in screen_rows if r.get("verdict") in PASSING_VERDICTS]
            failing = [r for r in screen_rows if r.get("verdict") and r.get("verdict") not in PASSING_VERDICTS]
            mean = lambda rows, q: ("%.2f" % (sum(float(r.get(q, 0) or 0) for r in rows) / len(rows))) if rows else "-"  # noqa: E731
            lines += ["", "| 问题 | 通过类 attempt 均值（%d） | 未通过类均值（%d） |" % (len(passing), len(failing)), "|---|---|---|"]
            lines += ["| %s | %s | %s |" % (q, mean(passing, q), mean(failing, q)) for q in questions]
            lines += ["", "通过类与未通过类的均值分不开的问题，在这个仓库上还不能开 on；分得开的，阈值放在两者之间。"]
        else:
            lines.append("没有有答案的 report-screen 记录。")
        lines += ["", "## mutation-equivalence（对照复审记录里的人工判定）", ""]
        if mutation_rows:
            lines += ["| attempt | 变异 | 名称 | 等价 p | 缺口 p |", "|---|---|---|---|---|"]
            lines += ["| %s | %s | %s | %s | %s |" % (r["attempt"], r["mutation"], r["name"], r["equivalent"], r["untested"])
                      for r in mutation_rows]
        else:
            lines.append("没有有答案的 mutation-equivalence 记录。")
        lines += ["", "## run-health", ""]
        if health_rows:
            lines += ["| attempt | tick 数 | 建议分布 |", "|---|---|---|"]
            lines += ["| %s | %d | %s |" % (r["attempt"], r["ticks"], "，".join("%s %d" % (k, v) for k, v in sorted(r["actions"].items())))
                      for r in health_rows]
        else:
            lines.append("没有 run-health 记录。")
        text = "\n".join(lines) + "\n"
    if out_path is not None:
        out_path.write_text(text, encoding="utf-8")
        print("已写入 %s" % out_path)
    else:
        print(text)
    return EXIT_OK


#: release-check 的模式（2.6.0，来自 hermes-jev-skills 的 check_release.py）：凭据形状、家目录路径、内网地址。
RELEASE_PATTERNS = {
    "api key": re.compile(r"\b(?:apikey_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}"
                          r"|AIza[0-9A-Za-z_-]{35}|xox[abprs]-[A-Za-z0-9-]{10,})\b"),
    "home path": re.compile(r"(?<![A-Za-z0-9_])(?:/Users/[A-Za-z][A-Za-z0-9_.-]*/|/home/[a-z][a-z0-9_.-]*/"
                            r"|[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s\"'<>*?|]+[\\/])"),
    "private address": re.compile(r"\b(?:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|192\.168|10|172\.(?:1[6-9]|2\d|3[01]))"
                                  r"(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){2,3}\b(?!\.\d)|\b[a-z0-9-]+\.ts\.net\b"),
}
#: api key 命中时输出里只给这些公开的前缀与长度，前缀之后一个字符也不显示（第 126 轮）：这条命令正是推送前查凭据用的，
#: 以前打出前 24 个字符，sk- 开头的 key 有 21 个字符是秘密本身。
_RELEASE_KEY_PREFIX_RE = re.compile(r"apikey_|sk-|gh[pousr]_|AKIA|AIza|xox[abprs]-")
RELEASE_BINARY_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp4", ".pdf", ".ico", ".zip", ".gz", ".pyc"}
RELEASE_DENYLIST_ENV = "CODEKIT_RELEASE_DENYLIST"


def _release_excerpt(label: str, text: str) -> str:
    """命中处在输出里的写法：api key 只给公开前缀与长度（第 126 轮）；家目录路径、内网地址不是秘密，照旧给前 24 个字符。"""
    if label != "api key":
        return text[:24] + "…"
    prefix = _RELEASE_KEY_PREFIX_RE.match(text)
    return "%s…（%d 字符）" % (prefix.group(0) if prefix else "", len(text))


def _release_allow_rules(config: Dict[str, Any], extra: Sequence[str]) -> List[Tuple[str, str]]:
    """允许规则 `<glob>:<模式名>`（配置 release_check.allow 与 --allow）；模式名为 * 时该文件全部模式都放过。"""
    rules: List[Tuple[str, str]] = []
    configured = (config.get("release_check") or {}).get("allow", []) if isinstance(config.get("release_check"), dict) else []
    for rule in list(configured) + list(extra):
        if not isinstance(rule, str) or ":" not in rule:
            raise DispatchError("release-check 的允许规则要写成 <glob>:<模式名>，例如 tests/fixtures/**:home path：%r" % (rule,), EXIT_USAGE)
        pattern, label = rule.rsplit(":", 1)
        label = label.strip()
        if label != "*" and label not in RELEASE_PATTERNS:
            raise DispatchError("release-check 没有名为 %r 的模式（可用：%s 或 *）" % (label, "、".join(RELEASE_PATTERNS)), EXIT_USAGE)
        rules.append((pattern.strip(), label))
    return rules


def cmd_release_check(args: argparse.Namespace) -> int:
    """推送前扫描：已跟踪与未忽略的文件里有没有凭据形状、家目录路径、内网地址，以及仓库之外拒绝清单里的字符串。

    扫到 0 个文件算失败不算通过（不在 Git 检出里、或 git 失败时，“clean: 0 files”是假的绿灯）；
    二进制文件列为未扫描，要人眼看。拒绝清单放在仓库之外（环境变量 %s 指路径，缺省 ~/.config/code-kit/
    release-denylist.txt）：把不能出现的字符串写进仓库就等于发布了它们；命中只报编号。
    """ % RELEASE_DENYLIST_ENV
    repo = Repo.discover(args.repo)
    config = repo.config()
    rules = _release_allow_rules(config, args.allow or [])
    proc = git(["ls-files", "-co", "--exclude-standard", "-z"], repo.root, check=False)
    names = [x.decode("utf-8", "replace") for x in proc.stdout.split(b"\0") if x]
    if proc.returncode != 0 or not names:
        raise DispatchError("release-check 没有扫描任何文件（不是 Git 检出，或 git 失败）：这不是通过", EXIT_FAIL)
    deny_path = Path(args.denylist) if args.denylist else Path(
        os.environ.get(RELEASE_DENYLIST_ENV) or (Path.home() / ".config" / "code-kit" / "release-denylist.txt"))
    if is_within(deny_path.resolve(), repo.root):
        raise DispatchError("拒绝清单不能放在仓库里面：%s" % deny_path, EXIT_USAGE)
    deny: List[str] = []
    if deny_path.is_file():
        deny = [line.strip().lower() for line in deny_path.read_text(encoding="utf-8").splitlines()
                if line.strip() and not line.startswith("#")]
    self_name = display_path(Path(__file__).resolve(), repo.root).replace(os.sep, "/")
    problems: List[str] = []
    unscanned: List[str] = []
    scanned = 0
    for name in names:
        path = repo.root / name
        if not path.is_file() or _is_link_or_junction(str(path)):
            continue
        if path.suffix.lower() in RELEASE_BINARY_SUFFIXES:
            unscanned.append(name)
            continue
        try:
            content = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            unscanned.append(name)
            continue
        scanned += 1
        allowed = {label for pattern, label in rules if fnmatch_path(name, pattern)}
        for label, pattern in RELEASE_PATTERNS.items():
            if "*" in allowed or label in allowed or name == self_name:
                continue
            for match in pattern.finditer(content):
                line_no = content.count("\n", 0, match.start()) + 1
                problems.append("%s:%d: %s: %s" % (name, line_no, label, _release_excerpt(label, match.group(0))))
                if sum(1 for p in problems if p.startswith(name + ":")) >= 20:
                    problems.append("%s: 命中过多，其余省略" % name)
                    break
            else:
                continue
            break
        lowered = content.lower()
        for index, entry in enumerate(deny, 1):
            if entry in lowered:
                problems.append("%s: 含拒绝清单第 %d 项" % (name, index))
    if unscanned:
        print("NOT SCANNED（%d 个二进制或不可读文件）：%s——推送前人眼看一遍" % (len(unscanned), ", ".join(unscanned[:30])))
    for problem in problems:
        print(problem)
    if problems:
        print("release-check：%d 处命中，%d 个文本文件。确认是假阳性的，用 --allow '<glob>:<模式名>' 或 "
              "dispatch.config.json 的 release_check.allow 放过" % (len(problems), scanned))
        return EXIT_FAIL
    print("clean: %d 个文本文件%s" % (scanned, "，拒绝清单 %d 项" % len(deny) if deny else "，没有拒绝清单"))
    return EXIT_OK


def fnmatch_path(name: str, pattern: str) -> bool:
    """仓库相对路径对 glob 的匹配，口径与合同 Scope 相同（glob_regex：`**` 跨目录，`*` 不跨）；
    以 `/` 结尾的写法是目录前缀。"""
    name = name.replace(os.sep, "/")
    pattern = pattern.replace(os.sep, "/")
    if pattern.endswith("/"):
        return name.startswith(pattern)
    return glob_regex(pattern, False).fullmatch(name) is not None


#: smoke 的两步：先做无工具的一问一答，再在临时目录里写一个文件并读回（第 238 轮挪出 cmd_smoke：--dry-run 要列出步骤名）
SMOKE_STEPS = (
    ("no_tools", ["--no-tools", "Reply with exactly PI_SMOKE_OK and nothing else."]),
    ("tools", ["--tools", "read,write", "Use the write tool to create a file named smoke.txt whose entire "
                                        "content is PI_TOOL_OK. Then use the read tool to read it back. "
                                        "Finally reply with DONE."]),
)
SMOKE_SCHEMA = "smoke.v1"


def cmd_smoke(args: argparse.Namespace) -> int:
    smoke_mode(args)
    out_path = safe_output_path(args)
    pi_cmd = resolve_pi_command()
    executor = {"provider": args.provider, "model": args.model, "thinking": args.thinking}
    for field in ("provider", "model"):
        if not MODEL_TOKEN_RE.match(executor[field]):
            raise DispatchError("无效的 %s：%s" % (field, executor[field]), EXIT_USAGE)
    if args.thinking not in FALLBACK_THINKING_LEVELS:
        raise DispatchError("无效的思考级别：%s" % args.thinking, EXIT_USAGE)
    if args.dry_run:
        print(json.dumps(redact_obj(smoke_plan(args)), ensure_ascii=False, indent=2))
        return EXIT_OK
    version_text = run_capture(pi_cmd + ["--version"], timeout=60)[1]
    expects_settled = _expects_settled(version_text)
    base_flags = ["--provider", args.provider, "--model", args.model, "--thinking", args.thinking,
                  "--no-session"] + RESOURCE_FLAGS + ["--no-context-files", "--mode", "json"]
    workspace = Path(tempfile.mkdtemp(prefix="pi-smoke-"))
    env, _removed = child_env({})
    report: Dict[str, Any] = {"at": utc_now(), "executor": executor, "pi_version": version_text.strip(),
                              "workspace": str(workspace), "steps": []}
    steps: List[Dict[str, Any]] = []
    all_ok = True
    for name, extra in SMOKE_STEPS:
        cmd = pi_cmd + base_flags + extra
        ensure_argv_safe(cmd)
        events_path = workspace / ("%s.events.jsonl" % name)
        stderr_path = workspace / ("%s.stderr.log" % name)
        with open(events_path, "xb") as out, open(stderr_path, "xb") as err:
            result = run_supervised(cmd, workspace, env, out, err, args.timeout)
        summary, final_text = summarize_events(events_path, workspace, executor, stderr_path,
                                               expects_settled=expects_settled)
        ok = result["exit_code"] == 0 and summary["ok"]
        content = None
        if name == "no_tools":
            ok = ok and "PI_SMOKE_OK" in final_text
        else:
            smoke_file = workspace / "smoke.txt"
            content = smoke_file.read_text(encoding="utf-8").strip() if smoke_file.exists() else None
            ok = ok and content == "PI_TOOL_OK" and summary["tool_errors"] == 0 \
                and summary["tool_calls"].get("write", 0) >= 1 and summary["tool_calls"].get("read", 0) >= 1
        all_ok = all_ok and ok
        report["steps"].append({"name": name, "ok": ok, "exit_code": result["exit_code"],
                                "spawn_error": result["spawn_error"],
                                "wall_seconds": result["wall_seconds"], "timed_out": result["timed_out"],
                                "final_text": redact_secrets(final_text)[:500], "problems": summary["problems"],
                                "actual_models": summary["actual_models"],
                                "provider_thinking_levels": summary["provider_thinking_levels"],
                                "thinking_evidence": summary["thinking_evidence"],
                                "usage": summary["usage"], "cost": summary["cost"]})
        steps.append(smoke_step(name, ok, result, summary, smoke_reasons(name, result, summary, final_text, content, args.timeout)))
        if not ok:
            break
    report["ok"] = all_ok
    document = smoke_document(args, report, steps) if args.json else report
    text = json.dumps(redact_obj(document), ensure_ascii=False, indent=2)
    if out_path is not None:
        out_path.write_text(text + "\n", encoding="utf-8")
    print(text)
    if all_ok and not args.keep:
        shutil.rmtree(str(workspace), ignore_errors=True)
    return EXIT_OK if all_ok else EXIT_FAIL


def smoke_mode(args: argparse.Namespace) -> None:
    """--dry-run 的两条规矩（第 238 轮，照 config hub reply 的说法）：只输出 JSON；不写文件。在找仓库、找 pi 之前报。"""
    if args.dry_run and not args.json:
        raise DispatchError("--dry-run 只输出 JSON：加 --json", EXIT_USAGE)
    if args.dry_run and args.out:
        raise DispatchError("--dry-run 与 --out 不能一起用", EXIT_USAGE)


def smoke_plan(args: argparse.Namespace) -> Dict[str, Any]:
    """smoke --dry-run --json（第 238 轮，界面的确认框用）：将要跑什么，不起 pi、不建临时目录、不花钱。max_seconds 只算两步各自的
    --timeout（0 是不限时，照 run_supervised；负数是一开跑就超时），不算 pi --version 与超时之后结束进程树的宽限。"""
    max_seconds = len(SMOKE_STEPS) * max(args.timeout, 0) if args.timeout else None
    notice = "会联网、会花钱，%s" % ("最长 %d 秒" % max_seconds if max_seconds is not None else "不限时")
    return {"schema_version": SMOKE_SCHEMA, "dry_run": True, "provider": args.provider, "model": args.model,
            "thinking": args.thinking, "timeout": args.timeout, "steps": [name for name, _extra in SMOKE_STEPS],
            "credential_env": smoke_credential_env(args), "max_seconds": max_seconds, "notice": notice}


def smoke_credential_env(args: argparse.Namespace) -> List[str]:
    """dry-run 交的凭据变量名（只有名字）：dispatch.config.json 里模型就是 --provider/--model、runtime 的 adapter 是 pi 的档案写明的
    credential_env，照档案在配置里的次序、去重。smoke 自己不读配置，把环境原样交给 pi，pi 按提供方自己找凭据（它的 models.json
    内核不读）：这里交的是 TT 知道的那一份。真跑不要仓库，所以找不到仓库、配置读不了时交空的，不报错。"""
    try:
        config = Repo.discover(args.repo).config()
    except DispatchError:
        return []
    profiles = config.get("profiles") if isinstance(config.get("profiles"), dict) else {}
    runtimes = config.get("runtimes") if isinstance(config.get("runtimes"), dict) else {}
    names: List[str] = []
    for spec in profiles.values():
        if not isinstance(spec, dict) or not isinstance(spec.get("model"), dict) or not isinstance(spec.get("runtime"), str):
            continue
        runtime = runtimes.get(spec["runtime"])
        matched = (spec["model"].get("provider"), spec["model"].get("id")) == (args.provider, args.model)
        listed = spec.get("credential_env")
        if not matched or not isinstance(runtime, dict) or runtime.get("adapter") != "pi" or not isinstance(listed, list):
            continue
        for name in listed:
            if isinstance(name, str) and name not in names:
                names.append(name)
    return names


def smoke_reasons(name: str, result: Dict[str, Any], summary: Dict[str, Any], final_text: str, content: Optional[str],
                  timeout: int) -> List[str]:
    """一步没过的原因（smoke.v1 的 reasons）：正好是这一步判失败的那几条，过了的一步是空的。进程那一条只在退出码不是 0 时有（起不来照
    spawn_error 原文，超时，其余写退出码）；事件流的问题照 summarize_events 的原文；再是这一步自己的判定。"""
    reasons: List[str] = []
    if result["exit_code"] != 0:
        reasons.append(result["spawn_error"] or ("超时（--timeout %d 秒）" % timeout if result["timed_out"]
                                                 else "pi 退出码 %s" % result["exit_code"]))
    reasons.extend(summary["problems"])
    if name == "no_tools":
        if "PI_SMOKE_OK" not in final_text:
            reasons.append("回复里没有 PI_SMOKE_OK")
        return reasons
    if content != "PI_TOOL_OK":
        reasons.append("没有写出 smoke.txt" if content is None else "smoke.txt 的内容不是 PI_TOOL_OK")
    if summary["tool_errors"] != 0:
        reasons.append("工具调用出错 %d 次" % summary["tool_errors"])
    for tool in ("write", "read"):
        if summary["tool_calls"].get(tool, 0) < 1:
            reasons.append("没有调用 %s 工具" % tool)
    return reasons


def smoke_step(name: str, ok: bool, result: Dict[str, Any], summary: Dict[str, Any], reasons: List[str]) -> Dict[str, Any]:
    """smoke.v1 的一步：花费照 summarize_events（Pi 按模型目录价格估算，没回报是 None）；token 同 config hub turns 的三项（提示
    = input + cacheRead + cacheWrite），四项都是 0 算没回报、都是 None。"""
    usage = summary["usage"]
    reported = any(usage[key] for key in ("input", "output", "cacheRead", "cacheWrite"))
    return {"name": name, "ok": ok, "wall_seconds": result["wall_seconds"], "exit_code": result["exit_code"],
            "timed_out": result["timed_out"], "reasons": reasons, "cost_usd": summary["cost"]["total"],
            "prompt_tokens": sum((usage["input"], usage["cacheRead"], usage["cacheWrite"])) if reported else None,
            "cache_read_tokens": usage["cacheRead"] if reported else None, "output_tokens": usage["output"] if reported else None}


def smoke_document(args: argparse.Namespace, report: Dict[str, Any], steps: List[Dict[str, Any]]) -> Dict[str, Any]:
    """smoke --json 交的 smoke.v1（第 238 轮，界面里起冒烟）：跑了的每一步（没过就停，后面的不列）与合计。合计的花费与 token 只加
    回报了的步，一步都没回报是 None（同 config hub metrics 的“没回报不计”）；workspace 是留下的临时目录（没过或 --keep），删了是 None。"""
    def total(key: str, digits: Optional[int] = None) -> Any:
        known = [step[key] for step in steps if step[key] is not None]
        if not known:
            return None
        return round(sum(known), digits) if digits is not None else sum(known)

    return {"schema_version": SMOKE_SCHEMA, "dry_run": False, "provider": args.provider, "model": args.model, "thinking": args.thinking,
            "timeout": args.timeout, "pi_version": report["pi_version"], "ok": report["ok"],
            "exit_code": EXIT_OK if report["ok"] else EXIT_FAIL, "wall_seconds": round(sum(step["wall_seconds"] for step in steps), 3),
            "cost_usd": total("cost_usd", 6), "prompt_tokens": total("prompt_tokens"), "cache_read_tokens": total("cache_read_tokens"),
            "output_tokens": total("output_tokens"), "steps": steps,
            "workspace": None if report["ok"] and not args.keep else report["workspace"]}


# ---------------------------------------------------------------------------
# 入口
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="pi_dispatch.py", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", help="仓库路径（默认当前目录）")
    parser.add_argument("--version", action="version", version="pi_dispatch %s" % TOOL_VERSION)
    sub = parser.add_subparsers(dest="command")

    p = sub.add_parser("doctor", help="环境核验，不调用模型")
    p.add_argument("--provider")
    p.add_argument("--model")
    p.add_argument("--thinking")
    p.add_argument("--out", help="同时写入 JSON 文件（仅限 .agent/runs/_env/ 或 _reports/）")
    p.add_argument("--probe-decisions", action="store_true",
                   help="向决策模型发一次最小请求（会联网、会产生极少费用），验证凭据、端点与回复形状（2.6.0）")
    p.set_defaults(func=cmd_doctor)

    p = sub.add_parser("smoke", help="最小连通性试跑（会调用模型并产生费用）")
    p.add_argument("--provider", required=True)
    p.add_argument("--model", required=True)
    p.add_argument("--thinking", default=DEFAULT_THINKING)
    p.add_argument("--timeout", type=int, default=300)
    p.add_argument("--out")
    p.add_argument("--keep", action="store_true", help="保留临时目录")
    p.add_argument("--json", action="store_true", help="结果交 smoke.v1（每一步的结果、合计的用时、花费与 token；第 238 轮）")
    p.add_argument("--dry-run", action="store_true",
                   help="只交将要跑什么（不起 pi、不调用模型、不花钱），要和 --json 一起给，不能带 --out（第 238 轮）")
    p.set_defaults(func=cmd_smoke)

    p = sub.add_parser("validate", help="校验 .agent/plans/<plan-key>.md 与 .json")
    p.add_argument("plan_key", help="task-id.vN，或 .agent/plans/ 下合同文件的路径")
    p.set_defaults(func=cmd_validate)

    p = sub.add_parser("derive-json", help="由 Markdown 合同生成机器合同 JSON 并校验")
    p.add_argument("plan_key", help="task-id.vN，或 .agent/plans/ 下合同文件的路径")
    p.add_argument("--title", help="合同标题（缺省取 Goal 的第一行）")
    p.add_argument("--force", action="store_true", help="覆盖已存在的 JSON")
    p.add_argument("--print", dest="print_only", action="store_true", help="只打印，不写文件")
    p.set_defaults(func=cmd_derive_json)

    p = sub.add_parser("baseline", help="在基线上运行合同检查，确认探针能区分修复前后（不创建 attempt）")
    p.add_argument("plan_key", help="task-id.vN，或 .agent/plans/ 下合同文件的路径")
    p.add_argument("--only", help="只运行指定检查，逗号分隔")
    p.add_argument("--keep-workspace", action="store_true", help="保留基线副本，便于排查")
    p.set_defaults(func=cmd_baseline)

    p = sub.add_parser("prepare", help="创建 attempt 与独立 worktree")
    p.add_argument("plan_key", help="task-id.vN，或 .agent/plans/ 下合同文件的路径")
    p.set_defaults(func=cmd_prepare)

    p = sub.add_parser("run", help="运行 Pi 并收集证据（耗时长，请在后台运行）")
    p.add_argument("run_dir")
    p.add_argument("--timeout", type=int, help="进一步收紧本轮时限（秒），不能超过合同预算")
    p.set_defaults(func=cmd_run)

    p = sub.add_parser("collect", help="调度器异常退出后恢复证据收集")
    p.add_argument("run_dir")
    p.add_argument("--recover", action="store_true")
    p.set_defaults(func=cmd_collect)

    p = sub.add_parser("check", help="在固定候选上运行合同检查")
    p.add_argument("run_dir")
    p.add_argument("--only", help="只运行指定检查，逗号分隔（不能作为 PASS 依据）")
    p.add_argument("--fresh", action="store_true", help="在干净副本（基线 + 候选补丁 + setup）上运行")
    p.add_argument("--keep-workspace", action="store_true", help="--fresh 时保留干净副本，便于排查")
    p.add_argument("--timeout-at-least", action="append", metavar="ID=秒数",
                   help="这条检查的时限至少放到这么多秒（例如 R01=2700，可写几次）；检查记录写明合同的时限与放宽后的时限。"
                        "hub 给内核规定的全量回归用")
    p.set_defaults(func=cmd_check)

    p = sub.add_parser("mutate", help="在干净副本上逐个套用最小变异，检查测试能否抓住")
    p.add_argument("run_dir", nargs="?", help="attempt 目录；对草稿树用 --tree 时不填")
    p.add_argument("--spec", required=True, help="变异清单 JSON（格式见 review-pi/mutation-check.md）")
    p.add_argument("--keep-workspace", action="store_true", help="保留干净副本，便于排查")
    p.add_argument("--tree", help="对这棵树（例如规划端的草稿 worktree）原地做变异，不要求 attempt（2.5.0）")
    p.add_argument("--out", help="--tree 模式的记录目录，须为空且不在树内（默认系统临时目录，结束时打印）")
    p.add_argument("--check-anchors", action="store_true",
                   help="--tree 模式：只核对每条 old 的出现次数，不运行命令、不写文件；有不符时退出码 1")
    p.set_defaults(func=cmd_mutate)

    p = sub.add_parser("wait", help="等待运行中的 attempt 结束（给没有完成通知的规划端轮询）")
    p.add_argument("run_dir")
    p.add_argument("--timeout", type=int, default=540, help="最多等待的秒数（默认 540；到时仍在运行时退出码 3）")
    p.add_argument("--interval", type=float, default=5.0, help=argparse.SUPPRESS)
    p.add_argument("--assess", action="store_true",
                   help="等待时定期让决策模型判断运行健康（run-health，2.6.0）；只打印建议，永不停止运行")
    p.add_argument("--assess-interval", type=float, default=60.0, help="两次健康判断的最小间隔秒数（默认 60）")
    p.set_defaults(func=cmd_wait)

    p = sub.add_parser("sync-adapters", help="把 .agents/skills 中的技能复制到 .claude/skills（Claude Code 适配）")
    p.add_argument("--check", action="store_true", help="只检查是否一致，不写文件；不一致时退出码 1")
    p.set_defaults(func=cmd_sync_adapters)

    p = sub.add_parser("verdict", help="执行门禁并记录验收结论")
    p.add_argument("run_dir")
    p.add_argument("--verdict", required=True, choices=VERDICTS)
    p.add_argument("--review", required=True, help="复审报告路径（含 'Verdict: X' 行）")
    p.add_argument("--class", dest="failure_class", choices=FAILURE_CLASSES)
    p.add_argument("--waive", action="append", help="G2=原因（仅 ACCEPTED_WITH_EXCEPTION）")
    p.add_argument("--decided-by")
    p.add_argument("--human-minutes", type=float)
    p.add_argument("--note")
    p.set_defaults(func=cmd_verdict)

    p = sub.add_parser("status", help="列出 attempt")
    p.add_argument("task_id", nargs="?", help="task-id（列出全部）、task-id.vN、task-id/attempt-NNN 或 attempt 路径")
    p.add_argument("--json", action="store_true")
    p.add_argument("--assess", action="store_true", help="对运行中的 attempt 做一次运行健康判断（run-health，2.6.0）")
    p.set_defaults(func=cmd_status)

    p = sub.add_parser("ui", help="桌面端的本机服务（只由桌面外壳启动；只有 TS 实现，3.0 桌面端 §5.1）")
    p.add_argument("--desktop", action="store_true", help="由桌面外壳启动（不带时退出 2）")
    p.add_argument("--assets", help="前端资源目录（不存在时退出 2）")
    p.add_argument("--transcript", action="append", help="用量路由原样交给 logs usage 的会话记录，可重复给出")
    p.add_argument("--idle-timeout", type=int, dest="idle_timeout",
                   help="空闲多少秒之后退出（缺省读 ui.idle_timeout_seconds，1800）")
    p.set_defaults(func=cmd_ui)

    p = sub.add_parser("decisions", help="决策模型记录的回放（2.6.0）")
    dsub = p.add_subparsers(dest="decisions_cmd")
    pr = dsub.add_parser("replay", help="把 shadow / on 的答案与 verdict、变异、tick 并排列出")
    pr.add_argument("task_id", nargs="?", help="只看这个任务（缺省全部）")
    pr.add_argument("--json", action="store_true")
    pr.add_argument("--out", help="写到文件（仅限 .agent/runs/_env/ 或 _reports/）")
    p.set_defaults(func=cmd_decisions)

    p = sub.add_parser("config", help="配置管理器：show / validate / set / unset / init / decisions / secret（2.7.0）")
    p.add_argument("args", nargs=argparse.REMAINDER, help="交给 scripts/kit_config.py 的参数；`config --help` 看全部")
    p.set_defaults(func=cmd_config)

    # logs、plugins 由 main 在 argparse 之前截获并整段转发（forwarded_command）；这里登记只为 --help 的命令列表，
    # 不带参数、不设 func：绕过截获走到这里的写法（例如 `-- plugins list`）按用法错误处理，不转发。
    sub.add_parser("logs", add_help=False, help="日志管理（只读）：list / show / search / usage（3.0）；`logs --help` 看全部")
    sub.add_parser("plugins", add_help=False,
                   help="插件管理：list / show / verify / enable / disable（3.0）；`plugins --help` 看全部")

    p = sub.add_parser("release-check", help="推送前扫描凭据形状、家目录路径、内网地址与仓库外的拒绝清单（2.6.0）")
    p.add_argument("--allow", action="append", help="放过 <glob>:<模式名>（可重复；模式名 * 放过该文件全部模式）")
    p.add_argument("--denylist", help="拒绝清单路径（缺省读环境变量 %s 或 ~/.config/code-kit/release-denylist.txt）"
                                      % RELEASE_DENYLIST_ENV)
    p.set_defaults(func=cmd_release_check)

    p = sub.add_parser("metrics", help="汇总试运行指标")
    p.add_argument("--out")
    p.set_defaults(func=cmd_metrics)

    p = sub.add_parser("branch", help="为候选创建本地分支（不推送）")
    p.add_argument("run_dir")
    p.add_argument("--name")
    p.add_argument("--rework", action="store_true", help="为 REVISE 的候选建返工基线")
    p.add_argument("--trailer", action="append", default=[],
                   help="追加一条提交尾注（单行 Key: value，可重复），例如本次规划端的署名")
    p.add_argument("--no-config-trailers", action="store_true",
                   help="不附加 dispatch.config.json 的 commit_trailers（它们是仓库级的固定尾注）")
    p.set_defaults(func=cmd_branch)

    p = sub.add_parser("review-draft", help="按证据生成复审记录骨架与独立复审简报（2.8.0）")
    p.add_argument("run_dir")
    p.add_argument("--out", help="骨架写到这里（缺省 .agent/reviews/<task-id>/<attempt>.md）")
    p.add_argument("--force", action="store_true", help="覆盖已有的骨架或复审记录")
    p.set_defaults(func=cmd_review_draft)

    p = sub.add_parser("integrate", help="验证后落地：当前分支末端 + 候选在干净副本上跑合同检查，通过才快进（2.8.0）")
    p.add_argument("run_dir")
    p.add_argument("--dry-run", action="store_true", help="只验证，不建分支与提交、不落地（等于在当前末端上跑检查）")
    p.add_argument("--json", action="store_true",
                   help="只与 --dry-run 一起用：不打进度，stdout 只交一份 integration-preview.v1（第 240 轮）")
    p.add_argument("--merge-base", help="合并预演用这个提交当基线，而不是合同的 base_sha：把它到候选的净改动合到当前末端（第 240 轮）")
    p.add_argument("--skip", help="豁免的检查 ID，逗号分隔（只对基线成立、在当前末端上不成立的检查）；需要 --reason")
    p.add_argument("--reason", help="--skip 的理由，写进记录")
    p.add_argument("--skip-if-tree", help="--skip 只在合并后的树就是这棵时生效（这几条已在这棵树上跑过，例如 hub 的落地预演）；"
                                          "不是就照常全跑，记录里写明；需要 --skip")
    p.add_argument("--recheck", action="store_true",
                   help="不沿用 check --fresh 的结果，在当前末端上重跑全部检查（2.10.0；例如环境变了）")
    p.add_argument("--name", help="候选分支名（缺省 pi/<task>-v<N>-a<NNN>；已指向这个候选时复用）")
    p.add_argument("--trailer", action="append", default=[],
                   help="追加一条提交尾注（单行 Key: value，可重复），例如本次规划端的署名")
    p.add_argument("--no-config-trailers", action="store_true",
                   help="不附加 dispatch.config.json 的 commit_trailers（它们是仓库级的固定尾注）")
    p.add_argument("--keep-worktree", action="store_true", help="落地后不清理 attempt 的 worktree")
    p.add_argument("--keep-workspace", action="store_true", help="保留验证副本，便于排查")
    p.add_argument("--while-running", action="store_true",
                   help="有 attempt 正在运行时也落地（它们的复审会把这次改动列为主工作区变化）")
    p.add_argument("--timeout-at-least", action="append", metavar="ID=秒数",
                   help="这条检查的时限至少放到这么多秒（例如 R01=2700，可写几次）；检查记录写明合同的时限与放宽后的时限。"
                        "hub 给内核规定的全量回归用")
    p.set_defaults(func=cmd_integrate)

    p = sub.add_parser("mark", help="标记 INTEGRATED / ABANDONED / SUPERSEDED")
    p.add_argument("run_dir")
    p.add_argument("state", choices=("INTEGRATED", "ABANDONED", "SUPERSEDED"))
    p.add_argument("--ref")
    p.add_argument("--reason")
    p.add_argument("--force", action="store_true", help="放弃停在 RUNNING/COLLECTING/PREPARING 的 attempt")
    p.set_defaults(func=cmd_mark)

    p = sub.add_parser("cleanup", help="移除 attempt 的 worktree，保留证据")
    p.add_argument("run_dir")
    p.add_argument("--force", action="store_true")
    p.set_defaults(func=cmd_cleanup)
    return no_abbrev(parser)


def no_abbrev(parser: argparse.ArgumentParser) -> argparse.ArgumentParser:
    """关掉长选项的缩写，根解析器与每一层子解析器都关（3.0 第二轮，闸二第 5 片第 2 轮 B1）。

    .claude/settings.example.json 的 ask 规则按完整拼写匹配（例如 --probe-decisions、--assess、--out）；argparse
    默认接受无歧义的前缀，`doctor --probe-decision` 就会绕过询问。kit_logs、kit_plugins、kit_config 的解析器同样调用它。
    """
    parser.allow_abbrev = False
    for action in parser._actions:  # noqa: SLF001  # argparse 没有公开的子解析器列表
        if isinstance(action, argparse._SubParsersAction):  # noqa: SLF001
            for child in action.choices.values():
                no_abbrev(child)
    return parser


# ---------------------------------------------------------------------------
# 两套实现并存：选择文件与转交给 TS 的启动器（迁移计划第 ② 步、第 5 节）
# ---------------------------------------------------------------------------

def read_kernel_impl(path: Optional[Path] = None) -> Dict[str, str]:
    """读选择文件。不存在等于全部 python；存在就严格解析：读不了、不是 JSON、键重复、多键少键、取值不是
    python 或 ts、schema_version 不是整数 1，都报错拒绝运行，不悄悄退回 python（否则运行中的内核与提交的选择对不上）。"""
    path = KERNEL_IMPL_PATH if path is None else path
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return {name: "python" for name in KERNEL_IMPL_COMPONENTS}
    except OSError as exc:
        raise DispatchError("选择文件读不了：%s（%s）；拒绝运行" % (path, exc), EXIT_USAGE)

    def unique(pairs: List[Tuple[str, Any]]) -> Dict[str, Any]:
        data: Dict[str, Any] = {}
        for key, value in pairs:
            if key in data:
                raise ValueError("键 %r 重复" % key)
            data[key] = value
        return data

    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    except (UnicodeDecodeError, ValueError) as exc:
        raise DispatchError("选择文件不是合法的 JSON：%s（%s）；拒绝运行" % (path, exc), EXIT_USAGE)
    expected = ("schema_version",) + KERNEL_IMPL_COMPONENTS
    problem: Optional[str] = None
    if not isinstance(data, dict):
        problem = "顶层不是对象"
    elif set(data) != set(expected):
        problem = "键应当正好是 %s，实际是 %s" % (", ".join(expected), ", ".join(sorted(data)))
    elif type(data["schema_version"]) is not int or data["schema_version"] != 1:
        problem = "schema_version 应当是 1，实际是 %r" % (data["schema_version"],)
    else:
        bad = ["%s=%r" % (name, data[name]) for name in KERNEL_IMPL_COMPONENTS if data[name] not in KERNEL_IMPLS]
        if bad:
            problem = "取值只能是 python 或 ts：%s" % "，".join(bad)
    if problem is not None:
        raise DispatchError("选择文件无效：%s：%s；拒绝运行（不退回 python）" % (path, problem), EXIT_USAGE)
    return {name: data[name] for name in KERNEL_IMPL_COMPONENTS}


def ts_deps_digest(ts_root: Path) -> str:
    """TS 依赖清单的合并哈希，装好戳记里记的就是它（算法与 ts/tools/stamp-install.mjs 相同）：bun.lock、
    package.json 与 packages/*/package.json，按相对路径排序，逐个写“路径\\0文件的 sha256\\n”（文件不在写“-”），
    再取整体的 sha256。"""
    names = ["bun.lock", "package.json"]
    packages = ts_root / "packages"
    if packages.is_dir():
        names.extend("packages/%s/package.json" % entry.name for entry in packages.iterdir()
                     if (entry / "package.json").is_file())
    digest = hashlib.sha256()
    for name in sorted(names):
        path = ts_root / name
        part = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else "-"
        digest.update(("%s\0%s\n" % (name, part)).encode("utf-8"))
    return digest.hexdigest()


def find_bun(env: Optional[Dict[str, str]] = None) -> Optional[Path]:
    """按 PATH 找 Bun 的可执行文件。不经 shell 起子进程认不出 npm 的 bun.cmd：Windows 先找 PATH 上的 bun.exe，
    没有时，PATH 上第一个 bun.cmd 是 npm 的垫片，就取它旁边的 node_modules/bun/bin/bun.exe（npm 全局安装的布局）；
    POSIX 找 bun。只看 PATH 里的绝对路径：空项与相对路径按当前目录解析，当前目录里放一个 bun 就能顶替。"""
    source = os.environ if env is None else env
    if IS_WINDOWS:
        value = next((item for name, item in source.items() if name.upper() == "PATH"), "")
    else:
        value = source.get("PATH", "")
    dirs = [Path(item) for item in value.split(os.pathsep) if item and os.path.isabs(item)]
    if not IS_WINDOWS:
        return next((d / "bun" for d in dirs if (d / "bun").is_file() and os.access(str(d / "bun"), os.X_OK)), None)
    found = next((d / "bun.exe" for d in dirs if (d / "bun.exe").is_file()), None)
    if found is not None:
        return found
    shim = next((d for d in dirs if (d / "bun.cmd").is_file()), None)
    if shim is None:
        return None
    candidate = shim / "node_modules" / "bun" / "bin" / "bun.exe"
    return candidate if candidate.is_file() else None


# ======================================================================================================================
# Quizs 载体（第 209 轮，执行端迁 Quizs 阶段 C1，从 kit_hub 下沉；TS 那一份是 @themis/dispatcher/quizs）：信箱里各家的 live 文件、quizs 的
# 命令、工作区模式的原生组件、缓存根与命令档案、代码块交付。kit_hub 照旧以同名取到；调度器的执行端分支（阶段 D）直接用这里。
# 第 210 轮（阶段 D2）加上 Quizs 在 result 里写的错误原因：hub 的回合审计与执行端的事件流摘要共用。
# ======================================================================================================================

#: 第 137 轮：quizs 载体。命令取 QUIZS_CMD（JSON 的字符串列表），缺省是 PATH 里的 quizs；Quizs 的提供方状态放在信箱的 quizs-state 下。
#: 交付是最后回答里的一个 json 代码块
QUIZS_STATE_DIR, QUIZS_FENCE_OPEN, QUIZS_FENCE_CLOSE = "quizs-state", "```json", "```"
#: 第 141 轮：真实请求要的三份文件（Quizs 的 live plan、提供方档案与资格证书）由环境给路径；测试与 fake 提供方都不设
QUIZS_LIVE_FILES = (("--live-plan", "QUIZS_LIVE_PLAN"), ("--provider-profile", "QUIZS_PROVIDER_PROFILE"), ("--qualification", "QUIZS_QUALIFICATION"))
#: 第 198 轮：被拒的命令回反馈、第 6 次才结束回合；参数格式错可以重来 2 次。命令输出：原始 4 MiB、摘要 4 KiB、交给模型的信封 8 KiB
#: （QUIZS_TOOL_PREVIEW 装得下）；作业对象 128 个进程、8 GiB（11-19 实测三：T047 门禁的 npm ci 与 vitest 在这里面 51 秒跑完）。
#: 第 230 轮：原始输出从 256 KiB 放到与执行端相同的 4 MiB。11-26 T077 的门禁热修补回合一条 bash 的输出超过 262144 字节，Quizs 以
#: OUTPUT_BUDGET_EXCEEDED 结束了整个回合。Quizs 起回合时要 ceil(raw/3)×4＋4096 不超过这一回合的 max_object_bytes（command-output.ts
#: 的 validateOutputLimits；取 --max-object-bytes、live plan 与会话库的较小者，门禁三样都是 8388608），4 MiB 是 5596504
QUIZS_WORKTREE_LIMITS = (("--max-format-recoveries", "2"), ("--max-command-denials", "5"))
QUIZS_OUTPUT_LIMITS = {"raw_bytes": 4194304, "summary_bytes": 4096, "envelope_bytes": 8192}
QUIZS_JOB_LIMITS = {"activeProcessLimit": 128, "memoryLimitBytes": 8589934592, "basis": "tt-gate"}
#: 第 212 轮（执行端迁 Quizs 阶段 D4）：执行端的工作区模式另有一套上限。被拒的命令、参数格式错与一条命令的原始输出用执行说明里写的
#: 那几个数（QUIZS_EXEC_COMMAND_DENIALS、QUIZS_EXEC_FORMAT_RECOVERIES、QUIZS_EXEC_RAW_OUTPUT_BYTES，只此一处来源；格式错第 220 轮从 4 次放到 16 次）
QUIZS_EXEC_WORKTREE_LIMITS = (("--max-format-recoveries", str(QUIZS_EXEC_FORMAT_RECOVERIES)),
                              ("--max-command-denials", str(QUIZS_EXEC_COMMAND_DENIALS)))
QUIZS_EXEC_OUTPUT_LIMITS = {"raw_bytes": QUIZS_EXEC_RAW_OUTPUT_BYTES, "summary_bytes": 4096, "envelope_bytes": 8192}
#: 第 212 轮：工作区模式按用途分开（键也是缓存根 quizs-cache/ 下的目录名）：hub 的门禁回合（"gate"，缺省）照旧，调度器起的执行回合是
#: "exec"。值是（说明里的叫法, 每回合上限, 输出上限, 作业上限）
QUIZS_PURPOSES = {"gate": ("门禁", QUIZS_WORKTREE_LIMITS, QUIZS_OUTPUT_LIMITS, QUIZS_JOB_LIMITS),
                  "exec": ("执行端", QUIZS_EXEC_WORKTREE_LIMITS, QUIZS_EXEC_OUTPUT_LIMITS, dict(QUIZS_JOB_LIMITS, basis="tt-exec"))}
#: 第 198 轮：Quizs 原生组件（工作区模式的 runner 与文件后端）。QUIZS_NATIVE 是放它们的目录；没设时从 QUIZS_CMD 里的源码入口
#: （…/ts/packages/quizs/cli/src/main.ts）往上推出 Quizs 根、拼 dist/native
QUIZS_NATIVE_ENV, QUIZS_NATIVE_FILES = "QUIZS_NATIVE", ("worktree-runner.exe", "worktree-fs.exe")
QUIZS_MAIN_TAIL = "ts/packages/quizs/cli/src/main.ts"
#: 第 198 轮：回合目录里交给 Quizs 的三份文件；门禁的 npm、bun 缓存根在信箱下，跨回合保留，第一次用时打上 Low 标签
QUIZS_PROFILE_FILE, QUIZS_OUTPUT_FILE, QUIZS_JOB_FILE = "command-profile.json", "output-limits.json", "job-limits.json"
QUIZS_CACHE_DIR, QUIZS_CACHE_MARK = "quizs-cache", ".low-labelled"
ICACLS_EXE = os.path.join(os.environ.get("SystemRoot") or r"C:\Windows", "System32", "icacls.exe")
#: 第 156 轮：每个提供方一套 live 文件，放在信箱的 quizs-live/<提供方>/ 下（续期脚本写的三个文件名）。三份不全时退回环境变量给的那一套
#: （第 141 轮协调人原来的做法），但那一套的提供方档案认得出是别家的就不用（键是 Quizs 的 --provider，值是它的档案 id）
QUIZS_LIVE_ROOT = "quizs-live"
QUIZS_LIVE_NAMES = (("--live-plan", "plan.json"), ("--provider-profile", "profile.json"), ("--qualification", "qualification.json"))
QUIZS_PROFILE_IDS = {"deepseek": "deepseek-api", "minimax": "minimax-m-plan", "stepfun": "stepfun-cn-step-plan", "glm": "glm-coding-plan"}
#: 第 152 轮：Quizs 把“写到单次输出上限被截断”报成 UPSTREAM，error_details 的 provider_code 是这个字面量
QUIZS_OUTPUT_CUT = "OUTPUT_TOKEN_LIMIT"
#: 第 181 轮：Quizs 回合撞上提供方集群过载（MiniMax 的 HTTP 529），error_details 的 provider_code 是这个字面量。Quizs 按限流交回
#: （退出码 3，没有解除时刻），原来走限流退避、写信给站主说“撞上模型接口的额度限制”（11-16 22:09 T047 的一审）；现在归过载一类
QUIZS_OVERLOADED = "overloaded_error"
#: 以下第 212 轮（阶段 D4）从 kit_hub 下沉（kit_hub 照旧以同名取到），执行端的预检与参数也用。
#: 第 143 轮：证书至少还要撑过这一回合的时限再加这么多秒，不然这一回合退回名册写的替补（fallback）
QUIZS_CERT_MARGIN = 60
#: 第 187 轮：每个 quizs 回合里单个工具结果放进对话的上限。Quizs 默认 4096 字节，超过的只放前 4 KiB 的预览（外加模型取不回的
#: 对象引用）；只读工具自己按 64 KiB 分页（与 pi 的 read 一页相同），4 KiB 把这一页截在中间，读文件时连 next_offset 也截掉了
#: （键按字母排，content 在前）。放到与工具自己的上限相同，一页整页进对话
QUIZS_TOOL_PREVIEW = ("--tool-preview-bytes", "65536")
#: 第 204 轮：quizs live status 的时限（秒）
QUIZS_STATUS_TIMEOUT = 30
#: 第 148 轮：Quizs 的交差策略只认没用过的 plan（一份 plan 只给一个回合，用过再用按 USAGE 退出）：内核照环境给的那份每回合
#: 另写一份放进回合目录，plan_id 接上回合号。P2b 重放时同一份 plan 的第二个回合就起不来，才发现
QUIZS_TURN_PLAN = "live-plan.json"
#: 第 175 轮：交差策略是代码块那一种的 plan，内核把这个岗位给模型看的 schema（tool_schema，letter 是英文键）写进回合目录、用
#: --final-schema 交给 Quizs：代码块的 JSON 不合 schema，Quizs 在回合里退回修一次（逐条写明哪里不合），修过仍不合或来不及修就原样交回，
#: 内核照旧复核（候选 #47）。审核端在 Quizs 上的头一个真回合（T045 一审）交差缺了三个键，内核整回合重交又花了 706 秒
QUIZS_FINAL_SCHEMA = "final-schema.json"
QUIZS_FENCED_POLICY = "fenced_json_final_once_v1"


def quizs_live_files(hub_root: Optional[Path], provider: str) -> Tuple[Optional[Dict[str, str]], Optional[str]]:
    """第 156 轮：这个提供方的三份 live 文件，交回（{旗标: 路径}, 问题）。先找信箱的 quizs-live/<提供方>/，三份都在就用；
    不全时退回环境变量给的那一套（第 141 轮），它的提供方档案认得出是别家的就不用。"""
    if hub_root is not None:
        folder = hub_root / QUIZS_LIVE_ROOT / provider
        found = {flag: str(folder / name) for flag, name in QUIZS_LIVE_NAMES}
        if all(Path(path).is_file() for path in found.values()):
            return found, None
    for _flag, name in QUIZS_LIVE_FILES:
        if not os.environ.get(name):
            return None, "没有设 %s" % name
    try:
        owner = json.loads(Path(os.environ["QUIZS_PROVIDER_PROFILE"]).read_text(encoding="utf-8")).get("id")
    except (OSError, ValueError, AttributeError):
        owner = None
    if owner in QUIZS_PROFILE_IDS.values() and owner != QUIZS_PROFILE_IDS.get(provider):
        return None, "环境给的 live 文件是 %s 的，没有 %s 的（信箱的 %s/%s/ 不全）" % (owner, provider, QUIZS_LIVE_ROOT, provider)
    return {flag: os.environ[name] for flag, name in QUIZS_LIVE_FILES}, None


def quizs_live_plan(path: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """第 148 轮：这个提供方的那份 live plan（第 156 轮起不只看环境），交回（plan, 问题）。"""
    try:
        plan = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None, "读不出 live plan %s" % path
    if not isinstance(plan, dict) or not isinstance(plan.get("plan_id"), str):
        return None, "live plan 里没有 plan_id"
    return plan, None


def quizs_native_dir(command: Optional[Sequence[str]] = None) -> Optional[Path]:
    """第 198 轮：Quizs 原生组件所在的目录（QUIZS_NATIVE_FILES 都在才算），找不到是 None。第 212 轮：command 是实际起 quizs 的命令
    （执行端的命令可能来自本机文件）；不给时照 QUIZS_CMD 或 PATH。"""
    raw = os.environ.get(QUIZS_NATIVE_ENV)
    if raw:
        candidates = [Path(raw)]
    else:
        if command is None:
            try:
                command = resolve_quizs_command()
            except (DispatchError, ValueError):
                command = []
        candidates = [Path(part).parents[5] / "dist" / "native" for part in command
                      if part.replace("\\", "/").endswith(QUIZS_MAIN_TAIL)]
    return next((folder for folder in candidates if all((folder / name).is_file() for name in QUIZS_NATIVE_FILES)), None)


def quizs_worktree_unready(purpose: str = "gate", command: Optional[Sequence[str]] = None) -> Optional[str]:
    """第 198 轮：工作区模式起不了的原因（原生组件找不到，命令档案要的程序不在 PATH 上）；起得了是 None。第 212 轮：purpose 见
    QUIZS_PURPOSES，command 见 quizs_native_dir。"""
    if quizs_native_dir(command) is None:
        return "找不到 Quizs 的原生组件（%s）：设 %s 指向放它们的目录，或让 QUIZS_CMD 指向 Quizs 源码入口" % (
            "、".join(QUIZS_NATIVE_FILES), QUIZS_NATIVE_ENV)
    missing = [name for name in ("python", "git", "node") if not shutil.which(name)]
    return ("%s的命令档案缺程序：%s 不在 PATH 上" % (QUIZS_PURPOSES[purpose][0], "、".join(missing))) if missing else None


def quizs_cache_root(hub_root: Path, purpose: str = "gate") -> Tuple[Path, Optional[str]]:
    """第 198 轮：门禁的 npm、bun 缓存根（信箱下 quizs-cache/gate，跨回合保留）。第一次用时建好、用 icacls 打上 Low 标签（执行域的
    低完整性子进程才写得进，Quizs M11 的 cacheRoot 要调用方做），打好了留个标记；打不上照常开回合，问题写进回合记录。
    第 212 轮：执行端（purpose "exec"）用自己的 quizs-cache/exec。"""
    root = hub_root / QUIZS_CACHE_DIR / purpose
    if (root / QUIZS_CACHE_MARK).is_file():
        return root, None
    root.mkdir(parents=True, exist_ok=True)
    code, _out, _err = run_capture([ICACLS_EXE, str(root), "/setintegritylevel", "(OI)(CI)low"], timeout=60)
    if code != 0:
        return root, "%s的缓存根打不上 Low 标签（icacls 退出码 %s）：执行域里 npm、bun 写不了缓存" % (QUIZS_PURPOSES[purpose][0], code)
    (root / QUIZS_CACHE_MARK).write_text(utc_now() + "\n", encoding="utf-8", newline="\n")
    return root, None


def quizs_command_profile(workspace: Path, cache_root: Path, env: Dict[str, str]) -> Dict[str, Any]:
    """第 198 轮：门禁在 quizs 上的命令档案（Quizs M11）：pytest 与只读 git 之外开 python 脚本与 node（同一个执行域里，pytest 本来
    就能跑工作区里的任意 Python）；node、bun、git 的目录进 PATH（门禁流水线的 npm ci、vitest 才找得到），npm、bun 的缓存指到缓存根。
    git 照工作目录实际的 core.autocrlf 钉住：Quizs 藏起了系统与全局的 git 配置，不钉的话 git status 可能整片显示改动。env 是找 Bun 用的环境。"""
    python, git, node = (str(shutil.which(name)) for name in ("python", "git", "node"))
    bun = find_bun(env)
    code, out, _err = run_capture([git, "-C", str(workspace), "config", "--get", "core.autocrlf"], timeout=60)
    autocrlf = out.strip().lower()
    folders = [str(Path(path).parent) for path in [node] + ([str(bun)] if bun is not None else []) + [git]]
    return {"python": python, "git": git,
            "gitConfig": {"core.autocrlf": autocrlf} if code == 0 and autocrlf in ("true", "false", "input") else {},
            "pythonScripts": True, "node": node, "pathEntries": list(dict.fromkeys(folders)), "cacheRoot": str(cache_root)}


def quizs_worktree_args(hub_root: Path, workspace: Path, turn_dir: Path, env: Dict[str, str], purpose: str = "gate",
                        command: Optional[Sequence[str]] = None) -> Tuple[List[str], Optional[str], Optional[str]]:
    """第 198 轮：工作区模式的参数（Quizs M11），交回（参数, 起不了的原因, 缓存根的问题）：写命令档案与两份上限进回合目录、备好缓存根。
    第 209 轮下沉时拆开：kit_hub 的门禁回合在后面接上 ts 依赖的预装。第 212 轮：purpose 选缓存根与上限（见 QUIZS_PURPOSES），
    command 见 quizs_native_dir。"""
    native = quizs_native_dir(command)
    if native is None:
        return [], quizs_worktree_unready(purpose, command), None
    cache, problem = quizs_cache_root(hub_root, purpose)
    _label, limits, output, job = QUIZS_PURPOSES[purpose]
    write_json(turn_dir / QUIZS_PROFILE_FILE, quizs_command_profile(workspace, cache, env))
    write_json(turn_dir / QUIZS_OUTPUT_FILE, output)
    write_json(turn_dir / QUIZS_JOB_FILE, job)
    return (["--worktree", "--worktree-runner", str(native / QUIZS_NATIVE_FILES[0]), "--worktree-fs", str(native / QUIZS_NATIVE_FILES[1]),
             "--command-profile", str(turn_dir / QUIZS_PROFILE_FILE), "--output-limits", str(turn_dir / QUIZS_OUTPUT_FILE),
             "--job-limits", str(turn_dir / QUIZS_JOB_FILE)] + [part for pair in limits for part in pair]), None, problem


def resolve_quizs_command() -> List[str]:
    """quizs 的命令（第 137 轮）：QUIZS_CMD 是 JSON 的字符串列表（测试与开发时指向源码入口），缺省是 PATH 里的 quizs。不合格式报 DispatchError。"""
    raw = os.environ.get("QUIZS_CMD")
    if not raw:
        return [shutil.which("quizs") or "quizs"]
    value = json.loads(raw)
    if not isinstance(value, list) or not value or not all(isinstance(item, str) and item for item in value):
        raise DispatchError("QUIZS_CMD 要是非空的字符串列表（JSON）")
    return value


def fenced_json(text: str) -> Optional[Dict[str, Any]]:
    """quizs 回合的交付（第 137 轮）：最后的回答里恰好一个 json 代码块，内容是 JSON 对象；别的一律 None。"""
    newline = chr(10)
    blocks: List[str] = []
    current: Optional[List[str]] = None
    for line in text.replace(chr(13) + newline, newline).split(newline):
        if current is None:
            if line.strip() == QUIZS_FENCE_OPEN:
                current = []
        elif line.strip() == QUIZS_FENCE_CLOSE:
            blocks.append(newline.join(current))
            current = None
        else:
            current.append(line)
    if len(blocks) != 1 or current is not None:
        return None
    try:
        value = json.loads(blocks[0])
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def quizs_error_reason(result: Dict[str, Any]) -> str:
    """第 152 轮：Quizs 在 result 的 error_details 里写的具体原因，都是 Quizs 自己的固定字面量：provider_code 的 OUTPUT_TOKEN_LIMIT
    与 overloaded_error（第 181 轮）、format_reason（回应完整之后哪一项检查没过，可带出问题的工具名）、decoder_reason（流解码出的
    毛病）。没有就是空串。"""
    details = result.get("error_details")
    if not isinstance(details, dict):
        return ""
    if details.get("provider_code") in (QUIZS_OUTPUT_CUT, QUIZS_OVERLOADED):
        return details["provider_code"]
    reason = details.get("format_reason") or details.get("decoder_reason")
    if not isinstance(reason, str):
        return ""
    tool = details.get("tool_name")
    return reason + ("，工具 %s" % tool if isinstance(tool, str) else "")


def ts_launch_command(pyargs: Dict[str, Any], ts_root: Optional[Path] = None,
                      env: Optional[Dict[str, str]] = None) -> List[str]:
    """转交之前的检查与 TS 子进程的命令行。TS 入口在不在；装好戳记在不在、依赖清单的合并哈希对不对；按 PATH 找到的
    Bun 是不是装依赖时那一个（PATH 顺序一变不会悄悄换了运行时）。任何一项不满足都报错，不退回 Python。

    参数经 argv 交（--pyargs-b64 <base64>），不走 stdin。Bun 固定带 --no-env-file 与 --config=<ts/bunfig.toml>：
    当前目录是用户的（相对路径的参数照它解析），Bun 默认会从那里读 .env 与 bunfig.toml（preload 会先执行任意脚本）。"""
    root = KERNEL_TS_ROOT if ts_root is None else ts_root
    entry = root / TS_ENTRY
    # 为什么非走 TS 不可：只读命令是选择文件选的；ui 这类命令只有 TS 实现，与选择文件无关（第 73 轮）
    command = tuple(pyargs.get("command") or ())
    why = "%s 只有 TS 实现" % " ".join(command) if command in TS_ONLY_COMMANDS else "选择文件指向 ts"
    if not entry.is_file():
        raise DispatchError("%s，但找不到 TS 入口：%s" % (why, entry), EXIT_USAGE)
    try:
        stamp = json.loads((root / TS_STAMP).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        stamp = None
    if not isinstance(stamp, dict):
        raise DispatchError("TS 实现没装好：%s" % TS_INSTALL_HINT, EXIT_USAGE)
    if stamp.get("deps_sha256") != ts_deps_digest(root):
        raise DispatchError("TS 依赖与 bun.lock 不一致：%s" % TS_INSTALL_HINT, EXIT_USAGE)
    bun = find_bun(env)
    if bun is None:
        raise DispatchError("找不到 Bun：PATH 上既没有 bun.exe，也没有 npm 的 bun.cmd 垫片；%s，不退回 Python" % why,
                            EXIT_USAGE)
    installed = stamp.get("bun_path")
    if not isinstance(installed, str) or norm_case(str(bun.resolve())) != norm_case(str(Path(installed).resolve())):
        raise DispatchError("当前找到的 bun.exe 与安装依赖时用的不是同一个：%s（装依赖时是 %s）；%s"
                            % (bun, installed, TS_INSTALL_HINT), EXIT_USAGE)
    encoded = base64.b64encode(json.dumps(pyargs).encode("ascii")).decode("ascii")
    return [str(bun), "--no-env-file", "--config=%s" % (root / TS_BUNFIG), str(entry), "--pyargs-b64", encoded]


def readonly_handoff(args: argparse.Namespace) -> Optional[Dict[str, Any]]:
    """readonly 选 ts 时，这条命令要不要交给 TS：要就返回交给 TS 的参数（pyargs-v1），不要就返回 None，由 Python
    照旧回答。(a) 名单 TS_READONLY_COMMANDS（status 带 --assess 不转交），名单外的命令不多跑一次 git；(b) Python
    自己的 Repo.discover，出错由 Python 照原文回答（worktree、不在 Git 仓库里之类的报错都不碰 TS）。logs 的参数照
    kit_logs.main 的写法解析：-h 与用法错误由 argparse 当场回答，与走 Python 相同。"""
    if args.func is cmd_status:
        if args.assess:
            return None
        command: Tuple[str, ...] = ("status",)
        parsed = args
    elif args.func is cmd_logs:
        try:
            import kit_logs
        except ModuleNotFoundError:
            return None
        parsed = kit_logs.build_parser().parse_args(list(args.args))
        if args.repo is not None and not parsed.repo:
            parsed.repo = args.repo
        if not getattr(parsed, "func", None):
            return None
        command = ("logs", parsed.command)
    else:
        return None
    keys = TS_READONLY_COMMANDS.get(command)
    if keys is None:
        return None
    try:
        Repo.discover(parsed.repo)
    except DispatchError:
        return None
    pyargs: Dict[str, Any] = {"command": list(command)}
    pyargs.update((key, getattr(parsed, key)) for key in keys)
    return pyargs


def config_handoff(args: argparse.Namespace) -> Optional[Dict[str, Any]]:
    """config 选 ts 时，config 或 plugins 的这条命令要不要交给 TS：要就返回交给 TS 的参数（pyargs-v1），不要就返回
    None，由 Python 照旧回答。参数照 kit_config.main、kit_plugins.main 的写法解析：-h、用法错误、没给子命令时打帮助、
    kit_config 的两条组合检查都由 Python 当场回答。不先找仓库（与 readonly_handoff 不同）：TS 在 Python 调
    kit_config._repo 的那一步找仓库，契约逐个叶子比过 Repo.discover 的三种报错；也少起一次 git（桌面端每页要读好几条
    config）。context 交 kit 根与等配置锁的秒数（TS 不读环境变量、不设默认值）。"""
    if args.func is not cmd_config and args.func is not cmd_plugins:
        return None  # 先看命令再 import：别的命令不白白加载 kit_config、kit_plugins（以脚本方式运行时每条约多 31 ms）
    try:
        import kit_config
        import kit_plugins
    except ModuleNotFoundError:
        return None
    parser = kit_config.build_parser() if args.func is cmd_config else kit_plugins.build_parser()
    parsed = parser.parse_args(list(args.args))
    if args.repo is not None and not parsed.repo:
        parsed.repo = args.repo
    if not getattr(parsed, "func", None):
        return None
    if args.func is cmd_config:
        kit_config.check_parsed(parser, parsed)
        path = next((("config", family, getattr(parsed, dest)) for family, dest in CONFIG_ACTION_DESTS
                     if hasattr(parsed, dest)), ("config", parsed.command))
        if path == ("config", "secret") and parsed.action == "set":
            return None
    else:
        path = ("plugins", parsed.command)
    keys = TS_CONFIG_COMMANDS.get(path)
    if keys is None:
        return None
    pyargs: Dict[str, Any] = {"command": list(path)}
    pyargs.update((key, getattr(parsed, "command" if key == "command_option" else key)) for key in keys)
    pyargs["context"] = {"kit_root": str(KIT_ROOT), "lock_wait_seconds": kit_config.LOCK_WAIT_SECONDS}
    if path in TS_CONFIG_PYTHON:
        pyargs["context"]["executable"] = sys.executable
    return pyargs


#: 转交时 context 另带 executable（sys.executable）的 config 命令（r3 第 234 轮）：config hub budget 追加时要跑调度器的 derive-json、validate
#: （kit_hub.run_pd），TS 的 hub 没有 sys.executable，照 hub 的转交（kit_hub.hub_handoff 的 executable）由启动器给
TS_CONFIG_PYTHON = (("config", "hub", "budget"),)
#: 第 239 轮：config hub recheck 重新核验时跑调度器的 check --fresh（同 exec-recheck）
TS_CONFIG_PYTHON = TS_CONFIG_PYTHON + (("config", "hub", "recheck"),)


def dispatcher_handoff(args: argparse.Namespace, impl: Dict[str, str]) -> Optional[Dict[str, Any]]:
    """dispatcher 选 ts 时，这条调度器命令要不要交给 TS：要就返回交给 TS 的参数（pyargs-v1），不要就返回 None。
    名单 TS_DISPATCHER_COMMANDS；status 只有带 --assess 的归这里。不先找仓库：TS 在 Python 找仓库的那一步找，报错
    逐字相同（各命令的契约都比过）。context 交 kit 根、选择文件，以及本机的 platform.platform()、
    platform.python_version()、platform.machine()（迁移计划 D1：TS 拿不到 Python 的这些值）。"""
    command = getattr(args, "command", None)
    path: Tuple[str, ...] = (command,) if command else ()
    if command == "decisions" and getattr(args, "decisions_cmd", None):
        path = (command, args.decisions_cmd)
    if path == ("status",) and not args.assess:
        return None
    keys = TS_DISPATCHER_COMMANDS.get(path)
    if keys is None:
        return None
    pyargs: Dict[str, Any] = {"command": list(path)}
    pyargs.update((key, getattr(args, key)) for key in keys)
    pyargs["context"] = {"kit_root": str(KIT_ROOT), "kernel_impl": dict(impl), "platform": platform.platform(),
                         "python": platform.python_version(), "machine": platform.machine()}
    return pyargs


def config_argv_path(words: Sequence[str]) -> Tuple[str, ...]:
    """argv_impl 用：hub 写法的 config、plugins 命令在 TS_CONFIG_COMMANDS 里的路径（不解析选项）。"""
    if len(words) < 2:
        return ()
    if words[0] == "plugins":
        return ("plugins", words[1])
    if words[1] in {family for family, _dest in CONFIG_ACTION_DESTS} and len(words) >= 3:
        return ("config", words[1], words[2])
    return ("config", words[1])


def argv_impl(argv: Sequence[str], impl: Optional[Dict[str, str]] = None) -> str:
    """这条调度器命令由哪一套实现回答，hub 账本的 dispatcher.called 记它。与 readonly_handoff、config_handoff 同一份
    名单：选择文件的 readonly 是 ts、命令在 TS_READONLY_COMMANDS 里（status 不带 --assess）才是 ts；config 是 ts、
    命令在 TS_CONFIG_COMMANDS 里（secret set 除外）才是 ts；dispatcher 是 ts、命令在 TS_DISPATCHER_COMMANDS 里（status 只算
    带 --assess 的）才是 ts。只认 hub 的写法（可选的全局
    --repo，之后是完整拼写的子命令），带 -h 的按 python 算；hub 总在主工作区运行，碰不到 discover 出错转回 Python。
    只有 TS 实现的命令（TS_ONLY_COMMANDS，第 73 轮）与选择文件无关，总是 ts。"""
    words = list(argv)
    while words and (words[0] == "--repo" or words[0].startswith("--repo=")):
        words = words[2:] if words[0] == "--repo" else words[1:]
    if "-h" in words or "--help" in words:
        return "python"
    if tuple(words[:1]) in TS_ONLY_COMMANDS:
        return "ts"
    chosen = read_kernel_impl() if impl is None else impl
    if words[:1] in (["config"], ["plugins"]):
        listed = config_argv_path(words) in TS_CONFIG_COMMANDS and words[1:3] != ["secret", "set"]
        return "ts" if chosen["config"] == "ts" and listed else "python"
    assess = words[:1] == ["status"] and "--assess" in words
    if assess or (words[:1] != ["status"] and tuple(words[:1]) in TS_DISPATCHER_COMMANDS):
        return "ts" if chosen["dispatcher"] == "ts" else "python"
    if chosen["readonly"] != "ts":
        return "python"
    if words[:1] == ["status"]:
        return "python" if "--assess" in words else "ts"
    return "ts" if len(words) >= 2 and words[0] == "logs" and ("logs", words[1]) in TS_READONLY_COMMANDS else "python"


def handoff_env(source: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    """TS 子进程的环境：与这条命令走 Python 时看到的 os.environ 相同，只是 TS_RUNTIME_ENV_DROP 换了名（迁移计划 D3，
    见 TS_PARENT_ENV_PREFIX）。"""
    drop = {name.upper() for name in TS_RUNTIME_ENV_DROP}
    env: Dict[str, str] = {}
    renamed: List[str] = []
    for name, value in (os.environ if source is None else source).items():
        if name.upper() in drop:
            renamed.append(name)
            name = TS_PARENT_ENV_PREFIX + name
        env[name] = value
    if renamed:
        env[TS_PARENT_NAMES_ENV] = ",".join(renamed)
    if IS_WINDOWS:
        env[EXE_SEARCH_GUARD] = "1"  # 第 77 轮：TS 那边按名字起 git，不能查当前目录
    return env


def _forward_interrupts(proc: "subprocess.Popen[bytes]", job: _WinJob, seen: List[int]) -> Dict[int, Any]:
    """转交期间接住 Ctrl+C 与 CTRL_BREAK（迁移计划 D2），返回原来的处理函数；收到的信号依次记进 seen。

    第一个转成 CTRL_BREAK 发给 TS 的进程组（CTRL_C 发不到指定的进程组），之后一直等 TS 自己收尾：run、check 这些
    要先等 pi 的宽限（kill_grace_seconds）再收集证据，不设固定的短宽限。再按一次 Ctrl+C 才结束 Job。
    发不出去（本进程没有控制台，错误码 6）时照转发之前的做法：Ctrl+C 结束 Job、写“已取消。”；CTRL_BREAK 以
    0xC000013A 结束 Job，启动器交回同一个退出码（以前是启动器自己按缺省处理结束）。
    """
    def handler(signum: int, _frame: Any) -> None:
        if seen and signum == signal.SIGINT:
            raise KeyboardInterrupt
        if seen:
            return
        seen.append(signum)
        if _send_ctrl_break(proc)[0] != "sent":
            if signum == signal.SIGINT:
                raise KeyboardInterrupt
            job.terminate(STATUS_CONTROL_C_EXIT)

    previous: Dict[int, Any] = {}
    for sig in (signal.SIGINT, signal.SIGBREAK):  # type: ignore[attr-defined]
        try:
            previous[sig] = signal.signal(sig, handler)
        except (ValueError, OSError):  # 不在主线程
            pass
    return previous


def run_handoff(cmd: Sequence[str], env: Optional[Dict[str, str]] = None, breakaway: bool = False) -> int:
    """起 TS 子进程并等它结束。stdin、stdout、stderr 直接继承句柄（不经管道：字节原样，isatty 与 Python 一致）；
    环境是 handoff_env()（缺省）；当前目录不变；退出码原样交回。启动器自己一个字节也不写，只有一处例外：按了 Ctrl+C
    而 TS 按缺省处理结束，照 Python 收到 Ctrl+C 抛 KeyboardInterrupt，由 main 写“已取消。”、退出 130。

    Windows：挂起创建、加入带 KILL_ON_JOB_CLOSE 的 Job 之后才恢复（与 run_supervised 同一套）。启动器被杀
    （run_pd 超时）时 Job 句柄随之关闭，子进程跟着结束，不成孤儿。子进程另起进程组，收不到 Ctrl+C：启动器把 Ctrl+C
    与 CTRL_BREAK 转发给它（_forward_interrupts，迁移计划 D2）。POSIX：子进程与启动器同在终端的前台进程组，Ctrl+C
    两边都收到，启动器照旧终止它（未实机验证）；父进程死、子进程跟着死只在 Linux 上用 PR_SET_PDEATHSIG 尽力而为
    （macOS 没有对应机制）。breakaway 照 _WinJob，只有 kit_hub 的转交传真。
    """
    kwargs: Dict[str, Any] = {"env": handoff_env() if env is None else env}
    job: Optional[_WinJob] = None
    if IS_WINDOWS:
        try:
            job = _WinJob(breakaway)
        except Exception as exc:  # noqa: BLE001
            raise DispatchError("无法创建 Windows Job Object，拒绝在没有进程树监督的情况下转交给 TS：%s" % exc, EXIT_FAIL)
        # 启动器没有控制台时 TS 子进程加 CREATE_NO_WINDOW，不弹窗口（第 128 轮补，themistally-15 复核时查出；同 run_supervised）
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200) | 0x00000004 | (
            0 if _has_console() else CREATE_NO_WINDOW)
    elif sys.platform.startswith("linux"):
        kwargs["preexec_fn"] = _linux_parent_death_signal
    proc: Optional["subprocess.Popen[bytes]"] = None
    seen: List[int] = []
    previous: Dict[int, Any] = {}
    try:
        try:
            proc = subprocess.Popen(list(cmd), **kwargs)
        except OSError as exc:
            raise DispatchError("TS 子进程没能启动：%s: %s" % (type(exc).__name__, exc), EXIT_FAIL)
        if job is not None:
            if not job.attach_and_resume(proc):
                raise DispatchError("TS 子进程未能加入 Job Object，已在启动前终止", EXIT_FAIL)
            previous = _forward_interrupts(proc, job, seen)
        while True:
            try:
                code = proc.wait(timeout=0.25)  # 不带超时的 wait 在 Windows 上要等子进程退出，信号处理函数一直排不上
                break
            except subprocess.TimeoutExpired:
                continue
    except BaseException:
        if proc is not None and proc.poll() is None:
            if job is not None:
                job.terminate()
            else:
                proc.kill()
            try:
                proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                pass
        raise
    finally:
        _restore_handlers(previous)
        if job is not None:
            job.close()
    if seen[:1] == [signal.SIGINT] and code == STATUS_CONTROL_C_EXIT:
        raise KeyboardInterrupt  # TS 没处理、按缺省结束：照 Python 收到 Ctrl+C
    if code < 0:  # POSIX：被信号结束，照 shell 的写法交回 128 + 信号
        return 128 - code
    if IS_WINDOWS and code > 0x7FFFFFFF:  # NTSTATUS 之类的大值：按有符号 32 位交给 sys.exit，进程退出码原样
        return code - 0x100000000
    return code


#: 不弹系统错误框的错误模式：SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX（第 123 轮）。
QUIET_ERROR_MODE = 0x8003


def quiet_error_mode() -> None:
    """Windows 上给本进程加上 QUIET_ERROR_MODE（与原有的模式按位或），之后起的子进程都继承（第 123 轮）。

    控制台进程还在初始化时就收到 CTRL_BREAK（run_supervised 超时或中断时发给整个进程组），DLL 初始化失败
    （0xC0000142）。进程的错误模式没有这几位时，系统弹出“Application Error”硬错误框，进程一直卡到有人点确定；
    hub 无人值守时要等 Job 被结束才消失。有了就当场以 0xC0000142 退出。全仓库没有用 CREATE_DEFAULT_ERROR_MODE
    起子进程的地方，所以设在入口就一路传下去。
    """
    if not IS_WINDOWS:
        return
    import ctypes

    kernel32 = ctypes.windll.kernel32
    kernel32.SetErrorMode(kernel32.GetErrorMode() | QUIET_ERROR_MODE)


def main(argv: Optional[Sequence[str]] = None) -> int:
    quiet_error_mode()
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
        except (AttributeError, ValueError):
            pass
    raw = list(sys.argv[1:] if argv is None else argv)
    try:
        impl = read_kernel_impl()  # 格式错就拒绝运行，-h 也一样（迁移计划第 5 节）
    except DispatchError as exc:
        print("ERROR: %s" % redact_tokens(str(exc)), file=sys.stderr)
        return exc.code
    args = forwarded_command(raw)
    if args is None:
        parser = build_parser()
        args = parser.parse_args(raw)
        if not getattr(args, "func", None):
            parser.print_help()
            return EXIT_USAGE
    try:
        if impl["readonly"] == "ts":
            pyargs = readonly_handoff(args)
            if pyargs is not None:
                return run_handoff(ts_launch_command(pyargs))
        if impl["config"] == "ts":
            pyargs = config_handoff(args)
            if pyargs is not None:
                return run_handoff(ts_launch_command(pyargs))
        if impl["dispatcher"] == "ts":
            pyargs = dispatcher_handoff(args, impl)
            if pyargs is not None:
                return run_handoff(ts_launch_command(pyargs))
        return int(args.func(args))
    except DispatchError as exc:
        print("ERROR: %s" % redact_tokens(str(exc)), file=sys.stderr)  # 报错里不带令牌形状的取值（D9）
        return exc.code
    except KeyboardInterrupt:
        print("已取消。", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
