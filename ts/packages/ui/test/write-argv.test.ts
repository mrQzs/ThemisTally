// 写 argv 的登记、校验与内核解析器（桌面端 §5.3、D01/D02）：W1 十四条命令的基础 argv 加 --dry-run --json / --expect-state= /
// --yes（plugins 不加）都过内核真正的解析器；W2 内核里带 --dry-run 的写命令集合恰好等于 OPEN_WRITE_COMMAND_PATHS（14 条），
// 不开放名单都被内核解析器拒绝且与开放集合不相交；W3 基础 argv 不含那四个开关；W4 validateWriteArgs 的每一类不合格回固定 400、不回显值。
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  buildWriteArgv, NOT_OPEN_WRITE_COMMANDS, OPEN_WRITE_COMMAND_PATHS, PENDING_WRITE_COMMAND_PATHS, validateWriteArgs, WRITE_ACTIONS, WRITE_ARGV,
} from "../src/writeroutes.ts";
import { REPO_ROOT } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const SCRIPTS = REPO_ROOT.replace(/\\/gu, "/") + "/scripts";
const STATE = `v1;config=${"0".repeat(64)}`;

/** 用内核真正的解析器解析一条 argv，返回 dry_run/json/expect_state/yes（config/plugins 剥掉组名）。 */
function parse(argv: readonly string[]): { dry_run: boolean; json: boolean; expect_state: string | null; yes: boolean } {
  const program = [
    "import json, sys",
    `sys.path.insert(0, ${JSON.stringify(SCRIPTS)})`,
    "import kit_config, kit_plugins",
    "argv = json.loads(sys.argv[1])",
    "if argv[:1] == ['config']:",
    "    args = kit_config.build_parser().parse_args(argv[1:])",
    "elif argv[:1] == ['plugins']:",
    "    args = kit_plugins.build_parser().parse_args(argv[1:])",
    "else:",
    "    raise SystemExit('没有匹配的解析器：%r' % (argv[:1],))",
    "sys.stdout.write(json.dumps({'dry_run': bool(getattr(args, 'dry_run', False)),"
    + " 'json': bool(getattr(args, 'json', False)), 'expect_state': getattr(args, 'expect_state', None),"
    + " 'yes': bool(getattr(args, 'yes', False))}))",
  ].join("\n");
  const done = spawnSync(PYTHON, ["-c", program, JSON.stringify([...argv])], { encoding: "utf8", timeout: 120_000 });
  expect(done.status, `解析失败：${argv.join(" ")}：${(done.stderr ?? "").slice(0, 400)}`).toBe(0);
  return JSON.parse(done.stdout) as { dry_run: boolean; json: boolean; expect_state: string | null; yes: boolean };
}

/** 内核里所有带 --dry-run 的写命令路径（config/plugins 组名保留）。 */
function dryRunCommands(): string[][] {
  const program = [
    "import argparse, json, sys",
    `sys.path.insert(0, ${JSON.stringify(SCRIPTS)})`,
    "import kit_config, kit_plugins",
    "def walk(parser, prefix):",
    "    out = []",
    "    for action in parser._actions:",
    "        if isinstance(action, argparse._SubParsersAction):",
    "            for name, sub in action.choices.items():",
    "                has = any(getattr(a, 'option_strings', None) and '--dry-run' in a.option_strings for a in sub._actions)",
    "                path = prefix + [name]",
    "                if has: out.append(path)",
    "                out.extend(walk(sub, path))",
    "    return out",
    "result = [['config'] + p for p in walk(kit_config.build_parser(), [])]"
    + " + [['plugins'] + p for p in walk(kit_plugins.build_parser(), [])]",
    "sys.stdout.write(json.dumps(sorted(result)))",
  ].join("\n");
  const done = spawnSync(PYTHON, ["-c", program], { encoding: "utf8", timeout: 120_000 });
  expect(done.status, `枚举 --dry-run 子命令失败：${(done.stderr ?? "").slice(0, 400)}`).toBe(0);
  return JSON.parse(done.stdout) as string[][];
}

describe("W1：七条基础 argv 过内核真正的解析器（dry_run/json/expect_state/yes）", () => {
  it("每条加 --dry-run --json 解析出 dry_run 与 json 为真", () => {
    for (const [name, base] of Object.entries(WRITE_ARGV)) {
      const parsed = parse([...base, "--dry-run", "--json"]);
      expect(parsed.dry_run, `${name} 应解析出 dry_run`).toBe(true);
      expect(parsed.json, `${name} 应解析出 json`).toBe(true);
    }
  });

  it("每条加 --expect-state=<64 个 0> 解析出 expect_state 逐字相同", () => {
    for (const [name, base] of Object.entries(WRITE_ARGV)) {
      const parsed = parse([...base, `--expect-state=${STATE}`]);
      expect(parsed.expect_state, `${name} 的 expect_state`).toBe(STATE);
    }
  });

  it("config 组加 --yes 解析出 yes 为真；plugins 组与 config hub reply/stop/budget/recheck/sweep 没有 --yes", () => {
    for (const [name, base] of Object.entries(WRITE_ARGV)) {
      if (base[0] === "plugins" || name === "hub.reply" || name === "hub.stop" || name === "hub.budget" || name === "hub.recheck" || name === "hub.sweep") {
        expect(() => parse([...base, "--yes"]), `${name} 不该接受 --yes`).toThrow();
      } else {
        expect(parse([...base, "--yes"]).yes, `${name} 应解析出 yes`).toBe(true);
      }
    }
  });
});

describe("W2：开放集合 = 内核 --dry-run 集合 = 19 条；不开放名单被拒且不相交", () => {
  it("OPEN_WRITE_COMMAND_PATHS 恰好 19 条，与内核 --dry-run 集合逐条相等", () => {
    // config hub set、config hub unset 由 T031、config hub reply 由 T083 片一挪进开放集合，config hub stop、config hub budget 已挪进开放集合（r3 第 234 轮，D2b），config hub recheck、config hub sweep 已挪进开放集合（r3 第 239 轮，D2c），PENDING_WRITE_COMMAND_PATHS 现在是空数组（导出保留给后续片）。
    // 两张表合起来仍要与内核的集合逐条相等、互不相交：内核再加可预览的写命令时照旧会被拦下来。
    const open = [...OPEN_WRITE_COMMAND_PATHS].sort();
    const known = [...OPEN_WRITE_COMMAND_PATHS, ...PENDING_WRITE_COMMAND_PATHS].sort();
    const seen = dryRunCommands().map((path) => path.join(" ")).sort();
    expect(open).toHaveLength(19);
    expect(new Set(known).size, "开放的与还没做路由的不相交").toBe(known.length);
    expect(seen).toEqual(known);
  });

  it("NOT_OPEN_WRITE_COMMANDS 每条都被内核解析器拒绝、与开放集合不相交", () => {
    const open = new Set(OPEN_WRITE_COMMAND_PATHS);
    for (const entry of NOT_OPEN_WRITE_COMMANDS) {
      const key = entry.path.join(" ");
      expect(open.has(key), `${key} 不该在开放集合里`).toBe(false);
      expect(() => parse([...entry.path, "--dry-run", "--json"]), `${key} 加 --dry-run 应被内核解析器拒绝`).toThrow();
    }
  });
});

describe("W3：七条基础 argv 不含 --dry-run/--json/--expect-state/--yes", () => {
  it("WRITE_ARGV 与 buildWriteArgv 拼出的基础 argv 都不含那四个开关", () => {
    const forbidden = ["--dry-run", "--json", "--expect-state", "--yes"];
    for (const [name, base] of Object.entries(WRITE_ARGV)) {
      for (const flag of forbidden) {
        expect(base.some((part) => part === flag || part.startsWith(`${flag}=`)), `${name} 不该含 ${flag}`).toBe(false);
      }
    }
    const examples: Record<string, Record<string, unknown>> = {
      "role.set": { role: "execution", target: "manual" },
      "preset.use": { name: "demo-preset" },
      "preset.save": { name: "demo-preset" },
      "preset.remove": { name: "demo-preset" },
      "config.rollback": { number: 1 },
      "plugin.enable": { id: "example-plugin" },
      "plugin.disable": { id: "example-plugin" },
      "profile.add": { profile: "demo-profile", runtime: "demo-runtime", model: "demo-provider/demo-model", thinking: "high", credential_env: ["DEMO_API_KEY", "OTHER_KEY"] },
      "profile.edit": { profile: "demo-profile", model: "demo-provider/demo-model", credential_env: ["DEMO_API_KEY"] },
      "profile.remove": { profile: "demo-profile" },
      "runtime.add": { runtime: "demo-runtime", adapter: "pi", command: ["C:/tools/pi.exe", "--flag"], force: true },
      "runtime.remove": { runtime: "demo-runtime" },
      "hub.set": { post: "coordinator", profile: "demo-profile", fallback: "demo-fallback" },
      "hub.unset": { post: "coordinator" },
      "hub.reply": { task: "T083", reply_to: "20261127T120000000000Z-planner-opus-abcdef", text: "demo reply body" },
      "hub.stop": { task: "T086", text: "demo stop body" },
      "hub.budget": { task: "T086", attempts: 5, reason: "demo budget reason" },
      "hub.recheck": { task: "T097", attempt: "attempt-001" },
      "hub.sweep": {},
    };
    for (const [action, args] of Object.entries(examples)) {
      const argv = buildWriteArgv(action, args);
      for (const flag of forbidden) {
        expect(argv.some((part) => part === flag || part.startsWith(`${flag}=`)), `${action} 的基础 argv 不该含 ${flag}`).toBe(false);
      }
    }
  });
});

describe("W4：validateWriteArgs 的每一类不合格（先合法基线，再只改受测条件）", () => {
  const ok = (action: string, args: unknown): void => {
    const verdict = validateWriteArgs(action, args);
    expect(verdict.ok, `${action} ${JSON.stringify(args)} 应合法：${verdict.ok ? "" : verdict.message}`).toBe(true);
  };
  const bad = (action: string, args: unknown, message: string): void => {
    const verdict = validateWriteArgs(action, args);
    expect(verdict.ok, `${action} ${JSON.stringify(args)} 应不合法`).toBe(false);
    if (!verdict.ok) expect(verdict.message).toBe(message);
  };

  it("正文不是对象 → 「请求体必须是 JSON 对象」", () => {
    ok("role.set", { role: "execution", target: "manual" });
    bad("role.set", "x", "请求体必须是 JSON 对象");
    bad("role.set", [1], "请求体必须是 JSON 对象");
    bad("role.set", null, "请求体必须是 JSON 对象");
  });

  it("action 不合法（未登记的名字）", () => {
    for (const name of ["nope", "", "profile", "runtime", "config.profile.add"]) {
      bad(name, {}, "action 不合法");
    }
    expect(Object.keys(WRITE_ACTIONS).sort()).toEqual([
      "config.rollback", "hub.budget", "hub.recheck", "hub.reply", "hub.set", "hub.stop", "hub.sweep", "hub.unset", "plugin.disable", "plugin.enable", "preset.remove", "preset.save", "preset.use",
      "profile.add", "profile.edit", "profile.remove", "role.set", "runtime.add", "runtime.remove",
    ]);
  });

  it("未知键、缺必填键", () => {
    bad("role.set", { role: "execution", target: "manual", extra: 1 }, "参数含有未知键");
    bad("role.set", { target: "manual" }, "参数缺少必填键");
    bad("preset.use", {}, "参数缺少必填键");
    bad("plugin.disable", {}, "参数缺少必填键");
  });

  it("role/target/host/cadence_seconds 的取值", () => {
    bad("role.set", { role: "nope", target: "manual" }, "role 不合法");
    bad("role.set", { role: "execution", target: "Bad_Profile" }, "target 不合法");
    ok("role.set", { role: "execution", target: "demo-profile" });
    ok("role.set", { role: "scheduler_agent", target: "interactive_host", host: "codex", cadence_seconds: 3600 });
    bad("role.set", { role: "execution", target: "manual", host: "vim" }, "host 不合法");
    bad("role.set", { role: "execution", target: "manual", cadence_seconds: 30 }, "cadence_seconds 不合法");
    bad("role.set", { role: "execution", target: "manual", cadence_seconds: 86401 }, "cadence_seconds 不合法");
    bad("role.set", { role: "execution", target: "manual", cadence_seconds: 1.5 }, "cadence_seconds 不合法");
    bad("role.set", { role: "execution", target: "manual", cadence_seconds: true }, "cadence_seconds 不合法");
    bad("role.set", { role: "execution", target: "manual", cadence_seconds: "60" }, "cadence_seconds 不合法");
  });

  it("preset.save 的 description/roles/force", () => {
    ok("preset.save", { name: "demo-preset", description: "demo", roles: ["contract", "execution"], force: true });
    bad("preset.save", { name: "demo-preset", description: "" }, "description 不合法");
    bad("preset.save", { name: "demo-preset", description: "x".repeat(201) }, "description 不合法");
    bad("preset.save", { name: "demo-preset", description: 5 }, "description 不合法");
    bad("preset.save", { name: "demo-preset", description: "a\u0001b" }, "description 不合法");
    bad("preset.save", { name: "demo-preset", roles: [] }, "roles 不合法");
    bad("preset.save", { name: "demo-preset", roles: ["nope"] }, "roles 不合法");
    bad("preset.save", { name: "demo-preset", roles: ["execution", "execution"] }, "roles 不合法");
    bad("preset.save", { name: "demo-preset", roles: "execution" }, "roles 不合法");
    bad("preset.save", { name: "demo-preset", force: false }, "force 不合法");
    bad("preset.save", { name: "demo-preset", force: "true" }, "force 不合法");
  });

  it("name/number/id/allow_permission 的取值", () => {
    bad("preset.use", { name: "Bad_Name" }, "name 不合法");
    bad("config.rollback", { number: 0 }, "number 不合法");
    bad("config.rollback", { number: 1000000000 }, "number 不合法");
    bad("config.rollback", { number: 1.5 }, "number 不合法");
    bad("config.rollback", { number: "1" }, "number 不合法");
    ok("config.rollback", { number: 999999999 });
    bad("plugin.enable", { id: "Bad_Plugin" }, "id 不合法");
    bad("plugin.disable", { id: "-x" }, "id 不合法");
    ok("plugin.enable", { id: "example-plugin", allow_permission: ["a", "b"] });
    ok("plugin.enable", { id: "example-plugin", allow_permission: [] });
    bad("plugin.enable", { id: "example-plugin", allow_permission: "a" }, "allow_permission 不合法");
    bad("plugin.enable", { id: "example-plugin", allow_permission: ["a", "a"] }, "allow_permission 不合法");
    bad("plugin.enable", { id: "example-plugin", allow_permission: [""] }, "allow_permission 不合法");
    bad("plugin.enable", { id: "example-plugin", allow_permission: ["x".repeat(257)] }, "allow_permission 不合法");
    bad("plugin.enable", { id: "example-plugin", allow_permission: [5] }, "allow_permission 不合法");
  });

  it("profile/runtime/model/thinking/credential_env/adapter/command 的取值", () => {
    bad("profile.remove", { profile: "Bad_Profile" }, "profile 不合法");
    bad("runtime.remove", { runtime: "Bad_Runtime" }, "runtime 不合法");
    ok("profile.remove", { profile: "demo-profile" });
    ok("runtime.remove", { runtime: "demo-runtime" });
    bad("profile.add", { profile: "demo-profile", runtime: "demo-runtime", model: "no-slash" }, "model 不合法");
    bad("profile.add", { profile: "demo-profile", runtime: "demo-runtime", model: "/model" }, "model 不合法");
    bad("profile.add", { profile: "demo-profile", runtime: "demo-runtime", model: "provider/" }, "model 不合法");
    ok("profile.add", { profile: "demo-profile", runtime: "demo-runtime", model: "demo-provider/demo-model" });
    bad("profile.add", { profile: "p", runtime: "r", model: "a/b", thinking: "turbo" }, "thinking 不合法");
    ok("profile.add", { profile: "p", runtime: "r", model: "a/b", thinking: "xhigh" });
    bad("profile.add", { profile: "p", runtime: "r", model: "a/b", credential_env: [] }, "credential_env 不合法");
    bad("profile.add", { profile: "p", runtime: "r", model: "a/b", credential_env: ["apikey_0123456789abcdefghijklmnopqrst"] }, "credential_env 不合法");
    bad("profile.add", { profile: "p", runtime: "r", model: "a/b", credential_env: "DEMO_API_KEY" }, "credential_env 不合法");
    ok("profile.add", { profile: "p", runtime: "r", model: "a/b", credential_env: ["DEMO_API_KEY", "OTHER_KEY"] });
    bad("runtime.add", { runtime: "demo-runtime", adapter: "vim" }, "adapter 不合法");
    ok("runtime.add", { runtime: "demo-runtime", adapter: "opencode" });
    ok("runtime.add", { runtime: "demo-runtime", adapter: "quizs" });
    bad("runtime.add", { runtime: "r", adapter: "pi", command: [] }, "command 不合法");
    bad("runtime.add", { runtime: "r", adapter: "pi", command: ["a\u0001b"] }, "command 不合法");
    bad("runtime.add", { runtime: "r", adapter: "pi", command: ["x".repeat(1025)] }, "command 不合法");
    bad("runtime.add", { runtime: "r", adapter: "pi", command: "pi" }, "command 不合法");
    ok("runtime.add", { runtime: "r", adapter: "pi", command: ["C:/tools/pi.exe", "--flag"] });
    bad("runtime.add", { runtime: "r", adapter: "pi", force: false }, "force 不合法");
    ok("runtime.add", { runtime: "r", adapter: "pi", force: true });
  });

  it("buildWriteArgv 拼出的基础 argv 与登记表逐条一致", () => {
    expect(buildWriteArgv("role.set", { role: "execution", target: "manual" })).toEqual(["config", "role", "set", "execution", "manual"]);
    expect(buildWriteArgv("role.set", { role: "scheduler_agent", target: "manual", host: "codex", cadence_seconds: 3600 })).toEqual([
      "config", "role", "set", "scheduler_agent", "manual", "--host=codex", "--cadence-seconds=3600",
    ]);
    expect(buildWriteArgv("preset.save", { name: "demo-preset", description: "d", roles: ["contract", "execution"], force: true })).toEqual([
      "config", "preset", "save", "demo-preset", "--description=d", "--roles=contract,execution", "--force",
    ]);
    expect(buildWriteArgv("config.rollback", { number: 1 })).toEqual(["config", "rollback", "1"]);
    expect(buildWriteArgv("plugin.enable", { id: "example-plugin", allow_permission: ["a", "b"] })).toEqual([
      "plugins", "enable", "example-plugin", "--allow-permission=a", "--allow-permission=b",
    ]);
    expect(buildWriteArgv("profile.add", { profile: "demo-profile", runtime: "demo-runtime", model: "demo-provider/demo-model", thinking: "high", credential_env: ["DEMO_API_KEY", "OTHER_KEY"] })).toEqual([
      "config", "profile", "add", "demo-profile", "--runtime=demo-runtime", "--model=demo-provider/demo-model", "--thinking=high", "--credential-env=DEMO_API_KEY", "--credential-env=OTHER_KEY",
    ]);
    expect(buildWriteArgv("profile.edit", { profile: "demo-profile", model: "demo-provider/demo-model", credential_env: ["DEMO_API_KEY"] })).toEqual([
      "config", "profile", "edit", "demo-profile", "--model=demo-provider/demo-model", "--credential-env=DEMO_API_KEY",
    ]);
    expect(buildWriteArgv("profile.remove", { profile: "demo-profile" })).toEqual(["config", "profile", "remove", "demo-profile"]);
    expect(buildWriteArgv("runtime.add", { runtime: "demo-runtime", adapter: "pi", command: ["C:/tools/pi.exe", "--flag"], force: true })).toEqual([
      "config", "runtime", "add", "demo-runtime", "--adapter=pi", "--command=[\"C:/tools/pi.exe\",\"--flag\"]", "--force",
    ]);
    expect(buildWriteArgv("runtime.remove", { runtime: "demo-runtime" })).toEqual(["config", "runtime", "remove", "demo-runtime"]);
  });

  it("hub.set/hub.unset 的 post 与 fallback 取值（先合法基线，再只改受测条件）", () => {
    ok("hub.set", { post: "coordinator", profile: "demo-profile" });
    ok("hub.set", { post: "exec", profile: "demo-profile", fallback: "demo-fallback" });
    ok("hub.unset", { post: "gate" });
    bad("hub.set", { post: "nope", profile: "demo-profile" }, "post 不合法");
    bad("hub.unset", { post: "nope" }, "post 不合法");
    bad("hub.set", { post: "coordinator", profile: "-x" }, "profile 不合法");
    bad("hub.set", { post: "coordinator", profile: "demo-profile", fallback: "-x" }, "fallback 不合法");
    bad("hub.set", { post: "coordinator", profile: "demo-profile", fallback: "Bad_Fallback" }, "fallback 不合法");
    bad("hub.set", { post: "coordinator", profile: "demo-profile", extra: 1 }, "参数含有未知键");
    bad("hub.set", { post: "coordinator" }, "参数缺少必填键");
    bad("hub.unset", {}, "参数缺少必填键");
  });

  it("buildWriteArgv 的 hub.set/hub.unset：--fallback= 放最后、hub.unset 不带 --post=", () => {
    expect(buildWriteArgv("hub.set", { post: "coordinator", profile: "demo-profile" })).toEqual(["config", "hub", "set", "coordinator", "demo-profile"]);
    expect(buildWriteArgv("hub.set", { post: "coordinator", profile: "demo-profile", fallback: "demo-fallback" })).toEqual([
      "config", "hub", "set", "coordinator", "demo-profile", "--fallback=demo-fallback",
    ]);
    expect(buildWriteArgv("hub.unset", { post: "coordinator" })).toEqual(["config", "hub", "unset", "coordinator"]);
  });

  it("hub.reply 的 task/reply_to/text/decision/rework 取值（先合法基线，再只改受测条件）", () => {
    const replyTo = "20261127T120000000000Z-planner-opus-abcdef";
    const base = { task: "T083", reply_to: replyTo, text: "demo reply body" };
    ok("hub.reply", base);
    ok("hub.reply", { ...base, decision: true });
    ok("hub.reply", { ...base, decision: false });
    ok("hub.reply", { ...base, rework: "2-contract" });
    // task：T 加 3 到 6 位 ASCII 数字；小写 slug（base 的 TASK_ID_RE）与位数不对都不合法
    bad("hub.reply", { ...base, task: "T-83" }, "task 不合法");
    bad("hub.reply", { ...base, task: "t083" }, "task 不合法");
    bad("hub.reply", { ...base, task: "T08" }, "task 不合法");
    bad("hub.reply", { ...base, task: "T0831234" }, "task 不合法");
    bad("hub.reply", { ...base, task: "demo-task" }, "task 不合法");
    // reply_to：信件编号形状（小写十六进制段、十个发信人之一）
    bad("hub.reply", { ...base, reply_to: "not-a-msg-id" }, "reply_to 不合法");
    bad("hub.reply", { ...base, reply_to: "20261127T120000000000Z-planner-opus-ABCDEF" }, "reply_to 不合法");
    bad("hub.reply", { ...base, reply_to: "20261127T120000000000Z-nope-abcdef" }, "reply_to 不合法");
    // text：空（只有空白）、超 2000 码点、C0 控制字符、DEL
    bad("hub.reply", { ...base, text: "   " }, "text 不合法");
    bad("hub.reply", { ...base, text: "x".repeat(2001) }, "text 不合法");
    bad("hub.reply", { ...base, text: "a\u0001b" }, "text 不合法");
    bad("hub.reply", { ...base, text: "a\u007fb" }, "text 不合法");
    ok("hub.reply", { ...base, text: "x".repeat(2000) });
    ok("hub.reply", { ...base, text: "第一行\n第二行" }); // \n 在 \t\n\r 白名单里
    // 码点边界（杀 UTF-16 长度）：1999 个 BMP 加 1 个非 BMP 字 = 2000 码点合法；2001 个不合法
    ok("hub.reply", { ...base, text: "x".repeat(1999) + "\u{1f600}" });
    bad("hub.reply", { ...base, text: "x".repeat(2000) + "\u{1f600}" }, "text 不合法");
    // decision：只认布尔
    bad("hub.reply", { ...base, decision: "true" }, "decision 不合法");
    bad("hub.reply", { ...base, decision: 1 }, "decision 不合法");
    // rework：七个阶段之一；JEV 的 3j-jev/6j-jev 与任意字符串都不合法
    bad("hub.reply", { ...base, rework: "3j-jev" }, "rework 不合法");
    bad("hub.reply", { ...base, rework: "6j-jev" }, "rework 不合法");
    bad("hub.reply", { ...base, rework: "nope" }, "rework 不合法");
    // carry 与 facts_checked 不开放（内核有这两个选项，本片不登记）
    bad("hub.reply", { ...base, carry: "attempt-001" }, "参数含有未知键");
    bad("hub.reply", { ...base, facts_checked: true }, "参数含有未知键");
    // 缺必填键
    bad("hub.reply", { reply_to: replyTo, text: "x" }, "参数缺少必填键");
  });

  it("buildWriteArgv 的 hub.reply：argv 逐项与次序，--body-b64 是标准 base64、解出来逐字等于正文", () => {
    const replyTo = "20261127T120000000000Z-planner-opus-abcdef";
    expect(buildWriteArgv("hub.reply", { task: "T083", reply_to: replyTo, text: "demo reply body" })).toEqual([
      "config", "hub", "reply", "--task=T083", `--reply-to=${replyTo}`, "--body-b64=ZGVtbyByZXBseSBib2R5",
    ]);
    // decision 两种写法是不取值的开关；缺省两个开关都不给
    expect(buildWriteArgv("hub.reply", { task: "T083", reply_to: replyTo, text: "x", decision: true })).toContain("--decision");
    expect(buildWriteArgv("hub.reply", { task: "T083", reply_to: replyTo, text: "x", decision: true })).not.toContain("--decision=true");
    expect(buildWriteArgv("hub.reply", { task: "T083", reply_to: replyTo, text: "x", decision: false })).toContain("--no-decision");
    expect(buildWriteArgv("hub.reply", { task: "T083", reply_to: replyTo, text: "x" }).some((p) => p.startsWith("--decision") || p.startsWith("--no-decision"))).toBe(false);
    // 给了 decision 与 rework：--decision/--no-decision 在 --body-b64 之后、--rework= 在最后
    expect(buildWriteArgv("hub.reply", { task: "T083", reply_to: replyTo, text: "x", decision: true, rework: "2-contract" })).toEqual([
      "config", "hub", "reply", "--task=T083", `--reply-to=${replyTo}`, "--body-b64=eA==", "--decision", "--rework=2-contract",
    ]);
    // base64 解出来逐字等于正文（含非 ASCII）
    const body = "站主回复：可以开工";
    const encoded = buildWriteArgv("hub.reply", { task: "T083", reply_to: replyTo, text: body }).find((p) => p.startsWith("--body-b64="))?.slice("--body-b64=".length) ?? "";
    expect(encoded).toBe("56uZ5Li75Zue5aSN77ya5Y+v5Lul5byA5bel");
    expect(Buffer.from(encoded, "base64").toString("utf8")).toBe(body);
  });

  it("hub.stop 与 hub.budget 的取值（先合法基线，再只改受测条件）", () => {
    ok("hub.stop", { task: "T086", text: "demo stop body" });
    ok("hub.stop", { task: "T123456", text: "x".repeat(2000) });
    ok("hub.budget", { task: "T086", attempts: 5, reason: "demo budget reason" });
    ok("hub.budget", { task: "T086", attempts: 1, reason: "  追加理由  " });
    ok("hub.budget", { task: "T086", attempts: 20, reason: "x".repeat(2000) });
    // task：主任务号（不是 base 的 TASK_ID_RE）；stop 不带 attempts/reason，budget 不带 text
    bad("hub.stop", { task: "T-86", text: "x" }, "task 不合法");
    bad("hub.stop", { task: "t086", text: "x" }, "task 不合法");
    bad("hub.stop", { task: "T0866666", text: "x" }, "task 不合法");
    bad("hub.budget", { task: "demo-task", attempts: 5, reason: "x" }, "task 不合法");
    bad("hub.stop", { task: "T086", text: "x", attempts: 5 }, "参数含有未知键");
    bad("hub.budget", { task: "T086", attempts: 5, reason: "x", text: "x" }, "参数含有未知键");
    bad("hub.stop", { text: "x" }, "参数缺少必填键");
    bad("hub.budget", { task: "T086", attempts: 5 }, "参数缺少必填键");
    bad("hub.budget", { task: "T086", reason: "x" }, "参数缺少必填键");
    // attempts：整数、1–20（20 是内核写死的上限）；「大于现在的上限」与「已用加 2」交给内核判
    for (const value of [0, 21, 1.5, "5", true, null, -1, NaN]) {
      bad("hub.budget", { task: "T086", attempts: value, reason: "x" }, "attempts 不合法");
    }
    // text 与 reason：去首尾空白后 1–2000 码点，C0 只许 \t\n\r，无 DEL、无孤立代理项
    bad("hub.stop", { task: "T086", text: "   " }, "text 不合法");
    bad("hub.stop", { task: "T086", text: "x".repeat(2001) }, "text 不合法");
    bad("hub.stop", { task: "T086", text: "a\u0001b" }, "text 不合法");
    bad("hub.stop", { task: "T086", text: "a\u007fb" }, "text 不合法");
    bad("hub.budget", { task: "T086", attempts: 5, reason: "" }, "reason 不合法");
    bad("hub.budget", { task: "T086", attempts: 5, reason: "x".repeat(2001) }, "reason 不合法");
    bad("hub.budget", { task: "T086", attempts: 5, reason: "a\u0001b" }, "reason 不合法");
    bad("hub.budget", { task: "T086", attempts: 5, reason: 5 }, "reason 不合法");
    ok("hub.stop", { task: "T086", text: "第一行\n第二行" });
    ok("hub.budget", { task: "T086", attempts: 5, reason: "第一行\r\n第二行" });
  });

  it("hub.recheck 与 hub.sweep 的取值与 argv（先合法基线，再只改受测条件）", () => {
    ok("hub.recheck", { task: "T097" });
    ok("hub.recheck", { task: "T097", attempt: "attempt-001" });
    ok("hub.sweep", {});
    bad("hub.recheck", {}, "参数缺少必填键");
    bad("hub.recheck", { task: "t097" }, "task 不合法");
    bad("hub.recheck", { task: "T097", attempt: "attempt-01" }, "attempt 不合法");
    bad("hub.recheck", { task: "T097", extra: 1 }, "参数含有未知键");
    bad("hub.sweep", { task: "T097" }, "参数含有未知键");
    expect(buildWriteArgv("hub.recheck", { task: "T097" })).toEqual(["config", "hub", "recheck", "--task=T097"]);
    expect(buildWriteArgv("hub.recheck", { task: "T097", attempt: "attempt-001" })).toEqual(["config", "hub", "recheck", "--task=T097", "--attempt=attempt-001"]);
    expect(buildWriteArgv("hub.sweep", {})).toEqual(["config", "hub", "sweep"]);
  });

  it("buildWriteArgv 的 hub.stop 与 hub.budget：argv 逐项与次序，两个 base64 解出来逐字等于正文与理由", () => {
    expect(buildWriteArgv("hub.stop", { task: "T086", text: "demo stop body" })).toEqual([
      "config", "hub", "stop", "--task=T086", "--body-b64=ZGVtbyBzdG9wIGJvZHk=",
    ]);
    expect(buildWriteArgv("hub.budget", { task: "T086", attempts: 5, reason: "demo budget reason" })).toEqual([
      "config", "hub", "budget", "--task=T086", "--attempts=5", "--reason-b64=ZGVtbyBidWRnZXQgcmVhc29u",
    ]);
    expect(buildWriteArgv("hub.budget", { task: "T086", attempts: 20, reason: "x" })).toEqual([
      "config", "hub", "budget", "--task=T086", "--attempts=20", "--reason-b64=eA==",
    ]);
    // base64 是标准 base64 的 UTF-8：解出来逐字等于请求里的正文与理由（含非 ASCII、非 BMP 与 CRLF），不用 base64url
    const text = "停😀止\r\n第二行";
    const stopB64 = buildWriteArgv("hub.stop", { task: "T086", text }).find((p) => p.startsWith("--body-b64="))?.slice("--body-b64=".length) ?? "";
    expect(Buffer.from(stopB64, "base64").toString("utf8")).toBe(text);
    expect(stopB64).not.toMatch(/[^A-Za-z0-9+/=]/u);
    const budgetB64 = buildWriteArgv("hub.budget", { task: "T086", attempts: 5, reason: text }).find((p) => p.startsWith("--reason-b64="))?.slice("--reason-b64=".length) ?? "";
    expect(Buffer.from(budgetB64, "base64").toString("utf8")).toBe(text);
    expect(budgetB64).not.toMatch(/[^A-Za-z0-9+/=]/u);
  });
});
