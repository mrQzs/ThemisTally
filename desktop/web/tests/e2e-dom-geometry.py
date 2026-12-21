#!/usr/bin/env python3
"""
Milestone 4 Real-Browser Headless Chromium DOM Geometry & E2E Acceptance Test.

Starts `vite preview` serving `desktop/web/dist` and exercises the production bundle
using headless Chromium via Playwright with an in-memory stateful `/api/v1/*` mock.
"""
import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = WEB_DIR.parent.parent
MOCK_DIR = WEB_DIR / "src" / "mock"


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def load_backend_registry() -> dict:
    cmd = [
        "bun",
        "-e",
        (
            "import { ACCOUNT_PROVIDERS, PROVIDER_PRESETS } from './ts/packages/quizs-auth/src/account-registry.ts';"
            "console.log(JSON.stringify({ providers: ACCOUNT_PROVIDERS, presets: PROVIDER_PRESETS }));"
        ),
    ]
    out = subprocess.check_output(cmd, cwd=str(REPO_DIR), text=True, encoding="utf-8")
    return json.loads(out)


def load_json(name: str):
    return json.loads((MOCK_DIR / name).read_text(encoding="utf-8"))


def envelope(command, data, ok=True, exit_code=0, messages=None):
    return {
        "ok": ok,
        "exit_code": exit_code,
        "data": data,
        "output": [],
        "messages": messages or [],
        "command": command,
        "elapsed_ms": 2,
    }


def make_api_handler(registry: dict):
    state = {
        "accounts": [],
        "profiles": [],
        "runtimes": [{"id": "quizs", "adapter": "quizs", "source": "path", "command": ["quizs"], "notes": []}],
        "roles": {
            "active_preset": None,
            "roles": [
                {"role": "planning_review", "explicit": False, "binding": {"mode": "interactive_host"}, "differs_from_preset": False},
                {"role": "contract", "explicit": False, "binding": {"mode": "manual"}, "differs_from_preset": False},
                {"role": "execution", "explicit": False, "binding": None, "differs_from_preset": False},
                {"role": "scheduler_agent", "explicit": False, "binding": {"mode": "disabled"}, "differs_from_preset": False},
            ],
        },
        "confirm_seq": 0,
        "confirmations": {},
    }
    status_data = load_json("status.json")
    presets_data = load_json("presets.json")
    plugins_data = load_json("plugins.json")
    history_data = load_json("history.json")
    usage_data = load_json("usage.json")
    secrets_data = load_json("secrets.json")

    hub_roles_data = {
        "posts": [
            {"post": p, "source": "default", "allowed_adapters": ["quizs"], "adapter": "quizs", "provider": "deepseek", "model": "deepseek-flash", "thinking": "high", "profile": None, "runtime": None, "fallback": None}
            for p in ["coordinator", "planner", "contract", "gate", "audit", "exec"]
        ]
    }
    hub_status_data = {"schema_version": "hub-status.v1", "tasks": [], "unread": {}}
    hub_metrics_data = {
        "schema_version": "hub-metrics.v1",
        "agents": [],
        "tasks": [],
        "totals": {"turns": 0, "seconds": 0, "cost_usd": 0, "cost_turns": 0, "prompt_tokens": 0, "output_tokens": 0, "exec_attempts": 0, "exec_seconds": 0},
    }
    hub_inbox_data = {"schema_version": "hub-inbox.v1", "to": "owner", "task": None, "unread_only": False, "last": 20, "total": 0, "unread": 0, "letters": []}

    def fulfill_json(route, status: int, body: dict):
        route.fulfill(status=status, content_type="application/json; charset=utf-8", body=json.dumps(body))

    def handle(route):
        req = route.request
        url = urllib.parse.urlparse(req.url)
        path = url.path
        method = req.method.upper()
        body = {}
        if method == "POST" and req.post_data:
            try:
                body = json.loads(req.post_data)
            except Exception:
                body = {}

        if path == "/api/v1/events":
            route.fulfill(status=200, content_type="text/event-stream", body=": ok\n\n")
            return
        if path == "/api/v1/meta":
            fulfill_json(route, 200, envelope(["--version"], {"version": "pi_dispatch 2.12.0", "repo_name": "demo-repo", "pid": 4321, "started_at": "2026-12-17T02:00:00Z"}))
            return
        if path == "/api/v1/context":
            fulfill_json(route, 200, envelope(["context"], {"mode": "repo", "repo_root": "D:/Code/TT/ThemisTally", "config_home": "C:/Users/demo/.themistally", "bound": True, "global_has_customizations": False}))
            return
        if path == "/api/v1/status":
            fulfill_json(route, 200, envelope(["status"], status_data))
            return
        if path == "/api/v1/roles":
            fulfill_json(route, 200, envelope(["config", "role", "show"], state["roles"]))
            return
        if path == "/api/v1/profiles" and method == "GET":
            fulfill_json(route, 200, envelope(["config", "profile", "show"], {"profiles": state["profiles"]}))
            return
        if path == "/api/v1/presets":
            fulfill_json(route, 200, envelope(["config", "preset", "list"], presets_data))
            return
        if path == "/api/v1/config":
            fulfill_json(route, 200, envelope(["config", "show"], {"decisions": {"mode": "shadow"}, "keys": []}))
            return
        if path == "/api/v1/runtimes":
            fulfill_json(route, 200, envelope(["config", "runtime", "list"], {"runtimes": state["runtimes"]}))
            return
        if path == "/api/v1/plugins":
            fulfill_json(route, 200, envelope(["plugins", "list"], plugins_data))
            return
        if path in ("/api/v1/history", "/api/v1/config/history"):
            fulfill_json(route, 200, envelope(["config", "history"], history_data))
            return
        if path == "/api/v1/usage":
            fulfill_json(route, 200, envelope(["logs", "usage"], usage_data))
            return
        if path == "/api/v1/secrets":
            fulfill_json(route, 200, envelope(["config", "secret", "list"], secrets_data))
            return
        if path == "/api/v1/hub/roles":
            fulfill_json(route, 200, envelope(["config", "hub", "show"], hub_roles_data))
            return
        if path == "/api/v1/hub/status":
            fulfill_json(route, 200, envelope(["hub", "status"], hub_status_data))
            return
        if path == "/api/v1/hub/metrics":
            fulfill_json(route, 200, envelope(["hub", "metrics"], hub_metrics_data))
            return
        if path == "/api/v1/hub/inbox":
            fulfill_json(route, 200, envelope(["hub", "inbox"], hub_inbox_data))
            return
        if path == "/api/v1/hub/self-iterate/status":
            fulfill_json(route, 200, envelope(["hub", "self-iterate"], {"active": None, "history": []}))
            return
        if path == "/api/v1/quizs/live":
            fulfill_json(route, 200, envelope(["quizs", "live"], {"live": []}))
            return
        if path == "/api/v1/quizs/providers":
            fulfill_json(route, 200, envelope(["quizs", "providers"], {"providers": []}))
            return
        if path == "/api/v1/accounts/providers":
            fulfill_json(route, 200, envelope(["auth", "providers"], {"providers": registry["providers"], "presets": registry["presets"], "stub_enabled": True}))
            return
        if path == "/api/v1/accounts" and method == "GET":
            fulfill_json(route, 200, envelope(["auth", "list"], {"config_home": "C:/Users/demo/.themistally", "accounts": state["accounts"]}))
            return
        if path == "/api/v1/accounts/login" and method == "POST":
            acct = {
                "account_id": body["account_id"],
                "provider": body["provider"],
                "auth_mode": "api_key" if body.get("mode") == "api_key" else "oauth_pkce",
                "status": "active",
                "label": body.get("label"),
                "base_url": body.get("base_url"),
                "api_format": body.get("api_format"),
                "default_model": body.get("default_model"),
                "models": body.get("models"),
                "notes": body.get("notes"),
                "has_secret": True,
                "has_refresh_token": False,
            }
            state["accounts"] = [a for a in state["accounts"] if a["account_id"] != acct["account_id"]] + [acct]
            fulfill_json(route, 200, envelope(["auth", "login"], {"account": acct}))
            return
        if path == "/api/v1/accounts/update" and method == "POST":
            acct_id = body.get("account_id")
            updated = None
            for a in state["accounts"]:
                if a["account_id"] == acct_id:
                    for k in ("label", "base_url", "api_format", "default_model", "models", "notes", "website_url"):
                        if k in body:
                            a[k] = body[k]
                    updated = a
            fulfill_json(route, 200, envelope(["auth", "update"], {"account": updated}))
            return
        if path == "/api/v1/accounts/test" and method == "POST":
            acct_id = body.get("account_id")
            acct_obj = next((a for a in state["accounts"] if a["account_id"] == acct_id), None)
            base_url = body.get("base_url") or (acct_obj.get("base_url") if acct_obj else None) or "https://dashscope.aliyuncs.com/compatible-mode/v1"
            if "relay.empty.e2e" in str(base_url):
                models_out = []
                note_out = "该中转站未开放 /v1/models"
            elif "relay.auto.e2e" in str(base_url):
                models_out = ["auto-relay-m1", "auto-relay-m2"]
                note_out = "连接正常，已获取 2 个可用模型"
            elif acct_id == "deepseek-api-default" or "deepseek.com" in str(base_url):
                models_out = ["deepseek-chat", "deepseek-reasoner"]
                note_out = "连接正常，已获取 2 个可用模型"
            else:
                models_out = [f"qwen3-model-{i:02d}" for i in range(1, 27)]
                note_out = "连接正常，已获取 26 个可用模型"
            fulfill_json(
                route,
                200,
                envelope(
                    ["auth", "test"],
                    {
                        "reachable": True,
                        "auth_ok": True,
                        "http_status": 200,
                        "latency_ms": 28,
                        "endpoint": base_url,
                        "models_endpoint": f"{str(base_url).rstrip('/')}/models",
                        "models": models_out,
                        "error": None,
                        "note": note_out,
                        "checked_at": "2026-12-21T06:00:00Z",
                    },
                ),
            )
            return
        if path == "/api/v1/accounts/logout" and method == "POST":
            acct_id = body.get("account_id")
            existed = any(a["account_id"] == acct_id for a in state["accounts"])
            state["accounts"] = [a for a in state["accounts"] if a["account_id"] != acct_id]
            fulfill_json(route, 200, envelope(["auth", "logout"], {"account_id": acct_id, "removed_record": existed, "removed_secret": existed}))
            return
        if path == "/api/v1/accounts/bind-profile" and method == "POST":
            prof_id = body.get("profile")
            acct_id = body.get("account") or None
            for p in state["profiles"]:
                if p["id"] == prof_id:
                    if acct_id:
                        p["account"] = acct_id
                    else:
                        p.pop("account", None)
            fulfill_json(route, 200, envelope(["config", "profile", "edit", prof_id], {"profile": prof_id, "account": acct_id}))
            return
        if path == "/api/v1/preview" and method == "POST":
            state["confirm_seq"] += 1
            conf = f"e2e-confirm-{state['confirm_seq']}"
            action = body.get("action")
            args = body.get("args", {})
            state["confirmations"][conf] = (action, args)
            fulfill_json(
                route,
                200,
                envelope(
                    ["config", "preview", "--dry-run", "--json"],
                    {
                        "confirmation": conf,
                        "preview": {
                            "binding_changes": [],
                            "resources": [".agent/config.toml"],
                            "notes": [],
                            "warnings": [],
                            "running_attempts": [],
                            "needs_yes": False,
                            "hub_changes": [],
                            "running_turns": [],
                        },
                    },
                ),
            )
            return
        if path.startswith("/api/v1/profiles/") and path.endswith("/add") and method == "POST":
            prof_id = urllib.parse.unquote(path[len("/api/v1/profiles/") : -len("/add")])
            model_str = body.get("model", "custom-api/qwen3-coder-plus")
            prov, _, mod = model_str.partition("/")
            new_prof = {
                "id": prof_id,
                "runtime": body.get("runtime", "pi"),
                "adapter": body.get("runtime", "pi"),
                "provider": prov,
                "model": mod or model_str,
                "options": {"thinking": body.get("thinking", "high")},
                "credential_env": [],
                **({"account": body["account"]} if body.get("account") else {}),
            }
            state["profiles"] = [p for p in state["profiles"] if p["id"] != prof_id] + [new_prof]
            fulfill_json(route, 200, envelope(["config", "profile", "add", prof_id], None))
            return
        if path.startswith("/api/v1/profiles/") and path.endswith("/edit") and method == "POST":
            prof_id = urllib.parse.unquote(path[len("/api/v1/profiles/") : -len("/edit")])
            acct_id = body.get("account")
            for p in state["profiles"]:
                if p["id"] == prof_id:
                    if acct_id:
                        p["account"] = acct_id
                    elif acct_id == "":
                        p.pop("account", None)
            fulfill_json(route, 200, envelope(["config", "profile", "edit", prof_id], None))
            return
        if path.startswith("/api/v1/roles/") and method == "POST":
            role_name = urllib.parse.unquote(path[len("/api/v1/roles/") :])
            target = body.get("target")
            prof = next((p for p in state["profiles"] if p["id"] == target), None)
            for row in state["roles"]["roles"]:
                if row["role"] == role_name and prof is not None:
                    row["explicit"] = True
                    row["binding"] = {"mode": "headless", "profile": prof["id"]}
                    row["profile"] = prof["id"]
                    row["runtime"] = prof["runtime"]
                    row["adapter"] = prof["adapter"]
                    row["provider"] = prof["provider"]
                    row["model"] = prof["model"]
                    row["thinking"] = prof.get("options", {}).get("thinking", "high")
                    row["connected"] = True
            fulfill_json(route, 200, envelope(["config", "role", "set", role_name, str(target)], None))
            return
        if path == "/api/v1/roles/apply-all" and method == "POST":
            prof_id = body.get("profile")
            prof = next((p for p in state["profiles"] if p["id"] == prof_id), None)
            if prof is not None:
                for row in state["roles"]["roles"]:
                    if row["role"] == "execution":
                        row["explicit"] = True
                        row["binding"] = {"mode": "headless", "profile": prof["id"]}
                        row["profile"] = prof["id"]
                        row["runtime"] = prof["runtime"]
                        row["adapter"] = prof["adapter"]
                        row["provider"] = prof["provider"]
                        row["model"] = prof["model"]
                        row["thinking"] = prof.get("options", {}).get("thinking", "high")
                        row["connected"] = True
                for post in hub_roles_data["posts"]:
                    post["source"] = "config"
                    post["profile"] = prof["id"]
                    post["runtime"] = prof["runtime"]
                    post["adapter"] = prof["adapter"]
                    post["provider"] = prof["provider"]
                    post["model"] = prof["model"]
            fulfill_json(route, 200, envelope(["config", "role", "apply-all", f"--profile={prof_id}"], None))
            return

        fulfill_json(route, 200, envelope(["mock"], {}))

    return handle


def wait_server(url: str, timeout: float = 15.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"Server at {url} did not become ready in {timeout}s")


def measure_titlebar(page):
    return page.evaluate(
        """() => {
            const tb = document.querySelector('.tt-titlebar');
            const tbRect = tb.getBoundingClientRect();
            const tbCenterY = tbRect.top + tbRect.height / 2;
            const targets = {
                logo: document.querySelector('.tt-titlebar .tt-logo'),
                product: document.querySelector('.tt-titlebar__product'),
                repoButton: document.querySelector('.tt-titlebar button[title="切换仓库"]'),
                pill: document.querySelector('.tt-titlebar .tt-pill'),
                themeButton: document.querySelector('.tt-titlebar button[aria-label^="主题："]'),
            };
            const out = { tbTop: tbRect.top, tbHeight: tbRect.height, tbCenterY, items: {} };
            for (const [k, el] of Object.entries(targets)) {
                if (!el) {
                    out.items[k] = { missing: true };
                    continue;
                }
                const r = el.getBoundingClientRect();
                const cy = r.top + r.height / 2;
                out.items[k] = {
                    top: Number(r.top.toFixed(3)),
                    height: Number(r.height.toFixed(3)),
                    centerY: Number(cy.toFixed(3)),
                    deltaPx: Number(Math.abs(cy - tbCenterY).toFixed(3)),
                };
            }
            return out;
        }"""
    )


def measure_viewport_overflow(page):
    return page.evaluate(
        """() => ({
            scrollHeight: document.documentElement.scrollHeight,
            innerHeight: window.innerHeight,
            heightDiff: document.documentElement.scrollHeight - window.innerHeight,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            widthDiff: document.documentElement.scrollWidth - window.innerWidth,
        })"""
    )


def run():
    if not (WEB_DIR / "dist" / "index.html").exists():
        raise RuntimeError("desktop/web/dist/index.html missing; run npm run build first")

    registry = load_backend_registry()
    port = free_port()
    base_url = f"http://127.0.0.1:{port}"
    vite_js = WEB_DIR / "node_modules" / "vite" / "bin" / "vite.js"
    proc = subprocess.Popen(
        ["node", str(vite_js), "preview", "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
        cwd=str(WEB_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        wait_server(base_url)
        routes = ["overview", "tasks", "roles", "hub", "runtimes", "secrets", "logs", "plugins", "history", "settings"]
        viewports = [(1280, 800), (960, 600)]
        report = {"titlebar": {}, "tooltip": {}, "routes": {}, "formAlignment": {}, "e2e": {}}

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1280, "height": 800})
            page = context.new_page()
            console_errors = []
            page.on("console", lambda msg: console_errors.append(f"{msg.type}: {msg.text}") if msg.type == "error" else None)
            page.on("pageerror", lambda err: console_errors.append(f"pageerror: {err}"))
            page.route("**/api/v1/**", make_api_handler(registry))

            for w, h in viewports:
                vp_key = f"{w}x{h}"
                page.set_viewport_size({"width": w, "height": h})
                page.goto(f"{base_url}/#/overview", wait_until="domcontentloaded")
                try:
                    page.wait_for_selector(".tt-titlebar .tt-pill", timeout=10000)
                except Exception:
                    print("DEBUG_HTML:", page.inner_html("body")[:1000], file=sys.stderr)
                    print("CONSOLE_ERRORS:", console_errors, file=sys.stderr)
                    raise
                page.wait_for_selector('[data-page="overview"]')
                page.wait_for_timeout(150)
                tb = measure_titlebar(page)
                report["titlebar"][vp_key] = tb
                for name, m in tb["items"].items():
                    assert not m.get("missing"), f"Missing titlebar item {name} at {vp_key}"
                    assert m["deltaPx"] <= 1.0, f"Titlebar {name} deltaPx={m['deltaPx']} > 1.0 at {vp_key}: {m}"

                # Regression check: TitleBar theme toggle tooltip flips below topbar, uses fixed positioning, and causes zero flow overflow
                theme_btn = page.locator('.tt-titlebar button[aria-label^="主题："]')
                theme_btn.hover()
                page.wait_for_timeout(550)
                tip = page.locator('[role="tooltip"]')
                tip.wait_for(state="visible", timeout=2000)
                tip_metrics = page.evaluate(
                    """() => {
                        const el = document.querySelector('[role="tooltip"]');
                        const r = el.getBoundingClientRect();
                        const cs = getComputedStyle(el);
                        return {
                            position: cs.position,
                            hasBelowClass: el.classList.contains('tt-tooltip--below'),
                            top: Number(r.top.toFixed(3)),
                            bottom: Number(r.bottom.toFixed(3)),
                            innerHeight: window.innerHeight,
                            heightDiff: document.documentElement.scrollHeight - window.innerHeight,
                            widthDiff: document.documentElement.scrollWidth - window.innerWidth,
                        };
                    }"""
                )
                report["tooltip"][vp_key] = tip_metrics
                assert tip_metrics["position"] == "fixed", f"Tooltip position must be fixed at {vp_key}: {tip_metrics}"
                assert tip_metrics["top"] >= 0, f"Tooltip clipped above viewport (top={tip_metrics['top']}) at {vp_key}"
                assert tip_metrics["bottom"] <= tip_metrics["innerHeight"], f"Tooltip clipped below viewport at {vp_key}: {tip_metrics}"
                assert tip_metrics["heightDiff"] == 0, f"Tooltip caused vertical overflow at {vp_key}: {tip_metrics}"
                assert tip_metrics["widthDiff"] == 0, f"Tooltip caused horizontal overflow at {vp_key}: {tip_metrics}"
                page.mouse.move(10, 200)
                page.wait_for_timeout(100)
                assert page.locator('[role="tooltip"]').count() == 0, f"Tooltip did not dismiss after mouse leave at {vp_key}"

                report["routes"][vp_key] = {}
                for r in routes:
                    page.goto(f"{base_url}/#/{r}", wait_until="domcontentloaded")
                    try:
                        page.wait_for_selector(".tt-titlebar .tt-pill", timeout=5000)
                    except Exception:
                        print(f"FAILED ROUTE #/{r} at {vp_key}; console_errors={console_errors}", file=sys.stderr)
                        raise
                    page.wait_for_timeout(200)
                    ov = measure_viewport_overflow(page)
                    report["routes"][vp_key][r] = ov
                    assert ov["heightDiff"] == 0, f"Route #/{r} vertical overflow at {vp_key}: {ov}"
                    assert ov["widthDiff"] == 0, f"Route #/{r} horizontal overflow at {vp_key}: {ov}"

            # Interactive E2E at 1280x800 on #/secrets
            page.set_viewport_size({"width": 1280, "height": 800})
            page.goto(f"{base_url}/#/secrets", wait_until="domcontentloaded")
            page.wait_for_selector('button:has-text("添加 / 登录账号")')
            page.click('button:has-text("添加 / 登录账号")')
            dlg = page.locator('[role="dialog"]')
            dlg.wait_for(state="visible")

            # Step 1: verify wizard starts on supplier selection step, search 通义千问 & select aliyun-bailian -> Step 2
            assert dlg.locator('[data-wizard-step="1"]').count() == 1, "Add credential dialog should start on Step 1 (supplier selection)"
            assert dlg.locator('details.tt-accounts__advanced').count() == 0, "Step 1 must not render Step 2 API Key / advanced fields"
            search = dlg.locator('input[aria-label="搜索供应商预设"]')
            search.fill("通义千问")
            qwen_card = dlg.locator('[data-preset-id="aliyun-bailian"]')
            assert qwen_card.count() == 1, "通义千问 / 阿里云百炼 preset not found"
            assert dlg.locator('[data-preset-id="aliyun-bailian-coding"]').count() == 1, "阿里云百炼 Coding Plan preset not found"
            qwen_card.click()

            assert dlg.locator('[data-wizard-step="2"]').count() == 1, "Selecting a supplier preset should advance to Step 2 (configure key)"
            # Verify back-and-forth wizard navigation
            dlg.locator('button:has-text("上一步")').click()
            assert dlg.locator('[data-wizard-step="1"]').count() == 1, "Clicking 上一步 should return to Step 1"
            dlg.locator('button:has-text("下一步：配置密钥")').click()
            assert dlg.locator('[data-wizard-step="2"]').count() == 1, "Clicking 下一步：配置密钥 should return to Step 2"

            # Check advanced <details> collapsed by default & modal geometry
            adv_open = dlg.locator("details.tt-accounts__advanced").evaluate("el => el.open")
            assert adv_open is False, "Advanced <details> should be collapsed by default after selecting preset"

            # Check modal no horizontal overflow & input-line alignment (<= 1.0px)
            modal_metrics = page.evaluate(
                """() => {
                    const dlg = document.querySelector('[role="dialog"]');
                    const body = dlg.querySelector('.tt-dialog__body') || dlg;
                    const input = dlg.querySelector('.tt-accounts__input-line input');
                    const toggle = dlg.querySelector('.tt-accounts__input-line .tt-accounts__secret-toggle');
                    const inRect = input.getBoundingClientRect();
                    const tgRect = toggle.getBoundingClientRect();
                    const dlgRect = dlg.getBoundingClientRect();
                    return {
                        dlgWidth: Math.round(dlgRect.width),
                        dlgHeight: Math.round(dlgRect.height),
                        bodyScrollWidth: body.scrollWidth,
                        bodyClientWidth: body.clientWidth,
                        inputCenterY: Number((inRect.top + inRect.height / 2).toFixed(3)),
                        toggleCenterY: Number((tgRect.top + tgRect.height / 2).toFixed(3)),
                        inputToggleDeltaPx: Number(Math.abs((inRect.top + inRect.height / 2) - (tgRect.top + tgRect.height / 2)).toFixed(3)),
                    };
                }"""
            )
            report["formAlignment"] = modal_metrics
            assert modal_metrics["bodyScrollWidth"] <= modal_metrics["bodyClientWidth"], f"Modal horizontal overflow: {modal_metrics}"
            assert modal_metrics["inputToggleDeltaPx"] <= 1.0, f"Input/toggle alignment > 1px: {modal_metrics}"

            # Fill API Key, test connection to fetch 26 models (verify 20+ chip layout & no overflow), and save
            dlg.get_by_label("API Key").fill("sk-qwen-e2e-test-key-9876543210")
            dlg.locator('button:has-text("测试连接")').click()
            dlg.locator('text=已自动读取 26 个模型').wait_for(state="visible")
            chip_metrics = page.evaluate(
                """() => {
                    const dlg = document.querySelector('[role="dialog"]');
                    const body = dlg.querySelector('.tt-dialog__body') || dlg;
                    return { bodyScrollWidth: body.scrollWidth, bodyClientWidth: body.clientWidth };
                }"""
            )
            assert chip_metrics["bodyScrollWidth"] <= chip_metrics["bodyClientWidth"], f"26-model chips overflow modal: {chip_metrics}"
            dlg.locator('button:has-text("保存 API Key")').click()
            dlg.wait_for(state="detached")

            acct_row = page.locator('[data-account-id="aliyun-bailian-default"]')
            acct_row.wait_for(state="visible")
            assert "可选模型：qwen3-model-01" in acct_row.inner_text(), f"Expected saved models preview on aliyun card: {acct_row.inner_text()}"
            body_text = page.locator("body").inner_text()
            assert "待启用" not in body_text, "Deprecated '待启用' text must not appear"
            assert "一键启用" not in body_text, "Deprecated '一键启用' button must not appear"
            assert "已有模型与凭据状态" not in body_text, "Deprecated legacy profiles header must not appear"

            # Add official preset (deepseek-api) with API Key only -> card must display preset models hint (not empty hint)
            page.click('button:has-text("添加 / 登录账号")')
            ds_dlg = page.locator('[role="dialog"]')
            ds_dlg.wait_for(state="visible")
            ds_dlg.locator('[data-preset-id="deepseek-api"]').click()
            ds_dlg.get_by_label("API Key").fill("sk-ds-e2e-only-key-123456")
            ds_dlg.locator('button:has-text("保存 API Key")').click()
            ds_dlg.wait_for(state="detached")
            ds_row = page.locator('[data-account-id="deepseek-api-default"]')
            ds_row.wait_for(state="visible")
            ds_card_text = ds_row.inner_text()
            assert "可用模型（预设）：" in ds_card_text and "（点「测试连接」可拉取最新）" in ds_card_text, f"Unexpected preset card text: {ds_card_text}"
            assert "可点击「测试连接」读取可用模型，或在「编辑」中手动新增" not in ds_card_text, f"Preset card showed empty hint: {ds_card_text}"

            # Probe deepseek-api-default, then remove deepseek-reasoner in Edit -> removed model MUST NOT resurrect on card
            ds_row.locator('button:has-text("测试连接")').click()
            page.wait_for_function(
                """() => {
                    const row = document.querySelector('[data-account-id="deepseek-api-default"]');
                    return row && row.innerText.includes('可选模型：deepseek-chat、deepseek-reasoner');
                }"""
            )
            ds_row.locator('button:has-text("编辑")').click()
            ds_edit_dlg = page.locator('[role="dialog"]')
            ds_edit_dlg.wait_for(state="visible")
            ds_edit_dlg.locator('button[aria-label="移除模型 deepseek-reasoner"]').click()
            ds_edit_dlg.locator('button:has-text("保存修改")').click()
            ds_edit_dlg.wait_for(state="detached")
            page.wait_for_function(
                """() => {
                    const row = document.querySelector('[data-account-id="deepseek-api-default"]');
                    return row && row.innerText.includes('可选模型：deepseek-chat') && !row.innerText.includes('deepseek-reasoner');
                }"""
            )

            # Add unknown custom relays (one returning empty /v1/models, one returning auto-probed models) with API Key only
            for slug_label, relay_url in [
                ("空列表站", "https://relay.empty.e2e/v1"),
                ("自动探测站", "https://relay.auto.e2e/v1"),
            ]:
                page.click('button:has-text("添加 / 登录账号")')
                r_dlg = page.locator('[role="dialog"]')
                r_dlg.wait_for(state="visible")
                r_dlg.locator('[data-preset-id="custom-openai"]').click()
                r_dlg.get_by_label("API 请求地址（Base URL）").fill(relay_url)
                r_dlg.get_by_label("API Key").fill("sk-relay-e2e-123456")
                r_dlg.get_by_label("显示名称（可选）").fill(slug_label)
                r_dlg.locator('button:has-text("保存 API Key")').click()
                r_dlg.wait_for(state="detached")
            empty_relay_row = page.locator('[data-account-id="custom-openai-default"]')
            empty_relay_row.wait_for(state="visible")
            assert "可点击「测试连接」读取可用模型，或在「编辑」中手动新增" in empty_relay_row.inner_text(), "Unknown empty custom relay card must show fetch/manual-add prompt"

            # Navigate to #/roles, pick credential + model directly and apply to execution role
            page.goto(f"{base_url}/#/roles", wait_until="domcontentloaded")
            page.wait_for_selector('section[aria-label="新手快速配置"]')
            roles_adv_open = page.locator("details.rl-advanced").evaluate("el => el.open")
            assert roles_adv_open is False, "Roles advanced section should be collapsed by default"
            assert measure_viewport_overflow(page)["widthDiff"] == 0, "Roles page horizontal overflow at 1280x800"

            # Verify inline auto-probe for empty relay selected in a role row while top account has models
            contract_row = page.locator('[data-quick-role="contract"]')
            contract_row.locator('select[aria-label="为合同端选择凭据或模式"]').select_option("account:custom-openai-2")
            page.wait_for_function(
                """() => {
                    const sel = document.querySelector('[data-quick-role="contract"] select[aria-label="为合同端选择模型"]');
                    return sel && Array.from(sel.options).some(o => o.value === 'auto-relay-m1');
                }"""
            )
            assert contract_row.locator('select[aria-label="为合同端选择模型"]').input_value() == "auto-relay-m1"
            contract_row.locator('button:has-text("取消")').click()

            # Verify 「收起手动新增」 actually collapses custom model editor when selected account has 0 models
            page.locator('.rl-quick__all select').first.select_option("account:custom-openai-default")
            page.wait_for_selector('input[aria-label="手动新增可选模型"]')
            page.locator('text=该中转站未开放 /v1/models').wait_for(state="visible")
            page.locator('.rl-quick__model-actions button:has-text("收起手动新增")').click()
            assert page.locator('input[aria-label="手动新增可选模型"]').count() == 0, "收起手动新增 failed to collapse editor for 0-model account"
            page.locator('.rl-quick__model-actions button:has-text("+ 手动新增可选模型")').click()
            page.wait_for_selector('input[aria-label="手动新增可选模型"]')
            page.locator('.rl-quick__all select').first.select_option("account:aliyun-bailian-default")

            exec_row = page.locator('[data-quick-role="execution"]')
            exec_row.locator('select[aria-label="为执行端选择凭据或模式"]').select_option("account:aliyun-bailian-default")
            exec_row.locator('select[aria-label="为执行端选择模型"]').select_option("qwen3-model-02")
            exec_row.locator('button:has-text("应用更改")').click()

            # Direct safe apply: applies immediately without popping up a confirmation dialog
            exec_row.locator('button:has-text("应用更改")').wait_for(state="detached")
            assert page.locator('[role="dialog"]').count() == 0, "Safe role apply must not pop up a confirmation dialog"

            # Narrow viewport (<808px) geometry check on Roles QuickSetup with dual selects
            page.set_viewport_size({"width": 780, "height": 700})
            page.wait_for_timeout(150)
            narrow_ov = measure_viewport_overflow(page)
            assert narrow_ov["widthDiff"] == 0, f"Roles page horizontal overflow at 780x700: {narrow_ov}"
            page.set_viewport_size({"width": 1280, "height": 800})

            # Return to #/secrets and verify Role -> Model binding appears
            page.goto(f"{base_url}/#/secrets", wait_until="domcontentloaded")
            page.wait_for_selector('[data-role-binding="role:execution"]')
            binding_text = page.locator('[data-role-binding="role:execution"]').inner_text()
            assert "执行端" in binding_text and "qwen3-model-02" in binding_text, f"Unexpected role-model display: {binding_text}"

            # Delete credential via "删除" + confirmation dialog (with serial unbind)
            acct_row = page.locator('[data-account-id="aliyun-bailian-default"]')
            acct_row.locator('button:has-text("删除")').click()
            del_dlg = page.locator('[role="dialog"]')
            del_dlg.wait_for(state="visible")
            assert "删除凭据 aliyun-bailian-default？" in del_dlg.inner_text()
            del_dlg.locator('button:has-text("确认删除")').click()
            del_dlg.wait_for(state="detached")

            page.wait_for_function("() => !document.querySelector('[data-account-id=\"aliyun-bailian-default\"]')")

            # Route switch & return to verify deletion & hidden uncredentialed bindings
            page.goto(f"{base_url}/#/roles", wait_until="domcontentloaded")
            page.wait_for_selector('[data-page="roles"]')
            page.goto(f"{base_url}/#/secrets", wait_until="domcontentloaded")
            page.wait_for_selector(".tt-accounts")
            assert page.locator('[data-account-id="aliyun-bailian-default"]').count() == 0, "Deleted account reappeared after route switch"
            assert page.locator('[data-role-binding="role:execution"]').count() == 0, "Uncredentialed role binding should be hidden after unbind+delete"

            report["e2e"] = {
                "presetSearchedAndSelected": "aliyun-bailian",
                "advancedCollapsedByDefault": adv_open is False,
                "fetched26ModelsNoOverflow": True,
                "roleModelBindingVisibleOnSecrets": binding_text.replace("\n", " "),
                "narrowRoles780NoOverflow": True,
                "deletedAndPersistedAcrossRoutes": True,
            }

            # Verify Beginner Roles UX on #/roles
            page.goto(f"{base_url}/#/roles", wait_until="domcontentloaded")
            page.wait_for_selector('section[aria-label="新手快速配置"]')
            roles_adv_open = page.locator("details.rl-advanced").evaluate("el => el.open")
            assert roles_adv_open is False, "Roles advanced section should be collapsed by default"
            assert measure_viewport_overflow(page)["widthDiff"] == 0, "Roles page horizontal overflow"

            # Verify Beginner Hub UX on #/hub (empty repo still renders visual 9-step guide, SelfIteratePanel & simplified create dialog)
            page.goto(f"{base_url}/#/hub", wait_until="domcontentloaded")
            page.wait_for_selector("details.hub-guide")
            hub_guide_open = page.locator("details.hub-guide").evaluate("el => el.open")
            assert hub_guide_open is True, "Hub beginner guide should be open by default"
            assert page.locator("details.hub-guide .hub-pipeline__step").count() == 9, "Hub guide must render 9 pipeline steps"
            page.locator('section[aria-label="多轮自动闭环自我迭代"]').wait_for(state="visible")
            assert page.locator('section[aria-label="多轮自动闭环自我迭代"] button:has-text("启动自我迭代")').count() == 1, "SelfIteratePanel must be visible on empty #/hub"
            page.click('button:has-text("新建主任务…")')
            hub_dlg = page.locator('[role="dialog"]')
            hub_dlg.wait_for(state="visible")
            assert hub_dlg.locator("details.tt-hub-wf__advanced").evaluate("el => el.open") is False, "Hub create advanced options should be collapsed"
            hub_dlg.locator('button:has-text("取消")').click()
            hub_dlg.wait_for(state="detached")
            assert measure_viewport_overflow(page)["widthDiff"] == 0, "Hub page horizontal overflow"

            # Verify Embedded Settings inside main service window (both themisHost + themisShell present, as exposed by service-preload.js)
            emb_ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            emb_page = emb_ctx.new_page()
            emb_errors = []
            emb_page.on("console", lambda msg: emb_errors.append(f"{msg.type}: {msg.text}") if msg.type == "error" else None)
            emb_page.on("pageerror", lambda err: emb_errors.append(f"pageerror: {err}"))
            emb_page.route("**/api/v1/**", make_api_handler(registry))
            emb_page.add_init_script(
                """(() => {
                    window.__openSettingsCalls = 0;
                    window.__savedPatches = [];
                    const appearanceListeners = new Set();
                    const state = {
                        app: { version: '1.0.0', homepage: 'https://github.com/mrQzs/ThemisTally' },
                        settings: {
                            repos: [{ id: 'r1', name: 'demo-repo', path: 'D:/demo', lastOpened: '2026-12-17T00:00:00Z' }],
                            currentRepo: 'r1',
                            transcriptDirs: [],
                            theme: 'dark',
                            density: 'standard',
                        },
                        currentRepoCheck: 'ok',
                        python: { status: 'ok', source: 'auto', path: 'C:/quizs.exe', version: '1.0.0' },
                        kit: { status: 'ok', source: 'repo', path: 'D:/demo/.agent', version: '2.12.0' },
                        service: { kind: 'running', repo: 'r1', pid: 99, startedAt: '2026-12-17T00:00:00Z' },
                    };
                    const broadcast = () => {
                        const ap = { theme: state.settings.theme, density: state.settings.density };
                        for (const fn of appearanceListeners) fn(ap);
                    };
                    window.themisHost = {
                        openSettings: async () => { window.__openSettingsCalls += 1; return { ok: true }; },
                        getAppearance: () => ({ theme: state.settings.theme, density: state.settings.density }),
                        onAppearance: (fn) => { appearanceListeners.add(fn); return () => appearanceListeners.delete(fn); },
                        saveTheme: async (pref) => { state.settings.theme = pref; broadcast(); return { ok: true, value: { theme: pref, density: state.settings.density } }; },
                        listRepos: async () => ({ ok: true, repos: [{ id: 'r1', name: 'demo-repo', current: true }] }),
                        switchRepo: async () => ({ ok: true }),
                        addRepo: async () => ({ ok: false, reason: 'cancelled' }),
                        reauth: async () => ({ ok: true }),
                        openSecretWindow: async () => ({ ok: true }),
                        openExternal: async () => ({ ok: true }),
                        reveal: async () => ({ ok: true }),
                        notify: async () => ({ ok: true }),
                    };
                    window.themisShell = {
                        getState: async () => structuredClone(state),
                        pickRepo: async () => ({ kind: 'cancelled' }),
                        pickPython: async () => ({ kind: 'cancelled' }),
                        pickKit: async () => ({ kind: 'cancelled' }),
                        pickTranscriptDir: async () => ({ kind: 'cancelled' }),
                        saveSettings: async (patch) => {
                            window.__savedPatches.push(patch);
                            if (patch.theme) state.settings.theme = patch.theme;
                            if (patch.density) state.settings.density = patch.density;
                            broadcast();
                            return structuredClone(state);
                        },
                        startService: async () => undefined,
                        restartService: async () => undefined,
                        openExternal: async () => undefined,
                        getAppearance: () => ({ theme: state.settings.theme, density: state.settings.density }),
                        on: () => () => {},
                    };
                })();"""
            )
            emb_page.goto(f"{base_url}/#/settings", wait_until="domcontentloaded")
            emb_page.wait_for_selector('[data-page="settings"]')
            assert emb_page.locator('.tt-titlebar').count() == 1, "Embedded settings must stay inside main window TitleBar"
            assert emb_page.locator('nav[aria-label="主导航"]').count() == 1, "Embedded settings must stay inside main window TabBar"
            assert emb_page.locator('.tt-host-settings').count() == 0, "Embedded settings must NOT show popup fallback card"
            assert emb_page.evaluate("() => window.__openSettingsCalls") == 0, "openSettings popup IPC must NOT be called"
            emb_groups = emb_page.eval_on_selector_all('[data-settings-group]', "els => els.map(e => e.getAttribute('data-settings-group'))")
            assert emb_groups == ['repos', 'runtime', 'usage', 'appearance', 'about'], f"Unexpected embedded settings groups: {emb_groups}"
            emb_page.locator('[role="radiogroup"][aria-label="密度"] [role="radio"]:has-text("紧凑")').click()
            emb_page.wait_for_function("() => document.documentElement.getAttribute('data-density') === 'compact'")
            emb_page.locator('[role="radiogroup"][aria-label="主题"] [role="radio"]:has-text("亮")').click()
            emb_page.wait_for_function("() => document.documentElement.getAttribute('data-theme') === 'light'")
            assert emb_page.evaluate("() => window.__openSettingsCalls") == 0, "Toggling settings must never invoke popup"
            assert measure_viewport_overflow(emb_page)["widthDiff"] == 0, "Embedded settings horizontal overflow"
            assert len(emb_errors) == 0, f"Embedded settings console/page errors: {emb_errors}"
            assert len(console_errors) == 0, f"Main browser console/page errors: {console_errors}"
            emb_ctx.close()

            report["e2e"]["rolesBeginnerQuickSetupCollapsedAdvanced"] = True
            report["e2e"]["hubBeginnerGuideVisibleEvenEmpty"] = True
            report["e2e"]["embeddedSettingsInlineLiveThemeAndDensity"] = True
            browser.close()

        print(json.dumps(report, ensure_ascii=False, indent=2))
    finally:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)


if __name__ == "__main__":
    run()
