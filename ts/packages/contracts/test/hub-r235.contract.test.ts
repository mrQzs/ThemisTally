// 第 235 轮的契约：工人回合以退出 7 结束时自动修 Quizs 工作区的隔离（候选 #118）；站主回归与合入后回归红的不多就逐条单跑（候选 #117）；带候选接手
// 的 attempt 交差时附上相对接手候选的改动、协调人退合同端返工时默认带上能接着改的那个 attempt（候选 #111）。
//   pytest 的场景：tests/test_kit_hub.py 里第 235 轮的五条用例（runner 锁另有活的持有者那一条不进来：采样器照规矩不重放持有者活着的调用）。改状态的照
//   调用当时记（同 hub-r233：交回值、ts、文件、账本、git 状态；Engine.step 另比调用之后的参数），用例换掉的内层函数（isolation_ask、sweep_gates、
//   rerun_failed_gates、run_pd 与回合）照记录注入；读状态的放回调用当时的快照、纯函数只比参数与结果；三边重放。变异清单 hub-r235.ts.json 照这一份挑。
// 不写转义序列。
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { IMPLS, PYTHON, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, removeDir, runBatch, runProbe, scratchDir, shortOf } from "./harness.ts";
import { removeCreated } from "./repo-fixtures.ts";
import { pidNormalized } from "./runner-fixtures.ts";

const ROOT = scratchDir("r235");
afterAll(() => {
  removeDir(ROOT);
  removeCreated();
});

const valueOf = (result: ProbeResult | undefined): PyValue => fromTagged(result?.["value"] as Tagged);

const TESTS = [
  "test_an_unrestored_quizs_workspace_is_repaired_once_and_the_turn_redone", "test_the_isolation_repair_writes_to_the_owner_which_step_failed",
  "test_a_sweep_red_on_a_few_nodes_reruns_them_one_at_a_time", "test_a_carried_attempt_tells_the_coordinator_what_changed_since_the_candidate_it_took_over",
  "test_a_contract_rework_carries_the_latest_attempt_unless_the_coordinator_says_not_to",
];
const FLOW = ["Engine.step", "owner_sweep", "regression_sweep", "finish_exec"];
const SNAPSHOT = ["carry_changes", "latest_carryable", "carry_problem"];
const PURE = ["isolation_event", "rerun_nodes"];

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
/** 采一次样（两个 it 共用）：流程函数照 ⑤e2b、⑤i 记，读状态的照 ⑤e2a 记，纯函数只记参数与结果。 */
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

/** 三边重放 calls，每一次都要与当时的结果相同（流程函数先过 pidNormalized）；交回不同的几处。 */
function replay(calls: readonly Call[]): void {
  const requests = calls.map((item) => item.request);
  const flow = (at: number): boolean => calls[at]?.request["op"] === "hub.contract_flow";
  const sampledPid = (at: number): Set<number> => new Set([Number(calls[at]?.request["self_pid"])]);
  const then = (at: number): unknown => (flow(at) ? pidNormalized(calls[at]?.result, sampledPid(at)) : calls[at]?.result);
  for (const impl of IMPLS) {
    const results = runBatch(impl, requests, REPLAY_TIMEOUT);
    const now = (at: number): unknown => {
      if (!flow(at)) return results[at];
      const value = results[at]?.["value"] as Record<string, unknown> | undefined;
      return pidNormalized(value, new Set([...sampledPid(at), Number(value?.["self_pid"])]));
    };
    const bad = calls.map((_, at) => at).filter((at) => JSON.stringify(now(at)) !== JSON.stringify(then(at)));
    const shown = bad.slice(0, 2).map((at) => ({ at, test: calls[at]?.test, fn: calls[at]?.fn, then: then(at), replay: results[at] }));
    expect(JSON.stringify(shown).slice(0, 8000), `${impl.name} 与当时的结果不同（共 ${bad.length} 处）`).toBe("[]");
  }
}

const tally = (items: readonly string[]): Record<string, number> =>
  Object.fromEntries([...new Set(items)].sort().map((key) => [key, items.filter((item) => item === key).length]));

describe("第 235 轮：pytest 的场景（样例只有 tests/test_kit_hub.py 里第 235 轮的五条）", () => {
  it("改状态的四个函数：放回调用当时的快照、照记录注入后三边重放，交回值、ts、文件、账本、git 状态与调用之后的参数都与当时的结果相同", () => {
    const all = samples().filter((item) => FLOW.includes(item.fn));
    // Engine.step：修好放回、同一批信第二次退出 7、修不好的六步、问之前已经 restored、别的接口报错，协调人退合同端返工的默认带、不带、指名、三种拒收、
    // 站主指名了、最近的接不上；owner_sweep：单跑全过、还有红的、超过 3 条；regression_sweep：单跑全过、超时；finish_exec：带与不带 carry 接手的
    expect(shortOf(tally(all.map((item) => item.fn)), { "Engine.step": 18, finish_exec: 2, owner_sweep: 3, regression_sweep: 2 }),
      "各函数的顶层调用次数：低于下限的").toEqual([]);
    expect(all.filter((item) => item.skip !== null).map((item) => [item.test, item.fn, item.skip]), "采样器标的 skip").toEqual([]);
    const inner = all.flatMap((item) => item.request["inner"] as { fn: string }[]);
    // isolation_ask：假的原生 runner 答的；sweep_gates、rerun_failed_gates：门禁基准与逐条单跑；run_pd：check --fresh；runner：工人与协调人的回合
    expect(shortOf(tally(inner.map((entry) => entry.fn)), { isolation_ask: 15, rerun_failed_gates: 6, run_pd: 2, runner: 18, sweep_gates: 5 }),
      "注入的内层调用：低于下限的").toEqual([]);
    replay(all);
  }, 1_800_000);

  it("读状态的与纯函数：放回调用当时的快照之后三边重放，逐字与当时的结果相同", () => {
    const calls = samples().filter((item) => !FLOW.includes(item.fn));
    const counts = tally(calls.map((item) => item.fn));
    expect(JSON.stringify(shortOf(counts, { carry_changes: 5, carry_problem: 2, isolation_event: 2, latest_carryable: 1, rerun_nodes: 4 })),
      `各函数的顶层调用次数：低于下限的（全部：${JSON.stringify(counts)}）`).toBe("[]");
    replay(calls);
  }, 1_800_000);
});
