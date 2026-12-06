// 第 241 轮的契约（候选 #126 想法②、#127 与合同按文件交）：战前门禁交正例补丁与静态用例的节点名，内核在基线的一次性副本上打补丁、只跑这些用例，
// 全过才收；合同可以按文件交（contract_md_file，路径规矩照 mutation_spec_file）；当场重交的提示写明剩余时间、时限取较小者，重交又超时交站主。
//   pytest 的场景：tests/test_kit_hub.py 里第 241 轮的九条用例。改状态的照调用当时记（同 hub-r240：交回值、ts、文件、账本、git 状态；Engine.step 另比
//   调用之后的参数），正例的临时 worktree 与那一次 pytest、用例换掉的 run_pd 与回合照记录注入；读状态的放回调用当时的快照，纯函数只比参数与结果；
//   三边重放。变异清单 hub-r241.ts.json 照这一份挑。
//   手写的边界：positive_scrub、positive_failures、positive_fields_problem、contract_file_text、contract_source、redelivery_limit、last_plan 的各种值，
//   positive_check 不跑 pytest 的几支，合同端撞上单次输出上限的提示（audit_quizs_stream），合同端在工作区模式的输入清单（snapshot_manifest）。
// 不写转义序列。
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { QUIZS_NATIVE_FILES, ROSTER } from "@themis/hub/constants";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { C, CR, LF, py } from "./flow-fixtures.ts";
import { IMPLS, PYTHON, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, prng, removeDir, runAgreeing, runBatch, runProbe, scratchDir, shortOf } from "./harness.ts";
import { taskStateKit } from "./hub-fixtures.ts";
import { git, newRepo, put, removeCreated, tempDir } from "./repo-fixtures.ts";

const ROOT = scratchDir("r241");
afterAll(() => {
  removeDir(ROOT);
  removeCreated();
});

const valueOf = (result: ProbeResult | undefined): PyValue => fromTagged(result?.["value"] as Tagged);

const TESTS = [
  "test_the_gate_pre_runs_the_static_cases_on_the_positive_patch_and_takes_only_a_green_one", "test_the_gate_pre_positive_fields_and_which_old_tasks_may_skip_them",
  "test_the_positive_run_refuses_skips_and_says_so_when_it_runs_out_of_time", "test_positive_failures_read_the_short_summary",
  "test_a_long_contract_is_handed_in_as_a_file_in_the_contract_workspace", "test_contract_file_paths_follow_the_mutation_spec_file_rules",
  "test_a_redelivery_says_how_much_time_is_left_and_to_block_instead_of_thinking_to_the_limit",
  "test_the_redelivery_limit_follows_the_turn_plan_and_the_last_plan_is_the_state_tail",
  "test_a_redelivery_that_times_out_is_not_reopened_and_goes_to_the_owner_with_the_last_plan",
];
const FLOW = ["accept_gate_pre", "accept_contract", "Engine.step"];
const PLANNER = "planner-opus";
const SNAPSHOT = ["positive_fields_problem", "positive_exempt", "contract_file_text", "redelivery_limit", "last_plan"];
const PURE = ["positive_scrub", "positive_failures", "contract_source"];

/** 样本里的 seen 与常量是 PyValue（Map、bigint），换回请求里的普通 JSON（同 hub-engine）。 */
function plainJson(value: PyValue | undefined): unknown {
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [String(key), plainJson(item)]));
  if (Array.isArray(value)) return value.map(plainJson);
  return typeof value === "bigint" ? Number(value) : value ?? null;
}

interface Call {
  readonly test: string;
  readonly fn: string;
  readonly skip: string | null;
  readonly result: unknown;
  readonly request: ProbeRequest;
}

let sampled: Call[] | null = null;
/** 采一次样（几个 it 共用）：流程函数照 ⑤e2b、⑤i 记，读状态的照 ⑤e2a 记，纯函数只记参数与结果。 */
function samples(): Call[] {
  if (sampled !== null) return sampled;
  const python = (valueOf(runProbe(PYTHON, { op: "hub.contract", fn: "kernel_pytest", args: [] })) as string[])[0] as string;
  mkdirSync(ROOT, { recursive: true });
  const tmp = mkdtempSync(join(ROOT, "samples-")); // 每次新建：上一次采到一半失败时留下的只读 git 对象不挡路
  const recorded = runProbe(PYTHON, {
    op: "hub.audit_samples", tests: TESTS, functions: [...FLOW, ...SNAPSHOT, ...PURE], flow_functions: FLOW, snapshot_functions: SNAPSHOT, tmp,
  }, 900_000);
  expect(recorded.ok, JSON.stringify(recorded).slice(0, 2000)).toBe(true);
  const value = valueOf(recorded) as PyDict;
  expect(value.get("skipped")).toEqual([]);
  sampled = (value.get("calls") as PyDict[]).map((item) => {
    const fn = item.get("fn") as string;
    const args = (item.get("args") as PyValue[]).map(toTagged);
    const restores = item.has("restores") ? JSON.parse(item.get("restores") as string) : [];
    const request: ProbeRequest = FLOW.includes(fn)
      ? {
        op: "hub.contract_flow", fn, args, restores, roots: item.get("roots"), fresh: item.get("fresh"), pin: Number(item.get("pin")), replaced: item.get("replaced"),
        inner: JSON.parse(item.get("inner") as string), python, ts_alias: item.get("ts_alias") ?? null, state_seen: plainJson(item.get("state_seen")),
        fake_engine: item.get("fake_engine") ?? null, constants: plainJson(item.get("constants")), self_pid: Number(item.get("self_pid") ?? 0),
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

describe("第 241 轮：pytest 的场景（样例只有 tests/test_kit_hub.py 里第 241 轮的九条）", () => {
  it("改状态的三个函数：放回调用当时的快照、照记录注入后三边重放，交回值、ts、文件、账本、git 状态与调用之后的参数都与当时的结果相同", () => {
    const all = samples().filter((item) => FLOW.includes(item.fn));
    // accept_gate_pre：正例没过、打不上、过了；两样都没交（新任务）、经 verify_delivery、不给输出、旧任务照收、列了用例没给补丁、空列表、交过之后
    // 不再算旧任务、别的新文件；skip、超时。accept_contract：两样都给、照文件、内联同一份、文件头不对、工作目录没有记录。Engine.step：重交的
    // 提示写剩余时间（两步）、重交又超时交站主（三步）
    expect(shortOf(tally(all.map((item) => item.fn)), { accept_contract: 5, accept_gate_pre: 13, "Engine.step": 5 }), "各函数的顶层调用次数：低于下限的").toEqual([]);
    expect(all.filter((item) => item.skip !== null).map((item) => [item.test, item.fn, item.skip]), "采样器标的 skip").toEqual([]);
    const inner = all.flatMap((item) => item.request["inner"] as { fn: string }[]);
    // mkdtemp：五次正例的副本；run_supervised：没过、过了、skip、超时四次；run_pd：基线检查与合同的 derive-json；runner：两个用例各三个回合
    expect(shortOf(tally(inner.map((entry) => entry.fn)), { mkdtemp: 5, run_pd: 4, run_supervised: 4, runner: 6 }), "注入的内层调用：低于下限的").toEqual([]);
    replay(all);
  }, 1_800_000);

  it("读状态与纯函数：放回调用当时的快照（读状态的），三边重放，逐字与当时的结果相同", () => {
    const calls = samples().filter((item) => !FLOW.includes(item.fn));
    const counts = tally(calls.map((item) => item.fn));
    expect(JSON.stringify(shortOf(counts, {
      contract_file_text: 12, contract_source: 4, last_plan: 3, positive_exempt: 2, positive_failures: 3, positive_fields_problem: 8, positive_scrub: 1,
      redelivery_limit: 11,
    })), `各函数的顶层调用次数：低于下限的（全部：${JSON.stringify(counts)}）`).toBe("[]");
    replay(calls);
  }, 1_800_000);
});

describe("第 241 轮：手写的边界（三边逐字比，报错比类型与文字）", () => {
  const call = (fn: string, args: PyValue[], op = "hub.contract"): ProbeRequest => ({ op, fn, args: args.map(toTagged) });
  const agree = (requests: readonly ProbeRequest[]): PyValue[] => {
    const { python, mismatches } = runAgreeing(requests);
    expect(mismatches.slice(0, 3), `共 ${mismatches.length} 条不一致`).toEqual([]);
    return python.map((result) => (result?.["ok"] ? fromTagged(result["value"] as Tagged) : `${result?.["error"]}: ${result?.["message"]}`));
  };
  const lines = (...items: string[]): string => [...items, ""].join(LF);
  const HEAD = "============ short test summary info ============";
  const GATE = "tests/test_gate_t001_baseline.py";

  it("positive_failures、positive_scrub：CRLF、标题的写法、没有 - 的条目、空白与续行、Unicode 空白与分行符、星号外的字、截断按码点、地址的长短", () => {
    const scratch = "C:/tmp/kdev-hub-positive-ab12";
    const astral = C(0x1d538).repeat(300);
    const shown = agree([
      call("positive_failures", [[HEAD, "FAILED a.py::t - x", "=== 1 failed in 0.1s ==="].join(CR + LF), scratch]),
      call("positive_failures", [lines("== short test summary info ==", "FAILED a.py::t - x"), scratch]),
      call("positive_failures", [lines(" short test summary info ", "FAILED a.py::t - x"), scratch]),
      call("positive_failures", [lines(`${HEAD} `, "FAILED a.py::t - x"), scratch]),
      call("positive_failures", [lines(HEAD, "FAILED a.py::t", "ERROR b.py", "XFAIL c.py::t - 不算", "  续行", "", `${C(0x3000)}全角空白${C(0x3000)}`), scratch]),
      call("positive_failures", [lines(HEAD, `FAILED a.py::t - 甲${C(0x2028)}乙${C(0x85)}丙${C(0x1c)}丁`), scratch]),
      call("positive_failures", [lines(HEAD, `FAILED a.py::t - ${astral}`, `  ${astral}`), scratch]),
      call("positive_failures", [lines(HEAD, `FAILED ${scratch}/a.py::t[${C(0x4e2d)}-1] - at ${scratch.replace(/[/]/gu, C(92))} 0xABCDEF 0X123456 0x12345`), scratch]),
      call("positive_failures", [lines("没有摘要段"), scratch]),
      call("positive_failures", ["", scratch]),
      call("positive_scrub", [`${scratch} ${scratch.replace(/[/]/gu, C(92))} 0xabcdef0123 0x${C(0xff11)}23456 ${C(0x1f600)}`, scratch]),
    ]);
    expect(shown[0]).toEqual(["  - a.py::t", "    x"]);
    expect(shown.slice(2, 4)).toEqual([[], []]);
    expect(shown[4]).toEqual(["  - a.py::t", "  - b.py", "    XFAIL c.py::t - 不算", "    续行", "    全角空白"]); // 不是 FAILED、ERROR 的行算上一条的续行
    expect((shown[6] as string[])[1]).toBe(`    ${C(0x1d538).repeat(200)}`);
    expect(shown.slice(8, 10)).toEqual([[], []]);
  });

  it("positive_fields_problem：各种类型的节点名、多于 8 个不在门禁里的、补丁名的大小写与类型、补丁不在、正好在上限", () => {
    const ws = tempDir("r241-fields");
    const edge = tempDir("r241-fields-edge");
    writeFileSync(join(edge, "positive.patch"), "x".repeat(1048576));
    put(ws, "positive.patch", lines("diff"));
    const node = `${GATE}::test_x`;
    const stray = Array.from({ length: 10 }, (_, at) => `tests/t${at}.py::x`);
    const shown = agree([
      call("positive_fields_problem", [ws, GATE, null, null]), call("positive_fields_problem", [ws, GATE, py({}), null]),
      call("positive_fields_problem", [ws, GATE, [1n], null]), call("positive_fields_problem", [ws, GATE, ["  "], null]),
      call("positive_fields_problem", [ws, GATE, stray, "positive.patch"]), call("positive_fields_problem", [ws, GATE, [`${GATE}:test_x`], "positive.patch"]),
      call("positive_fields_problem", [ws, GATE, [node], 5n]), call("positive_fields_problem", [ws, GATE, [node], "Positive.patch"]),
      call("positive_fields_problem", [ws, GATE, [node], "./positive.patch"]), call("positive_fields_problem", [ws, GATE, [node], "positive.patch"]),
      call("positive_fields_problem", [tempDir("r241-fields-none"), GATE, [node], "positive.patch"]),
      call("positive_fields_problem", [edge, GATE, [`${node}[${C(0x4e2d)}]`], "positive.patch"]), call("positive_fields_problem", [ws, GATE, [], 5n]),
    ]);
    expect(String(shown[4])).toContain("tests/t7.py::x");
    expect(String(shown[4])).not.toContain("tests/t8.py::x");
    expect([shown[9], shown[11], shown[12]]).toEqual([null, null, null]);
  });

  it("contract_file_text、contract_source：./、反斜杠、盘符相对、末尾斜杠、前后空格、中文名、空文件、孤立的 CR、NUL、正好在上限；二选一的各种组合", () => {
    const ws = tempDir("r241-contract-file");
    for (const [rel, content] of Object.entries({ "ok.md": lines("# TASK: t"), "合同.md": lines("# TASK: 中"), "empty.md": "", "cr.md": `a${CR}b${CR}${LF}c`,
      "nul.md": `a${C(0)}b`, "d/x.md": "x" })) put(ws, rel, content);
    writeFileSync(join(ws, "edge.md"), "x".repeat(1048576));
    const text = (named: PyValue): ProbeRequest => call("contract_file_text", [ws, named]);
    const back = C(92);
    const shown = agree([
      text("./ok.md"), text(`d${back}..${back}ok.md`), text("C:ok.md"), text("ok.md/"), text(" ok.md"), text("合同.md"), text("empty.md"), text("cr.md"),
      text("nul.md"), text("edge.md"), text(`d${back}x.md`), text(null), text(true), text(["ok.md"]),
      call("contract_source", [py({ workspaces: { base: { path: ws } } }), py({ contract_md: null, contract_md_file: "ok.md" })]),
      call("contract_source", [py({ workspaces: { base: { path: ws } } }), py({ contract_md_file: null, contract_md: "# TASK: t" })]),
      call("contract_source", [py({}), py({ contract_md_file: "ok.md" })]),
      call("contract_source", [py({ workspaces: { base: { path: "" } } }), py({ contract_md_file: "ok.md" })]),
      call("contract_source", [py({ workspaces: { base: {} } }), py({ contract_md_file: "ok.md" })]),
      call("contract_source", [py({ workspaces: {} }), py({ contract_md: 5, contract_md_file: "ok.md" })]),
    ]);
    expect(shown[0]).toEqual([lines("# TASK: t"), null]);
    expect(shown[5]).toEqual([lines("# TASK: 中"), null]);
    expect(shown.slice(6, 10)).toEqual([["", null], [lines("a", "b", "c").slice(0, -1), null], [`a${C(0)}b`, null], ["x".repeat(1048576), null]]);
    expect(shown[14]).toEqual([lines("# TASK: t"), null]);
    expect(shown[15]).toEqual(["# TASK: t", null]);
    expect(String(shown[16])).toBe("KeyError: 'workspaces'");
  });

  it("redelivery_limit：浮点、很大的整数、负数、字符串的 live plan，几个岗位的名册时限；last_plan：CRLF、正好 800、801 个码点没有换行、星号外的字跨在截断处", () => {
    const { repo } = newRepo("r241-limit");
    const plan = (value: unknown, raw?: string): Record<string, unknown> => {
      const dir = tempDir("r241-turn");
      writeFileSync(join(dir, "live-plan.json"), raw ?? JSON.stringify({ plan_id: "p", turn_timeout_ms: value }));
      return { turn_dir: dir };
    };
    const limit = (agent: string, turn: Record<string, unknown>): ProbeRequest => call("redelivery_limit", [repo, agent, py(turn)]);
    const state = (task: string, content: string): string => {
      put(repo, `.agent/mailbox/tasks/${task}/state.md`, content);
      return task;
    };
    const astral = C(0x1d538);
    const shown = agree([
      limit("contract-glm", plan(0, '{"turn_timeout_ms": 600000.0}')), limit("contract-glm", plan(0, '{"turn_timeout_ms": 100000000000000000000000}')),
      limit("contract-glm", plan(0, '{"turn_timeout_ms": 999}')), limit("contract-glm", plan(0, '{"turn_timeout_ms": 1000}')), limit("contract-glm", plan(0, "[600000]")),
      limit("contract-glm", plan(0, '{"turn_timeout_ms": -1}')), limit("audit-sonnet", plan(300000)), limit("gate-sonnet", plan(null)),
      limit(PLANNER, {}), limit("contract-glm", { turn_dir: "" }),
      call("last_plan", [repo, state("T1", ["# 计划", "- 一", "- 二", ""].join(CR + LF))]),
      call("last_plan", [repo, state("T2", "a".repeat(800))]), call("last_plan", [repo, state("T3", `${LF}${"b".repeat(800)}`)]),
      call("last_plan", [repo, state("T4", `${"c".repeat(10)}${LF}${"d".repeat(801)}`)]),
      call("last_plan", [repo, state("T5", `${astral.repeat(400)}${LF}${astral.repeat(399)}${LF}尾`)]),
      call("last_plan", [repo, state("T6", `  ${LF}  `)]), call("last_plan", [repo, "T9"]),
    ]);
    expect(shown.slice(0, 6)).toEqual([1200n, 1200n, 0n, 1n, 1200n, 1200n]);
    expect(shown[6]).toBe(300n);
    expect((shown[10] as string[])[1]).toBe(["# 计划", "- 一", "- 二"].join(LF));
    expect((shown[11] as string[])[1]).toBe("a".repeat(800));
    expect((shown[12] as string[])[1]).toBe("b".repeat(800));
    expect((shown[13] as string[])[1]).toBe("d".repeat(800));
    expect((shown[14] as string[])[1]).toBe(`${astral.repeat(399)}${LF}尾`);
    expect(shown.slice(15).map((item) => (item as string[])[1])).toEqual(["（没有 state.md）", "（没有 state.md）"]);
  });

  it("positive_check 不跑 pytest 的几支：新任务两样都没交、旧任务（有门禁引用）照收、交过正例之后不算旧任务、空列表收下并记账本", () => {
    const { repo, head } = newRepo("r241-check");
    const ws = tempDir("r241-check-ws");
    const ts = (extra: Record<string, unknown> = {}): PyDict => py({ task: "T001", contract_task: "t001-doc", base_head: head, ...extra }) as PyDict;
    const before = agree([
      call("positive_check", [repo, ts(), ws, py({})]), call("positive_exempt", [repo, ts()]),
    ]);
    git(repo, "update-ref", "refs/themis/oracle/t001-doc/v1", head);
    const shown = agree([
      call("positive_check", [repo, ts(), ws, py({})]), call("positive_check", [repo, ts({ positive_gate: true }), ws, py({})]),
      call("positive_exempt", [repo, ts()]), call("positive_exempt", [repo, ts({ positive_gate: 1n })]), call("positive_exempt", [repo, ts({ positive_gate: "" })]),
      call("positive_check", [repo, ts(), ws, py({ static_tests: [] })]), call("positive_check", [repo, ts(), ws, py({ positive_patch_file: "positive.patch" })]),
      call("positive_check", [repo, ts(), ws, py({ static_tests: [`${GATE}::t`], positive_patch_file: null })]),
    ]);
    expect((before[0] as PyValue[])[0]).toEqual([expect.stringContaining("战前门禁要交正例（第 241 轮）")]);
    expect(before[1]).toBe(false);
    expect(shown[0]).toEqual([[], null, ts()]);
    expect((shown[1] as PyValue[])[0]).toEqual([expect.stringContaining("战前门禁要交正例")]);
    expect(shown.slice(2, 5)).toEqual([true, false, true]);
    expect(shown[5]).toEqual([[], new Map([["tests", []]]), ts({ positive_gate: true })]);
    expect((shown[6] as PyValue[])[0]).toEqual([expect.stringContaining("static_tests 要是静态断言用例的 pytest 节点名列表")]);
  });

  it("合同端撞上单次输出上限：提示改成按文件交（别的岗位、别的错误类别照旧）；工作区模式的输入清单：合同端接它自己的工具说明", () => {
    const result = (error: Record<string, unknown>): string[] => [JSON.stringify({
      type: "result", exit_code: 4, actual_model: "glm-5.3", usage: null, final_text: "", ...error,
    })];
    const cut = result({ error_class: "UPSTREAM", error_details: { provider_code: "OUTPUT_TOKEN_LIMIT" } });
    const budget = result({ error_class: "BUDGET_EXHAUSTED" });
    const audit = (lines_: string[], spec: Record<string, unknown>): ProbeRequest => call("audit_quizs_stream", [lines_, py(spec)], "hub.audit");
    const inputs = tempDir("r241-inputs");
    put(inputs, "INPUTS.json", JSON.stringify({ files: [{ path: ".agent/plans/t001.v1.md", bytes: 12 }], skipped: [] }));
    const manifest = (...args: PyValue[]): ProbeRequest => call("snapshot_manifest", [inputs, ...args], "hub.prompt");
    const shown = agree([
      audit(cut, { role: "contract", tools: ["read"] }), audit(cut, { role: "audit", tools: ["read"] }), audit(cut, { tools: ["read"] }),
      audit(budget, { role: "contract", tools: ["read"] }),
      manifest(false, true, "contract"), manifest(false, true, "gate"), manifest(false, true), manifest(false, true, "planner"), manifest(true, false, "contract"),
    ]);
    const error = (at: number): string => String((shown[at] as PyDict).get("delivery_error"));
    expect(error(0)).toContain("合同用 contract_md_file 分次写文件再交");
    expect([error(1), error(2), error(3)].some((text) => text.includes("contract_md_file"))).toBe(false);
    const live = shown[4] as string[];
    expect(live.join(LF)).toContain("write、edit 只用来写合同草稿");
    expect(live.join(LF)).not.toContain("python -c");
    expect(shown[5]).toEqual(shown[6]);
    expect(shown[7]).toEqual(shown[6]);
    expect((shown[8] as string[]).join(LF)).not.toContain("write、edit 只用来写合同草稿");
  });

  it("quizs_live_tree 与合同端在 quizs 上的回合提示：原生组件在（QUIZS_NATIVE 指向放好的目录）时合同端走工作区模式、接它自己的工具说明，不在时照旧读仓库视图", () => {
    const natives = tempDir("r241-natives");
    for (const name of QUIZS_NATIVE_FILES) writeFileSync(join(natives, name), "");
    const none = tempDir("r241-natives-none");
    const roles = ["gate", "contract", "audit", "planner", "constructor", ""];
    const tree = (dir: string): ProbeRequest[] => roles.map((role) => ({ ...call("quizs_live_tree", [role], "hub.prompt"), quizs_env: { QUIZS_NATIVE: dir } }));
    const { repo } = newRepo("r241-prompt");
    const inputs = tempDir("r241-prompt-inputs");
    put(inputs, "INPUTS.json", JSON.stringify({ files: [{ path: ".agent/plans/t001.v1.md", bytes: 12 }], skipped: [] }));
    const ts = taskStateKit(prng(241), repo).state();
    const roster = { "contract-glm": { ...(ROSTER["contract-glm"] as object), adapter: "quizs", provider: "glm" } };
    const prompt = (dir: string): ProbeRequest => ({
      ...call("turn_prompt", [repo, ts, "contract-glm", `${String(ts.get("task"))}-2-contract`, [], tempDir("r241-prompt-ws"), null, inputs, null, null], "hub.prompt"),
      roster, quizs_env: { QUIZS_NATIVE: dir },
    });
    const shown = agree([...tree(natives), ...tree(none), prompt(natives), prompt(none)]);
    expect(shown.slice(0, 12)).toEqual([true, true, false, false, false, false, true, false, false, false, false, false]);
    expect(String(shown[12])).toContain("write、edit 只用来写合同草稿");
    expect(String(shown[12])).toContain("## 只读输入目录里的文件（内核）");
    expect(String(shown[13])).not.toContain("## 这一回合的工具（Quizs 的工作区模式）");
  });

  it("positive_check 真跑 pytest 的几支：正例打上、门禁文件放进副本、静态用例全过；有一条没过；补丁打不上（三边比退回的话、记下的用例与 positive_gate）", () => {
    // 采样的场景里副本上的 pytest 照记录注入，门禁文件放没放进副本看不出来；这里真建副本、真跑 pytest
    const { repo, head } = newRepo("r241-run", { "src/a.txt": `alpha${LF}` });
    put(repo, "src/a.txt", `alpha${LF}beta${LF}`);
    const patch = `${git(repo, "diff", "--", "src/a.txt")}${LF}`;
    git(repo, "checkout", "--", "src/a.txt");
    const check = (name: string) => lines(`def test_${name}():`,
      `    assert "${name}" in Path("src/a.txt").read_text(encoding="utf-8"), "src/a.txt 应写 ${name}"`, "", "");
    const workspace = (tests: string[], positive: string): string => {
      const ws = tempDir("r241-run-ws");
      put(ws, GATE, lines("from pathlib import Path", "", "") + tests.map(check).join(""));
      put(ws, "positive.patch", positive);
      return ws;
    };
    const python = (valueOf(runProbe(PYTHON, { op: "hub.contract", fn: "kernel_pytest", args: [] })) as string[])[0] as string;
    const env = { PI_DISPATCH_WORKTREE_ROOT: tempDir("r241-run-wtroot") };
    const ts = (): PyDict => py({ task: "T001", contract_task: "t001-doc", base_head: head }) as PyDict;
    const output = (tests: string[]): PyDict => py({ static_tests: tests.map((name) => `${GATE}::test_${name}`), positive_patch_file: "positive.patch" }) as PyDict;
    const requests = [
      { ...call("positive_check", [repo, ts(), workspace(["beta"], patch), output(["beta"])]), python, env },
      { ...call("positive_check", [repo, ts(), workspace(["beta", "gamma"], patch), output(["beta", "gamma"])]), python, env },
      { ...call("positive_check", [repo, ts(), workspace(["beta"], patch.replace("alpha", "zeta")), output(["beta"])]), python, env },
    ];
    const projected = IMPLS.map((impl) => runBatch(impl, requests, 300_000).map((result) => {
      if (!result?.["ok"]) return `${result?.["error"]}: ${result?.["message"]}`;
      const [problems, record, after] = fromTagged(result["value"] as Tagged) as [PyValue, PyDict | null, PyDict];
      return [problems, record === null ? null : record.get("tests"), after.get("positive_gate") ?? null];
    }));
    for (const [at, impl] of IMPLS.entries()) expect(projected[at], impl.name).toEqual(projected[0]);
    const [passed, failed, refused] = projected[0] as [PyValue[], PyValue[], PyValue[]];
    expect(passed).toEqual([[], [`${GATE}::test_beta`], true]);
    const failure = String((failed[0] as string[])[0]);
    expect(failure.startsWith("正例补丁打在基线上之后，static_tests 里这些用例没过（pytest 退出码 1）")).toBe(true);
    expect(failure).toContain(`${LF}  - ${GATE}::test_gamma${LF}    AssertionError: src/a.txt 应写 gamma`);
    expect(failure).not.toContain("test_beta");
    expect(failed.slice(1)).toEqual([null, null]);
    expect(String((refused[0] as string[])[0]).startsWith("正例补丁打不上基线（git apply 退出码 1）")).toBe(true);
    expect(refused.slice(1)).toEqual([null, null]);
  });
});
