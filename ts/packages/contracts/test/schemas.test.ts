// Schema 本身：contracts/schemas/ 下的每一份、以及仓库根 schemas/ 的 plugin-lock-v1、plugin-manifest-v1，
// 都要在 Ajv2020 的 strict 下能编译（迁移计划第 3.2 节：第一次引入 Ajv 时加这一条）。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRACT_SCHEMAS, REPO_SCHEMAS, newAjv, schemaErrors } from "./schemas.ts";
import { spawnSync } from "node:child_process";
import { REPO } from "./harness.ts";

describe("契约 Schema 在 strict 下能编译", () => {
  const own = readdirSync(CONTRACT_SCHEMAS).filter((name) => name.endsWith(".schema.json"));

  it("contracts/schemas/ 的每一份", () => {
    expect(own.length).toBeGreaterThanOrEqual(4);
    for (const name of own) {
      const ajv = newAjv();
      expect(() => ajv.compile(JSON.parse(readFileSync(join(CONTRACT_SCHEMAS, name), "utf8")) as object), name).not.toThrow();
    }
  });

  it("仓库根的 plugin-lock-v1、plugin-manifest-v1", () => {
    for (const name of ["plugin-lock-v1.schema.json", "plugin-manifest-v1.schema.json"]) {
      const ajv = newAjv();
      expect(() => ajv.compile(JSON.parse(readFileSync(join(REPO_SCHEMAS, name), "utf8")) as object), name).not.toThrow();
    }
  });

  // 第 224 轮起每行都有 effort_requested 与 effort_effective，行样例跟着带上
  const statusRow = {
    attempt: "t/attempt-001", task_id: "t", plan_version: 1, attempt_no: 1, state: "PREPARED", started: false, exit_code: null, wall_seconds: null,
    events_ok: null, violations: null, checks: "-", check_mode: null, verdict: null, failure_class: null, human_minutes: null, tokens: null,
    cost: null, cost_status: null, effort_requested: null, effort_effective: null,
  };

  it("status-v1（第 215 轮）：carrier 可以不写、写了只认 quizs；别的键照旧不收", () => {
    const row = statusRow;
    expect(schemaErrors("status-v1", [row, { ...row, carrier: "quizs" }])).toEqual([]);
    for (const carrier of ["pi", "Quizs", "", null, 1]) expect(schemaErrors("status-v1", [{ ...row, carrier }]), JSON.stringify(carrier)).not.toEqual([]);
    expect(schemaErrors("status-v1", [{ ...row, adapter: "quizs" }])).not.toEqual([]);
  });

  it("status-v1（第 224 轮）：effort_requested 与 effort_effective 每行都要有，取值是非空字符串或 null", () => {
    expect(schemaErrors("status-v1", [statusRow, { ...statusRow, effort_requested: "max", effort_effective: "xhigh,high" }])).toEqual([]);
    for (const key of ["effort_requested", "effort_effective"] as const) {
      const { [key]: _dropped, ...without } = statusRow;
      expect(schemaErrors("status-v1", [without]), `缺 ${key}`).not.toEqual([]);
      for (const value of ["", 3, ["high"], { level: "high" }, true]) {
        expect(schemaErrors("status-v1", [{ ...statusRow, [key]: value }]), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
      }
    }
  });

  it("status-v1（第 238 轮）：assessment 可以不写、可以是 null；是对象时十个键都要有、不多收，读数四个、置信度是数或 null", () => {
    const judged = {
      mode: "shadow", seconds_since_new_event: 12, output_is_repeating: false, status: "answered", reason: null,
      readings: { progressing: 0.8, blocked: 0.125, looping: 0.05, done: 0.2 }, action: "collect", confidence: 0.71, overridden: false, alert: false,
    };
    const silent = { ...judged, status: "no_opinion", reason: "http_500", readings: null, confidence: null, action: "keep_waiting" };
    expect(schemaErrors("status-v1", [statusRow, { ...statusRow, assessment: null }, { ...statusRow, assessment: judged }, { ...statusRow, assessment: silent }])).toEqual([]);
    for (const key of Object.keys(judged)) {
      const { [key as keyof typeof judged]: _dropped, ...without } = judged;
      expect(schemaErrors("status-v1", [{ ...statusRow, assessment: without }]), `缺 ${key}`).not.toEqual([]);
    }
    for (const [key, value] of [["seconds_since_new_event", -1], ["seconds_since_new_event", 1.5], ["output_is_repeating", "否"], ["reason", 5], ["confidence", "0.7"],
      ["readings", { progressing: 0.8 }], ["readings", { ...judged.readings, extra: 1 }], ["alert", null], ["extra", 1]] as const) {
      expect(schemaErrors("status-v1", [{ ...statusRow, assessment: { ...judged, [key]: value } }]), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    expect(schemaErrors("status-v1", [{ ...statusRow, assessment: "建议 collect" }])).not.toEqual([]);
  });

  it("smoke（第 238 轮）：启动器参数的 json、dry_run 是布尔、都要有；smoke-v1 的两种形状（dry_run 定哪一种），多键少键与混用的不过", () => {
    const context = { kit_root: "C:/k", kernel_impl: { readonly: "ts", config: "ts", dispatcher: "ts", hub: "ts" }, platform: "p", python: "3", machine: "m" };
    const args = { command: ["smoke"], repo: null, provider: "p", model: "m", thinking: "high", timeout: 300, out: null, keep: false, json: true, dry_run: true, context };
    expect(schemaErrors("pyargs-v1", args)).toEqual([]);
    for (const [key, value] of [["json", "true"], ["json", null], ["dry_run", 1], ["dry_run", null]] as const) {
      expect(schemaErrors("pyargs-v1", { ...args, [key]: value }), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const key of ["json", "dry_run"] as const) {
      const { [key]: _dropped, ...without } = args;
      expect(schemaErrors("pyargs-v1", without), `缺 ${key}`).not.toEqual([]);
    }
    const plan = {
      schema_version: "smoke.v1", dry_run: true, provider: "p", model: "m", thinking: "high", timeout: 300, steps: ["no_tools", "tools"], credential_env: ["K"],
      max_seconds: 600, notice: "会联网、会花钱，最长 600 秒",
    };
    const step = { name: "no_tools", ok: false, wall_seconds: 1.5, exit_code: 1, timed_out: false, reasons: ["pi 退出码 1"], cost_usd: null, prompt_tokens: null,
      cache_read_tokens: null, output_tokens: null };
    const done = {
      schema_version: "smoke.v1", dry_run: false, provider: "p", model: "m", thinking: "high", timeout: 300, pi_version: "0.87.0", ok: false, exit_code: 1,
      wall_seconds: 1.5, cost_usd: null, prompt_tokens: null, cache_read_tokens: null, output_tokens: null, steps: [step], workspace: "C:/t/pi-smoke-x",
    };
    expect(schemaErrors("smoke-v1", plan)).toEqual([]);
    expect(schemaErrors("smoke-v1", { ...plan, max_seconds: null, credential_env: [] })).toEqual([]);
    expect(schemaErrors("smoke-v1", done)).toEqual([]);
    expect(schemaErrors("smoke-v1", { ...done, ok: true, exit_code: 0, workspace: null, cost_usd: 2e-5, steps: [{ ...step, ok: true, reasons: [], exit_code: 0 }] })).toEqual([]);
    for (const bad of [{ ...plan, dry_run: false }, { ...done, dry_run: true }, { ...plan, steps: [step] }, { ...plan, extra: 1 }, { ...done, exit_code: 2 },
      { ...done, steps: [] }, { ...done, steps: [{ ...step, name: "third" }] }, { ...done, steps: [{ ...step, reasons: "pi 退出码 1" }] },
      { ...plan, credential_env: [1] }, { ...plan, schema_version: "smoke.v2" }, { ...plan, max_seconds: -1 }]) {
      expect(schemaErrors("smoke-v1", bad), JSON.stringify(bad).slice(0, 200)).not.toEqual([]);
    }
    for (const key of Object.keys(done)) {
      const { [key as keyof typeof done]: _dropped, ...without } = done;
      expect(schemaErrors("smoke-v1", without), `缺 ${key}`).not.toEqual([]);
    }
  });

  it("integrate（第 240 轮）：启动器参数的 json 是布尔、merge_base 是字符串或 null，都要有；integration-preview-v1 的合格与不合格样例", () => {
    const context = { kit_root: "C:/k", kernel_impl: { readonly: "ts", config: "ts", dispatcher: "ts", hub: "ts" }, platform: "p", python: "3", machine: "m" };
    const args = {
      command: ["integrate"], repo: null, run_dir: "t", dry_run: true, json: true, merge_base: null, skip: null, reason: null, skip_if_tree: null, recheck: false,
      name: null, trailer: [], no_config_trailers: false, keep_worktree: false, keep_workspace: false, while_running: false, timeout_at_least: null, context,
    };
    expect(schemaErrors("pyargs-v1", args)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...args, json: false, merge_base: "abc" })).toEqual([]);
    for (const [key, value] of [["json", "true"], ["json", null], ["merge_base", 1], ["merge_base", false]] as const) {
      expect(schemaErrors("pyargs-v1", { ...args, [key]: value }), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const key of ["json", "merge_base"] as const) {
      const { [key]: _dropped, ...without } = args;
      expect(schemaErrors("pyargs-v1", without), `缺 ${key}`).not.toEqual([]);
    }
    const sha = (digit: string): string => digit.repeat(40);
    const check = { id: "V01", required: true, status: "passed", passed: true, seconds: 1.25, log: ".agent/runs/t/attempt-001/integrations/01/V01.log", reused_from: null };
    const passed = {
      schema_version: "integration-preview.v1", attempt: "t/attempt-001", run_dir: ".agent/runs/t/attempt-001", contract: "t.v1", target: "refs/heads/master",
      base: sha("a"), head: sha("b"), merge_base: sha("a"), landing: "merge", candidate_tree: sha("c"), merged_tree: sha("d"), conflicts: [], checks_reused: null,
      checks: [check], modified_by_checks: [], unexpected_files_by_checks: [], ok: true, reasons: [], record: ".agent/runs/t/attempt-001/integrations/01/integration.json",
    };
    const conflict = { ...passed, merged_tree: null, conflicts: ["src/a.ts"], checks: [], ok: false, reasons: ["候选与当前末端 bbbbbbbbbbbb 冲突：src/a.ts"] };
    const reused = { ...passed, landing: "ff", checks_reused: { record: "checks/02", ended_at: null }, checks: [{ ...check, seconds: null, log: null, reused_from: "checks/02" }] };
    for (const good of [passed, conflict, reused, { ...passed, landing: "cherry-pick", checks: [{ ...check, status: "skipped", passed: null, seconds: null, log: null }] }]) {
      expect(schemaErrors("integration-preview-v1", good), JSON.stringify(good).slice(0, 200)).toEqual([]);
    }
    for (const bad of [{ ...passed, schema_version: "integration-preview.v2" }, { ...passed, landing: "rebase" }, { ...passed, extra: 1 },
      { ...passed, reasons: ["多余的原因"] }, { ...conflict, reasons: [] }, { ...passed, head: "HEAD" }, { ...passed, merged_tree: "" },
      { ...passed, checks: [{ ...check, log_text: "Tests 1 passed" }] }, { ...passed, checks: [{ ...check, seconds: -1 }] }, { ...passed, checks: [{ ...check, passed: "yes" }] },
      { ...passed, checks_reused: { record: "checks/02" } }, { ...passed, conflicts: "src/a.ts" }, { ...passed, ok: "true" }]) {
      expect(schemaErrors("integration-preview-v1", bad), JSON.stringify(bad).slice(0, 200)).not.toEqual([]);
    }
    for (const key of Object.keys(passed)) {
      const { [key as keyof typeof passed]: _dropped, ...without } = passed;
      expect(schemaErrors("integration-preview-v1", without), `缺 ${key}`).not.toEqual([]);
    }
    for (const key of Object.keys(check)) {
      const { [key as keyof typeof check]: _dropped, ...without } = check;
      expect(schemaErrors("integration-preview-v1", { ...passed, checks: [without] }), `检查缺 ${key}`).not.toEqual([]);
    }
  });

  it("启动器参数：合法的过、多键少键与类型不对的不过", () => {
    expect(schemaErrors("pyargs-v1", { command: ["status"], repo: null, task_id: null, json: true })).toEqual([]);
    expect(schemaErrors("pyargs-v1", { command: ["logs", "show"], repo: "C:/r", target: "a", json: false })).toEqual([]);
    expect(schemaErrors("pyargs-v1", { command: ["status"], repo: null, task_id: null, json: true, assess: true })).not.toEqual([]);
    expect(schemaErrors("pyargs-v1", { command: ["logs", "show"], repo: null, json: false })).not.toEqual([]);
    expect(schemaErrors("pyargs-v1", { command: ["logs", "cat"], repo: null, json: false })).not.toEqual([]);
    const ui = { command: ["ui"], repo: "C:/r", desktop: true, assets: null, transcript: [], idle_timeout: null, python: "py", kernel: "pd.py" };
    expect(schemaErrors("pyargs-v1", ui)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...ui, repo: null })).not.toEqual([]); // 调度器总给仓库根目录
    expect(schemaErrors("pyargs-v1", { ...ui, idle_timeout: 1.5 })).not.toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...ui, json: true })).not.toEqual([]);
    const { kernel: _kernel, ...withoutKernel } = ui;
    expect(schemaErrors("pyargs-v1", withoutKernel)).not.toEqual([]);
  });
});

describe("pyargs-v1 与第 ③ 步的切换", () => {
  // 每条转交给 TS 的配置中心命令各一条 argv；Python 的 config_handoff 照真实的 argparse 生成参数，交回的命令路径要盖满
  // TS_CONFIG_COMMANDS，每一份都要过 Schema（Schema 里 config、plugins 的条目由 argparse 生成，缺键、多键都不过）
  const SAMPLES = [
    ["config", "show"], ["config", "validate", "--json"], ["config", "set", "k", "v"], ["config", "unset", "k", "--yes"],
    ["config", "history", "show", "3", "--json"], ["config", "rollback", "2", "--dry-run", "--json"], ["config", "init"],
    ["config", "decisions", "marker", "on"], ["config", "secret", "check", "SOME_NAME"], ["config", "runtime", "list"],
    ["config", "runtime", "scan", "--add"], ["config", "runtime", "add", "pi", "--adapter", "pi", "--command", '["C:/pi.exe"]'],
    ["config", "runtime", "remove", "pi", "--yes"], ["config", "runtime", "probe", "pi", "--json"], ["config", "models", "pi"],
    ["config", "profile", "show"], ["config", "profile", "add", "p", "--runtime", "pi", "--model", "a/b", "--thinking", "high", "--credential-env", "K"],
    ["config", "profile", "edit", "p", "--model", "a/c"], ["config", "profile", "remove", "p"], ["config", "role", "show", "--json"],
    ["config", "role", "set", "scheduler_agent", "p", "--cadence-seconds", "60"], ["config", "preset", "list"], ["config", "preset", "show", "day"],
    ["config", "hub", "show", "--json"], ["config", "hub", "set", "contract", "p", "--fallback", "q", "--yes"],
    ["config", "hub", "unset", "audit", "--dry-run", "--json"], ["config", "hub", "status", "--json"],
    ["config", "hub", "letters", "--task", "T072", "--to", "站主", "--unread", "--last", "5", "--json"], ["config", "hub", "metrics", "--json"],
    ["config", "hub", "turns", "--task", "T072-3-gate-pre", "--last", "5", "--json"],
    ["config", "hub", "reports", "--task", "T072", "--stage", "T072-6-gate-post", "--json"],
    ["config", "hub", "reply", "--task", "T072", "--reply-to", "m", "--decision", "--rework", "2-contract", "--carry", "attempt-001",
      "--facts-checked", "--body-b64", "QQ==", "--dry-run", "--json"],
    ["config", "hub", "stop", "--task", "T072", "--body-b64", "QQ==", "--expect-state", "v1;task=absent", "--json"],
    ["config", "hub", "budget", "--task", "T072", "--attempts", "5", "--reason-b64", "QQ==", "--dry-run", "--json"],
    ["config", "hub", "recheck", "--task", "T072", "--attempt", "attempt-002", "--dry-run", "--json"],
    ["config", "hub", "sweep", "--expect-state", `v1;sweep=${"0".repeat(64)}`, "--json"],
    ["config", "quizs", "providers", "--json"], ["config", "quizs", "live"],
    ["config", "preset", "save", "day", "--description", "d", "--roles", "execution"], ["config", "preset", "use", "day", "--expect-state=v1;config=x"],
    ["config", "preset", "diff", "a", "b"], ["config", "preset", "remove", "day", "--dry-run", "--json"], ["config", "doctor", "--record", "t.v1"],
    ["plugins", "list", "--json"], ["plugins", "show", "x"], ["plugins", "verify"], ["plugins", "enable", "x", "--allow-permission", "a"],
    ["plugins", "disable", "x"],
  ];

  it("启动器为每条命令生成的参数都过 Schema，命令路径盖满转交名单", () => {
    const program = [
      "import json, sys",
      `sys.path.insert(0, ${JSON.stringify(join(REPO, "scripts"))})`,
      "import pi_dispatch as pd",
      "out = []",
      "for argv in json.loads(sys.argv[1]):",
      "    argv = ['--repo', 'C:/r'] + argv",
      "    args = pd.forwarded_command(argv) or pd.build_parser().parse_args(argv)",
      "    out.append(pd.config_handoff(args))",
      "print(json.dumps({'pyargs': out, 'table': sorted(list(path) for path in pd.TS_CONFIG_COMMANDS)}))",
    ].join(String.fromCharCode(10));
    const done = spawnSync(process.env["THEMIS_PYTHON"] ?? "python", ["-c", program, JSON.stringify(SAMPLES)], { encoding: "utf8" });
    expect(done.status, done.stderr).toBe(0);
    const { pyargs, table } = JSON.parse(done.stdout) as { pyargs: (Record<string, unknown> | null)[]; table: string[][] };
    const paths = pyargs.map((item) => (item === null ? null : (item["command"] as string[]).join(" ")));
    expect(paths.filter((item) => item === null), "每条样例都应转交").toEqual([]);
    expect([...new Set(paths)].sort()).toEqual(table.map((path) => path.join(" ")).sort());
    for (const [index, item] of pyargs.entries()) expect(schemaErrors("pyargs-v1", item), SAMPLES[index]?.join(" ")).toEqual([]);
    // 少一个键、多一个键都不过
    const first = pyargs[0] as Record<string, unknown>;
    const { json: _json, ...missing } = first;
    expect(schemaErrors("pyargs-v1", missing)).not.toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...first, extra: 1 })).not.toEqual([]);
  });

  it("config hub letters（第 227 轮）：task、to、last 是字符串或 null，unread 是布尔，四个键都要有", () => {
    const base = { command: ["config", "hub", "letters"], repo: null, task: "T072", to: null, unread: false, last: null, json: true, context: { kit_root: "C:/k", lock_wait_seconds: 5 } };
    expect(schemaErrors("pyargs-v1", base)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...base, task: null, to: "站主", unread: true, last: "5" })).toEqual([]);
    for (const [key, value] of [["task", 72], ["to", 1], ["to", ["站主"]], ["unread", null], ["unread", "true"], ["last", 5], ["last", false]] as const) {
      expect(schemaErrors("pyargs-v1", { ...base, [key]: value }), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const key of ["task", "to", "unread", "last"] as const) {
      const { [key]: _dropped, ...without } = base;
      expect(schemaErrors("pyargs-v1", without), `缺 ${key}`).not.toEqual([]);
    }
  });

  it("config hub metrics（第 228 轮）：只交 repo 与 json，json 是布尔；多一个键、缺 json 都不过", () => {
    const base = { command: ["config", "hub", "metrics"], repo: null, json: true, context: { kit_root: "C:/k", lock_wait_seconds: 5 } };
    expect(schemaErrors("pyargs-v1", base)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...base, repo: "C:/r", json: false })).toEqual([]);
    for (const [key, value] of [["json", "true"], ["json", null], ["repo", 1], ["task", "T072"]] as const) {
      expect(schemaErrors("pyargs-v1", { ...base, [key]: value }), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    const { json: _json, ...without } = base;
    expect(schemaErrors("pyargs-v1", without), "缺 json").not.toEqual([]);
  });

  it("config hub turns（第 236 轮）：task 是字符串，last 是字符串或 null，json 是布尔；多一个键、缺哪个都不过", () => {
    const base = { command: ["config", "hub", "turns"], repo: null, task: "T072", last: null, json: true, context: { kit_root: "C:/k", lock_wait_seconds: 5 } };
    expect(schemaErrors("pyargs-v1", base)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...base, repo: "C:/r", task: "T072-3j-jev", last: "5", json: false })).toEqual([]);
    for (const [key, value] of [["task", null], ["task", 72], ["last", 5], ["last", false], ["json", "true"], ["to", "站主"]] as const) {
      expect(schemaErrors("pyargs-v1", { ...base, [key]: value }), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const key of ["task", "last", "json"] as const) {
      const { [key]: _dropped, ...without } = base;
      expect(schemaErrors("pyargs-v1", without), `缺 ${key}`).not.toEqual([]);
    }
  });

  it("config hub reports（第 240 轮）：task 是字符串，stage 是字符串或 null，json 是布尔；多一个键、缺哪个都不过", () => {
    const base = { command: ["config", "hub", "reports"], repo: null, task: "T072", stage: null, json: true, context: { kit_root: "C:/k", lock_wait_seconds: 5 } };
    expect(schemaErrors("pyargs-v1", base)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...base, repo: "C:/r", stage: "T072-6-gate-post", json: false })).toEqual([]);
    for (const [key, value] of [["task", null], ["task", 72], ["stage", 6], ["stage", false], ["json", "true"], ["last", null]] as const) {
      expect(schemaErrors("pyargs-v1", { ...base, [key]: value }), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const key of ["task", "stage", "json"] as const) {
      const { [key]: _dropped, ...without } = base;
      expect(schemaErrors("pyargs-v1", without), `缺 ${key}`).not.toEqual([]);
    }
  });

  it("hub-reports-v1（第 240 轮）：阶段、报告、证据与变异的形状；目录不在的阶段 report、state、mutation 是 null；多键少键都不过", () => {
    const report = { text: "# 报告", bytes: 9, truncated: false };
    const file = { name: "report.md", bytes: 9, modified_at: "2026-12-03T06:40:00Z" };
    const mutation = { record: "evidence/mutate-20261203T060102037365Z/mutations.json", caught: 2, missed: 0, skipped: 0, error: null,
      results: [{ id: "M01", name: "去掉检查", status: "caught" }, { id: "M02", name: null, status: null }] };
    const stage = {
      stage: "T072-6-gate-post", worker: "gate-sonnet", exists: true, report, report_history: 1, state: null, files: [file],
      evidence: [{ path: "mutate-20261203T060102037365Z/M01.log", bytes: 0, modified_at: "2026-12-03T06:40:00Z" }], mutation,
    };
    const absent = { ...stage, stage: "T072-6j-jev", worker: "jev-judge", exists: false, report: null, report_history: 0, state: null, files: [], evidence: [], mutation: null };
    const coordinator = { ...absent, stage: "T072", worker: "womovie-c8", exists: true, state: { ...report, truncated: true } };
    const oracle = { ref: "refs/themis/oracle/t072-x/v1", version: 1, commit: "a".repeat(40), committed_at: "2026-12-03T06:00:00Z", gate_file: "tests/test_gate_t072_baseline.py" };
    const doc = { schema_version: "hub-reports.v1", task: "T072", slug: "x", oracles: [oracle], coordinator, stages: [stage, absent] };
    expect(schemaErrors("hub-reports-v1", doc)).toEqual([]);
    expect(schemaErrors("hub-reports-v1", { ...doc, slug: null, oracles: [], coordinator: null, stages: [stage] })).toEqual([]);
    expect(schemaErrors("hub-reports-v1", { ...doc, oracles: [{ ...oracle, committed_at: null }] })).toEqual([]);
    const bad: unknown[] = [
      { ...doc, schema_version: "hub-reports.v2" }, { ...doc, task: "T72" }, { ...doc, slug: 1 }, { ...doc, extra: 1 },
      { ...doc, oracles: [{ ...oracle, version: "1" }] }, { ...doc, oracles: [{ ...oracle, extra: 1 }] },
      { ...doc, stages: [{ ...stage, report: { ...report, truncated: "否" } }] }, { ...doc, stages: [{ ...stage, report: { text: "x", bytes: 1 } }] },
      { ...doc, stages: [{ ...stage, report_history: -1 }] }, { ...doc, stages: [{ ...stage, files: [{ ...file, modified_at: "昨天" }] }] },
      { ...doc, stages: [{ ...stage, evidence: [{ name: "M01.log", bytes: 0, modified_at: "2026-12-03T06:40:00Z" }] }] },
      { ...doc, stages: [{ ...stage, mutation: { ...mutation, caught: "2" } }] }, { ...doc, stages: [{ ...stage, mutation: { ...mutation, results: [{ id: "M01" }] } }] },
      { ...doc, stages: [{ ...stage, worker: 1 }] }, { ...doc, coordinator: "womovie-c8" },
    ];
    for (const value of bad) expect(schemaErrors("hub-reports-v1", value), JSON.stringify(value).slice(0, 200)).not.toEqual([]);
    for (const key of Object.keys(doc)) {
      const { [key as keyof typeof doc]: _dropped, ...without } = doc;
      expect(schemaErrors("hub-reports-v1", without), `缺 ${key}`).not.toEqual([]);
    }
    for (const key of Object.keys(stage)) {
      const { [key as keyof typeof stage]: _dropped, ...without } = stage;
      expect(schemaErrors("hub-reports-v1", { ...doc, stages: [without] }), `阶段缺 ${key}`).not.toEqual([]);
    }
  });

  it("config hub reply（第 231 轮）：task、reply_to、body_b64 是字符串，rework、carry、expect_state 是字符串或 null，四个开关是布尔；缺哪个都不过", () => {
    const base = {
      command: ["config", "hub", "reply"], repo: null, task: "T072", reply_to: "m", decision: false, no_decision: false, rework: null, carry: null,
      facts_checked: false, body_b64: "QQ==", dry_run: true, expect_state: null, json: true, context: { kit_root: "C:/k", lock_wait_seconds: 5 },
    };
    expect(schemaErrors("pyargs-v1", base)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...base, rework: "2-contract", carry: "attempt-001", dry_run: false, expect_state: "v1;letter=absent" })).toEqual([]);
    for (const [key, value] of [["task", null], ["reply_to", null], ["body_b64", null], ["decision", "true"], ["no_decision", null], ["facts_checked", 1],
      ["dry_run", null], ["json", "true"], ["rework", 2], ["carry", false], ["expect_state", 4], ["to", "站主"]] as const) {
      expect(schemaErrors("pyargs-v1", { ...base, [key]: value }), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const key of ["task", "reply_to", "decision", "no_decision", "rework", "carry", "facts_checked", "body_b64", "dry_run", "expect_state", "json"] as const) {
      const { [key]: _dropped, ...without } = base;
      expect(schemaErrors("pyargs-v1", without), `缺 ${key}`).not.toEqual([]);
    }
  });

  it("config hub stop 与 config hub budget（第 234 轮）：task、body_b64、reason_b64 是字符串，attempts 是整数，expect_state 是字符串或 null，开关是布尔；budget 的 context 另带 executable；缺哪个、多一个都不过", () => {
    const context = { kit_root: "C:/k", lock_wait_seconds: 5 };
    const stop = { command: ["config", "hub", "stop"], repo: null, task: "T072", body_b64: "QQ==", dry_run: true, expect_state: null, json: true, context };
    const budget = {
      command: ["config", "hub", "budget"], repo: null, task: "T072", attempts: 5, reason_b64: "QQ==", dry_run: false, expect_state: "v1;task=absent", json: false,
      context: { ...context, executable: "C:/py/python.exe" },
    };
    expect(schemaErrors("pyargs-v1", stop)).toEqual([]);
    expect(schemaErrors("pyargs-v1", budget)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...budget, context }), "budget 的 context 缺 executable").not.toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...stop, context: budget.context }), "stop 的 context 不带 executable").not.toEqual([]);
    for (const [key, value] of [["task", null], ["body_b64", null], ["dry_run", "true"], ["expect_state", 4], ["json", null], ["reply_to", "m"], ["attempts", 5]] as const) {
      expect(schemaErrors("pyargs-v1", { ...stop, [key]: value }), `stop 的 ${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const [key, value] of [["attempts", "5"], ["attempts", 5.5], ["attempts", null], ["reason_b64", null], ["dry_run", 1], ["body_b64", "QQ=="]] as const) {
      expect(schemaErrors("pyargs-v1", { ...budget, [key]: value }), `budget 的 ${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const key of ["task", "body_b64", "dry_run", "expect_state", "json"] as const) {
      const { [key]: _dropped, ...without } = stop;
      expect(schemaErrors("pyargs-v1", without), `stop 缺 ${key}`).not.toEqual([]);
    }
    for (const key of ["task", "attempts", "reason_b64", "dry_run", "expect_state", "json"] as const) {
      const { [key]: _dropped, ...without } = budget;
      expect(schemaErrors("pyargs-v1", without), `budget 缺 ${key}`).not.toEqual([]);
    }
  });

  it("config hub recheck 与 config hub sweep（第 239 轮）：task 是字符串，attempt 是字符串或 null，expect_state 是字符串或 null，开关是布尔；recheck 的 context 另带 executable；缺哪个、多一个都不过", () => {
    const context = { kit_root: "C:/k", lock_wait_seconds: 5 };
    const recheck = {
      command: ["config", "hub", "recheck"], repo: null, task: "T072", attempt: "attempt-002", dry_run: true, expect_state: null, json: true,
      context: { ...context, executable: "C:/py/python.exe" },
    };
    const sweep = { command: ["config", "hub", "sweep"], repo: "C:/r", dry_run: false, expect_state: `v1;sweep=${"0".repeat(64)}`, json: false, context };
    expect(schemaErrors("pyargs-v1", recheck)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...recheck, attempt: null }), "没给 --attempt").toEqual([]);
    expect(schemaErrors("pyargs-v1", sweep)).toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...recheck, context }), "recheck 的 context 缺 executable").not.toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...sweep, context: recheck.context }), "sweep 的 context 不带 executable").not.toEqual([]);
    for (const [key, value] of [["task", null], ["attempt", 2], ["dry_run", "true"], ["expect_state", 4], ["json", null], ["attempts", 5]] as const) {
      expect(schemaErrors("pyargs-v1", { ...recheck, [key]: value }), `recheck 的 ${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const [key, value] of [["dry_run", 1], ["expect_state", false], ["json", "yes"], ["task", "T072"]] as const) {
      expect(schemaErrors("pyargs-v1", { ...sweep, [key]: value }), `sweep 的 ${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    for (const key of ["task", "attempt", "dry_run", "expect_state", "json", "context"] as const) {
      const { [key]: _dropped, ...without } = recheck;
      expect(schemaErrors("pyargs-v1", without), `recheck 缺 ${key}`).not.toEqual([]);
    }
    for (const key of ["repo", "dry_run", "expect_state", "json", "context"] as const) {
      const { [key]: _dropped, ...without } = sweep;
      expect(schemaErrors("pyargs-v1", without), `sweep 缺 ${key}`).not.toEqual([]);
    }
  });
});

describe("pyargs-v1 与第 ④ 步的切换", () => {
  // 每条调度器命令一条最简的、一条选项给全的；Python 的 dispatcher_handoff 照真实的 argparse 生成参数（context 是本机的），
  // 交回的命令路径要盖满 TS_DISPATCHER_COMMANDS，每一份都过 Schema
  const SAMPLES = [
    ["doctor"], ["doctor", "--provider", "p", "--model", "m", "--thinking", "high", "--out", "o.json", "--probe-decisions"],
    ["smoke", "--provider", "p", "--model", "m"], ["smoke", "--provider", "p", "--model", "m", "--thinking", "low", "--timeout", "9", "--out", "o", "--keep"],
    ["smoke", "--provider", "p", "--model", "m", "--json", "--dry-run"],
    ["validate", "t.v1"], ["derive-json", "t.v1"], ["derive-json", "t.v1", "--title", "T", "--force", "--print"],
    ["baseline", "t.v1"], ["baseline", "t.v1", "--only", "V01", "--keep-workspace"], ["prepare", "t.v1"],
    ["run", "t"], ["run", "t", "--timeout", "5"], ["collect", "t"], ["collect", "t", "--recover"],
    ["check", "t"], ["check", "t", "--only", "V01", "--fresh", "--keep-workspace"], ["check", "t", "--timeout-at-least", "R01=2700"],
    ["mutate", "--spec", "s.json"], ["mutate", "t", "--spec", "s.json", "--keep-workspace", "--tree", "x", "--out", "o", "--check-anchors"],
    ["wait", "t"], ["wait", "t", "--timeout", "5", "--interval", "1.5", "--assess", "--assess-interval", "2"],
    ["sync-adapters"], ["sync-adapters", "--check"],
    ["verdict", "t", "--verdict", "PASS", "--review", "r.md"],
    ["verdict", "t", "--verdict", "REVISE", "--review", "r.md", "--class", "EXECUTION_ERROR", "--waive", "G2=x", "--waive", "G3=y",
      "--decided-by", "me", "--human-minutes", "1.5", "--note", "n"],
    ["status", "--assess"], ["status", "t1", "--json", "--assess"], ["decisions"], ["decisions", "replay"], ["decisions", "replay", "t1", "--json", "--out", "o"],
    ["release-check"], ["release-check", "--allow", "a", "--allow", "b", "--denylist", "d.txt"], ["metrics"], ["metrics", "--out", "o.json"],
    ["branch", "t"], ["branch", "t", "--name", "n", "--rework", "--trailer", "K: v", "--no-config-trailers"],
    ["review-draft", "t"], ["review-draft", "t", "--out", "r.md", "--force"],
    ["integrate", "t"], ["integrate", "t", "--dry-run", "--skip", "V01", "--reason", "r", "--skip-if-tree", "x", "--recheck", "--name", "n",
      "--trailer", "K: v", "--no-config-trailers", "--keep-worktree", "--keep-workspace", "--while-running", "--timeout-at-least", "R01=2700",
      "--timeout-at-least", "R02=1800"],
    ["integrate", "t", "--dry-run", "--json", "--merge-base", "abc"],
    ["mark", "t", "ABANDONED"], ["mark", "t", "INTEGRATED", "--ref", "abc", "--reason", "r", "--force"], ["cleanup", "t"], ["cleanup", "t", "--force"],
  ];

  it("启动器为每条命令生成的参数都过 Schema，命令路径盖满转交名单", () => {
    const program = [
      "import json, sys",
      `sys.path.insert(0, ${JSON.stringify(join(REPO, "scripts"))})`,
      "import pi_dispatch as pd",
      "impl = {'readonly': 'ts', 'config': 'ts', 'dispatcher': 'ts', 'hub': 'python'}",
      "out = [pd.dispatcher_handoff(pd.build_parser().parse_args(['--repo', 'C:/r'] + argv), impl) for argv in json.loads(sys.argv[1])]",
      "print(json.dumps({'pyargs': out, 'table': sorted(list(path) for path in pd.TS_DISPATCHER_COMMANDS)}))",
    ].join(String.fromCharCode(10));
    const done = spawnSync(process.env["THEMIS_PYTHON"] ?? "python", ["-c", program, JSON.stringify(SAMPLES)], { encoding: "utf8" });
    expect(done.status, done.stderr).toBe(0);
    const { pyargs, table } = JSON.parse(done.stdout) as { pyargs: (Record<string, unknown> | null)[]; table: string[][] };
    const paths = pyargs.map((item) => (item === null ? null : (item["command"] as string[]).join(" ")));
    expect(paths.filter((item) => item === null), "每条样例都应转交").toEqual([]);
    expect([...new Set(paths)].sort()).toEqual(table.map((path) => path.join(" ")).sort());
    for (const [index, item] of pyargs.entries()) expect(schemaErrors("pyargs-v1", item), SAMPLES[index]?.join(" ")).toEqual([]);
    // 少 context、context 少一项、多一个键都不过
    const first = pyargs[0] as Record<string, unknown>;
    const { context, ...bare } = first;
    expect(schemaErrors("pyargs-v1", bare)).not.toEqual([]);
    const { machine: _machine, ...partial } = context as Record<string, unknown>;
    expect(schemaErrors("pyargs-v1", { ...first, context: partial })).not.toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...first, extra: 1 })).not.toEqual([]);
  });
});

describe("pyargs-v1 与 hub 的转交（⑤j3）", () => {
  // 样例不手写：照 kit_hub.build_parser 的每个叶子机械生成两条（只给必填的；选项全给，互斥的只取第一个），经真的 parse_args 与
  // kit_hub.hub_handoff 生成参数。交回的命令路径要盖满 kit_hub.HUB_COMMANDS，也要与 TS 的 HUB_COMMANDS 一致；每一份都过 Schema。
  // Schema 里 hub 的条目照 HUB_COMMANDS 生成之后按手写文件维护，分支数要正好等于路径数，不留没人用的旧分支
  const PROGRAM = [
    "import argparse, json, sys",
    `sys.path.insert(0, ${JSON.stringify(join(REPO, "scripts"))})`,
    "import kit_hub",
    "impl = {'readonly': 'ts', 'config': 'ts', 'dispatcher': 'ts', 'hub': 'ts'}",
    "def leaves(parser, path):",
    "    subs = [action for action in parser._actions if isinstance(action, argparse._SubParsersAction)]",
    "    if not subs:",
    "        yield path, parser",
    "    for sub in subs:",
    "        for name, child in sub.choices.items():",
    "            yield from leaves(child, path + [name])",
    "def argv_for(path, parser, full):",
    "    skipped = {id(action) for group in parser._mutually_exclusive_groups for action in group._group_actions[1:]}",
    "    options, positionals = [], []",
    "    for action in parser._actions:",
    "        if isinstance(action, argparse._HelpAction) or id(action) in skipped:",
    "            continue",
    "        if not action.option_strings:",
    "            positionals += ['--', 'git', 'status'] if action.nargs == argparse.REMAINDER else ['x']",
    "        elif action.required or full:",
    "            options.append(action.option_strings[0])",
    "            if not isinstance(action, argparse._StoreTrueAction):",
    "                options.append(str(list(action.choices)[0]) if action.choices else '1' if action.type in (int, float) else 'x')",
    "    return path + options + positionals",
    "out = []",
    "for path, parser in leaves(kit_hub.build_parser(), []):",
    "    for full in (False, True):",
    "        argv = argv_for(path, parser, full)",
    "        out.append({'argv': argv, 'pyargs': kit_hub.hub_handoff(kit_hub.build_parser().parse_args(['--repo', 'C:/r'] + argv), impl)})",
    "print(json.dumps({'samples': out, 'table': sorted(list(path) for path, _keys in kit_hub.HUB_COMMANDS.values())}))",
  ].join(String.fromCharCode(10));

  it("启动器为每条命令生成的参数都过 Schema，命令路径盖满两边的转交名单，Schema 的 hub 分支正好这么多", async () => {
    const done = spawnSync(process.env["THEMIS_PYTHON"] ?? "python", ["-c", PROGRAM], { encoding: "utf8" });
    expect(done.status, done.stderr).toBe(0);
    const { samples, table } = JSON.parse(done.stdout) as { samples: { argv: string[]; pyargs: Record<string, unknown> }[]; table: string[][] };
    const { HUB_COMMANDS } = await import("@themis/hub/cli");
    const paths = samples.map((item) => (item.pyargs["command"] as string[]).join(" "));
    expect([...new Set(paths)].sort()).toEqual(table.map((path) => ["hub", ...path].join(" ")).sort());
    expect([...HUB_COMMANDS.keys()].sort()).toEqual(table.map((path) => path.join(" ")).sort());
    for (const item of samples) expect(schemaErrors("pyargs-v1", item.pyargs), item.argv.join(" ")).toEqual([]);
    const schema = JSON.parse(readFileSync(join(CONTRACT_SCHEMAS, "pyargs-v1.schema.json"), "utf8")) as { oneOf: { properties: { command: { const?: string[] } } }[] };
    expect(schema.oneOf.filter((branch) => branch.properties.command.const?.[0] === "hub").length).toBe(table.length);
    // namespace 少一个键、多一个键，context 少 executable 或 kit_hub，命令不带 hub 前缀，都不过
    const first = samples.find((item) => item.argv.slice(0, 2).join(" ") === "task new")?.pyargs as {
      command: string[]; namespace: Record<string, unknown>; context: Record<string, unknown> };
    const { slug: _slug, ...missing } = first.namespace;
    expect(schemaErrors("pyargs-v1", { ...first, namespace: missing })).not.toEqual([]);
    expect(schemaErrors("pyargs-v1", { ...first, namespace: { ...first.namespace, extra: 1 } })).not.toEqual([]);
    for (const key of ["executable", "kit_hub"]) {
      const { [key]: _dropped, ...partial } = first.context;
      expect(schemaErrors("pyargs-v1", { ...first, context: partial }), key).not.toEqual([]);
    }
    expect(schemaErrors("pyargs-v1", { ...first, command: first.command.slice(1) })).not.toEqual([]);
  });
});
