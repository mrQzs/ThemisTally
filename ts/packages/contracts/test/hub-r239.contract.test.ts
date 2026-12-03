// 第 239 轮的契约：候选 #122 的磁盘残留。②结项收尾（retire_attempts，task cleanup 同一份）把派遣根目录下名字对得上本任务某个 attempt 记录、git 没登记的
// 目录删掉，不跟目录联接；③supervisor 每轮看一次仓库所在盘的可用空间，低于 3 GB 给站主写阻塞信，同一档 6 小时之内只写一封。
//   手写场景（三边各自先原地放回再跑，交回值、ts、文件、账本、git 状态逐字比）：派遣根目录与联接指向的目录都在仓库外，放回时照记下的重建联接，登记着的
//   worktree 连同 .git 一起放回；可用空间由 disk_watch 的参数给、cmd_run 里照剧本注入 disk_free（契约缺省交一个够大的数，见两个探针）。
//   变异清单 hub-r239.ts.json 照这一份挑。
// 不写转义序列。
import { chmodSync, cpSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { Hub, canonicalState } from "@themis/hub/mailbox";
import { newTaskState } from "@themis/hub/taskstate";
import { afterAll, describe, expect, it } from "vitest";
import { copyTreeTimes } from "../src/tree-times.ts";
import { REPLAY_TIMEOUT } from "./harness.ts";
import { AT, LF, type Scene, agreeFlow, flow, pd, returned, scene, written } from "./flow-fixtures.ts";
import { git, newRepo, put, removeCreated, tempDir } from "./repo-fixtures.ts";
import { BASE_FILES, BOX, events, value } from "./engine-fixtures.ts";
import { pidNormalized } from "./runner-fixtures.ts";

afterAll(removeCreated);

const GB = 1024 ** 3;
const ownPid = (state: Record<string, unknown>): unknown => pidNormalized(state, new Set([Number(state["self_pid"])]));
const letterKeys = (state: Record<string, unknown> | undefined): string[] => Object.keys(written(state)).filter((key) => key.includes("/inbox/站主/new/"));
const letterOf = (state: Record<string, unknown> | undefined): string => {
  const [key] = letterKeys(state);
  return Buffer.from(written(state)[key as string] as string, "base64").toString("utf8");
};
const firstChars = (text: string, size: number): string => [...text].slice(0, size).join("");
const snapshot = (from: string, to: string): void => {
  cpSync(from, to, { recursive: true, preserveTimestamps: true });
  copyTreeTimes(from, to);
};

interface Orphans {
  readonly sc: Scene;
  readonly root: string;
  readonly worker: string;
  readonly verify: string;
  readonly registered: string;
  readonly runDir: (name: string) => string;
}

/**
 * 派遣根目录 root（仓库外）下 t001-doc 两个 attempt 的目录。attempt-001（INTEGRATED，meta 是 meta 给的）：执行的 worktree 与验收副本都没登记；worktree 的
 * node_modules 里有一个目录联接，指向仓库外的 keep（删的时候不能进去），.bin 下有一个只读文件。attempt-002（INTEGRATED）：worktree 是登记着的真 worktree，
 * 照旧交给调度器的 cleanup（这里注入）。另有名字对不上记录的：attempt-009、别的主任务、阶段 worktree。放回的次序：仓库、keep、派遣根目录、登记的 worktree
 * （python_probe 重建联接用 _winapi.CreateJunction，联接指向的目录不在时报 FileNotFoundError，12-03 量过；Node 的 symlinkSync 不查）。
 */
function orphanScene(meta?: Record<string, unknown>): Orphans {
  const made = newRepo("flow-scene", BASE_FILES);
  const head = made.head;
  // 仓库路径先解析成长名：pi_dispatch 的 Repo.worktree_root 拿解析过的派遣根目录与没解析的仓库路径比，仓库写成系统临时目录的 8.3 短名时认不出
  // “在仓库里”（Python 与 TS 都这样，12-03 量过），派遣根目录设在仓库里的那一份就走不到报错那条路
  const repo = realpathSync.native(made.repo);
  const outside = tempDir("r239-orphans");
  const root = join(outside, "worktrees");
  const keep = join(outside, "keep");
  const short = firstChars(basename(repo), 16);
  const worker = join(root, `${short}-t001-doc-a001-abcd1234`);
  const verify = join(root, `${short}-t001-doc-a001-verify-xyz98765`);
  const registered = join(root, `${short}-t001-doc-a002-reg00000`);
  mkdirSync(root, { recursive: true });
  git(repo, "worktree", "add", "-q", "--detach", registered, head);
  new Hub(repo).ensure();
  const runDir = (name: string): string => join(repo, ".agent", "runs", "t001-doc", name);
  for (const [name, record] of [["attempt-001", meta ?? { task_id: "t001-doc", attempt_no: 1, worktree: worker }],
    ["attempt-002", { task_id: "t001-doc", attempt_no: 2, worktree: registered }]] as const) {
    mkdirSync(runDir(name), { recursive: true });
    writeFileSync(join(runDir(name), "state.json"), JSON.stringify({ state: "INTEGRATED" }));
    writeFileSync(join(runDir(name), "meta.json"), JSON.stringify(record));
  }
  const tpl = tempDir("r239-tpl");
  snapshot(repo, join(tpl, "repo"));
  snapshot(registered, join(tpl, "registered"));
  const tplRoot = join(tpl, "worktrees");
  put(tplRoot, `${basename(worker)}/src.txt`, "候选");
  put(tplRoot, `${basename(worker)}/node_modules/.bin/tool.cmd`, "@echo off");
  chmodSync(join(tplRoot, basename(worker), "node_modules", ".bin", "tool.cmd"), 0o444);
  put(tplRoot, `${basename(verify)}/tests/a.txt`, "验收副本");
  for (const other of [`${short}-t001-doc-a009-nobody00`, `${short}-t002-web-a001-other000`, `${short}-hub-t001-base-stage000`]) put(tplRoot, `${other}/x.txt`, "不动");
  put(join(tpl, "keep"), "pkg.js", "// 别的地方的依赖");
  const sc: Scene = {
    repo, wt: registered, head, roots: [repo, root, keep],
    restores: [{ from: join(tpl, "repo"), to: repo, links: [], git: true }, { from: join(tpl, "keep"), to: keep, links: [], git: false },
      { from: tplRoot, to: root, links: [[`${basename(worker)}/node_modules/pkg`, keep, "junction"]], git: false },
      { from: join(tpl, "registered"), to: registered, links: [], git: true }],
  };
  return { sc, root, worker, verify, registered, runDir };
}

/** T001 的 ts（合同族 t001-doc），照 make_ts 建。 */
const t001 = (): PyDict => newTaskState("T001", "doc", "改文档", "a".repeat(40), true, AT);
const orphanEvents = (state: Record<string, unknown> | undefined): unknown[] =>
  events(state).filter((event) => event["event"] === "attempt.orphan_removed").map((event) => [event["task"], event["attempt"], event["path"]]);
const deletedOf = (state: Record<string, unknown> | undefined): string[] => [...(state?.["files"] as { delete: string[] }).delete].sort();

describe("第 239 轮：结项收尾清掉派遣根目录下没登记的 attempt 目录（候选 #122②）", () => {
  it.skipIf(process.platform !== "win32")("retire_attempts：名字对得上 attempt 记录、没登记的两个目录删掉（只读文件照删），联接只删它本身（keep 原样）；登记着的照旧交给调度器的 cleanup；对不上的不动", () => {
    const { sc, root, worker, verify, runDir } = orphanScene();
    const [state] = agreeFlow([flow("retire_attempts", sc, [t001(), "收尾"], {
      env: { PI_DISPATCH_WORKTREE_ROOT: root }, inner: [pd(["cleanup", runDir("attempt-002")], 0, "已移除 worktree")], replaced: ["run_pd"],
    })], (found) => found, REPLAY_TIMEOUT);
    expect(returned(state)).toEqual([]);
    const deleted = deletedOf(state);
    expect(deleted.filter((key) => key.startsWith("1/")).map((key) => key.split("/")[1]).filter((name, at, all) => all.indexOf(name) === at), "两个目录")
      .toEqual([basename(worker), basename(verify)].sort());
    expect(deleted.filter((key) => key.startsWith("2/")), "联接指向的目录一个文件也没少").toEqual([]);
    // 账本记的是 worktree_root 解析过的路径（系统临时目录的短名换成长名），不是 tempDir 交的写法
    const resolved = realpathSync.native(root);
    expect(orphanEvents(state)).toEqual([["T001", "attempt-001", join(resolved, basename(worker))], ["T001", "attempt-001", join(resolved, basename(verify))]]);
  }, 1_800_000);

  it.skipIf(process.platform !== "win32")("orphan_attempt_dirs：meta 没有 task_id 或 attempt_no、attempt_no 不是整数、派遣根目录读不出（在仓库里）时一个也不算、一个也不删；"
    + "最后一份 meta 记着 worktree，照旧交给调度器的 cleanup、拒删照旧报“没删掉”", () => {
    const refused = "ERROR: 存在但不是本仓库登记的 worktree，拒绝删除";
    const requests = [{ task_id: "t001-doc" }, { attempt_no: 1 }, { task_id: "t001-doc", attempt_no: "1" }, { task_id: "t001-doc", attempt_no: true }, null].map((meta) => {
      const { sc, root, runDir } = orphanScene(meta ?? undefined);
      // 最后一份 meta 是好的（记着 worktree），派遣根目录却设在仓库里（pi_dispatch 的 worktree_root 拒绝）：attempt-001 的目录还在，照旧交给 cleanup
      const env = { PI_DISPATCH_WORKTREE_ROOT: meta === null ? join(sc.repo, "inside") : root };
      const inner = [...(meta === null ? [pd(["cleanup", runDir("attempt-001")], 3, refused)] : []), pd(["cleanup", runDir("attempt-002")], 0, "已移除 worktree")];
      return flow("retire_attempts", sc, [t001(), "收尾"], { env, inner, replaced: ["run_pd"] });
    });
    const states = agreeFlow(requests, (found) => found, REPLAY_TIMEOUT);
    expect(states.map((state) => returned(state))).toEqual([[], [], [], [], [`attempt-001 的 worktree 没删掉：${refused}`]]);
    for (const state of states) {
      expect(orphanEvents(state)).toEqual([]);
      expect(deletedOf(state)).toEqual([]);
    }
  }, 1_800_000);
});

describe("第 239 轮：supervisor 盯仓库所在盘的可用空间（候选 #122③）", () => {
  const mailbox = (more: (repo: string) => void = () => undefined): Scene => scene(BASE_FILES, (repo) => {
    new Hub(repo).ensure();
    more(repo);
  }, false);
  const record = (repo: string, data: Record<string, unknown>): void => put(repo, `${BOX}/ledger/disk-low.json`, `${JSON.stringify(data)}${LF}`);

  it("disk_watch：正好 3 GB 不写；低于 3 GB 写一封阻塞信（GB 数照 Python 的 %.1f），记 disk-low.json 与 disk.low；同一档 6 小时之内不写，更低一档、满 6 小时、记的读不出、记的在以后都照写", () => {
    const empty = mailbox();
    const recent = mailbox((repo) => record(repo, { 3: "2026-10-31T18:00:01Z", 1: "2026-10-31T18:00:00Z", 2: "昨天" }));
    const future = mailbox((repo) => record(repo, { 2: "2026-11-01T01:00:00Z" }));
    const broken = mailbox((repo) => put(repo, `${BOX}/ledger/disk-low.json`, "[1, 2]"));
    const states = agreeFlow([
      flow("disk_watch", empty, [130 * GB, 3 * GB]), flow("disk_watch", empty, [130 * GB, 3 * GB - 1]), flow("disk_watch", empty, [130 * GB, Math.floor(1.25 * GB)]),
      flow("disk_watch", recent, [130 * GB, Math.floor(2.5 * GB)]), flow("disk_watch", recent, [130 * GB, Math.floor(0.4 * GB)]),
      flow("disk_watch", recent, [130 * GB, Math.floor(1.5 * GB)]), flow("disk_watch", broken, [130 * GB, 100]), flow("disk_watch", future, [130 * GB, Math.floor(1.5 * GB)]),
    ], (found) => found, REPLAY_TIMEOUT);
    expect(states.map((state) => returned(state))).toEqual([null, 3n, 2n, null, 1n, 2n, 1n, 2n]);
    expect(letterKeys(states[0])).toEqual([]);
    expect(letterOf(states[1])).toContain("摘要: 仓库所在的盘只剩 3.0 GB 可用（低于 3 GB）：检查、依赖安装与派遣随时会红在磁盘写满（ENOSPC）");
    expect(letterOf(states[1])).toContain(`可用 ${3 * GB - 1} 字节，共 ${130 * GB} 字节；低于 3 GB 写信`);
    expect(letterOf(states[2]), "1.25 照 Python 的四舍六入五成双").toContain("只剩 1.2 GB 可用（低于 2 GB）");
    expect(letterKeys(states[3]), "同一档、离上一封不到 6 小时").toEqual([]);
    const saved = JSON.parse(Buffer.from(written(states[4])[`0/${BOX}/ledger/disk-low.json`] as string, "base64").toString("utf8")) as Record<string, unknown>;
    expect(saved).toEqual({ 1: AT, 2: "昨天", 3: "2026-10-31T18:00:01Z" });
    expect(events(states[5]).filter((event) => event["event"] === "disk.low").map((event) => [event["tier"], event["free"], event["total"]]))
      .toEqual([[2, Math.floor(1.5 * GB), 130 * GB]]);
  }, 1_800_000);

  it("cmd_run 的 supervisor 每一轮看一次（disk_tick）：盘低时写信、照常办完这一轮；契约缺省的 disk_free 交 1 TB，不写", () => {
    const sc = scene(BASE_FILES, (repo, _wt, head) => {
      new Hub(repo).ensure();
      put(repo, `${BOX}/ledger/state.json`, canonicalState(new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T001", newTaskState("T001", "t001", "主任务 T001", head, true, AT)]])]])));
    }, false);
    const runArgs = { repo: sc.repo, task: null, max_steps: 5, idle_exit: 3600, poll: 0.5, settle: 0, no_restart: true, parallel: 2, allow_dirty_kernel: false };
    const script = { kernel_changes: [value([])], requeue_interrupted: [value([])], tasks_with_work: [value([])], code_fingerprint: [value("a"), value("a"), value("b")],
      sleep: [value(null)] };
    const [low, roomy] = agreeFlow([
      { ...flow("cmd_run", sc, [runArgs]), scripted: { ...script, disk_free: [value([100 * GB, 512 * 1024 ** 2])] } },
      { ...flow("cmd_run", sc, [runArgs]), scripted: script },
    ], ownPid, REPLAY_TIMEOUT);
    expect(returned(low)).toEqual(0n);
    expect(letterOf(low)).toContain("只剩 0.5 GB 可用（低于 1 GB）");
    expect(events(low).map((event) => event["event"])).toEqual(expect.arrayContaining(["runner.started", "disk.low", "runner.code_changed", "runner.stopped"]));
    expect(letterKeys(roomy)).toEqual([]);
  }, 1_800_000);
});
