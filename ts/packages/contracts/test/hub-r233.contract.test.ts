// 第 233 轮的契约：派遣之前先落盘、拼树前核对基线、预演只红本片门禁时另说（候选 #114）；runner 崩溃之后留证、自动接上、崩溃收尾的 CANCELLED 可接着改
// （候选 #113）；ts 包的整套 vitest 限并发写进合同端与门禁端的提示（候选 #112①）。
//   pytest 的场景：tests/test_kit_hub.py 里第 233 轮的八条用例。改状态的照调用当时记（同 ⑤e2b：交回值、ts、文件、账本、git 状态；Engine 的方法、
//   requeue_interrupted 与 supervise_tick 另比调用之后的字典与列表参数，state 照读出时的 seen 建回 HubState，supervise_tick 照 ⑤j2 只把等于进程自己的
//   pid 换成占位）；用例当时换掉的内层函数（run_pd、spawn_task_runner、sweep_gates 一类）照记录注入；读状态的放回调用当时的快照、纯函数只比参数与结果；
//   三边重放。只放这八条（不进 hub-engine、hub-runner 那几份大的采样）：变异清单 hub-r233.ts.json 照这一份挑，一条变异一两分钟跑完。
// 不写转义序列。
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { IMPLS, PYTHON, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, removeDir, runBatch, runProbe, scratchDir, shortOf } from "./harness.ts";
import { removeCreated } from "./repo-fixtures.ts";
import { pidNormalized } from "./runner-fixtures.ts";

const ROOT = scratchDir("r233");
afterAll(() => {
  removeDir(ROOT);
  removeCreated();
});

const valueOf = (result: ProbeResult | undefined): PyValue => fromTagged(result?.["value"] as Tagged);

const TESTS = [
  "test_dispatching_saves_the_rework_and_the_contract_before_the_long_run", "test_a_crashed_runner_child_leaves_the_tail_of_its_own_output",
  "test_a_runner_crash_mid_attempt_is_collected_and_carried_on", "test_a_crashed_attempt_that_cannot_be_carried_fails_the_stage_and_is_redispatched_from_the_base",
  "test_the_crash_resume_runs_only_after_a_crash_the_supervisor_saw", "test_landing_checks_the_candidates_base_against_the_chain_it_builds",
  "test_a_rehearsal_red_only_on_its_own_gate_points_at_the_tree", "test_a_crash_recovered_attempt_counts_as_unfinished_and_vitest_runs_capped",
];
const FLOW = ["Engine.worker_job", "Engine.step", "requeue_interrupted", "supervise_tick", "run_exec", "rehearse_landing", "finalize"];
// turn_prompt 不在这里重放（它走 hub.prompt 那一路）：合同端与门禁端提示里新加的那一句由 hub-prompt 的随机对照三边比
const SNAPSHOT = ["crash_cancelled", "unfinished_why", "carryable", "carry_source", "failed_attempt", "landing_base_problem", "rework_section"];
const PURE = ["own_gates_only"];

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
/** 采一次样（几个 it 共用）：流程函数照 ⑤e2b、⑤i、⑤j2 记，读状态的照 ⑤e2a 记，纯函数只记参数与结果。 */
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

/** 三边重放 calls，每一次都要与当时的结果相同（流程函数先过 pidNormalized：supervise_tick 的账本里只把等于进程自己的 pid 换成占位）；交回不同的几处。 */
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

describe("第 233 轮：pytest 的场景（样例只有 tests/test_kit_hub.py 里第 233 轮的八条）", () => {
  it("改状态的七个函数：放回调用当时的快照、照记录注入后三边重放，交回值、ts、文件、账本、git 状态与调用之后的参数都与当时的结果相同", () => {
    const all = samples().filter((item) => FLOW.includes(item.fn));
    // worker_job：派遣之前先落盘、runner 在 run 里与 prepare 里崩溃（崩在 prepare 里那一场分得出派遣之前那一次存）；step：崩溃之后放回的开工信接着改；requeue_interrupted：接得上、接不上、六种照旧写信与两次被打断；
    // supervise_tick：崩溃留证、换代、正常退出；run_exec：接不上的从基线重派；rehearse_landing：对得上、对不上、只红本片门禁、旧门禁也红；finalize：对不上
    expect(shortOf(tally(all.map((item) => item.fn)), {
      "Engine.step": 1, "Engine.worker_job": 2, finalize: 1, rehearse_landing: 4, requeue_interrupted: 11, run_exec: 1, supervise_tick: 4,
    }), "各函数的顶层调用次数：低于下限的").toEqual([]);
    expect(all.filter((item) => item.skip !== null).map((item) => [item.test, item.fn, item.skip]), "采样器标的 skip").toEqual([]);
    const inner = all.flatMap((item) => item.request["inner"] as { fn: string }[]);
    // run_pd：collect --recover、verdict、branch、derive-json、validate、prepare、run；spawn_task_runner 与 proc.poll：三个子进程；sweep_gates：预演
    expect(shortOf(tally(inner.map((entry) => entry.fn)), { "proc.poll": 3, run_pd: 20, spawn_task_runner: 3, sweep_gates: 3 }),
      "注入的内层调用：低于下限的").toEqual([]);
    replay(all);
  }, 1_800_000);

  it("读状态的与纯函数：放回调用当时的快照之后三边重放，逐字与当时的结果相同", () => {
    const calls = samples().filter((item) => !FLOW.includes(item.fn));
    const counts = tally(calls.map((item) => item.fn));
    expect(JSON.stringify(shortOf(counts, {
      carry_source: 2, carryable: 9, crash_cancelled: 8, failed_attempt: 1, landing_base_problem: 9, own_gates_only: 3, rework_section: 1, unfinished_why: 8,
    })), `各函数的顶层调用次数：低于下限的（全部：${JSON.stringify(counts)}）`).toBe("[]");
    replay(calls);
  }, 1_800_000);
});
