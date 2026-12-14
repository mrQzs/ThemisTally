import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { initFileAttributes } from "@themis/base/native";
import { type PyDict, type PyValue, dumps, loads } from "@themis/base/pyjson";
import type { Settings } from "@themis/config/decisions";
import { cmdTaskAfter, cmdTaskNew, type CommandOut } from "../src/commands.ts";
import { COORDINATOR, EXIT_USAGE, KERNEL, OWNER } from "../src/constants.ts";
import { workerEnv } from "../src/delivery.ts";
import { Engine, type EngineRunner, REAL_ENGINE_DEPS, releaseDependents } from "../src/engine.ts";
import { HubError } from "../src/errors.ts";
import { finalize, landOracle, REAL_LAND_DEPS } from "../src/land.ts";
import { renderLetter } from "../src/letters.ts";
import { Hub, ledgerEvents } from "../src/mailbox.ts";
import { afterTaskSummaries, turnPrompt } from "../src/prompt.ts";
import { REAL_EXEC_DEPS, runJev, writeReview } from "../src/runexec.ts";
import { guardStart, jevModeOf, newTaskState, routineMoves, stageStatusTable, tierOf } from "../src/taskstate.ts";

initFileAttributes();

function initRepo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  for (const args of [
    ["init", "-q"],
    ["config", "user.email", "it06@example.invalid"],
    ["config", "user.name", "it06-test"],
  ]) {
    execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  }
  writeFileSync(join(dir, "README.md"), "# it06 test repo\n", "utf8");
  writeFileSync(join(dir, ".gitignore"), ".agent/\n", "utf8");
  execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "pipe" });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir, stdio: "pipe" });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
}

function makeOut(): { out: CommandOut; stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const out: CommandOut = {
    print: (text = "") => stdout.push(text),
    printErr: (text = "") => stderr.push(text),
  };
  return { out, stdout, stderr };
}

function makeLetter(from: string, to: string, taskId: string, type: string, extraFields: Record<string, string> = {}): string {
  const meta = new Map<string, string>([
    ["msg-id", `m-${taskId}-${type}`],
    ["from", from],
    ["to", to],
    ["task-id", taskId],
    ["in-reply-to", "none"],
    ["type", type],
  ]);
  const fields = new Map<string, PyValue>([
    ["摘要", `${taskId} ${type}`],
    ["提交", "无"],
    ["验证", "通过"],
    ["偏离", "无"],
    ["需协调人决定", "无"],
    ["证据", `.agent/mailbox/tasks/${taskId}/report.md`],
    ...Object.entries(extraFields),
  ]);
  return renderLetter(meta, fields);
}

describe("IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards", () => {
  let tmpDir = "";

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "themis-hub-it06-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre", async () => {
    const repo = join(tmpDir, "repo-l1");
    const head = initRepo(repo);
    const hub = new Hub(repo);
    hub.ensure();

    const briefPath = join(tmpDir, "brief.md");
    writeFileSync(briefPath, "# L1 Task Brief\nFix small typo in README.md.\n", "utf8");

    const { out } = makeOut();

    // Invalid tier rejected
    let badTierErr: unknown = null;
    try {
      await cmdTaskNew(
        { repo, task: "T001", slug: "bad-tier", title: "Bad Tier", brief: briefPath, tier: "L3" },
        out,
      );
    } catch (err) {
      badTierErr = err;
    }
    expect(badTierErr).toBeInstanceOf(HubError);
    expect((badTierErr as HubError).code).toBe(EXIT_USAGE);

    // Default tier is L2
    await cmdTaskNew(
      { repo, task: "T001", slug: "default-l2", title: "Default L2", brief: briefPath },
      out,
    );
    const state1 = hub.loadState();
    const t1 = state1.tasks().get("T001") as PyDict;
    expect(tierOf(t1)).toBe("L2");
    expect(guardStart(t1, "1-plan")).toBeNull();
    expect(guardStart(t1, "2-contract")).toContain("1-plan");

    // Create L1 task T002
    await cmdTaskNew(
      { repo, task: "T002", slug: "fast-l1", title: "Fast L1 Task", brief: briefPath, tier: "L1" },
      out,
    );
    const state2 = hub.loadState();
    const ts = state2.tasks().get("T002") as PyDict;
    expect(tierOf(ts)).toBe("L1");
    expect(stageStatusTable(ts)).toContain("档位：L1");

    // Skipped stages are blocked on L1
    for (const skipped of ["1-plan", "3-gate-pre", "3j-jev", "4-audit-pre", "6j-jev"]) {
      expect(guardStart(ts, skipped)).toContain("L1 轻量模式跳过");
    }

    // Step 1: owner -> 2-contract (no 1-plan needed)
    expect(guardStart(ts, "2-contract")).toBeNull();
    const [m1, why1] = routineMoves([makeLetter(OWNER, COORDINATOR, "T002", "任务")], ts);
    expect(why1).toBeNull();
    expect(m1.length).toBe(1);
    expect(m1[0]!.get("suffix")).toBe("2-contract");

    const engine = new Engine(hub, null, "T002", {
      ...REAL_ENGINE_DEPS,
      runJev: async () => {
        throw new Error("autoJev must not run on L1 tasks");
      },
    });
    const [ok1, err1] = await engine.route(state2, ts, ["001.md"], [makeLetter(OWNER, COORDINATOR, "T002", "任务")]);
    expect(ok1).toBe(true);
    expect(err1).toBeNull();

    // Deliver 2-contract (write contract files too for writeReview/finalize)
    const stages = ts.get("stages") as PyDict;
    const sContract = stages.get("2-contract") as PyDict;
    sContract.set("status", "delivered");
    const contractKey = "t002-fast-l1";
    const contract = ts.get("contract") as PyDict;
    contract.set("key", contractKey);
    contract.set("version", 1n);
    contract.set("sha256", "deadbeef");
    contract.set("validated", true);
    mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
    writeFileSync(join(repo, ".agent", "plans", `${contractKey}.md`), "# Contract\n\n## Goal\nFix README.\n", "utf8");
    writeFileSync(join(repo, ".agent", "plans", `${contractKey}.json`), JSON.stringify({ title: "Fast L1 Task", checks: [] }), "utf8");

    // autoJev skips 3j-jev on L1
    await engine.autoJev(state2, ts, "2-contract");
    expect((stages.get("3j-jev") as PyDict).get("status")).toBe("idle");

    // Step 2: 2-contract -> 5-exec (skips 3-gate-pre, 3j-jev, 4-audit-pre)
    expect(guardStart(ts, "5-exec")).toBeNull();
    const contractDelivered = makeLetter("contract-glm", COORDINATOR, "T002-2-contract", "交付", {
      内核核验: "通过",
    });
    const [m2, why2] = routineMoves([contractDelivered], ts);
    expect(why2).toBeNull();
    expect(m2.length).toBe(1);
    expect(m2[0]!.get("suffix")).toBe("5-exec");
    const [ok2, err2] = await engine.route(state2, ts, ["002.md"], [contractDelivered]);
    expect(ok2).toBe(true);
    expect(err2).toBeNull();

    // Deliver 5-exec without oracle
    const runDir = join(repo, ".agent", "runs", "T002-fast-l1", "attempt-001");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "meta.json"), JSON.stringify({ base_sha: head }), "utf8");
    writeFileSync(join(runDir, "candidate.json"), JSON.stringify({ base: head, tree: head }), "utf8");
    writeFileSync(join(runDir, "candidate.patch"), "", "utf8");
    writeFileSync(join(runDir, "verdict.json"), JSON.stringify({ verdict: "READY" }), "utf8");
    (stages.get("5-exec") as PyDict).set("status", "delivered");
    ts.set(
      "exec",
      new Map<string, PyValue>([
        ["run_dir", runDir],
        ["check_ok", true],
        ["check_exit", 0n],
        ["scope_violations", 0n],
      ]),
    );

    // Step 3: 5-exec -> 6-gate-post
    expect(guardStart(ts, "6-gate-post")).toBeNull();
    const execDelivered = makeLetter("exec-step", COORDINATOR, "T002-5-exec", "交付", {
      内核核验: "通过",
    });
    const [m3, why3] = routineMoves([execDelivered], ts);
    expect(why3).toBeNull();
    expect(m3.length).toBe(1);
    expect(m3[0]!.get("suffix")).toBe("6-gate-post");
    const [ok3, err3] = await engine.route(state2, ts, ["003.md"], [execDelivered]);
    expect(ok3).toBe(true);
    expect(err3).toBeNull();

    // Deliver 6-gate-post
    (stages.get("6-gate-post") as PyDict).set("status", "delivered");
    ts.set(
      "gate_post",
      new Map<string, PyValue>([
        ["ok", true],
        ["whitebox_exit", 0n],
        ["mutate_exit", 0n],
      ]),
    );
    await engine.autoJev(state2, ts, "6-gate-post");
    expect((stages.get("6j-jev") as PyDict).get("status")).toBe("idle");

    // Step 4: 6-gate-post -> 7-audit-post
    expect(guardStart(ts, "7-audit-post")).toBeNull();
    const gatePostDelivered = makeLetter("gate-sonnet", COORDINATOR, "T002-6-gate-post", "交付", {
      内核核验: "通过",
    });
    const [m4, why4] = routineMoves([gatePostDelivered], ts);
    expect(why4).toBeNull();
    expect(m4.length).toBe(1);
    expect(m4[0]!.get("suffix")).toBe("7-audit-post");
    const [ok4, err4] = await engine.route(state2, ts, ["004.md"], [gatePostDelivered]);
    expect(ok4).toBe(true);
    expect(err4).toBeNull();

    // Exactly 4 routed moves total (<= 4 turns)
    const routed = ts.get("routed") as PyDict[];
    expect(routed.length).toBe(4);

    // Finalize without oracle or audit_pre
    expect((ts.get("oracle") as PyDict).size).toBe(0);
    expect((ts.get("audit_pre") as PyDict).get("verdict")).toBeUndefined();
    expect(await landOracle(hub, ts)).toBeNull();

    const reviewFile = writeReview(hub, ts, runDir, "PASS");
    expect(existsSync(reviewFile)).toBe(true);
    expect(readFileSync(reviewFile, "utf8")).toContain("档位：L1");

    const pdCalls: string[][] = [];
    const [finOk, finDetail] = await finalize(hub, ts, {
      ...REAL_LAND_DEPS,
      runPd: async (_hub, args) => {
        pdCalls.push([...args]);
        return [0, "ok"];
      },
    });
    expect(finOk).toBe(true);
    expect(finDetail).toContain("ok");
    expect(pdCalls.some((a) => a[0] === "verdict")).toBe(true);
    expect(pdCalls.some((a) => a[0] === "integrate")).toBe(true);
  });

  it("IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks", async () => {
    const repo = join(tmpDir, "repo-reboot");
    const head = initRepo(repo);
    const hub = new Hub(repo);
    hub.ensure();

    const ts = newTaskState("T010", "reboot-demo", "Clean Reboot Demo", head, true, "2026-01-01T00:00:00Z");
    const taskId = "T010-2-contract";
    const taskDir = hub.taskDir(taskId);
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(join(taskDir, "brief.md"), "# Contract Brief\nImplement carefully.\n", "utf8");
    const staleStateText = "STALE_ATTEMPT_STATE_FROM_FIRST_TRY";
    writeFileSync(join(taskDir, "state.md"), staleStateText, "utf8");

    const capturedPrompts: { prompt: string; fresh: boolean | undefined }[] = [];
    const mockRunner: EngineRunner = {
      async run(_agent, _sessionKey, _workspace, _rolePrompt, prompt, _retryOf, fresh) {
        capturedPrompts.push({ prompt, fresh });
        return new Map<string, PyValue>([
          ["turn_id", `turn-${capturedPrompts.length}`],
          ["turn_dir", join(hub.root, "turns", `t-${capturedPrompts.length}`)],
          ["violations", []],
          ["api_error", null],
          ["timed_out", false],
          [
            "output",
            new Map<string, PyValue>([
              [
                "letter",
                new Map<string, PyValue>([
                  ["type", "返工完成"],
                  ["in_reply_to", "none"],
                  ["摘要", "完成返工"],
                  ["提交", "无"],
                  ["验证", "通过"],
                  ["偏离", "无"],
                  ["需协调人决定", "无"],
                  ["证据", ".agent/mailbox/tasks/T010-2-contract/report.md"],
                ]),
              ],
            ]),
          ],
        ]);
      },
    };

    const engine = new Engine(hub, mockRunner, "T010", {
      ...REAL_ENGINE_DEPS,
      rolePrompt: () => "mock-role-prompt",
    });

    const reworkLetter = makeLetter(COORDINATOR, "contract-glm", taskId, "返工", {
      摘要: "请按反馈修正合同",
    });

    // 1st rework: reworks = 1 -> NO Clean Reboot
    const reworks = new Map<string, PyValue>([["2-contract", 1n]]);
    ts.set("reworks", reworks);
    await engine.workerTurns("contract-glm", taskId, ts, [reworkLetter], repo, ["返工"], null, null);
    expect(existsSync(join(taskDir, "state.md"))).toBe(true);
    expect(existsSync(join(taskDir, "state.1.md"))).toBe(false);
    expect(capturedPrompts[0]!.prompt).toContain(staleStateText);
    expect(capturedPrompts[0]!.prompt).not.toContain("干净重启（Clean Reboot");
    expect(ledgerEvents(hub).some((e) => e instanceof Map && e.get("event") === "clean_reboot")).toBe(false);

    // 2nd rework: reworks = 2 -> Clean Reboot triggers!
    reworks.set("2-contract", 2n);
    await engine.workerTurns("contract-glm", taskId, ts, [reworkLetter], repo, ["返工"], null, null);
    expect(existsSync(join(taskDir, "state.md"))).toBe(false);
    expect(existsSync(join(taskDir, "state.1.md"))).toBe(true);
    expect(readFileSync(join(taskDir, "state.1.md"), "utf8")).toBe(staleStateText);
    expect(capturedPrompts[1]!.fresh).toBe(true);
    expect(capturedPrompts[1]!.prompt).not.toContain(staleStateText);
    expect(capturedPrompts[1]!.prompt).toContain("## 干净重启（Clean Reboot，内核注入）");
    expect(capturedPrompts[1]!.prompt).toContain("请忽略先前失败尝试中的错误假设与局部修补路径");

    const rebootEvents = ledgerEvents(hub).filter((e): e is PyDict => e instanceof Map && e.get("event") === "clean_reboot");
    expect(rebootEvents.length).toBe(1);
    expect(rebootEvents[0]!.get("task")).toBe("T010");
    expect(rebootEvents[0]!.get("stage")).toBe("2-contract");
    expect(rebootEvents[0]!.get("reworks")).toBe(2n);
    expect(rebootEvents[0]!.get("state_archived")).toBe(true);

    // Hotfix rework must NOT trigger Clean Reboot
    const gateTaskId = "T010-3-gate-pre";
    const gateDir = hub.taskDir(gateTaskId);
    mkdirSync(gateDir, { recursive: true });
    writeFileSync(join(gateDir, "brief.md"), "# Gate Brief\n", "utf8");
    writeFileSync(join(gateDir, "state.md"), "HOTFIX_GATE_STATE", "utf8");
    (ts.get("reworks") as PyDict).set("3-gate-pre", 2n);
    ts.set("hotfix", new Map<string, PyValue>([["reason", "执行端指出门禁误报"]]));
    const hotfixLetter = makeLetter(COORDINATOR, "gate-sonnet", gateTaskId, "返工");
    await engine.workerTurns("gate-sonnet", gateTaskId, ts, [hotfixLetter], repo, ["返工"], null, null);
    expect(existsSync(join(gateDir, "state.md"))).toBe(true);
    expect(existsSync(join(gateDir, "state.1.md"))).toBe(false);
    expect(capturedPrompts[2]!.prompt).toContain("HOTFIX_GATE_STATE");
    expect(capturedPrompts[2]!.prompt).not.toContain("干净重启（Clean Reboot");
    expect(ledgerEvents(hub).filter((e): e is PyDict => e instanceof Map && e.get("event") === "clean_reboot").length).toBe(1);
  });

  it("IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting)", async () => {
    const repo = join(tmpDir, "repo-after");
    initRepo(repo);
    const hub = new Hub(repo);
    hub.ensure();
    const { out } = makeOut();

    const brief1 = join(tmpDir, "b1.md");
    const brief2 = join(tmpDir, "b2.md");
    const brief3 = join(tmpDir, "b3.md");
    const brief4 = join(tmpDir, "b4.md");
    writeFileSync(brief1, "# Upstream Done Brief\n", "utf8");
    writeFileSync(brief2, "# Downstream of Done Brief\n", "utf8");
    writeFileSync(brief3, "# Upstream Active Brief\n", "utf8");
    writeFileSync(brief4, "# Downstream of Active Brief\n", "utf8");

    // 1. Done upstream task T001 with long report (> 2000 chars) and downstream note
    await cmdTaskNew({ repo, task: "T001", slug: "up-done", title: "Upstream Done", brief: brief1 }, out);
    const st1 = hub.loadState();
    const t1 = st1.tasks().get("T001") as PyDict;
    t1.set("status", "done");
    (t1.get("contract") as PyDict).set("key", "t001-up-done");
    t1.set("notes", ["下游须使用新导出函数 buildLedgerV2()"]);
    await hub.saveState(st1);

    const t1AuditDir = hub.taskDir("T001-7-audit-post");
    mkdirSync(t1AuditDir, { recursive: true });
    const longBody = `AUDIT_HEAD_MARKER ${"X".repeat(2200)} AUDIT_TAIL_MUST_TRUNCATE`;
    writeFileSync(join(t1AuditDir, "report.md"), longBody, "utf8");

    // Register T002 --after T001 (T001 is already done)
    await cmdTaskNew({ repo, task: "T002", slug: "down-done", title: "Downstream Of Done", brief: brief2, after: "T001" }, out);
    const st2 = hub.loadState();
    const t2 = st2.tasks().get("T002") as PyDict;
    // J18 preserved: after only tracks waiting (non-done) deps, while after_deps stores full upstream list
    expect(t2.has("after")).toBe(false);
    expect(t2.get("after_deps")).toEqual(["T001"]);

    const summaryLines = afterTaskSummaries(hub, t2, st2.tasks());
    const joinedSummary = summaryLines.join("\n");
    expect(summaryLines.length).toBeGreaterThan(0);
    expect(joinedSummary).toContain("T001");
    expect(joinedSummary).toContain("Upstream Done");
    expect(joinedSummary).toContain("t001-up-done");
    expect(joinedSummary).toContain("下游须使用新导出函数 buildLedgerV2()");
    expect(joinedSummary).toContain("AUDIT_HEAD_MARKER");
    expect(joinedSummary).toContain("≤ 1500 字符");
    expect(joinedSummary).toContain("…");
    expect(joinedSummary).not.toContain("AUDIT_TAIL_MUST_TRUNCATE");

    // turnPrompt injects into 1-plan and 2-contract, NOT 3-gate-pre
    for (const s of ["T002-1-plan", "T002-2-contract", "T002-3-gate-pre"]) {
      mkdirSync(hub.taskDir(s), { recursive: true });
      writeFileSync(join(hub.taskDir(s), "brief.md"), `# Brief ${s}\n`, "utf8");
    }
    const planPrompt = turnPrompt(hub, t2, "planner-opus", "T002-1-plan", [], repo);
    expect(planPrompt).toContain("## 前置依赖任务摘要（--after，内核注入）");
    expect(planPrompt).toContain("buildLedgerV2()");

    const contractPrompt = turnPrompt(hub, t2, "contract-glm", "T002-2-contract", [], repo);
    expect(contractPrompt).toContain("## 前置依赖任务摘要（--after，内核注入）");
    expect(contractPrompt).toContain("t001-up-done");

    const gatePrompt = turnPrompt(hub, t2, "gate-sonnet", "T002-3-gate-pre", [], repo);
    expect(gatePrompt).not.toContain("## 前置依赖任务摘要（--after，内核注入）");

    // 2. Waiting upstream task T003 -> T004 --after T003 -> releaseDependents
    await cmdTaskNew({ repo, task: "T003", slug: "up-wait", title: "Upstream Waiting", brief: brief3 }, out);
    mkdirSync(hub.taskDir("T003-1-plan"), { recursive: true });
    writeFileSync(join(hub.taskDir("T003-1-plan"), "report.md"), "T003 plan report details", "utf8");

    await cmdTaskNew({ repo, task: "T004", slug: "down-wait", title: "Downstream Of Waiting", brief: brief4, after: "T003" }, out);
    const st3 = hub.loadState();
    const t4 = st3.tasks().get("T004") as PyDict;
    expect(t4.get("after")).toEqual(["T003"]);
    expect(t4.get("after_deps")).toEqual(["T003"]);

    // Even while waiting, 1-plan prompt receives T003 summary
    mkdirSync(hub.taskDir("T004-1-plan"), { recursive: true });
    writeFileSync(join(hub.taskDir("T004-1-plan"), "brief.md"), "# Plan T004\n", "utf8");
    const t4PlanPrompt = turnPrompt(hub, t4, "planner-opus", "T004-1-plan", [], repo);
    expect(t4PlanPrompt).toContain("T003 plan report details");

    // Mark T003 done & add final audit report, then releaseDependents
    const t3 = st3.tasks().get("T003") as PyDict;
    t3.set("status", "done");
    (t3.get("contract") as PyDict).set("key", "t003-up-wait");
    t3.set("notes", ["T003 已新增 auth/guard.ts"]);
    mkdirSync(hub.taskDir("T003-7-audit-post"), { recursive: true });
    writeFileSync(join(hub.taskDir("T003-7-audit-post"), "report.md"), "T003 final audit passed cleanly.", "utf8");
    await hub.saveState(st3);

    const released = await releaseDependents(hub, st3, "T003");
    expect(released).toEqual(["T004"]);

    const coordInbox = hub.unread(COORDINATOR);
    const releaseLetters = coordInbox
      .map((p) => readFileSync(p, "utf8"))
      .filter((txt) => txt.includes("依赖 T003 都已结项"));
    expect(releaseLetters.length).toBe(1);
    expect(releaseLetters[0]).toContain("前置依赖任务摘要:");
    expect(releaseLetters[0]).toContain("T003 已新增 auth/guard.ts");
    expect(releaseLetters[0]).toContain("T003 final audit passed cleanly.");

    // cmdTaskAfter also merges into after_deps
    const brief5 = join(tmpDir, "b5.md");
    writeFileSync(brief5, "# Upstream Extra Brief\n", "utf8");
    await cmdTaskNew({ repo, task: "T005", slug: "up-extra", title: "Upstream Extra", brief: brief5 }, out);
    await cmdTaskAfter({ repo, task: "T004", on: "T005", reason: "wait for extra upstream" }, out);
    const st4 = hub.loadState();
    const t4After = st4.tasks().get("T004") as PyDict;
    expect(t4After.get("after_deps")).toEqual(["T003", "T005"]);
  });

  it("IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not", async () => {
    const repo = join(tmpDir, "repo-jev");
    initRepo(repo);
    const hub = new Hub(repo);
    hub.ensure();
    const { out } = makeOut();

    const briefPath = join(tmpDir, "brief-jev.md");
    writeFileSync(briefPath, "# JEV Test Brief\n", "utf8");

    // Conflicting --no-jev + --jev gating rejected
    let conflictErr: unknown = null;
    try {
      await cmdTaskNew(
        { repo, task: "T020", slug: "bad-jev", title: "Bad JEV", brief: briefPath, no_jev: true, jev: "gating" },
        out,
      );
    } catch (err) {
      conflictErr = err;
    }
    expect(conflictErr).toBeInstanceOf(HubError);
    expect((conflictErr as HubError).code).toBe(EXIT_USAGE);

    // Invalid --jev mode rejected
    let invalidErr: unknown = null;
    try {
      await cmdTaskNew(
        { repo, task: "T020", slug: "bad-jev2", title: "Bad JEV2", brief: briefPath, jev: "strict" },
        out,
      );
    } catch (err) {
      invalidErr = err;
    }
    expect(invalidErr).toBeInstanceOf(HubError);
    expect((invalidErr as HubError).code).toBe(EXIT_USAGE);

    // Register off, advisory, gating tasks
    await cmdTaskNew({ repo, task: "T020", slug: "jev-off", title: "JEV Off", brief: briefPath, jev: "off" }, out);
    await cmdTaskNew({ repo, task: "T021", slug: "jev-adv", title: "JEV Advisory", brief: briefPath, jev: "advisory" }, out);
    await cmdTaskNew({ repo, task: "T022", slug: "jev-gate", title: "JEV Gating", brief: briefPath, jev: "gating" }, out);
    await cmdTaskNew({ repo, task: "T023", slug: "jev-no-off", title: "JEV NoJev+Off", brief: briefPath, no_jev: true, jev: "off" }, out);

    const state = hub.loadState();
    const tOff = state.tasks().get("T020") as PyDict;
    const tAdv = state.tasks().get("T021") as PyDict;
    const tGate = state.tasks().get("T022") as PyDict;
    const tNoOff = state.tasks().get("T023") as PyDict;

    expect(jevModeOf(tOff)).toBe("off");
    expect(tOff.get("jev_enabled")).toBe(false);
    expect(jevModeOf(tNoOff)).toBe("off");
    expect(jevModeOf(tAdv)).toBe("advisory");
    expect(tAdv.get("jev_enabled")).toBe(true);
    expect(jevModeOf(tGate)).toBe("gating");
    expect(tGate.get("jev_enabled")).toBe(true);

    // Legacy fallback when jev_mode absent
    const legacyEnabled = newTaskState("T099", "leg", "Legacy", "0".repeat(40), true, "2026-01-01T00:00:00Z");
    expect(jevModeOf(legacyEnabled)).toBe("advisory");
    const legacyDisabled = newTaskState("T098", "leg2", "Legacy2", "0".repeat(40), false, "2026-01-01T00:00:00Z");
    expect(jevModeOf(legacyDisabled)).toBe("off");

    // Prepare contract + delivered prerequisites for T021 (advisory) and T022 (gating)
    mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
    const longGoal = `GOAL_START_${"G".repeat(3200)}_GOAL_END`;
    for (const [taskCode, ts] of [
      ["T021", tAdv],
      ["T022", tGate],
    ] as const) {
      const key = `${taskCode.toLowerCase()}-k`;
      (ts.get("contract") as PyDict).set("key", key);
      writeFileSync(join(repo, ".agent", "plans", `${key}.md`), `# Contract\n\n## Goal\n${longGoal}\n`, "utf8");
      writeFileSync(
        join(repo, ".agent", "plans", `${key}.json`),
        JSON.stringify({ title: taskCode, scope: { allowed_modified_files: ["README.md"] }, definition_of_done: ["done"] }),
        "utf8",
      );
      mkdirSync(hub.taskDir(`${taskCode}-1-plan`), { recursive: true });
      writeFileSync(join(hub.taskDir(`${taskCode}-1-plan`), "report.md"), `PLAN_${"P".repeat(3200)}_END`, "utf8");
      const stages = ts.get("stages") as PyDict;
      (stages.get("1-plan") as PyDict).set("status", "delivered");
      (stages.get("2-contract") as PyDict).set("status", "delivered");
      (stages.get("3-gate-pre") as PyDict).set("status", "delivered");
      (ts.get("oracle") as PyDict).set("sha", "a".repeat(40));
      (ts.get("oracle") as PyDict).set("locked", true);
    }

    const calls: { settings: Settings; state: PyDict }[] = [];
    const mockTrippingAsk = async (settings: Settings, _ledger: string, battery: PyValue, askState: PyValue): Promise<PyValue> => {
      calls.push({ settings: { ...settings }, state: askState as PyDict });
      const questions = battery instanceof Map ? (battery.get("questions") as PyDict) : new Map<string, PyValue>();
      const firstKey = String([...questions.keys()][0] ?? "scope_drift");
      return new Map<string, PyValue>([
        ["status", "answered"],
        ["reason", null],
        ["latency_ms", 42n],
        [
          "answers",
          new Map<string, PyValue>([
            [firstKey, new Map<string, PyValue>([["type", "noul"], ["noul", 0.99]])],
          ]),
        ],
      ]);
    };

    // 1. Advisory mode: action threshold tripped -> shadow mode, NOT blocked
    const advFields = await runJev(hub, tAdv, "3j-jev", { ...REAL_EXEC_DEPS, ask: mockTrippingAsk });
    expect(calls[0]!.settings.mode).toBe("shadow");
    expect(calls[0]!.settings.configured_mode).toBe("shadow");
    // Fuller context preserved (> 2500 chars)
    expect(String(calls[0]!.state.get("contract_goal"))).toContain("GOAL_END");
    expect(String(calls[0]!.state.get("planned_goal"))).toContain("_END");
    expect(String(calls[0]!.state.get("contract_markdown"))).toContain("GOAL_END");

    const advRec = (tAdv.get("jev") as PyDict).get("3j-jev") as PyDict;
    expect(advRec.get("mode")).toBe("advisory");
    expect((advRec.get("action_flags") as string[]).length).toBeGreaterThan(0);
    expect(advRec.get("gated_blocked")).toBe(false);
    expect(advFields.get("需协调人决定")).toBe("无（JEV 只是参考，门禁不读）");
    expect(guardStart(tAdv, "4-audit-pre")).toBeNull();

    // 2. Gating mode: action threshold tripped -> on mode, BLOCKS 4-audit-pre!
    const gateFields = await runJev(hub, tGate, "3j-jev", { ...REAL_EXEC_DEPS, ask: mockTrippingAsk });
    expect(calls[1]!.settings.mode).toBe("on");
    expect(calls[1]!.settings.configured_mode).toBe("on");

    const gateRec = (tGate.get("jev") as PyDict).get("3j-jev") as PyDict;
    expect(gateRec.get("mode")).toBe("gating");
    expect((gateRec.get("action_flags") as string[]).length).toBeGreaterThan(0);
    expect(gateRec.get("gated_blocked")).toBe(true);
    expect(String(gateFields.get("需协调人决定"))).toContain("JEV（gating 模式）拦下");
    expect(guardStart(tGate, "4-audit-pre")).toContain("JEV（gating 模式）拦下");
    expect(stageStatusTable(tGate)).toContain("gating 模式");
    expect(stageStatusTable(tGate)).toContain("JEV（gating 模式）拦下");

    // 3. Gating mode with non-answered status fails open (does not block)
    const mockAbstainedAsk = async (settings: Settings): Promise<PyValue> => {
      expect(settings.mode).toBe("on");
      return new Map<string, PyValue>([
        ["status", "abstained"],
        ["reason", "timeout"],
        ["latency_ms", 10n],
        ["answers", new Map<string, PyValue>()],
      ]);
    };
    await runJev(hub, tGate, "3j-jev", { ...REAL_EXEC_DEPS, ask: mockAbstainedAsk });
    expect(((tGate.get("jev") as PyDict).get("3j-jev") as PyDict).get("gated_blocked")).toBe(false);
    expect(guardStart(tGate, "4-audit-pre")).toBeNull();

    // 4. Gating mode also blocks 7-audit-post when 6j-jev trips
    const gateStages = tGate.get("stages") as PyDict;
    (gateStages.get("6-gate-post") as PyDict).set("status", "delivered");
    (tGate.get("gate_post") as PyDict).set("ok", true);
    (tGate.get("jev") as PyDict).set(
      "6j-jev",
      new Map<string, PyValue>([
        ["status", "answered"],
        ["mode", "gating"],
        ["action_flags", ["缺陷遗漏（defect_miss）"]],
        ["gated_blocked", true],
      ]),
    );
    expect(guardStart(tGate, "7-audit-post")).toContain("JEV（gating 模式）拦下");
    expect(guardStart(tGate, "7-audit-post")).toContain("缺陷遗漏");
  });

  it("IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection", () => {
    const prevTypeSafe = process.env["TYPESAFE_API_KEY"];
    const prevThemis = process.env["THEMIS_DECISIONS_API_KEY"];
    process.env["TYPESAFE_API_KEY"] = "secret-ts";
    process.env["THEMIS_DECISIONS_API_KEY"] = "secret-themis";
    try {
      const env = workerEnv(new Map());
      expect(env.has("TYPESAFE_API_KEY")).toBe(false);
      expect(env.has("THEMIS_DECISIONS_API_KEY")).toBe(false);
    } finally {
      if (prevTypeSafe === undefined) delete process.env["TYPESAFE_API_KEY"];
      else process.env["TYPESAFE_API_KEY"] = prevTypeSafe;
      if (prevThemis === undefined) delete process.env["THEMIS_DECISIONS_API_KEY"];
      else process.env["THEMIS_DECISIONS_API_KEY"] = prevThemis;
    }

    const turnSrc = readFileSync(fileURLToPath(new URL("../src/turn.ts", import.meta.url)), "utf8");
    expect(turnSrc).not.toContain("controlDb.db.prepare");
    expect(turnSrc).not.toContain("UPDATE tasks");
    expect(turnSrc).not.toContain("FROM tool_calls");
    expect(turnSrc).not.toContain("FROM outbox");
    expect(turnSrc).toContain("importLegacy: false");
    expect(turnSrc).toContain("rebuildLegacyMailboxProjections: false");
    expect(turnSrc).toContain("reopenTaskIfWaitingOrBlocked");
    expect(turnSrc).toContain("getTerminalOutboxMessage");
    expect(turnSrc).toContain('process.platform === "win32"');
  });
});
