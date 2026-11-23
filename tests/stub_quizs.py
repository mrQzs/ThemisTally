"""Quizs CLI 的桩程序（第 212 轮，执行端迁 Quizs 阶段 D4）：不调用模型、不碰凭据，供 run 的 Quizs 分支的契约测试用（QUIZS_CMD 指向它）。

providers list
    第 214 轮：照 Quizs 的形状（quizs.providers.v1，键与真 Quizs 逐项相同）列出四条路由，build_id 是 STUB_BUILD；config doctor 与
    runtime probe 取它当 quizs 的版本。带任何旗标都照 Quizs 按用法错退出 2。

live status --live-dir DIR [--provider-state-dir DIR]
    照 DIR 里的 profile.json、plan.json、qualification.json 拼出 Quizs 的回答（quizs.live-status.v1，now_ms 固定为 STUB_NOW_MS）：
    缺文件是 missing；证书、plan 或档案在 now_ms 之前到期是 expired；证书的 implementation_digest 不是 STUB_BUILD 是 build_mismatch；
    别的都是 ready。给了名额库目录时 permits 取那里的 stub-permits.json（{capacity, occupied, orphaned}，没有就是容量 4、全空）。

worker turn …
    先照 Quizs 的严格解析核对参数：每个旗标至多一次，工作区模式要的旗标都在，--prompt 是 @文件且带合同（TASK:）与执行说明，
    plan_id 以 .<attempt_id> 结尾（attempt_id 取自 --session-id exec-<attempt_id>），执行报告的 schema、命令档案、两份上限、原生组件
    与 live 文件都在，截止在将来。不合就像 Quizs 自己起不来那样印一条致命的 result（USAGE，退出 2），原因写到标准错误。
    再照 STUB_SCENARIO 写事件流（event_id、at、turn_id 都是固定的，三份实现跑出来逐字节相同）：
      ok         改 src/a.ts、交执行报告（退出 0）
      noformat   最后回答在代码块外有字，Quizs 退回一次仍不对（退出 4，FINAL_OUTPUT_FORMAT）
      deadline   第二个请求在途时到了截止（退出 5，CANCELLED，cancel_source deadline）
      cutoff     第二次回应写到单次输出上限（退出 4，UPSTREAM，provider_code OUTPUT_TOKEN_LIMIT）
      queue      名额排队超时，没有回复（退出 5，QUEUE_TIMEOUT）
      startfail  Quizs 自己没起来（退出 2，USAGE）
      hang       头一步之后挂住，等 CTRL_BREAK（第 213 轮的信号场景）
      hardhang   头一步之后又发出一个请求，然后不理 CTRL_BREAK、一直挂着，等着被杀（没有 result）
      unrestored 交了执行报告，但收尾时工作区的隔离没恢复（退出 7，ISOLATION_UNRESTORED）
    收到 SIGBREAK（Windows 上 runSupervised 超时先发 CTRL_BREAK）时照 Quizs 印 CANCELLED、cancel_source signal 的 result，退出 5。
"""
import json
import os
import signal
import sys
import time
from pathlib import Path

STUB_NOW_MS = 1767225600000  # 2026-01-01T00:00:00Z
STUB_BUILD = "stub-build"
SCHEMA_VERSION = "quizs.prototype.v3"
TURN_ID = "11111111-1111-4111-8111-111111111111"
AT = "2026-11-23T08:00:00.000Z"
DIGEST = "a" * 64
ROUTES = {"stepfun": "stepfun-cn-step-plan", "deepseek": "deepseek-api", "minimax": "minimax-m-plan", "glm": "glm-coding-plan"}
TOOLS = ("bash", "read", "grep", "find", "ls", "edit", "write")
LEVELS = ("off", "low", "medium", "high", "xhigh", "max")
BOOLEAN_FLAGS = ("--worktree", "--test-mode", "--resume", "--help", "--confirm-terminal", "--all-files")
REQUIRED = ("--provider", "--model", "--thinking", "--tools", "--cwd", "--readonly-root", "--system-append", "--prompt", "--session-dir",
            "--session-id", "--deadline", "--provider-state-dir", "--live-plan", "--provider-profile", "--qualification", "--worktree-runner",
            "--worktree-fs", "--command-profile", "--output-limits", "--job-limits", "--max-format-recoveries", "--final-schema")
FENCE = "`" * 3


def write_line(value):
    """一行 JSON（键排好、UTF-8、只用 LF，同 Quizs 的事件流）。"""
    sys.stdout.buffer.write((json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()


def parse(tokens):
    """--旗标 值 与布尔旗标；重复的旗标记进 repeated（Quizs 的严格解析报 Repeated option）。"""
    flags, repeated, index = {}, [], 0
    while index < len(tokens):
        name = tokens[index]
        if not name.startswith("--"):
            raise SystemExit("stub_quizs: 多出来的参数 %s" % name)
        if name in flags:
            repeated.append(name)
        if name in BOOLEAN_FLAGS:
            flags[name] = True
            index += 1
        else:
            flags[name] = tokens[index + 1] if index + 1 < len(tokens) else ""
            index += 2
    return flags, repeated


def read_json(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


# --- providers list ----------------------------------------------------------------------------

#: 四条路由的模型（真 Quizs 的值取自各家的档案构造；这里只要键与类型对得上）
ROUTE_MODELS = {"stepfun": "step-5-preview", "deepseek": "deepseek-flash", "minimax": "MiniMax-M3.1-Flash", "glm": "glm-5.3"}


def providers_list(rest):
    if rest:
        sys.stderr.write("providers list takes no options\n")
        return 2
    write_line({"schema_version": "quizs.providers.v1", "build_id": STUB_BUILD, "providers": [
        {"provider": provider, "id": profile_id, "revision": "stub", "model": ROUTE_MODELS[provider],
         "endpoint": "https://%s.example.invalid/v1" % provider, "protocol": "openai-chat", "policy_status": "approved",
         "thinking": ["low", "medium", "high"], "context_limit_tokens": 262144, "output_limit_tokens": 65536,
         "billing": "plan", "pricing": "plan", "concurrency_limit": 4, "credential_import": "import-%s-env" % provider}
        for provider, profile_id in sorted(ROUTES.items())]})
    return 0


# --- live status -------------------------------------------------------------------------------

def live_status(flags):
    folder = Path(flags.get("--live-dir", ""))
    if not folder.is_dir():
        sys.stderr.write("stub_quizs: live dir %s 不在\n" % folder)
        return 2
    profile, plan, certificate = (read_json(folder / name) for name in ("profile.json", "plan.json", "qualification.json"))
    missing = [name for name, value in (("profile.json", profile), ("plan.json", plan), ("qualification.json", certificate))
               if not isinstance(value, dict)]
    status = {"schema_version": "quizs.live-status.v1", "live_dir": str(folder), "build_id": STUB_BUILD, "now_ms": STUB_NOW_MS}
    if missing:
        status.update(state="missing", problem=None, missing=missing, profile=None, plan=None, certificate=None)
    else:
        problem = None
        if certificate.get("implementation_digest") != STUB_BUILD:
            problem = "QUALIFICATION_BUILD"
        elif min(certificate.get("expires_at_ms", 0), plan.get("expires_at_ms", 0)) <= STUB_NOW_MS:
            problem = "QUALIFICATION_EXPIRED"
        state = {None: "ready", "QUALIFICATION_BUILD": "build_mismatch", "QUALIFICATION_EXPIRED": "expired"}[problem]
        status.update(
            state=state, problem=problem, missing=[],
            profile={key: profile.get(key) for key in ("id", "revision", "model", "thinking", "valid_until")},
            plan={key: plan.get(key) for key in ("plan_id", "purpose", "credential_ref", "expires_at_ms", "max_requests", "max_tool_calls",
                                                 "max_input_bytes", "max_output_tokens", "turn_timeout_ms", "queue_timeout_ms")},
            certificate={key: certificate.get(key) for key in ("issued_at_ms", "expires_at_ms", "implementation_digest", "capabilities")})
        status["plan"]["final_response_policy"] = plan.get("final_response_policy")
    if "--provider-state-dir" in flags:
        counts = read_json(Path(flags["--provider-state-dir"]) / "stub-permits.json") or {}
        capacity, occupied, orphaned = (counts.get(key, default) for key, default in (("capacity", 4), ("occupied", 0), ("orphaned", 0)))
        status["permits"] = None if missing else {
            "scope": DIGEST, "capacity": capacity, "registered": True,
            "counts": {"queued": 0, "held": occupied - orphaned, "dispatched": 0, "unknown_remote": orphaned},
            "occupied": occupied, "orphaned": orphaned}
    write_line(status)
    return 0


# --- worker turn -------------------------------------------------------------------------------

def problems_of(flags, repeated):
    """Quizs 起回合之前会拒绝的参数（照 cli/src/main.ts 的严格解析与工作区模式的核对）。"""
    found = ["旗标重复：%s" % name for name in repeated]
    found += ["缺 %s" % name for name in REQUIRED if not flags.get(name)]
    if found:
        return found
    if flags.get("--worktree") is not True:
        found.append("缺 --worktree")
    if flags["--thinking"] not in LEVELS:
        found.append("档位 %s 不认" % flags["--thinking"])
    if not set(flags["--tools"].split(",")) <= set(TOOLS):
        found.append("工具 %s 不在工作区模式里" % flags["--tools"])
    prompt = flags["--prompt"]
    text = Path(prompt[1:]).read_text(encoding="utf-8") if prompt.startswith("@") and Path(prompt[1:]).is_file() else ""
    if "TASK:" not in text or "执行说明" not in text:
        found.append("--prompt 不是带合同与执行说明的 @文件")
    session = flags["--session-id"]
    plan = read_json(flags["--live-plan"])
    if not session.startswith("exec-") or not isinstance(plan, dict) or not str(plan.get("plan_id")).endswith("." + session[len("exec-"):]):
        found.append("plan_id 没有接上 attempt_id")
    profile = read_json(flags["--provider-profile"])
    if not isinstance(profile, dict) or profile.get("id") != ROUTES.get(flags["--provider"]):
        found.append("提供方档案不是 --provider %s 的" % flags["--provider"])
    schema = read_json(flags["--final-schema"])
    properties = schema.get("properties") if isinstance(schema, dict) else None
    if not isinstance(properties, dict) or any("const" not in (properties.get(key) or {}) for key in ("task_id", "plan_version", "attempt_id")):
        found.append("执行报告的 schema 读不出或没有钉住 task_id、plan_version、attempt_id")
    for name in ("--command-profile", "--output-limits", "--job-limits", "--worktree-runner", "--worktree-fs", "--qualification",
                 "--system-append"):
        if not Path(flags[name]).is_file():
            found.append("%s 不在：%s" % (name, flags[name]))
    for name in ("--cwd", "--readonly-root", "--session-dir"):
        if not Path(flags[name]).is_dir():
            found.append("%s 不是目录：%s" % (name, flags[name]))
    for name in ("--max-format-recoveries", "--max-command-denials"):
        value = flags.get(name, "0")
        if not value.isdigit() or int(value) > 16:
            found.append("%s 不是 0 到 16 的整数" % name)
    deadline = flags["--deadline"]
    if not deadline.isdigit() or int(deadline) <= int(time.time() * 1000):
        found.append("--deadline 不在将来")
    return found


class Stream:
    """一个回合的事件流：信封照 Quizs（schema_version、event_id、session_id、turn_id、seq、at），seq 从 1 数。"""

    def __init__(self, session, model, provider, thinking, tools):
        self.session, self.model, self.profile, self.seq = session, model, ROUTES.get(provider), 0
        self.thinking = {"requested": thinking, "mapped": thinking, "effective": None, "verification_status": "mapped_only",
                         "mapping_rule_ref": "stepfun-chat-v1-20261025", "degradation": None}
        self.tools = tools

    def event(self, kind, **payload):
        self.seq += 1
        write_line(dict(payload, schema_version=SCHEMA_VERSION, event_id="00000000-0000-4000-8000-%012x" % self.seq,
                        session_id=self.session, turn_id=TURN_ID, seq=self.seq, at=AT, type=kind))

    def init(self):
        self.event("init", test_only=False, provider=self.profile, model=self.model, thinking=self.thinking,
                   budgets={"max_requests": 600, "max_tool_calls": 512}, tools=[{"name": name, "schema_digest": DIGEST} for name in self.tools])

    def ids(self, n):
        return {"logical_request_id": "l%d" % n, "physical_attempt_id": "p%d" % n}

    def request(self, n):
        self.event("request", prepared={"body_digest": DIGEST}, **self.ids(n))

    def answered(self, n, finish="stop"):
        self.event("transport", transport="https_sse", http_status=200, protocol_completed=True, response_bytes=2048, **self.ids(n))
        self.event("provider_response", evidence={"finish_reason": finish}, **self.ids(n))
        self.event("usage", observation={"total_input": 1000, "output": 10}, **self.ids(n))

    def message(self, n, text, calls):
        self.event("message_start", role="assistant", **self.ids(n))
        if text:
            self.event("message_delta", text=text)
        self.event("message_end", model=self.model, complete=True, tool_calls=len(calls))
        for index, (name, effect) in enumerate(calls):
            call = "c%d-%d" % (n, index)
            self.event("tool_call", call_id=call, name=name, arguments_digest=DIGEST, authorized=True)
            if effect is not None:
                effect()
            self.event("tool_result", call_id=call, effect_status="completed", object_ref=DIGEST, preview="ok", truncated=False, total_bytes=2)

    def step(self, n, text, calls=()):
        self.request(n)
        self.answered(n, "tool_calls" if calls else "stop")
        self.message(n, text, calls)

    def result(self, code, stop, error_class, final_text="", **fields):
        usage = {"total_input": 120000, "cache_read": 80000, "cache_write": 1000, "output": 3000, "reasoning": None, "cost_microusd": None,
                 "cost_source": "unknown", "currency": "USD", "unknown_attempts": 0}
        self.event("result", **dict(dict(
            stop_reason=stop, exit_code=code, error_class=error_class, final_text=final_text, thinking=self.thinking, actual_model=self.model,
            usage=usage, physical_attempts=2, tool_calls=1, test_only=False, external_requests=2, external_cost_microusd=None,
            local_http_attempts=0, cache={"observed": True, "source": "provider_reported"}, elapsed_ms=60000, not_started_tool_calls=[],
            not_started_tool_calls_count=0), **fields))
        return code


def fatal(message):
    """Quizs 起不来时 main 写的那一条 result（没有回合：session_id、turn_id 是 null）。"""
    sys.stderr.write("Quizs prototype: USAGE: %s\n" % message)
    write_line({"schema_version": SCHEMA_VERSION, "event_id": "00000000-0000-4000-8000-ffffffffffff", "session_id": None, "turn_id": None,
                "seq": 1, "type": "result", "at": AT, "stop_reason": "USAGE_ERROR", "exit_code": 2, "error_class": "USAGE", "final_text": ""})
    return 2


def report_text(schema):
    """照 schema 钉住的值写一份执行报告（一个 json 代码块）。"""
    consts = {key: schema["properties"][key]["const"] for key in ("task_id", "plan_version", "attempt_id")}
    report = dict(consts, executor_status="completed", summary="改了 src/a.ts，V01 通过。", changed_files=["src/a.ts"],
                  self_checks=[{"id": "V01", "command": "python -m pytest tests -q", "reported_exit_code": 0, "summary": "1 passed"}],
                  dod=[{"id": "D01", "status": "done", "note": "行为正确"}], contract_conflicts=[], interpretations=[],
                  unresolved_questions=[], limitations=[])
    return FENCE + "json\n" + json.dumps(report, ensure_ascii=False, indent=2) + "\n" + FENCE


def worker_turn(flags, repeated):
    found = problems_of(flags, repeated)
    if found:
        return fatal("；".join(found))
    scenario = os.environ.get("STUB_SCENARIO", "ok")
    if scenario == "startfail":
        return fatal("Unsupported route")
    stream = Stream(flags["--session-id"], flags["--model"], flags["--provider"], flags["--thinking"], flags["--tools"].split(","))
    cancel = lambda _signum, _frame: sys.exit(stream.result(5, "CANCELLED", "CANCELLED", cancel_source="signal",  # noqa: E731
                                                            error_details={"cancel_source": "signal"}))
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, cancel)
    source = Path(flags["--cwd"]) / "src" / "a.ts"
    edit = (lambda: source.write_text("export const a = 2;\n", encoding="utf-8", newline="\n"))
    stream.init()
    if scenario == "queue":
        stream.request(1)
        stream.event("queued", scope=DIGEST, position=1, occupied=4, capacity=4, **stream.ids(1))
        return stream.result(5, "CANCELLED", "QUEUE_TIMEOUT", actual_model=None, physical_attempts=0, cancel_source="budget_controller",
                             cancel_reason="QUEUE_TIMEOUT", error_details={"cancel_source": "budget_controller", "cancel_reason": "QUEUE_TIMEOUT"})
    if scenario == "cutoff":
        stream.step(1, "先读合同。", [("read", None)])
        stream.request(2)
        stream.answered(2, "length")
        return stream.result(4, "UPSTREAM_ERROR", "UPSTREAM", retry_at=None, error_details={"retry_at": None, "provider_code": "OUTPUT_TOKEN_LIMIT"})
    stream.step(1, "先读合同，再改 src/a.ts。", [("read", None), ("edit", edit)])
    if scenario == "hardhang":
        stream.request(2)
        if hasattr(signal, "SIGBREAK"):
            signal.signal(signal.SIGBREAK, signal.SIG_IGN)
        for _ in range(3000):
            time.sleep(0.2)
        return 0
    if scenario == "hang":
        for _ in range(3000):
            time.sleep(0.2)
        return stream.result(5, "CANCELLED", "CANCELLED", cancel_source="deadline", error_details={"cancel_source": "deadline"})
    if scenario == "deadline":
        stream.request(2)
        stream.event("heartbeat", phase="provider", elapsed_ms=1000, remaining_ms=0)
        stream.event("transport", transport="https_sse", http_status=None, protocol_completed=False, response_bytes=0, **stream.ids(2))
        return stream.result(5, "CANCELLED", "CANCELLED", cancel_source="deadline", error_details={"cancel_source": "deadline"})
    report = report_text(read_json(flags["--final-schema"]))
    if scenario == "noformat":
        rescued = "做完了，报告在下面。\n" + report
        stream.step(2, rescued)
        stream.event("final_format_rejected", errors=["代码块外有文字"], **stream.ids(2))
        stream.step(3, rescued)
        return stream.result(4, "UPSTREAM_ERROR", "FINAL_OUTPUT_FORMAT", physical_attempts=3)
    if scenario == "unrestored":
        stream.step(2, report)
        details = {"isolation_state": "isolation_unrestored", "worktree_handoff_allowed": False}
        return stream.result(7, "INTERNAL_ERROR", "ISOLATION_UNRESTORED", error_details=details, **details)
    stream.step(2, report)
    return stream.result(0, "COMPLETED", None, final_text=report)


def main(argv):
    if argv[:2] == ["providers", "list"]:
        return providers_list(argv[2:])
    if argv[:2] == ["live", "status"]:
        flags, _repeated = parse(argv[2:])
        return live_status(flags)
    if argv[:2] == ["worker", "turn"]:
        return worker_turn(*parse(argv[2:]))
    sys.stderr.write("stub_quizs: 只认 providers list、live status 与 worker turn：%s\n" % " ".join(argv[:2]))
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
