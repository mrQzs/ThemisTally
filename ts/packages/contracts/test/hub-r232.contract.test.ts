// 第 232 轮的契约：落地预演在门禁基准之后接着跑合同的检查（候选 #109），门禁热修补之后先在新的基准测试上复检现成的候选（候选 #107）。
//   一、pytest 的场景：tests/test_kit_hub.py 里第 232 轮的六条用例。改状态的六个函数照调用当时记（同 ⑤e2b：交回值、ts、文件、账本、git 状态），
//       run_contract_checks 同 sweep_gates、mkdtemp 照记录注入（python_probe.py 的 FLOW_ALWAYS）；读状态的五个放回调用当时的快照、纯函数只比参数与
//       结果；三边重放。只放这六条（不进 hub-sweep、hub-runexec 那几份大的采样）：变异清单 hub-r232.ts.json 照这一份挑，一条变异几分钟跑完。
//   二、run_contract_checks 三边真跑：判定照调度器的 runCommandItem（退出码、期望的退出码、两种输出模式、cwd 出界、超时），setup 没过就停。
//   三、只测 TS：withSweepWindow 排队的上限加上 rehearsalSeconds（进行中、过了检查的候选的合同检查时限）。
// 不写转义序列。
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { sleepSync } from "@themis/base/fsutil";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { Hub } from "@themis/hub/mailbox";
import { REAL_SWEEP_DEPS, type SweepDeps, rehearsalSeconds, withSweepWindow } from "@themis/hub/sweep";
import { newTaskState } from "@themis/hub/taskstate";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { IMPLS, PYTHON, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, REPO, removeDir, runBatch, runProbe, scratchDir, shortOf } from "./harness.ts";
import { AT, LF, kernelPython, py, scene } from "./flow-fixtures.ts";
import { put, removeCreated, tempDir } from "./repo-fixtures.ts";

const ROOT = scratchDir("r232");
afterAll(() => {
  removeDir(ROOT);
  removeCreated();
});

const valueOf = (result: ProbeResult | undefined): PyValue => fromTagged(result?.["value"] as Tagged);

const TESTS = [
  "test_landing_rehearsal_runs_the_contracts_other_checks_and_waives_them", "test_a_rehearsal_whose_contract_check_fails_tells_the_owner_with_the_kernel_commits",
  "test_background_sweeps_wait_for_the_rehearsal_checks_of_active_candidates",
  "test_a_gate_hotfix_rechecks_the_carried_candidate_and_delivers_it_without_dispatching", "test_a_gate_hotfix_recheck_that_fails_redispatches_with_what_is_left",
  "test_the_hotfix_recheck_runs_only_when_the_carried_candidate_could_pass",
];
const FLOW = ["rehearse_landing", "rehearsal_letter", "run_exec", "hotfix_recheck", "apply_candidate", "record_pass"];
const SNAPSHOT = ["rehearsed_waiver", "rehearsal_seconds", "recheck_wanted", "recheck_waivers", "rework_section"];
const PURE = ["recheck_lines"];

interface Call {
  readonly test: string;
  readonly fn: string;
  readonly skip: string | null;
  readonly result: unknown;
  readonly request: ProbeRequest;
}

let sampled: Call[] | null = null;
/** 采一次样（几个 it 共用）：流程函数照 ⑤e2b 记，读状态的照 ⑤e2a 记，纯函数只记参数与结果。 */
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
        inner: JSON.parse(item.get("inner") as string), python,
      }
      : { op: "hub.contract", fn, args, restores };
    return {
      test: item.get("test") as string, fn, skip: (item.get("skip") as string | undefined) ?? null, result: JSON.parse(item.get("result") as string) as unknown, request,
    };
  });
  return sampled;
}

/** 三边重放 calls，每一次都要与当时的结果相同；交回不同的几处（最多两处，截断）。 */
function replay(calls: readonly Call[]): void {
  const requests = calls.map((item) => item.request);
  for (const impl of IMPLS) {
    const results = runBatch(impl, requests, REPLAY_TIMEOUT);
    const shownOf = (at: number): unknown => (calls[at]?.request["op"] === "hub.contract_flow" ? results[at]?.["value"] : results[at]);
    const bad = calls.map((_, at) => at).filter((at) => JSON.stringify(shownOf(at)) !== JSON.stringify(calls[at]?.result));
    const shown = bad.slice(0, 2).map((at) => ({ at, test: calls[at]?.test, fn: calls[at]?.fn, then: calls[at]?.result, replay: results[at] }));
    expect(JSON.stringify(shown).slice(0, 8000), `${impl.name} 与当时的结果不同（共 ${bad.length} 处）`).toBe("[]");
  }
}

describe("第 232 轮：pytest 的场景（样例只有 tests/test_kit_hub.py 里第 232 轮的六条）", () => {
  it("改状态的六个函数：放回调用当时的快照、照记录注入后三边重放，交回值、ts、文件、账本、git 状态都与当时的结果相同", () => {
    const all = samples().filter((item) => FLOW.includes(item.fn));
    const counts = Object.fromEntries(FLOW.map((fn) => [fn, all.filter((item) => item.fn === fn).length]));
    // rehearse_landing：过了一次，没过四次（合同检查没过、setup 没过、门禁基准红了、没有内核提交的那次）；run_exec：复检全过、没过各一次
    expect(shortOf(counts, { rehearse_landing: 5, rehearsal_letter: 1, run_exec: 2, hotfix_recheck: 2, apply_candidate: 1, record_pass: 2 }),
      "各函数的顶层调用次数：低于下限的").toEqual([]);
    expect(all.filter((item) => item.skip !== null).map((item) => [item.test, item.fn, item.skip]), "采样器标的 skip").toEqual([]);
    const inner = all.flatMap((item) => item.request["inner"] as { fn: string }[]);
    const injected = Object.fromEntries([...new Set(inner.map((entry) => entry.fn))].sort().map((fn) => [fn, inner.filter((entry) => entry.fn === fn).length]));
    // run_contract_checks：预演四次（门禁基准红了的那次不跑）加复检两次；mkdtemp 与 worktree_root：预演五次、复检全过两次、没过三次、搬不过去一次、战后 worktree 一次
    expect(shortOf(injected, { mkdtemp: 12, run_contract_checks: 6, run_pd: 5, sweep_gates: 5, rerun_failed_gates: 1, worktree_root: 12 }),
      "注入的内层调用：低于下限的").toEqual([]);
    replay(all);
  }, 1_800_000);

  it("读状态的五个与纯函数：放回调用当时的快照之后三边重放，逐字与当时的结果相同", () => {
    const calls = samples().filter((item) => !FLOW.includes(item.fn));
    const counts = Object.fromEntries([...SNAPSHOT, ...PURE].map((fn) => [fn, calls.filter((item) => item.fn === fn).length]));
    expect(shortOf(counts, { rehearsed_waiver: 3, rehearsal_seconds: 1, recheck_wanted: 14, recheck_waivers: 2, rework_section: 1, recheck_lines: 3 }),
      "各函数的顶层调用次数：低于下限的").toEqual([]);
    replay(calls);
  }, 1_800_000);
});

/** 不经 hub.contract_flow 的：三边各跑一次逐个比，交回 Python 的结果。 */
function agreeCalls(requests: readonly ProbeRequest[]): ProbeResult[] {
  const [python, ...others] = IMPLS.map((impl) => runBatch(impl, requests, 300_000));
  for (const [index, other] of others.entries()) {
    expect(JSON.stringify(other), `${IMPLS[index + 1]?.name} 与 Python 不同`).toBe(JSON.stringify(python));
  }
  return python as ProbeResult[];
}

describe("第 232 轮：run_contract_checks（手写，三边真跑合同的 setup 与检查）", () => {
  it("判定照调度器的 runCommandItem：退出码、期望的退出码、两种输出模式、cwd 出界、超时；日志全文照交；setup 没过就停、检查都不跑", () => {
    const sc = scene({ "src/doc.py": ["x = 1", ""].join(LF) }, () => undefined, false);
    const python = kernelPython();
    const item = (id: string, code: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
      ({ id, argv: [python, "-c", code], cwd: ".", timeout_seconds: 60, required: true, expected_exit_code: 0, ...extra });
    const checks = [
      item("V01", "print('V01 过了')"), item("V02", "print('V02 坏了'); raise SystemExit(3)"),
      item("V03", "print('没有那一行')", { output_must_match: ["^应有的一行$"] }), item("V04", "print('有禁止的字')", { output_must_not_match: ["禁止"] }),
      item("V05", "print('x')", { cwd: "../outside" }), item("V06", "import time; time.sleep(30)", { timeout_seconds: 1 }),
      item("V07", "raise SystemExit(2)", { expected_exit_code: 2 }),
    ];
    const call = (setup: unknown[]): ProbeRequest => ({
      op: "hub.contract", fn: "run_contract_checks", args: [sc.repo, sc.repo, setup, checks].map((arg) => toTagged(py(arg))), restores: [], python,
    });
    const results = agreeCalls([call([item("S01", "print('setup 过了')")]), call([item("S01", "print('装不上'); raise SystemExit(5)")])]);
    const rows = (valueOf(results[0]) as PyDict[]).map((row) => ["id", "kind", "status", "passed", "reason"].map((key) => row.get(key)));
    expect(rows).toEqual([
      ["S01", "setup", "passed", true, ""], ["V01", "check", "passed", true, ""], ["V02", "check", "failed", false, "退出码 3 ≠ 期望 0"],
      ["V03", "check", "failed", false, "输出未匹配 ^应有的一行$"], ["V04", "check", "failed", false, "输出命中禁止模式 禁止"],
      ["V05", "check", "blocked", false, "cwd 不存在或位于工作副本之外"], ["V06", "check", "failed", false, "超时"], ["V07", "check", "passed", true, ""],
    ]);
    expect((valueOf(results[0]) as PyDict[]).slice(0, 3).map((row) => row.get("log"))).toEqual([`setup 过了${LF}`, `V01 过了${LF}`, `V02 坏了${LF}`]);
    expect((valueOf(results[1]) as PyDict[]).map((row) => [row.get("id"), row.get("status"), row.get("log")])).toEqual([["S01", "failed", `装不上${LF}`]]);
  }, 300_000);
});

describe("第 232 轮：后台回归排队的上限加上合同检查的时限（只测 TS）", () => {
  it("进行中、过了检查的候选：setup 1 秒加 V01 2 秒（不是 required 的不算）；前一份拿着 .sweep 2.5 秒，给 1 秒的上限也等得到；没有这样的候选就照旧超时", async () => {
    const repo = tempDir("r232-sweep-wait");
    const hub = new Hub(repo);
    hub.ensure();
    const runDir = join(repo, ".agent", "runs", "t001-doc", "attempt-001");
    put(repo, ".agent/runs/t001-doc/attempt-001/contract.json", JSON.stringify({
      setup: [{ id: "S01", argv: ["x"], timeout_seconds: 1 }],
      checks: [{ id: "V01", argv: ["x"], timeout_seconds: 2 }, { id: "V02", argv: ["x"], timeout_seconds: 50, required: false }],
    }));
    const state = hub.loadState();
    const ts = newTaskState("T001", "doc", "改文档", "a".repeat(40), true, AT);
    (ts.get("contract") as PyDict).set("key", "t001-doc.v1");
    ts.set("exec", py({ run_dir: runDir, check_ok: true }));
    state.tasks().set("T001", ts);
    await hub.saveState(state);
    expect(rehearsalSeconds(hub)).toBe(3);
    const deps: SweepDeps = { ...REAL_SWEEP_DEPS, sweepWaitSeconds: 1 };
    let held = 0;
    const holdFor = (seconds: number): Promise<unknown> => {
      held += 1;
      const ready = join(repo, `held-${held}`);
      const script = [
        "import sys", "import time", "from pathlib import Path", `sys.path.insert(0, ${JSON.stringify(join(REPO, "scripts"))})`, "import kit_hub as kh",
        `with kh.DirLock(Path(${JSON.stringify(join(repo, ".agent", "mailbox", ".sweep"))}), wait_seconds=5):`,
        `    Path(${JSON.stringify(ready)}).write_text("ok")`, `    time.sleep(${seconds})`, "",
      ].join(LF);
      const child = spawn(kernelPython(), ["-c", script], { stdio: "ignore", env: { ...process.env, PYTHONUTF8: "1" } });
      const exited = new Promise((resolve) => child.on("exit", resolve));
      for (let waited = 0; !existsSync(ready) && waited < 600; waited += 1) sleepSync(50);
      return exited;
    };
    let exited = holdFor(2.5);
    const started = Date.now();
    expect(await withSweepWindow(hub, "owner-sweep", "站主提交之后的回归", async () => "ran", deps)).toBe("ran");
    expect(Date.now() - started, "等到前一份放掉").toBeGreaterThan(1500);
    await exited;
    const later = hub.loadState();
    ((later.tasks().get("T001") as PyDict).get("exec") as PyDict).set("check_ok", false); // 候选没过检查：不会被预演，不多给
    await hub.saveState(later);
    expect(rehearsalSeconds(hub)).toBe(0);
    exited = holdFor(2.5);
    await expect(withSweepWindow(hub, "owner-sweep", "站主提交之后的回归", async () => "ran", deps)).rejects.toThrow("锁被占用");
    await exited;
  }, 60_000);
});
