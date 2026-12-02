// 第 237 轮的契约：站主回信恢复 blocked 的主任务时，协调人读到旧状态不再把信吞掉（候选 #120）；推旧门禁一代时，执行端交差之后候选在旧门禁上的改动
// 与合同的 gate_compat 对账（候选 #121②）。
//   pytest 的场景：tests/test_kit_hub.py 里第 237 轮能逐次重放的五条用例（同 hub-r235：改状态的照调用当时记，读状态的放回调用当时的快照，纯函数只比参数
//   与结果；三边重放）。靠同一个 Engine 跨几步记着的东西（parked）、换掉 Hub.load_state 的钩子、同一个进程里拿着锁的两条不进来，由下面的手写场景补。
//   手写场景：拿着一份旧状态（blocked）调协调人的回合，状态锁的持有者已经不在（锁要接管、用完放掉）或活着（等满时限照常读）；真的 cmd_run 里
//   停着的主任务的信留在 new、不每一步都回来看，别的主任务照办，站主回信改回 active 时连同留着的那封一起办。变异清单 hub-r237.ts.json 照这一份挑。
// 不写转义序列。
import type { ChildProcess } from "node:child_process";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { COORDINATOR, OWNER } from "@themis/hub/constants";
import { renderLetter } from "@themis/hub/letters";
import { Hub, canonicalState } from "@themis/hub/mailbox";
import { newTaskState } from "@themis/hub/taskstate";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { IMPLS, PYTHON, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, removeDir, runBatch, runProbe, scratchDir, shortOf } from "./harness.ts";
import { AT, LF, PIN, type Scene, agreeFlow, flow, py, scene } from "./flow-fixtures.ts";
import { put, removeCreated, tempDir } from "./repo-fixtures.ts";
import { BASE_FILES, BOX, events, fields, letter, runnerCalls, turn, value } from "./engine-fixtures.ts";
import { holdLock, pidNormalized } from "./runner-fixtures.ts";

const ROOT = scratchDir("r237");
afterAll(() => {
  removeDir(ROOT);
  removeCreated();
});

const valueOf = (result: ProbeResult | undefined): PyValue => fromTagged(result?.["value"] as Tagged);

const TESTS = [
  "test_a_coordinator_turn_holding_a_stale_state_still_takes_the_owners_reply", "test_the_contract_carries_its_gate_compat_table_at_the_end",
  "test_contract_gate_compat_reads_back_only_a_well_formed_table", "test_gate_compat_diffs_pairs_each_gate_change_with_the_table",
  "test_the_exec_delivery_reconciles_old_gate_changes_with_the_contract_table",
];
const FLOW = ["Engine.coordinator_turn", "accept_contract", "finish_exec"];
const SNAPSHOT = ["gate_compat_report", "contract_requirements"];
const PURE = ["contract_gate_compat", "gate_compat_diffs"];

/** 样本里的 seen 与常量是 PyValue（Map、bigint），换回请求里的普通 JSON（同 hub-r235）。 */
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
  const tmp = mkdtempSync(join(ROOT, "samples-"));
  const recorded = runProbe(PYTHON, {
    op: "hub.audit_samples", tests: TESTS, functions: [...FLOW, ...SNAPSHOT, ...PURE], flow_functions: FLOW, snapshot_functions: SNAPSHOT, tmp,
  }, 900_000);
  expect(recorded.ok, JSON.stringify(recorded).slice(0, 2000)).toBe(true);
  const found = valueOf(recorded) as PyDict;
  expect(found.get("skipped")).toEqual([]);
  sampled = (found.get("calls") as PyDict[]).map((item) => {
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

/** 三边重放 calls，每一次都要与当时的结果相同（流程函数先过 pidNormalized）。 */
function replay(calls: readonly Call[]): void {
  const requests = calls.map((item) => item.request);
  const flowAt = (at: number): boolean => calls[at]?.request["op"] === "hub.contract_flow";
  const sampledPid = (at: number): Set<number> => new Set([Number(calls[at]?.request["self_pid"])]);
  const then = (at: number): unknown => (flowAt(at) ? pidNormalized(calls[at]?.result, sampledPid(at)) : calls[at]?.result);
  for (const impl of IMPLS) {
    const results = runBatch(impl, requests, REPLAY_TIMEOUT);
    const now = (at: number): unknown => {
      if (!flowAt(at)) return results[at];
      const found = results[at]?.["value"] as Record<string, unknown> | undefined;
      return pidNormalized(found, new Set([...sampledPid(at), Number(found?.["self_pid"])]));
    };
    const bad = calls.map((_, at) => at).filter((at) => JSON.stringify(now(at)) !== JSON.stringify(then(at)));
    const shown = bad.slice(0, 2).map((at) => ({ at, test: calls[at]?.test, fn: calls[at]?.fn, then: then(at), replay: results[at] }));
    expect(JSON.stringify(shown).slice(0, 8000), `${impl.name} 与当时的结果不同（共 ${bad.length} 处）`).toBe("[]");
  }
}

const tally = (items: readonly string[]): Record<string, number> =>
  Object.fromEntries([...new Set(items)].sort().map((key) => [key, items.filter((item) => item === key).length]));

describe("第 237 轮：pytest 的场景（样例只有 tests/test_kit_hub.py 里第 237 轮能逐次重放的五条）", () => {
  it("改状态的三个函数：放回调用当时的快照、照记录注入后三边重放，交回值、ts、文件、账本、git 状态与调用之后的参数都与当时的结果相同", () => {
    const all = samples().filter((item) => FLOW.includes(item.fn));
    // coordinator_turn：拿旧状态办站主的回信、真停着时留着；accept_contract：附上、照抄再交（不给与给一条）、四种退回；finish_exec：有对账一栏与没有
    expect(shortOf(tally(all.map((item) => item.fn)), { "Engine.coordinator_turn": 2, accept_contract: 4, finish_exec: 2 }),
      "各函数的顶层调用次数：低于下限的").toEqual([]);
    expect(all.filter((item) => item.skip !== null).map((item) => [item.test, item.fn, item.skip]), "采样器标的 skip").toEqual([]);
    replay(all);
  }, 1_800_000);

  it("读状态的与纯函数：放回调用当时的快照之后三边重放，逐字与当时的结果相同", () => {
    const calls = samples().filter((item) => !FLOW.includes(item.fn));
    const counts = tally(calls.map((item) => item.fn));
    expect(JSON.stringify(shortOf(counts, { contract_gate_compat: 12, contract_requirements: 2, gate_compat_diffs: 3, gate_compat_report: 4 })),
      `各函数的顶层调用次数：低于下限的（全部：${JSON.stringify(counts)}）`).toBe("[]");
    replay(calls);
  }, 1_800_000);
});

// -- 手写场景 ----------------------------------------------------------------------------------------------------------------

/** 第 237 轮手写场景的信：编号按 index 排（未读照名字排），from 是信头里的发信人。 */
const msgAt = (index: number, from: string): string => `20261101T0000${String(index).padStart(2, "0")}000000Z-${from}-000000`;
const REPLY = msgAt(1, "owner");
const LATE = msgAt(1, "planner");
const OTHER = msgAt(2, "owner");
const AGAIN = msgAt(3, "owner");

/** 主任务的状态：T001 照 status，T002 一直是进行中（只在 withOther 时有）。 */
function tasksOf(head: string, status: string, withOther: boolean): Map<string, PyValue> {
  const t001 = newTaskState("T001", "doc", "改文档", head, true, AT);
  t001.set("status", status);
  const tasks = new Map<string, PyValue>([["T001", t001]]);
  if (withOther) tasks.set("T002", newTaskState("T002", "next", "下一片", head, true, AT));
  return tasks;
}

/** 磁盘上的 state.json：T001 已是进行中（站主的 send 存完了），协调人的 new 里是站主的回信；more 再摆别的（状态锁目录）。 */
function replyScene(more: (repo: string) => void): { sc: Scene; path: string; stale: PyValue } {
  const box: { path: string; stale: PyValue } = { path: "", stale: null };
  const sc = scene(BASE_FILES, (repo, _wt, head) => {
    new Hub(repo).ensure();
    put(repo, `${BOX}/ledger/state.json`, canonicalState(new Map([["tasks", tasksOf(head, "active", false)]])));
    box.path = letter(repo, COORDINATOR, REPLY, OWNER, "T001", "回复");
    box.stale = py({ tasks: { T001: tasksOf(head, "blocked", false).get("T001") } });
    more(repo);
  });
  return { sc, path: box.path, stale: box.stale };
}

const filesOf = (state: Record<string, unknown> | undefined): { write: Record<string, string>; delete: string[] } =>
  state?.["files"] as { write: Record<string, string>; delete: string[] };
const skipped = (state: Record<string, unknown> | undefined): unknown[] =>
  events(state).filter((event) => event["event"] === "coordinator.skipped").map((event) => [event["reason"], event["letters"]]);
const LOCK = `${BOX}/.lock/owner.json`;

describe("第 237 轮：手写场景", () => {
  it("协调人拿着一份旧状态（blocked），站主的回信已投进来、状态已改回 active：拿着状态锁重读一次照常办（锁的持有者已经不在：接管、用完放掉）", () => {
    const dead = spawnSync(process.execPath, ["-e", ""]).pid as number; // 跑完就退出的进程号：状态锁的持有者已经不在
    const roots = tempDir("r237-inputs");
    const { sc, path, stale } = replyScene((repo) => put(repo, LOCK, `${JSON.stringify({ pid: dead, token: "gone", at: AT })}${LF}`));
    const [state] = agreeFlow([{
      ...flow("Engine.coordinator_turn", sc, [null, stale, [path]]),
      scripted: { runner: [turn("c1", { letters: [], state: "接着做" })], ensure_worktree: [value(sc.wt)], worktree_root: [value(roots)] },
    }]);
    expect(skipped(state)).toEqual([]);
    expect(runnerCalls(state).map((call) => [call["session_key"], String(call["prompt"]).includes("回复")])).toEqual([["T001", true]]);
    const files = filesOf(state);
    expect([files.delete.includes(`0/${BOX}/inbox/${COORDINATOR}/new/${REPLY}.md`), `0/${BOX}/inbox/${COORDINATOR}/cur/${REPLY}.md` in files.write,
      files.delete.includes(`0/${LOCK}`)]).toEqual([true, true, true]);
  }, 1_800_000);

  it("同上，状态锁被一个活着的进程拿着（task cleanup 删 worktree）：等满 SETTLED_STATE_WAIT 秒照常读，不报错、不一直等", () => {
    const held: ChildProcess[] = [];
    try {
      const roots = tempDir("r237-inputs");
      const { sc, path, stale } = replyScene((repo) => holdLock(join(repo, ...`${BOX}/.lock`.split("/")), held));
      const began = Date.now();
      const [state] = agreeFlow([{
        ...flow("Engine.coordinator_turn", sc, [null, stale, [path]]),
        scripted: { runner: [turn("c1", { letters: [], state: "接着做" })], ensure_worktree: [value(sc.wt)], worktree_root: [value(roots)] },
      }], (found) => found, REPLAY_TIMEOUT);
      expect(Date.now() - began >= 3 * 5_000, "三边各等满 5 秒").toBe(true);
      expect([skipped(state), runnerCalls(state).length, filesOf(state).delete.includes(`0/${LOCK}`)]).toEqual([[], 1, false]);
    } finally {
      for (const child of held) child.kill();
    }
  }, 1_800_000);

  it("真的 cmd_run：停着的主任务的信留在 new、只记一次跳过，别的主任务照办；站主回信改回 active 时（这里由放回扣信那一步写进来）连同留着的那封一起办", () => {
    const roots = tempDir("r237-inputs");
    const box: { active: string; reply: string } = { active: "", reply: "" };
    const sc = scene(BASE_FILES, (repo, _wt, head) => {
      new Hub(repo).ensure();
      put(repo, `${BOX}/ledger/state.json`, canonicalState(new Map([["tasks", tasksOf(head, "blocked", true)]])));
      letter(repo, COORDINATOR, LATE, "planner-opus", "T001-1-plan", "进度");
      letter(repo, COORDINATOR, OTHER, OWNER, "T002", "回复"); // 不是例行信：内核不代办，起协调人的回合
      box.active = canonicalState(new Map([["tasks", tasksOf(head, "active", true)]]));
      const meta = new Map([["msg-id", AGAIN], ["from", OWNER], ["to", COORDINATOR], ["task-id", "T001"], ["in-reply-to", "none"], ["type", "回复"]]);
      box.reply = renderLetter(meta, fields({ 摘要: "站主看过了，接着做" }));
    }, true);
    const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");
    // 放回扣信每一步调一次：第三、四步只剩留着的那封（T001 还停着，选信要跳过它、这一步没事做）；第五步之前站主的 send 存完了（T001 改回 active）、
    // 回信投进了协调人的 new
    const release = Array.from({ length: 14 }, (_, index) => (index === 4
      ? { ...(value([]) as object), files: { write: { [`0/${BOX}/ledger/state.json`]: b64(box.active), [`0/${BOX}/inbox/${COORDINATOR}/new/${AGAIN}.md`]: b64(box.reply) } } }
      : value([])));
    const args = { repo: sc.repo, task: null, max_steps: 6, idle_exit: 5, poll: 1, settle: 0, no_restart: true, parallel: 1, allow_dirty_kernel: false };
    const [state] = agreeFlow([{
      ...flow("cmd_run", sc, [args]), pin: PIN, clock: "sleep",
      scripted: {
        release_held: release, [`runner:${COORDINATOR}`]: [turn("c0", { letters: [], state: "T002 开工" }), turn("c1", { letters: [], state: "T001 接着做" })],
        ensure_worktree: [value(sc.wt), value(sc.wt)], worktree_root: [value(roots), value(roots)],
      },
    }], (found) => pidNormalized(found, new Set([Number(found["self_pid"])])), REPLAY_TIMEOUT);
    expect(skipped(state)).toEqual([["主任务 T001 状态为 blocked", [`${LATE}.md`]]]);
    const calls = runnerCalls(state);
    expect(calls.map((call) => call["session_key"])).toEqual(["T002", "T001"]);
    expect([String(calls[1]?.["prompt"]).includes("规划端") || String(calls[1]?.["prompt"]).includes(LATE), String(calls[1]?.["prompt"]).includes("站主看过了，接着做")])
      .toEqual([true, true]);
    const files = filesOf(state);
    expect([LATE, OTHER, AGAIN].map((name) => `0/${BOX}/inbox/${COORDINATOR}/cur/${name}.md` in files.write)).toEqual([true, true, true]);
    expect(events(state).filter((event) => event["event"] === "runner.stopped").map((event) => event["steps"])).toEqual([3]);
  }, 1_800_000);
});
