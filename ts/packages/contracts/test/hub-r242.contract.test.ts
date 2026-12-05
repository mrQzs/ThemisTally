// 第 242 轮的契约（候选 #129、#130、#128）：执行端一开头就撞上环境类错误、候选为空、没有执行报告时不进车道、attempt 记成环境失败不占预算，照工人回合的
// 退避重开，连着 3 次写阻塞信；站主带令牌追加预算碰上 runner 或执行端正在办就排队，runner 在两步之间取走、照原规则重核，结项或停止时作废；supervisor
// 退出前留下 supervisor.exited，下一个补记没留下记录的那一个，并重排它留下的、进程已不在的车道作业。
//   pytest 的场景：tests/test_kit_hub.py 里第 242 轮的五条用例（Engine.step 的环境失败三次、换了合同版本重新数、take_budget_queue 的取走与重核、cmd_send 停止、
//   Engine.handle_pass 结项、cmd_task_close 接手结项时作废）。改状态的照调用当时记（同 ⑤e2b、⑤i）；用例当时换掉的内层函数照记录注入；纯函数只比参数与
//   结果；三边重放。变异清单 hub-r242.ts.json 照这一份挑。
//   手写的边界：exec_env_failure 的各种 attempt 目录，环境失败之后执行端真跑了（dispatch_attempt 清掉连着的失败记录），budget_drift、task_facts 的各种值；cmd_run 起 supervisor 的三种情形（空闲退出、内核变了自重启、
//   上一个 supervisor 留下心跳与车道作业），账本里进程自己的 pid 照 pidNormalized 换成占位，stdout 一并比。
// 不写转义序列。
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { Hub, canonicalState } from "@themis/hub/mailbox";
import { newTaskState } from "@themis/hub/taskstate";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { BASE_FILES, BOX, value } from "./engine-fixtures.ts";
import { AT, LF, agreeFlow, flow, pd, py, returned, scene, tsAfter, written } from "./flow-fixtures.ts";
import { IMPLS, PYTHON, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, removeDir, runAgreeing, runBatch, runProbe, scratchDir, shortOf } from "./harness.ts";
import { put, removeCreated, tempDir } from "./repo-fixtures.ts";
import { pidNormalized } from "./runner-fixtures.ts";

const ROOT = scratchDir("r242");
afterAll(() => {
  removeDir(ROOT);
  removeCreated();
});

const valueOf = (result: ProbeResult | undefined): PyValue => fromTagged(result?.["value"] as Tagged);

const TESTS = [
  "test_an_exec_turn_cut_off_by_the_network_skips_the_checks_and_does_not_use_an_attempt", "test_a_queued_budget_raise_is_taken_between_steps_and_checked_again",
  "test_a_queued_budget_raise_is_voided_when_the_task_stops_or_closes", "test_a_queued_budget_raise_is_voided_when_the_owner_closes_the_task",
  "test_an_env_failure_under_a_new_contract_version_starts_the_count_again",
];
const FLOW = ["Engine.step", "take_budget_queue", "cmd_send", "Engine.handle_pass", "cmd_task_close"];
const SNAPSHOT: string[] = [];
const PURE = ["task_facts", "budget_contract_facts"];

/** 样本里的 seen 与常量是 PyValue（Map、bigint），换回请求里的普通 JSON（同 hub-engine）。 */
function plainJson(item: PyValue | undefined): unknown {
  if (item instanceof Map) return Object.fromEntries([...item].map(([key, entry]) => [String(key), plainJson(entry)]));
  if (Array.isArray(item)) return item.map(plainJson);
  return typeof item === "bigint" ? Number(item) : item ?? null;
}

interface Call {
  readonly test: string;
  readonly fn: string;
  readonly skip: string | null;
  readonly result: unknown;
  readonly request: ProbeRequest;
}

let sampled: Call[] | null = null;
/** 采一次样（几个 it 共用）：流程函数照 ⑤e2b、⑤i 记，纯函数只记参数与结果。 */
function samples(): Call[] {
  if (sampled !== null) return sampled;
  const python = (valueOf(runProbe(PYTHON, { op: "hub.contract", fn: "kernel_pytest", args: [] })) as string[])[0] as string;
  mkdirSync(ROOT, { recursive: true });
  const tmp = mkdtempSync(join(ROOT, "samples-")); // 每次新建：上一次采到一半失败时留下的只读 git 对象不挡路
  const recorded = runProbe(PYTHON, {
    op: "hub.audit_samples", tests: TESTS, functions: [...FLOW, ...SNAPSHOT, ...PURE], flow_functions: FLOW, snapshot_functions: SNAPSHOT, tmp,
  }, 900_000);
  expect(recorded.ok, JSON.stringify(recorded).slice(0, 2000)).toBe(true);
  const recordedValue = valueOf(recorded) as PyDict;
  expect(recordedValue.get("skipped")).toEqual([]);
  sampled = (recordedValue.get("calls") as PyDict[]).map((item) => {
    const fn = item.get("fn") as string;
    const args = (item.get("args") as PyValue[]).map(toTagged);
    const restores = item.has("restores") ? JSON.parse(item.get("restores") as string) : [];
    const request: ProbeRequest = FLOW.includes(fn)
      ? {
        op: "hub.contract_flow", fn, args, restores, roots: item.get("roots"), fresh: item.get("fresh"), pin: Number(item.get("pin")), replaced: item.get("replaced"),
        inner: JSON.parse(item.get("inner") as string), python, ts_alias: item.get("ts_alias") ?? null, state_seen: plainJson(item.get("state_seen")),
        fake_engine: item.get("fake_engine") ?? null, constants: plainJson(item.get("constants")), self_pid: Number(item.get("self_pid") ?? 0),
        ...(item.has("inputs") ? { inputs: plainJson(item.get("inputs")), absent: plainJson(item.get("absent")), stdin: item.get("stdin") ?? null } : {}),
        ...JSON.parse((item.get("overrides") as string | undefined) ?? "{}"),
      }
      : { op: "hub.contract", fn, args, restores };
    return {
      test: item.get("test") as string, fn, skip: (item.get("skip") as string | undefined) ?? null, result: JSON.parse(item.get("result") as string) as unknown, request,
    };
  });
  return sampled;
}

/** 三边重放 calls，每一次都要与当时的结果相同；交回不同的几处。 */
function replay(calls: readonly Call[]): void {
  const requests = calls.map((item) => item.request);
  for (const impl of IMPLS) {
    const results = runBatch(impl, requests, REPLAY_TIMEOUT);
    const now = (at: number): unknown => (calls[at]?.request["op"] === "hub.contract_flow" ? results[at]?.["value"] : results[at]);
    const bad = calls.map((_, at) => at).filter((at) => JSON.stringify(now(at)) !== JSON.stringify(calls[at]?.result));
    const shown = bad.slice(0, 2).map((at) => ({ at, test: calls[at]?.test, fn: calls[at]?.fn, then: calls[at]?.result, replay: results[at] }));
    expect(JSON.stringify(shown).slice(0, 8000), `${impl.name} 与当时的结果不同（共 ${bad.length} 处）`).toBe("[]");
  }
}

const tally = (items: readonly string[]): Record<string, number> =>
  Object.fromEntries([...new Set(items)].sort().map((key) => [key, items.filter((item) => item === key).length]));

describe("第 242 轮：pytest 的场景（样例只有 tests/test_kit_hub.py 里第 242 轮的五条）", () => {
  it("改状态的五个函数：放回调用当时的快照、照记录注入后三边重放，交回值、ts、文件、账本、git 状态、stdout 与调用之后的参数都与当时的结果相同", () => {
    const all = samples().filter((item) => FLOW.includes(item.fn));
    // Engine.step：环境失败两次扣信、第三次写阻塞信，换了合同版本之后的环境失败从 1 起算；take_budget_queue：执行端在办留着、只变了执行端的进度照新状态追加、没有待办、变了别的不追加、
    // 已用的多了重核不过；cmd_send：停止时作废；Engine.handle_pass：结项时作废；cmd_task_close：接手结项时作废
    expect(shortOf(tally(all.map((item) => item.fn)), { "Engine.handle_pass": 1, "Engine.step": 5, cmd_send: 1, cmd_task_close: 1, take_budget_queue: 5 }),
      "各函数的顶层调用次数：低于下限的").toEqual([]);
    expect(all.filter((item) => item.skip !== null).map((item) => [item.test, item.fn, item.skip]), "采样器标的 skip").toEqual([]);
    const inner = all.flatMap((item) => item.request["inner"] as { fn: string }[]);
    // run_pd：五次 prepare、run、mark，追加预算的 derive-json 与 validate；finalize、tidy_finished：结项与接手结项
    expect(shortOf(tally(inner.map((entry) => entry.fn)), { finalize: 1, run_pd: 17, tidy_finished: 2 }), "注入的内层调用：低于下限的").toEqual([]);
    replay(all);
  }, 1_800_000);

  it("纯函数：三边重放，逐字与当时的结果相同", () => {
    const calls = samples().filter((item) => !FLOW.includes(item.fn));
    const counts = tally(calls.map((item) => item.fn));
    expect(JSON.stringify(shortOf(counts, { budget_contract_facts: 2, task_facts: 2 })), `各函数的顶层调用次数：低于下限的（全部：${JSON.stringify(counts)}）`).toBe("[]");
    replay(calls);
  }, 1_800_000);
});

describe("第 242 轮：手写的边界（三边逐字比，报错比类型与文字）", () => {
  const call = (fn: string, args: PyValue[]): ProbeRequest => ({ op: "hub.contract", fn, args: args.map(toTagged) });
  const agree = (requests: readonly ProbeRequest[]): PyValue[] => {
    const { python, mismatches } = runAgreeing(requests);
    expect(mismatches.slice(0, 3), `共 ${mismatches.length} 条不一致`).toEqual([]);
    return python.map((result) => (result?.["ok"] ? fromTagged(result["value"] as Tagged) : `${result?.["error"]}: ${result?.["message"]}`));
  };
  const env = (errorClass: unknown, exitCode: unknown = 4): Map<string, PyValue> => new Map([["error_class", py(errorClass)], ["exit_code", py(exitCode)]]);

  it("exec_env_failure：九种环境类错误、单次输出上限、别的类别、候选不为空或不在或是目录、交了报告、收集出错、quizs 段与摘要的各种坏法", () => {
    interface Attempt {
      summary?: string;
      patch?: string | null;
      patchDir?: boolean;
      report?: boolean;
      observations?: string;
    }
    const attempt = (given: Attempt): string => {
      const root = tempDir("r242-attempt");
      if (given.summary !== undefined) writeFileSync(join(root, "events-summary.json"), given.summary);
      if (given.patchDir) mkdirSync(join(root, "candidate.patch"));
      else if (given.patch !== null) writeFileSync(join(root, "candidate.patch"), given.patch ?? "");
      if (given.report) writeFileSync(join(root, "executor-report.json"), "{}");
      if (given.observations !== undefined) writeFileSync(join(root, "observations.json"), given.observations);
      return root;
    };
    const quizs = (fields: Record<string, unknown>): string => JSON.stringify({ quizs: fields });
    const cut = quizs({ error_class: "UPSTREAM_CONNECTION", exit_code: 4 });
    const classes = ["UPSTREAM_CONNECTION", "UPSTREAM", "TIMEOUT", "PROVIDER_CLOSED", "PROVIDER_FORMAT", "RATE_LIMIT", "QUOTA", "PROVIDER_QUEUE_FULL", "QUEUE_TIMEOUT"];
    const shown = agree([
      ...classes.map((name) => attempt({ summary: quizs({ error_class: name, exit_code: 3 }) })),
      attempt({ summary: quizs({ error_class: "UPSTREAM", exit_code: 4, reason: "OUTPUT_TOKEN_LIMIT" }) }),
      attempt({ summary: quizs({ error_class: "UPSTREAM", exit_code: 4, reason: "overloaded" }) }),
      ...["AUTH", "BILLING", "PROVIDER_CAPACITY_MISMATCH", "TOOL_ERROR", "BUDGET_TIME", "upstream_connection"].map((name) => attempt({ summary: quizs({ error_class: name }) })),
      attempt({ summary: quizs({ error_class: ["UPSTREAM"] }) }), attempt({ summary: quizs({ exit_code: 4 }) }),
      attempt({ summary: cut, patch: "x" }), attempt({ summary: cut, patch: null }), attempt({ summary: cut, patchDir: true }), attempt({ summary: cut, report: true }),
      attempt({ summary: cut, observations: JSON.stringify({ collect_errors: ["写不出"] }) }), attempt({ summary: cut, observations: JSON.stringify({ collect_errors: [] }) }),
      attempt({ summary: cut, observations: "" }),
      attempt({ summary: JSON.stringify({ quizs: [1] }) }), attempt({ summary: JSON.stringify({ quizs: null }) }), attempt({ summary: "" }), attempt({}),
      attempt({ summary: quizs({ error_class: "RATE_LIMIT", exit_code: "3" }) }), attempt({ summary: quizs({ error_class: "QUOTA" }) }),
      attempt({ summary: "[1]" }), attempt({ summary: "{" }), attempt({ summary: cut, observations: "[1]" }),
    ].map((root) => call("exec_env_failure", [root])));
    expect(shown.slice(0, 9)).toEqual(classes.map((name) => env(name, 3)));
    expect(shown.slice(9, 11)).toEqual([null, env("UPSTREAM")]);
    expect(shown.slice(11, 19)).toEqual(Array(8).fill(null));
    expect(shown.slice(19, 23)).toEqual([null, null, null, null]);
    expect(shown.slice(23, 26)).toEqual([null, env("UPSTREAM_CONNECTION"), env("UPSTREAM_CONNECTION")]);
    expect(shown.slice(26, 30)).toEqual([null, null, null, null]);
    expect(shown.slice(30, 32)).toEqual([env("RATE_LIMIT", "3"), env("QUOTA", null)]);
    expect(String(shown[32])).toBe("AttributeError: 'list' object has no attribute 'get'");
    expect(String(shown[33])).toMatch(/^JSONDecodeError: /);
    expect(String(shown[34])).toBe("AttributeError: 'list' object has no attribute 'get'");
  });

  it("budget_usage、attempts_left：环境失败（ABANDONED、reason 以 env_failed 打头）的 attempt 不占预算也不算墙钟；别的结论、别的理由、坏的 state.json 照算", () => {
    const repo = tempDir("r242-usage");
    put(repo, ".agent/plans/t001-doc.v2.json", JSON.stringify({ budget: { max_attempts_total: 4 } }));
    const attempt = (name: string, state: string | null, wall = 100): void => {
      put(repo, `.agent/runs/t001-doc/${name}/claim/reservation.json`, "{}");
      put(repo, `.agent/runs/t001-doc/${name}/run.json`, JSON.stringify({ wall_seconds: wall }));
      if (state !== null) put(repo, `.agent/runs/t001-doc/${name}/state.json`, state);
    };
    const record = (state: unknown, reason: unknown): string => JSON.stringify({ state, reason });
    attempt("attempt-001", record("ABANDONED", "env_failed：UPSTREAM_CONNECTION（quizs 退出码 4），候选为空、没有执行报告"), 47);
    attempt("attempt-002", record("ABANDONED", "env_failedX"), 30);
    attempt("attempt-003", record("ABANDONED", "站主放弃：env_failed"));
    attempt("attempt-004", record("REVISE", "env_failed：TIMEOUT"));
    attempt("attempt-005", record("ABANDONED", 5));
    attempt("attempt-006", "[1]");
    attempt("attempt-007", null);
    const ts = py({ task: "T001", contract_task: "t001-doc", contract: { key: "t001-doc.v2" } }) as PyDict;
    const shown = agree([{ ...call("budget_usage", [repo, ts]), op: "hub.prompt" }, call("attempts_left", [repo, ts])]);
    expect(shown[0]).toEqual(new Map<string, PyValue>([["attempts_started", 5n], ["wall_seconds_used", 500]])); // 墙钟是 float
    expect(shown[1]).toBe(-1n);
  });

  it("task_facts、budget_contract_facts、budget_drift：不是对象、缺阶段、阶段不是对象；合同没写、JSON 没有 Budget；只变了执行端的进度、变了别的、缺项", () => {
    const repo = tempDir("r242-facts");
    put(repo, ".agent/plans/t001-doc.v3.json", JSON.stringify({ budget: { max_attempts_total: 3 } }));
    put(repo, ".agent/plans/t001-doc.v4.json", JSON.stringify({ title: "x" }));
    const base = py({ status: "active", stages: { "5-exec": { status: "failed" }, "1-plan": "x" }, owner_rework: { suffix: "5-exec" }, contract: { key: "t001-doc.v3", version: 3 } });
    const facts = (task: unknown, contract: unknown): PyDict => py({ task, contract }) as PyDict;
    const shown = agree([
      call("task_facts", [base]), call("task_facts", [py({})]), call("task_facts", [py({ stages: [1], contract: "v" })]), call("task_facts", [null]), call("task_facts", [py([1])]),
      call("budget_contract_facts", [repo, py({ task: "T001", contract: { key: "t001-doc.v3", dispatched: 1 } })]),
      call("budget_contract_facts", [repo, py({ task: "T001", contract: { key: "t001-doc.v4" } })]), call("budget_contract_facts", [repo, py({ contract: { key: "" } })]),
      call("budget_contract_facts", [repo, py({ contract: "t001" })]), call("budget_contract_facts", [repo, null]),
      call("budget_drift", [facts({ status: "active", stages: { "5-exec": "assigned", "7-audit-post": null } }, { key: "k", dispatched: false, budget: 3 }),
        facts({ status: "active", stages: { "5-exec": "failed", "7-audit-post": null } }, { key: "k", dispatched: true, budget: 3 })]),
      call("budget_drift", [facts({ status: "active", stages: { "4-jev": "a", "5-exec": "x" } }, { key: "k", budget: 3 }),
        facts({ status: "blocked", stages: { "5-exec": "y", "6-review": "b" } }, { key: "k2", budget: 4 })]),
      call("budget_drift", [facts(null, null), facts(null, { key: "k" })]), call("budget_drift", [facts({ status: "a" }, null), facts({ status: "a", owner_carry: 1 }, null)]),
      call("budget_drift", [facts({ stages: [1] }, null), facts({ stages: {} }, null)]),
      call("budget_drift", [null, facts(null, null)]), call("budget_drift", [py([1]), facts(null, null)]),
      call("budget_drift", [py({ task: { status: "a" } }), facts({ status: "a" }, null)]),
    ]);
    const stages = (statuses: Record<string, unknown>): PyDict => py(Object.fromEntries(["1-plan", "2-contract", "3-gate-pre", "3j-jev", "4-audit-pre", "5-exec",
      "6-gate-post", "6j-jev", "7-audit-post"].map((suffix) => [suffix, statuses[suffix] ?? null]))) as PyDict;
    expect(shown[0]).toEqual(py({ status: "active", stages: stages({ "5-exec": "failed" }), owner_rework: { suffix: "5-exec" }, owner_carry: null, contract_version: 3 }));
    expect(shown.slice(1, 3)).toEqual([py({ status: null, stages: stages({}), owner_rework: null, owner_carry: null, contract_version: null }),
      py({ status: null, stages: stages({}), owner_rework: null, owner_carry: null, contract_version: null })]);
    expect(shown.slice(3, 5)).toEqual([null, null]);
    expect(shown.slice(5, 10)).toEqual([py({ key: "t001-doc.v3", dispatched: true, budget: { max_attempts_total: 3 } }), py({ key: "t001-doc.v4", dispatched: false, budget: null }),
      null, null, null]);
    expect(shown.slice(10, 13)).toEqual([[], ["task.stages.4-jev", "task.stages.6-review", "task.status", "contract.budget", "contract.key"], ["contract"]]);
    expect(shown.slice(13, 15)).toEqual([["task.owner_carry"], ["task.stages"]]);
    expect(shown.slice(15)).toEqual([["facts"], ["facts"], []]); // 待办里缺的一项当 None，与现在的 None 相同
  });
});

describe("第 242 轮：supervisor 的退出记录与丢了的车道作业（手写，cmd_run 起 supervisor，三边比账本、文件与 stdout）", () => {
  const runArgs = (repo: string, more: Record<string, unknown> = {}) =>
    ({ repo, task: null, max_steps: 5, idle_exit: 0, poll: 0.5, settle: 0, no_restart: true, parallel: 2, allow_dirty_kernel: false, ...more });
  const steady = (n: number): unknown[] => Array.from({ length: n }, () => value("a"));
  const ownPid = (state: Record<string, unknown>): unknown => pidNormalized(state, new Set([Number(state["self_pid"])]));
  const events = (state: Record<string, unknown> | undefined): Record<string, unknown>[] =>
    Buffer.from(state?.["ledger"] as string, "base64").toString("utf8").split(LF).filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
  const kinds = (state: Record<string, unknown> | undefined): unknown[] => events(state).map((event) => event["event"]);
  const exited = (state: Record<string, unknown> | undefined): unknown[] => {
    const found = events(state).find((event) => event["event"] === "supervisor.exited") ?? {};
    return ["code", "signal", "reason", "tick", "lane", "restart"].map((key) => found[key]);
  };
  const stdoutOf = (state: Record<string, unknown> | undefined): string => state?.["stdout"] as string;
  /** 进程的死活照记录注入（参数两边逐次核对）：这几个 pid 都已经不在。 */
  const dead = (...pids: number[]): unknown[] =>
    pids.map((pid) => ({ fn: "pid_alive", pid, value: toTagged(py(false)), files: { write: {}, delete: [] } }));
  /** 状态里有 T001（进行中）、T002（已结项）；再照 more 摆。 */
  const hubScene = (more: (repo: string) => void = () => undefined) => scene(BASE_FILES, (repo, _wt, head) => {
    new Hub(repo).ensure();
    const done = newTaskState("T002", "t002", "主任务 T002", head, true, AT);
    done.set("status", "done");
    put(repo, `${BOX}/ledger/state.json`, canonicalState(new Map<string, PyValue>([["tasks", new Map<string, PyValue>([
      ["T001", newTaskState("T001", "t001", "主任务 T001", head, true, AT)], ["T002", done]])]])));
    more(repo);
  }, false);

  it("正常退出与内核变了自重启都写 supervisor.exited（退出码、为什么退、最后一轮的轮数、车道作业、自重启与否）；锁目录连同心跳删掉", () => {
    const idle = hubScene();
    const changed = hubScene();
    const [quiet, restarted] = agreeFlow([
      { ...flow("cmd_run", idle, [runArgs(idle.repo)]), scripted: { kernel_changes: [value([])], tasks_with_work: [value([])], code_fingerprint: steady(2) } },
      { ...flow("cmd_run", changed, [runArgs(changed.repo, { no_restart: false, settle: 5, poll: 0.05, idle_exit: 3600 })]),
        scripted: { kernel_changes: [value([])], code_fingerprint: [value("a"), value("b")], kernel_dirty: [value(false)], spawn_runner: [value(0)] } },
    ], ownPid, REPLAY_TIMEOUT);
    expect([returned(quiet), kinds(quiet), exited(quiet)]).toEqual([0n, ["runner.started", "supervisor.exited", "runner.stopped"], [0, null, "idle", 1, null, false]]);
    expect([returned(restarted), kinds(restarted), exited(restarted)]).toEqual([0n, ["runner.started", "runner.code_changed", "supervisor.exited", "runner.stopped"],
      [0, null, "code_changed", 1, null, true]]);
    for (const state of [quiet, restarted]) expect(Object.keys(written(state)).filter((key) => key.includes("/.runner/"))).toEqual([]);
  }, 1_800_000);

  it("上一个 supervisor 没留下退出记录：补记 supervisor.unrecorded_exit 并在 stdout 说一句；它名下进程已不在的车道作业照第 125 轮去重重排、写信，车道锁与死号牌删掉", () => {
    const at = "2026-12-04T01:06:12Z";
    const gone = 999999991; // 上一个 supervisor：总锁由 DirLock 照真的进程表接管（重放时两边都问真的），取一个不会有的 pid
    const ticket = (name: string, pid: number, label: string, task: string): [string, string] =>
      [`${BOX}/.heavy-queue/${name}-${pid}-ab.json`, JSON.stringify({ pid, label, task, at })];
    const left = hubScene((repo) => {
      put(repo, `${BOX}/.runner/owner.json`, JSON.stringify({ pid: gone, token: "t", at }));
      put(repo, `${BOX}/.runner/heartbeat.json`, JSON.stringify({ pid: gone, started: "2026-12-04T00:00:00Z", at, tick: 7, lane: "T001 的基线检查" }));
      put(repo, `${BOX}/.heavy/owner.json`, JSON.stringify({ pid: 4244, token: "t", at }));
      put(repo, `${BOX}/.heavy/label.json`, JSON.stringify({ label: "基线检查", task: "T001", at }));
      for (const [rel, content] of [ticket("20261204T010000Z", 4245, "基线检查", "T001"), ticket("20261204T010001Z", 4246, "合入后回归", "T002"),
        ticket("20261204T010002Z", 4247, "执行检查", "T009"), ticket("20261204T010003Z", 4248, "240 内核 检查 A", "")]) put(repo, rel, content);
    });
    const exitedLeft = hubScene((repo) => {
      put(repo, `${BOX}/.runner/owner.json`, JSON.stringify({ pid: gone, token: "t", at }));
      put(repo, `${BOX}/.runner/heartbeat.json`, JSON.stringify({ pid: gone, tick: 3, exited: "error" }));
    });
    const scripted = { kernel_changes: [value([])], tasks_with_work: [value([])], code_fingerprint: steady(2), owner_sweep_tick: [value(false)] };
    // 找丢了的车道作业问车道锁的持有者与四张号牌，重排时为去重再问一遍号牌与车道锁
    const [state, quiet] = agreeFlow([
      { ...flow("cmd_run", left, [runArgs(left.repo)], { inner: dead(4244, 4245, 4246, 4247, 4248, 4245, 4246, 4247, 4248, 4244), replaced: ["pid_alive"] }),
        scripted },
      { ...flow("cmd_run", exitedLeft, [runArgs(exitedLeft.repo)], { inner: dead(), replaced: ["pid_alive"] }), scripted },
    ], ownPid, REPLAY_TIMEOUT);
    expect(kinds(state)).toEqual(["runner.started", "supervisor.unrecorded_exit", "lane.requeued", "letter.delivered", "supervisor.exited", "runner.stopped"]);
    const missing = events(state)[1] ?? {};
    expect(["pid", "heartbeat", "tick", "lane", "started"].map((key) => missing[key])).toEqual([gone, at, 7, "T001 的基线检查", "2026-12-04T00:00:00Z"]);
    expect(stdoutOf(state).split(LF)).toContain(`上一个 supervisor（pid ${gone}）没留下退出记录：最后心跳 ${at}（第 7 轮，车道里是 T001 的基线检查）`);
    const items = (events(state)[2]?.["items"] ?? []) as Record<string, unknown>[];
    expect(items.map((item) => [item["where"], item["label"], item["task"], item["pid"], item["outcome"]])).toEqual([
      ["车道里", "基线检查", "T001", 4244, "runner"], ["排队", "基线检查", "T001", 4245, "merged"], ["排队", "合入后回归", "T002", 4246, "sweep"],
      ["排队", "执行检查", "T009", 4247, "dropped"]]);
    const deleted = (state?.["files"] as { delete: string[] }).delete;
    expect([`0/${BOX}/.heavy/owner.json`, `0/${BOX}/.heavy-queue/20261204T010000Z-4245-ab.json`, `0/${BOX}/.heavy-queue/20261204T010002Z-4247-ab.json`]
      .filter((key) => !deleted.includes(key))).toEqual([]);
    expect(deleted.filter((key) => key.includes("4248"))).toEqual([]); // 站主经 in_lane 排的不归内核管
    const letters = Object.keys(written(state)).filter((key) => key.includes("/inbox/"));
    expect([letters.length, Object.keys(written(state)).includes(`0/${BOX}/ledger/owner-sweep.json`)]).toEqual([1, true]); // 合入后回归并进一次站主回归
    expect(kinds(quiet)).toEqual(["runner.started", "supervisor.exited", "runner.stopped"]); // 留下了退出记录的不补记
  }, 1_800_000);
});

describe("第 242 轮：环境失败之后执行端真跑了（dispatch_attempt，手写，三边比交回值、ts、文件与账本）", () => {
  it("ts 的 exec_env 记着这一版合同的环境失败，这一次执行端真跑了（没撞上环境类错误、交了执行报告）：连着的失败记录清掉，照旧走检查", () => {
    const key = "t001-doc.v1";
    const run = ".agent/runs/t001-doc/attempt-002";
    const gate = "tests/test_gate_t001_baseline.py";
    const sc = scene({ "src/doc.py": `def title():${LF}    return 'old'${LF}`, [gate]: `def test_title():${LF}    assert False${LF}` }, (repo) => {
      put(repo, ".agent/plans/t001-doc.v1.json", JSON.stringify({ budget: { max_attempts_total: 6, max_wall_seconds_per_attempt: 600 } }));
      put(repo, `${run}/state.json`, JSON.stringify({ state: "NEEDS_REVIEW" }));
      put(repo, `${run}/events-summary.json`, JSON.stringify({ quizs: { exit_code: 0, error_class: null } }));
      put(repo, `${run}/executor-report.json`, "{}");
    }, false);
    const ts = newTaskState("T001", "doc", "改文档", sc.head, true, AT);
    ts.set("contract", py({ version: 1, key, md: ".agent/plans/t001-doc.v1.md", json: ".agent/plans/t001-doc.v1.json", written_version: 1 }));
    ts.set("oracle", py({ sha: sc.head, files: [gate] }));
    ts.set("exec_env", py({ key, failures: [{ at: AT, attempt: "attempt-001", error_class: "UPSTREAM_CONNECTION", exit_code: 4 }] }));
    const runDir = join(realpathSync.native(sc.repo), ...run.split("/")); // 调度器拿到的 attempt 目录是 resolve() 过的
    const [state] = agreeFlow([flow("dispatch_attempt", sc, [ts], {
      inner: [pd(["prepare", key], 0, `${run}${LF}`, 1800), pd(["run", runDir], 0, "跑完了", 1500), pd(["check", runDir, "--fresh"], 0, "检查通过", 3600)],
    })]);
    expect((state?.["result"] as Record<string, unknown>)["error"] ?? null).toBe(null);
    const after = tsAfter(state);
    const exec = after.get("exec") as PyDict;
    expect([after.has("exec_env"), exec.get("run_dir"), exec.get("check_ok")]).toEqual([false, runDir, true]);
  }, 600_000);
});
