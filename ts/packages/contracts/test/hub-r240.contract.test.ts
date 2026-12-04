// 第 240 轮的契约（候选 #123、#124、#125）：返工链逐个挑不上时按基准测试到候选树的净改动拼（预演照跑门禁、结项一个提交落下并列出返工链）；
// 战后门禁的输出漏了 mutation_spec_file 时照工作目录根下的清单文件（退回的话写明只补交缺的字段）；后台的落地预演只给最新、过了检查的候选排车道，
// 排到车道时同任务、同候选的重复项合成一份。
//   pytest 的场景：tests/test_kit_hub.py 里第 240 轮的五条用例。改状态的照调用当时记（同 ⑤e2b：交回值、ts、文件、账本、git 状态；Engine 的方法另比
//   调用之后的参数）；用例当时换掉的内层函数（run_pd、sweep_gates、rehearse_landing）照记录注入；纯函数只比参数与结果；三边重放。
//   只放这五条（不进 hub-gatepost、hub-sweep、hub-land 那几份大的采样）：变异清单 hub-r240.ts.json 照这一份挑。
//   手写的边界：implied_gate_spec、attempt_superseded、rehearsal_superseded、net_landing_args 的各种值，net_merge_tree 用真 git 搭的几种。
// 不写转义序列。
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { C, CR, LF, py } from "./flow-fixtures.ts";
import { IMPLS, PYTHON, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, removeDir, runAgreeing, runBatch, runProbe, scratchDir, shortOf } from "./harness.ts";
import { git, newRepo, put, removeCreated, tempDir } from "./repo-fixtures.ts";

const ROOT = scratchDir("r240");
afterAll(() => {
  removeDir(ROOT);
  removeCreated();
});

const valueOf = (result: ProbeResult | undefined): PyValue => fromTagged(result?.["value"] as Tagged);

const TESTS = [
  "test_gate_post_takes_the_spec_file_its_output_forgot_to_name", "test_background_rehearsals_skip_candidates_already_superseded",
  "test_a_rehearsal_that_waited_for_the_lane_drops_out_when_it_became_a_duplicate", "test_rehearsal_falls_back_to_the_net_change_when_the_rework_chain_will_not_pick",
  "test_landing_falls_back_to_the_net_change_in_one_commit_that_lists_the_rework_chain",
];
const FLOW = ["run_mutations", "Engine.after_land", "rehearse_landing", "finalize"];
const SNAPSHOT: string[] = [];
const PURE = ["net_landing_args"];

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

describe("第 240 轮：pytest 的场景（样例只有 tests/test_kit_hub.py 里第 240 轮的五条）", () => {
  it("改状态的四个函数：放回调用当时的快照、照记录注入后三边重放，交回值、ts、文件、账本、git 状态与调用之后的参数都与当时的结果相同", () => {
    const all = samples().filter((item) => FLOW.includes(item.fn));
    // run_mutations：两样都没交（带补交的那句）、交了空的、三种不认的文件、交了内联就不看文件、照文件；after_land：三种被取代的不排、最新的照排；
    // rehearse_landing：车道里合掉的四种、执行端交付时那一份照跑、盘上没有这个主任务照跑、净改动拼得上、拼不上、基准测试不在候选的基线里；
    // finalize：净改动拼得上 integrate 没过撤回、过了落地、拼不上照旧报
    expect(shortOf(tally(all.map((item) => item.fn)), { "Engine.after_land": 1, finalize: 3, rehearse_landing: 9, run_mutations: 8 }),
      "各函数的顶层调用次数：低于下限的").toEqual([]);
    expect(all.filter((item) => item.skip !== null).map((item) => [item.test, item.fn, item.skip]), "采样器标的 skip").toEqual([]);
    const inner = all.flatMap((item) => item.request["inner"] as { fn: string }[]);
    // run_pd：照文件的锚点核对与 mutate、结项的两次 integrate；sweep_gates：预演；rehearse_landing：after_land 给最新的那个排的
    expect(shortOf(tally(inner.map((entry) => entry.fn)), { rehearse_landing: 1, run_pd: 4, sweep_gates: 3 }), "注入的内层调用：低于下限的").toEqual([]);
    replay(all);
  }, 1_800_000);

  it("纯函数：三边重放，逐字与当时的结果相同", () => {
    const calls = samples().filter((item) => !FLOW.includes(item.fn));
    const counts = tally(calls.map((item) => item.fn));
    expect(JSON.stringify(shortOf(counts, { net_landing_args: 1 })), `各函数的顶层调用次数：低于下限的（全部：${JSON.stringify(counts)}）`).toBe("[]");
    replay(calls);
  }, 1_800_000);
});

describe("第 240 轮：手写的边界（三边逐字比，报错比类型与文字）", () => {
  const call = (fn: string, args: PyValue[]): ProbeRequest => ({ op: "hub.contract", fn, args: args.map(toTagged) });
  const agree = (requests: readonly ProbeRequest[]): PyValue[] => {
    const { python, mismatches } = runAgreeing(requests);
    expect(mismatches.slice(0, 3), `共 ${mismatches.length} 条不一致`).toEqual([]);
    return python.map((result) => (result?.["ok"] ? fromTagged(result["value"] as Tagged) : `${result?.["error"]}: ${result?.["message"]}`));
  };
  const lines = (...items: string[]): string => [...items, ""].join(LF);
  const SPEC_FILE = "mutation-spec.json";

  it("implied_gate_spec：不在、是目录、带变异的、变异为空或 0、不是对象、坏 JSON、不是 UTF-8、BOM、NaN、字符串里的 CR、嵌套太深", () => {
    const dir = (content?: string | Uint8Array, asDir = false): string => {
      const root = tempDir("implied-spec");
      if (asDir) mkdirSync(join(root, SPEC_FILE));
      else if (content !== undefined) writeFileSync(join(root, SPEC_FILE), content);
      return root;
    };
    const shown = agree([
      dir(), dir(undefined, true), dir('{"mutations": [1]}'), dir('{"mutations": []}'), dir('{"mutations": 0}'), dir('{"mutations": "x", "a": 1}'),
      dir("[1]"), dir('"x"'), dir("{"), dir(Buffer.from([0x7b, 0xff, 0x7d])), dir(`${C(0xfeff)}{"mutations": [1]}`), dir('{"mutations": NaN}'),
      dir(`{"mutations": ["a${CR}b"]}`), dir(`${"[".repeat(100_000)}${"]".repeat(100_000)}`),
    ].map((root) => call("implied_gate_spec", [root])));
    expect(shown.slice(0, 2)).toEqual([null, null]);
    expect(shown[2]).toEqual(new Map([["mutations", [1n]]]));
    expect(shown.slice(3, 5)).toEqual([null, null]);
    expect(shown[5]).toEqual(new Map<string, PyValue>([["mutations", "x"], ["a", 1n]]));
    expect(shown.slice(6, 11)).toEqual([null, null, null, null, null]);
    expect(String(shown.at(-1))).toMatch(/^RecursionError: .* decoding a JSON array /);
  });

  it("attempt_superseded、rehearsal_superseded：号更大的目录（不是目录、名字不是 attempt 号的不算）、返工链里的各种值、执行端在跑、没过检查", () => {
    const repo = tempDir("r240-runs");
    const runs = join(repo, ".agent", "runs", "t001-doc");
    for (const name of ["attempt-001", "attempt-002", "ATTEMPT-009", "attempt-0010x", `attempt-${C(0x663)}`, "attempt-", "x"]) mkdirSync(join(runs, name), { recursive: true });
    writeFileSync(join(runs, "attempt-003"), "");
    const newer = tempDir("r240-newer");
    for (const name of ["attempt-002", "attempt-0003"]) mkdirSync(join(newer, ".agent", "runs", "t001-doc", name), { recursive: true });
    const mine = join(runs, "attempt-002");
    const ts = (extra: Record<string, unknown> = {}): PyDict => py({ contract_task: "t001-doc", stages: { "5-exec": { status: "delivered" } }, ...extra }) as PyDict;
    const shown = agree([
      call("attempt_superseded", [repo, ts(), mine]), call("attempt_superseded", [newer, ts(), mine]), call("attempt_superseded", [repo, ts(), join(runs, "x")]),
      call("attempt_superseded", [newer, ts(), join(runs, "x")]), call("attempt_superseded", [repo, ts({ contract_task: "t009-none" }), mine]),
      call("attempt_superseded", [repo, ts({ rework_chain: ["attempt-002", { from: ["attempt-002"] }, { commit: "c" }] }), mine]),
      call("attempt_superseded", [repo, ts({ rework_chain: [{ from: "attempt-001" }, { from: "attempt-002" }] }), mine]),
      call("attempt_superseded", [repo, ts({ rework_chain: { "attempt-002": 1 } }), mine]), call("attempt_superseded", [repo, ts({ rework_chain: "attempt-002" }), mine]),
      call("attempt_superseded", [newer, ts({ stages: { "5-exec": { status: "assigned" } }, rework_chain: [{ from: "attempt-002" }] }), mine]),
      call("attempt_superseded", [repo, ts({ stages: { "5-exec": null } }), mine]), call("attempt_superseded", [repo, ts({ stages: null }), mine]),
      call("attempt_superseded", [repo, py({ stages: {} }) as PyDict, mine]),
      call("rehearsal_superseded", [newer, ts({ exec: {} })]), call("rehearsal_superseded", [newer, ts({ exec: { run_dir: mine, check_ok: false } })]),
      call("rehearsal_superseded", [newer, ts({ exec: { run_dir: "", check_ok: true } })]), call("rehearsal_superseded", [newer, ts({ exec: { run_dir: mine, check_ok: true } })]),
      call("rehearsal_superseded", [repo, ts({ exec: { run_dir: mine, check_ok: 1 } })]),
      call("rehearsal_superseded", [repo, ts({ exec: { run_dir: mine, check_ok: true }, stages: { "5-exec": { status: "assigned" } } })]),
      call("rehearsal_superseded", [repo, ts()]),
    ]);
    expect(shown.slice(0, 5)).toEqual([null, "newer_attempt", null, null, null]);
    expect(shown.slice(5, 9)).toEqual([null, "reworked", null, null]);
    expect(shown.slice(9, 12)).toEqual(["exec_running", null, null]);
    expect(String(shown[12])).toBe("KeyError: 'contract_task'");
    expect(shown.slice(13, 19)).toEqual([null, null, null, "newer_attempt", null, "exec_running"]);
    expect(String(shown[19])).toBe("KeyError: 'exec'");
  });

  it("net_landing_args：没有返工链、没有按净改动落地的、几轮按净改动落地的（缺 from、提交与基准测试不是字符串）、缺 commit、缺 oracle", () => {
    const chain = (...links: unknown[]): unknown => links;
    const net = (extra: Record<string, unknown>): Record<string, unknown> => ({ landed_by: "net-merge", ...extra });
    const shown = agree([
      py({}), py({ rework_chain: null }), py({ rework_chain: chain("x", { landed_by: "cherry-pick", commit: "a" }) }),
      py({ rework_chain: chain(net({ commit: "a", from: "attempt-001" }), { landed_by: "ff", commit: "b" }, net({ commit: "c" })), oracle: { sha: "o" } }),
      py({ rework_chain: chain(net({ commit: 5, from: true }), net({ commit: ["甲"], from: null })), oracle: { sha: null } }),
      py({ rework_chain: chain(net({ from: "attempt-001" })), oracle: { sha: "o" } }), py({ rework_chain: chain(net({ commit: "a" })) }),
      py({ rework_chain: "net-merge" }), py({ rework_chain: { "net-merge": 1 }, oracle: {} }),
    ].map((ts) => call("net_landing_args", [ts])));
    expect(shown.slice(0, 3)).toEqual([[], [], []]);
    expect(shown[3]).toEqual(["--merge-base", "o", "--trailer", "Rework-Chain: a (attempt-001)", "--trailer", "Rework-Chain: c (None)"]);
    expect(shown[4]).toEqual(["--merge-base", "None", "--trailer", "Rework-Chain: 5 (True)", "--trailer", "Rework-Chain: ['甲'] (None)"]);
    expect([String(shown[5]), String(shown[6])]).toEqual(["KeyError: 'commit'", "KeyError: 'oracle'"]);
    expect(shown.slice(7)).toEqual([[], []]);
  });

  it("net_merge_tree（真 git）：拼得上、合不上、基准测试不在候选的基线里、没有基准测试、没过检查、candidate.json 缺 tree、ours 不是提交、不在仓库里", () => {
    const { repo, head: base } = newRepo("r240-net", { "notes.txt": lines("一", "二", "三", "四", "五") });
    const commit = (files: Record<string, string>, message: string): string => {
      for (const [rel, content] of Object.entries(files)) put(repo, rel, content);
      git(repo, "add", ...Object.keys(files));
      git(repo, "commit", "-q", "-m", message);
      return git(repo, "rev-parse", "HEAD");
    };
    const oracle = commit({ "tests/test_gate_t001_baseline.py": lines("def test_feature():", "    pass") }, "门禁端基准测试");
    commit({ "notes.txt": lines("一", "二", "三", "四", "五", "插入"), "feature.txt": lines("功能") }, "候选");
    const tree = git(repo, "rev-parse", "HEAD^{tree}");
    git(repo, "checkout", "-q", "--detach", base);
    const tip = commit({ "notes.txt": lines("一", "二", "并行", "三", "四", "五") }, "并行的一片先落地");
    git(repo, "checkout", "-q", "--detach", base);
    const clash = commit({ "notes.txt": lines("一", "二", "三", "四", "五", "别的") }, "同一处改了别的");
    const runDir = (record: unknown): string => {
      const root = tempDir("r240-attempt");
      writeFileSync(join(root, "candidate.json"), typeof record === "string" ? record : JSON.stringify(record));
      return root;
    };
    const good = runDir({ base: oracle, tree });
    const ts = (run: string, sha: unknown = oracle, checkOk: unknown = true): PyDict => py({ oracle: { sha }, exec: { run_dir: run, check_ok: checkOk } }) as PyDict;
    const shown = agree([
      call("net_merge_tree", [ts(good), tip, repo]), call("net_merge_tree", [ts(good), clash, repo]),
      call("net_merge_tree", [ts(runDir({ base, tree })), tip, repo]), call("net_merge_tree", [ts(good, ""), tip, repo]),
      call("net_merge_tree", [ts(good, oracle, false), tip, repo]), call("net_merge_tree", [ts(runDir({ base: oracle })), tip, repo]),
      call("net_merge_tree", [ts(runDir("{")), tip, repo]), call("net_merge_tree", [ts(good), "f".repeat(40), repo]),
      call("net_merge_tree", [ts(good), tip, tempDir("r240-bare")]), call("net_merge_tree", [ts(good, null), tip, repo]),
    ]);
    expect(String(shown[0])).toMatch(/^[0-9a-f]{40}$/);
    expect(git(repo, "show", `${String(shown[0])}:notes.txt`)).toBe(lines("一", "二", "并行", "三", "四", "五", "插入").trimEnd());
    expect(shown.slice(1)).toEqual([null, null, null, null, null, null, null, null, null]);
  });
});
