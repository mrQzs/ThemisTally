import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { formatCoordinatorBriefPromptSection } from "@themis/dispatcher/run-quizs";
import { Engine } from "../src/engine.ts";
import { Hub } from "../src/mailbox.ts";
import { type ExecDeps, REAL_EXEC_DEPS, dispatchAttempt } from "../src/runexec.ts";

initFileAttributes();

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempHub(): { repo: string; hub: Hub } {
  const repo = mkdtempSync(join(tmpdir(), "themis-exec-brief-"));
  temps.push(repo);
  const hub = new Hub(repo);
  hub.ensure();
  return { repo, hub };
}

function makeL1TaskState(taskId: string, contractKey: string): PyDict {
  const stages = new Map<string, PyValue>([
    ["2-contract", new Map<string, PyValue>([["status", "delivered"]])],
    ["5-exec", new Map<string, PyValue>([["status", "idle"]])],
    ["6-gate-post", new Map<string, PyValue>([["status", "idle"]])],
    ["7-audit-post", new Map<string, PyValue>([["status", "idle"]])],
  ]);
  return new Map<string, PyValue>([
    ["task", taskId],
    ["title", "test task"],
    ["status", "active"],
    ["tier", "L1"],
    ["gate_post_mode", "contract_checks"],
    ["contract_task", "t900-sample"],
    ["contract", new Map<string, PyValue>([["key", contractKey], ["version", 1n], ["dispatched", false], ["validated", true]])],
    ["stages", stages],
    ["exec", new Map<string, PyValue>()],
    ["oracle", new Map<string, PyValue>()],
    ["notes", []],
  ]);
}

describe("exec-step coordinator brief forwarding (Bug #11)", () => {
  it("deliverCoordinatorLetter writes tasks/<task>-5-exec/brief.md when exec-step letter includes brief", async () => {
    const { hub } = makeTempHub();
    const ts = makeL1TaskState("T900", "t900-sample.v1");
    const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T900", ts]])]]);
    await hub.saveState(state);

    const engine = new Engine(hub);
    const letter = new Map<string, PyValue>([
      ["to", "exec-step"],
      ["type", "开工"],
      ["task_id", "T900-5-exec"],
      ["in_reply_to", "none"],
      ["摘要", "开始执行 T900"],
      ["提交", "无"],
      ["验证", "合同已交付"],
      ["偏离", "无"],
      ["需协调人决定", "无"],
      ["证据", "无"],
      ["brief", "请优先修复两处测试断言：aria-checked 与 1000ms 轮询。"],
    ]);

    const reason = await engine.deliverCoordinatorLetter(state, letter);
    expect(reason).toBeNull();

    const briefFile = join(hub.taskDir("T900-5-exec"), "brief.md");
    expect(existsSync(briefFile)).toBe(true);
    expect(readFileSync(briefFile, "utf8")).toContain("aria-checked 与 1000ms 轮询");
  });

  it("dispatchAttempt copies tasks/<task>-5-exec/brief.md to runDir/coordinator-brief.md before dispatcher run", async () => {
    const { repo, hub } = makeTempHub();
    const ts = makeL1TaskState("T900", "t900-sample.v1");
    const taskDir = hub.taskDir("T900-5-exec");
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(join(taskDir, "brief.md"), "精准修复两处测试断言\n", "utf8");

    const runDir = join(repo, ".agent", "runs", "t900-sample", "attempt-001");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }), "utf8");
    writeFileSync(join(runDir, "scope.json"), JSON.stringify({ violations: [], files: [] }), "utf8");
    writeFileSync(join(runDir, "executor-report.json"), JSON.stringify({ executor_status: "completed", dod: [] }), "utf8");
    writeFileSync(join(runDir, "observations.json"), JSON.stringify({ collect_errors: [] }), "utf8");

    let seenBriefDuringRun: string | null = null;
    const deps: ExecDeps = {
      ...REAL_EXEC_DEPS,
      runPd: async (_hub, args) => {
        if (args[0] === "prepare") {
          return [0, "PREPARED .agent/runs/t900-sample/attempt-001\n"];
        }
        if (args[0] === "run") {
          const briefCopy = join(runDir, "coordinator-brief.md");
          seenBriefDuringRun = existsSync(briefCopy) ? readFileSync(briefCopy, "utf8") : null;
          return [0, "OK\n"];
        }
        if (args[0] === "check") {
          return [0, "ALL PASSED\n"];
        }
        return [0, ""];
      },
    };

    await dispatchAttempt(hub, ts, deps, null);
    expect(seenBriefDuringRun).not.toBeNull();
    expect(seenBriefDuringRun!).toContain("精准修复两处测试断言");
  });

  it("formatCoordinatorBriefPromptSection renders non-empty brief and ignores whitespace", () => {
    expect(formatCoordinatorBriefPromptSection("   \n\t  ")).toBe("");
    const section = formatCoordinatorBriefPromptSection("修复 line 250 与 line 336");
    expect(section).toContain("## 协调人本轮指示（inputs/coordinator-brief.md）");
    expect(section).toContain("修复 line 250 与 line 336");
  });
});
