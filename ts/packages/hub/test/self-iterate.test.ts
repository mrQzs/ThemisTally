import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as cp from "node:child_process";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initFileAttributes } from "@themis/base/native";
import { PyOut } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { runConfig } from "@themis/config/cli";
import { globalLayout } from "@themis/config/global-store";
import { kitAt, loadConfig, validateConfig } from "@themis/config/validate";
import { effectiveAllowKernelConfig, repoProtectedPaths, validatePlan, type PlanContext } from "@themis/dispatcher/contract-plan";
import { PROTECTED_PATTERNS, compilePatterns } from "@themis/dispatcher/patterns";
import { Repo } from "@themis/dispatcher/repo";
import { BrokerKernel, type LaunchWorkerRequest } from "@themis/broker/launcher";
import { acceptContract } from "../src/accept.ts";
import { COORDINATOR, EXIT_BLOCKED, EXIT_FAIL, EXIT_OK } from "../src/constants.ts";
import { Engine, REAL_ENGINE_DEPS, type EngineDeps, type EngineRunner } from "../src/engine.ts";
import { acceptGatePost } from "../src/gatepost.ts";
import { renderLetter } from "../src/letters.ts";
import { DirLock, Hub } from "../src/mailbox.ts";
import { EXIT_RESTART } from "../src/runner.ts";
import { runPd } from "../src/runpd.ts";
import {
  candidateIdFor,
  discoverSelfIterateCandidates,
  scanSelfIterateCandidates,
  validateModelCandidate,
  type SelfIterateCandidate,
} from "../src/self-discover.ts";
import {
  createEngineSelfIterateDriver,
  createLiveSelfIterateDriver,
  getSelfIterateStatus,
  readSelfIterateState,
  requestSelfIterateStop,
  runSelfIterate,
  selfIterateEventsPath,
  selfIterateLockPath,
  selfIterateStatePath,
  type SelfIterateDriver,
} from "../src/self-iterate.ts";
import { checkSelfIterateReadiness } from "../src/self-readiness.ts";
import { TurnRunner } from "../src/turn.ts";

initFileAttributes();

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const QUIZS_CLI_ENTRY = fileURLToPath(import.meta.resolve("@themis/quizs-cli/main"));
const BROKER_PIPE_EXE = join(REPO_ROOT, "dist", "native", "broker-pipe.exe");
const WORKTREE_FS_EXE = join(REPO_ROOT, "dist", "native", "worktree-fs.exe");
const WORKTREE_RUNNER_EXE = join(REPO_ROOT, "dist", "native", "worktree-runner.exe");
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");

function hasNativeExecutables(): boolean {
  if (process.platform !== "win32") return true;
  return existsSync(BROKER_PIPE_EXE) && existsSync(WORKTREE_FS_EXE) && existsSync(WORKTREE_RUNNER_EXE);
}

function makeOut(): { out: PyOut; stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const out = new PyOut();
  out.print = (text = "") => stdout.push(text);
  out.printErr = (text = "") => stderr.push(text);
  return { out, stdout, stderr };
}

function gitCmd(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}

function initGitRepo(
  dir: string,
  files: Record<string, string> = {},
  configObj: Record<string, unknown> = {},
): string {
  mkdirSync(dir, { recursive: true });
  for (const args of [
    ["init", "-q"],
    ["config", "user.email", "self-iterate-test@example.invalid"],
    ["config", "user.name", "Self Iterate Test"],
  ]) {
    gitCmd(dir, args);
  }
  const defaults: Record<string, string> = {
    ".gitignore": [
      ".agent/runs/",
      ".agent/mailbox/",
      ".agent/self-iterate/",
      ".agent/dispatch.local.json",
      ".agent/config-history/",
      ".agent/audit/",
      ".agent/.ui.lock/",
      "",
    ].join("\n"),
    "AGENTS.md": "# AGENTS.md\nRepo rules.\n",
    "README.md": "# Test Repo\n",
    ".agent/dispatch.config.json": `${JSON.stringify(configObj, null, 2)}\n`,
    ...files,
  };
  for (const [rel, body] of Object.entries(defaults)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, body, "utf8");
  }
  gitCmd(dir, ["add", "-A"]);
  gitCmd(dir, ["commit", "-q", "-m", "init"]);
  return gitCmd(dir, ["rev-parse", "HEAD"]);
}

function seedLiveFiles(baseDir: string, provider: string, profileId?: string): void {
  const dir = join(baseDir, "quizs-live", provider);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "plan.json"),
    JSON.stringify({ plan_id: `plan-${provider}-1`, turn_timeout_ms: 120_000, final_response_reserve_ms: 10_000 }),
    "utf8",
  );
  writeFileSync(join(dir, "profile.json"), JSON.stringify({ id: profileId ?? provider }), "utf8");
  writeFileSync(join(dir, "qualification.json"), JSON.stringify({ schema_version: "1.0" }), "utf8");
}

function buildL1ContractMd(opts: {
  taskId: string;
  gateTaskId?: string;
  baseSha: string;
  targetFile: string;
  checkCmd: string;
  allowKernelSelfModify?: boolean;
  executorLine?: string;
}): string {
  const gateId = (opts.gateTaskId ?? opts.taskId).toLowerCase();
  const identityLines = [
    "- plan_version: 1",
    `- base_sha: ${opts.baseSha}`,
    "- risk_level: low",
    `- executor: ${opts.executorLine ?? "stepfun/step-5 · thinking high"}`,
    "- authorized_actions: local_edit, local_test",
    "- integration_actions: local_branch, merge",
  ];
  if (opts.allowKernelSelfModify) {
    identityLines.push("- allow_kernel_self_modify: true");
  }
  return [
    `# TASK: ${opts.taskId}`,
    "",
    "## Identity",
    ...identityLines,
    "",
    "## Goal",
    `Update ${opts.targetFile} cleanly`,
    "",
    "## Non-goals",
    "- None",
    "",
    "## Repository facts",
    `- \`${opts.targetFile}\` is committed in HEAD.`,
    "",
    "## Scope",
    `- allowed_modified_files: \`${opts.targetFile}\``,
    "- allowed_new_files: 无",
    "- allowed_deleted_files: 无",
    `- forbidden_paths: \`tests/test_gate_${gateId}_*.py\``,
    "- dependency_changes: forbidden",
    "",
    "## Behavior contract",
    `- \`${opts.targetFile}\` exports a verified fix.`,
    "",
    "## Steps",
    `1. Edit \`${opts.targetFile}\` and verify via V01.`,
    "",
    "## Validation commands",
    `- V01（必要）：\`${opts.checkCmd}\` · cwd：仓库根 · 超时：60s · 期望退出码：0`,
    "",
    "## Definition of done",
    `- D01：\`${opts.targetFile}\` 更新并验证通过；目的：完成改进；证据：V01, scope, review`,
    "",
    "## Stop conditions",
    "- Stop if checks fail.",
    "",
    "## Budget",
    "- max_attempts_total: 2",
    "- max_wall_seconds_per_attempt: 120",
    "- max_wall_seconds_total: 300",
    "",
    "## Report back",
    "- Summarize edits and V01 result.",
    "",
    "## Forbidden",
    "- Do not touch protected paths.",
    "",
  ].join("\n");
}

function makeReadyDriver(overrides: Partial<SelfIterateDriver> = {}): SelfIterateDriver {
  return {
    isTestDriver: true,
    async checkReadiness(repoRoot: string) {
      return {
        ready: true,
        mode: "offline_stub",
        repo_root: repoRoot,
        roles: [],
        blockers: [],
        warnings: [],
        next_steps: [],
      };
    },
    async discover(ctx) {
      return scanSelfIterateCandidates(ctx.repoRoot, {
        limit: ctx.limit,
        tier: ctx.tier,
        attemptedIds: ctx.attemptedCandidateIds,
        activeTargetFiles: ctx.activeTargetFiles,
        includeKernelTargets: ctx.allowKernelModify,
      });
    },
    async executeRound(ctx) {
      return {
        taskStatus: "done",
        landedHead: ctx.baseHead,
        costUsd: 0.05,
        tokens: 1000,
        error: null,
      };
    },
    async verifyPostRound(ctx) {
      return { ok: true, summary: `verified ${ctx.taskId}` };
    },
    ...overrides,
  };
}

describe("M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness", () => {
  let tmpDir = "";
  let worktreeParent = "";
  const prevEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tt-self-iter-"));
    worktreeParent = join(tmpDir, "wt");
    mkdirSync(worktreeParent, { recursive: true });
    for (const k of [
      "THEMIS_WORKTREE_ROOT",
      "THEMIS_CONFIG_HOME",
      "THEMIS_LIVE_PLAN",
      "THEMIS_PROVIDER_PROFILE",
      "THEMIS_QUALIFICATION",
      "QUIZS_LIVE_PLAN",
      "QUIZS_PROVIDER_PROFILE",
      "QUIZS_QUALIFICATION",
      "QUIZS_CMD",
    ]) {
      prevEnv[k] = process.env[k];
    }
    process.env["THEMIS_WORKTREE_ROOT"] = worktreeParent;
    process.env["THEMIS_CONFIG_HOME"] = join(tmpDir, "global-home");
    delete process.env["THEMIS_LIVE_PLAN"];
    delete process.env["THEMIS_PROVIDER_PROFILE"];
    delete process.env["THEMIS_QUALIFICATION"];
    delete process.env["QUIZS_LIVE_PLAN"];
    delete process.env["QUIZS_PROVIDER_PROFILE"];
    delete process.env["QUIZS_QUALIFICATION"];
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD", async () => {
    const repo = join(tmpDir, "closed-loop-repo");
    const initHead = initGitRepo(
      repo,
      {
        "src/alpha.ts": "// TODO: fix alpha marker\nexport const alpha = 'old';\n",
        "src/beta.ts": "// TODO: fix beta marker\nexport const beta = 'old';\n",
        "scripts/check-alpha.mjs": "import { readFileSync } from 'node:fs'; if (!readFileSync('src/alpha.ts','utf8').includes('fixed-alpha')) process.exit(1);\n",
        "scripts/check-beta.mjs": "import { readFileSync } from 'node:fs'; if (!readFileSync('src/beta.ts','utf8').includes('fixed-beta')) process.exit(1);\n",
      },
      {
        runtimes: { rt1: { adapter: "quizs" } },
        profiles: {
          "p-deepseek": { runtime: "rt1", model: { provider: "deepseek", id: "deepseek-chat" } },
          "p-minimax": { runtime: "rt1", model: { provider: "minimax", id: "MiniMax-M3.1-Flash" } },
          "p-stepfun": { runtime: "rt1", model: { provider: "stepfun", id: "step-5" } },
        },
        roles: { execution: { mode: "headless", profile: "p-stepfun" } },
        hub_roles: {
          coordinator: { profile: "p-deepseek" },
          planner: { profile: "p-deepseek" },
          contract: { profile: "p-minimax" },
          gate: { profile: "p-stepfun" },
          audit: { profile: "p-minimax" },
          exec: { profile: "p-stepfun" },
        },
      },
    );
    writeFileSync(
      join(repo, ".agent", "dispatch.local.json"),
      JSON.stringify({ runtimes: { rt1: { command: [process.execPath, QUIZS_CLI_ENTRY] } } }, null, 2),
      "utf8",
    );

    const seenDiscoveries: Array<{ round: number; baseHead: string; priorCount: number; attempted: readonly string[] }> = [];
    const gatePostModes: Array<string | undefined> = [];
    const postVerifiedHeads: string[] = [];

    const runner: EngineRunner = {
      async run(agent, taskId, workspace) {
        const dash = taskId.indexOf("-");
        const mainTask = dash >= 0 ? taskId.slice(0, dash) : taskId;
        const suffix = dash >= 0 ? taskId.slice(dash + 1) : "";
        const hub = new Hub(repo);
        const ts = hub.loadState().tasks().get(mainTask) as PyDict;

        if (suffix === "2-contract") {
          const briefPath = join(hub.taskDir(mainTask), "brief.md");
          const brief = existsSync(briefPath) ? readFileSync(briefPath, "utf8") : "";
          const titleStr = String(ts.get("title") ?? "");
          const targetMatch = /(src\/[a-z]+\.ts)/.exec(`${brief}\n${titleStr}`);
          const targetFile = targetMatch?.[1] ?? "src/alpha.ts";
          const contractTask = String(ts.get("contract_task") ?? "t001-task");
          const baseSha = String(ts.get("base_head") ?? initHead);
          const scriptRel = targetFile.includes("alpha") ? "scripts/check-alpha.mjs" : "scripts/check-beta.mjs";
          const checkCmd = `bun ${scriptRel}`;
          const md = buildL1ContractMd({
            taskId: contractTask,
            gateTaskId: mainTask,
            baseSha,
            targetFile,
            checkCmd,
            executorLine: "role:execution",
          });
          return new Map<string, PyValue>([
            ["turn_id", `turn-${taskId}`],
            ["turn_dir", join(hub.root, "turns", agent, `t-${taskId}`)],
            ["violations", []],
            ["api_error", null],
            ["timed_out", false],
            [
              "output",
              new Map<string, PyValue>([
                ["contract_md", md],
                ["report", `Contract created for ${targetFile}`],
                [
                  "letter",
                  new Map<string, PyValue>([
                    ["type", "交付"],
                    ["in_reply_to", "none"],
                    ["摘要", `提交 ${mainTask} L1 contract_checks 合同`],
                    ["提交", "无"],
                    ["验证", "合同格式正确"],
                    ["偏离", "无"],
                    ["需协调人决定", "无"],
                    ["证据", "无"],
                  ]),
                ],
              ]),
            ],
          ]);
        }

        if (suffix === "6-gate-post") {
          gatePostModes.push(String(ts.get("gate_post_mode") ?? ""));
          // Keep post-<attempt> worktree strictly read-only in contract_checks mode
          expect(existsSync(join(workspace, "README.md"))).toBe(true);
          return new Map<string, PyValue>([
            ["turn_id", `turn-${taskId}`],
            ["turn_dir", join(hub.root, "turns", agent, `t-${taskId}`)],
            ["violations", []],
            ["api_error", null],
            ["timed_out", false],
            [
              "output",
              new Map<string, PyValue>([
                ["candidate_defects", []],
                ["report", "contract_checks verified cleanly with zero Python"],
                [
                  "letter",
                  new Map<string, PyValue>([
                    ["type", "交付"],
                    ["in_reply_to", "none"],
                    ["摘要", `${mainTask} contract_checks 校验全部通过`],
                    ["提交", "无"],
                    ["验证", "V01 通过"],
                    ["偏离", "无"],
                    ["需协调人决定", "无"],
                    ["证据", "无"],
                  ]),
                ],
              ]),
            ],
          ]);
        }

        if (suffix === "7-audit-post") {
          return new Map<string, PyValue>([
            ["turn_id", `turn-${taskId}`],
            ["turn_dir", join(hub.root, "turns", agent, `t-${taskId}`)],
            ["violations", []],
            ["api_error", null],
            ["timed_out", false],
            [
              "output",
              new Map<string, PyValue>([
                ["report", "Audit PASS on L1 contract_checks candidate."],
                [
                  "letter",
                  new Map<string, PyValue>([
                    ["type", "交付"],
                    ["in_reply_to", "none"],
                    ["摘要", `${mainTask} 终审通过`],
                    ["提交", "无"],
                    ["验证", "通过"],
                    ["偏离", "无"],
                    ["需协调人决定", "无"],
                    ["证据", "无"],
                    ["结论", "通过"],
                    ["退回", "无"],
                    ["阻塞项", "无"],
                  ]),
                ],
              ]),
            ],
          ]);
        }

        throw new Error(`Unexpected stage ${taskId} in L1 flow`);
      },
    };

    const customDeps: EngineDeps = {
      ...REAL_ENGINE_DEPS,
      async runExec(hub, ts, deps) {
        const key = String((ts.get("contract") as PyDict).get("key"));
        const [prepCode, prepOut] = await deps.runPd(hub, ["prepare", key], 120);
        expect(prepCode, prepOut).toBe(0);
        const match = /\.agent[\\/]+runs[\\/]+[a-z0-9-]+[\\/]+attempt-\d{3}/.exec(prepOut);
        expect(match).not.toBeNull();
        const runDir = join(hub.repo, match![0]);
        const metaObj = JSON.parse(readFileSync(join(runDir, "meta.json"), "utf8")) as { worktree: string };
        const workDir = metaObj.worktree;
        const contractObj = JSON.parse(readFileSync(join(runDir, "contract.json"), "utf8")) as {
          scope: { allowed_modified_files: string[] };
        };
        const targetFile = contractObj.scope.allowed_modified_files[0]!;
        const replacement = targetFile.includes("alpha")
          ? "export const alpha = 'fixed-alpha';\n"
          : "export const beta = 'fixed-beta';\n";
        writeFileSync(join(workDir, targetFile), replacement, "utf8");
        writeFileSync(join(runDir, "executor-report.md"), `# Report\nFixed ${targetFile}\n`, "utf8");
        writeFileSync(join(runDir, "run-started.json"), JSON.stringify({ started_at: "2026-12-15T08:00:00Z" }), "utf8");
        writeFileSync(join(runDir, "state.json"), JSON.stringify({ state: "RUNNING", at: "2026-12-15T08:00:00Z" }), "utf8");
        writeFileSync(join(runDir, "run.json"), JSON.stringify({ exit_code: 0, wall_seconds: 0.1 }), "utf8");
        writeFileSync(
          join(runDir, "events.jsonl"),
          [
            JSON.stringify({ type: "message_delta", text: `Fixed ${targetFile}.` }),
            JSON.stringify({ type: "message_end", model: "step-5" }),
            JSON.stringify({ type: "result", exit_code: 0, final_text: `Fixed ${targetFile}.` }),
            "",
          ].join("\n"),
          "utf8",
        );

        const [collectCode, collectOut] = await deps.runPd(hub, ["collect", runDir, "--recover"], 120);
        expect(collectCode, collectOut).toBe(0);
        const [checkCode, checkOut] = await deps.runPd(hub, ["check", runDir, "--fresh"], 120);
        expect(checkCode, checkOut).toBe(0);

        const execMap = new Map<string, PyValue>([
          ["run_dir", runDir],
          ["check_ok", true],
          ["check_exit", 0n],
          ["scope_violations", 0n],
        ]);
        ts.set("exec", execMap);
        return new Map<string, PyValue>([
          ["摘要", `完成 ${targetFile} 修改并通过检查`],
          ["提交", "无"],
          ["验证", "check --fresh 通过"],
          ["偏离", "无"],
          ["需协调人决定", "无"],
          ["证据", `${match![0]}/summary.md`],
        ]);
      },
      async rehearseLanding() {
        return null;
      },
    };

    const baseDriver = createEngineSelfIterateDriver({
      runner,
      engineDeps: customDeps,
      async verifyPostRound(ctx) {
        const clean = gitCmd(ctx.repoRoot, ["status", "--porcelain"]);
        expect(clean).toBe("");
        expect(ctx.landedHead).not.toBeNull();
        expect(ctx.landedHead).not.toBe(ctx.baseHead);
        postVerifiedHeads.push(ctx.landedHead!);
        return { ok: true, summary: `post-round clean HEAD=${ctx.landedHead!.slice(0, 8)}` };
      },
    });

    const wrappedDriver: SelfIterateDriver = {
      ...baseDriver,
      async discover(ctx) {
        seenDiscoveries.push({
          round: ctx.priorRounds.length + 1,
          baseHead: ctx.baseHead,
          priorCount: ctx.priorRounds.length,
          attempted: [...ctx.attemptedCandidateIds],
        });
        return baseDriver.discover(ctx);
      },
    };

    const { out } = makeOut();
    const res = await runSelfIterate(
      { repo, maxRounds: 2, tier: "L1", gatePostMode: "contract_checks" },
      wrappedDriver,
      out,
    );

    expect(res.exitCode).toBe(EXIT_OK);
    expect(res.state.status).toBe("completed");
    expect(res.state.stop_reason).toBe("max_rounds_reached");
    expect(res.state.completed_rounds).toBe(2);
    expect(res.state.rounds).toHaveLength(2);

    const r1 = res.state.rounds[0]!;
    const r2 = res.state.rounds[1]!;
    expect(r1.status).toBe("done");
    expect(r2.status).toBe("done");
    expect(r1.post_verify_ok).toBe(true);
    expect(r2.post_verify_ok).toBe(true);
    expect(r1.base_head).toBe(initHead);
    expect(r1.landed_head).not.toBeNull();
    expect(r1.landed_head).not.toBe(initHead);
    // Round 2 must start from Round 1's landed_head and pick a distinct candidate
    expect(r2.base_head).toBe(r1.landed_head);
    expect(r2.landed_head).not.toBe(r1.landed_head);
    expect(r2.candidate_id).not.toBe(r1.candidate_id);

    expect(seenDiscoveries).toHaveLength(2);
    expect(seenDiscoveries[1]!.baseHead).toBe(r1.landed_head!);
    expect(seenDiscoveries[1]!.priorCount).toBe(1);
    expect(seenDiscoveries[1]!.attempted).toContain(r1.candidate_id);
    expect(postVerifiedHeads).toEqual([r1.landed_head!, r2.landed_head!]);
    expect(gatePostModes).toEqual(["contract_checks", "contract_checks"]);

    // Verify contract_checks recorded mode and zero Python test files were created
    const hub = new Hub(repo);
    const ts1 = hub.loadState().tasks().get(r1.task_id!) as PyDict;
    const gp1 = ts1.get("gate_post") as PyDict;
    expect(gp1.get("mode")).toBe("contract_checks");
    expect(gp1.get("checks_passed")).toBe(true);
    expect(gp1.get("whitebox_exit")).toBe(0n);
    expect(existsSync(join(repo, "tests"))).toBe(false);
    expect(readFileSync(join(repo, "src/alpha.ts"), "utf8")).toContain("fixed-alpha");
    expect(readFileSync(join(repo, "src/beta.ts"), "utf8")).toContain("fixed-beta");
    expect(gitCmd(repo, ["rev-parse", "HEAD"])).toBe(r2.landed_head!);
    expect(gitCmd(repo, ["status", "--porcelain"])).toBe("");
    expect(existsSync(selfIterateEventsPath(repo))).toBe(true);
    expect(existsSync(selfIterateStatePath(repo))).toBe(true);
  }, 90_000);

  it("acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest", async () => {
    const repo = join(tmpDir, "gp-contract-checks");
    const head = initGitRepo(repo, {
      "src/calc.ts": "export const add = (a: number, b: number) => a + b;\n",
    });
    const hub = new Hub(repo);
    hub.ensure();

    const runDir = join(repo, ".agent", "runs", "T001-calc", "attempt-001");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "meta.json"), JSON.stringify({ base_sha: head }), "utf8");
    writeFileSync(
      join(runDir, "contract.json"),
      JSON.stringify({
        schema_version: 1,
        task_id: "T001",
        plan_version: 1,
        checks: [
          {
            id: "V01",
            argv: [process.execPath, "-e", "if (!require('fs').readFileSync('src/calc.ts','utf8').includes('a + b')) process.exit(1);"],
            cwd: ".",
            timeout_seconds: 30,
            required: true,
            expected_exit_code: 0,
          },
        ],
      }),
      "utf8",
    );
    writeFileSync(join(runDir, "candidate.patch"), "", "utf8");

    const ts = new Map<string, PyValue>([
      ["task", "T001"],
      ["contract_task", "T001"],
      ["gate_post_mode", "contract_checks"],
      ["gate_post", new Map<string, PyValue>()],
      ["oracle", new Map<string, PyValue>([["sha", head]])],
      ["contract", new Map<string, PyValue>([["key", "T001.v1"]])],
      ["exec", new Map<string, PyValue>([["run_dir", runDir]])],
      [
        "workspaces",
        new Map<string, PyValue>([
          [
            "post-attempt-001",
            new Map<string, PyValue>([
              ["path", repo],
              ["commit", head],
              ["patched", true],
              ["baseline_status", []],
            ]),
          ],
        ]),
      ],
    ]);

    const problems = await acceptGatePost(hub, ts, repo, new Map<string, PyValue>([["candidate_defects", []]]));
    expect(problems).toEqual([]);
    const gp = ts.get("gate_post") as PyDict;
    expect(gp.get("mode")).toBe("contract_checks");
    expect(gp.get("checks_passed")).toBe(true);
    expect(gp.get("whitebox_exit")).toBe(0n);
    expect(gp.get("ok")).toBe(true);
  });

  it("enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary", async () => {
    // Part 1: dispatcher validatePlan double-key gate
    const planRepoDir = join(tmpDir, "double-key-plan");
    const head = initGitRepo(
      planRepoDir,
      {
        "ts/packages/hub/src/sample.ts": "export const sample = 1;\n",
      },
      {
        self_iterate: { enabled: true, allow_kernel_modification: false },
      },
    );
    const repo = new Repo(planRepoDir);
    const planKey = "t001-sample.v1";
    mkdirSync(repo.plansDir, { recursive: true });
    const ctx: PlanContext = { kitRoot: planRepoDir, roles: null };

    // Key 1 = true, Key 2 = false -> rejected
    const mdWithKey1 = buildL1ContractMd({
      taskId: "t001-sample",
      baseSha: head,
      targetFile: "ts/packages/hub/src/sample.ts",
      checkCmd: "bun --version",
      allowKernelSelfModify: true,
    });
    writeFileSync(join(repo.plansDir, `${planKey}.md`), mdWithKey1, "utf8");
    let res = await runPd(new Hub(planRepoDir), ["derive-json", planKey, "--force"]);
    expect(res[0]).toBe(0);
    expect(effectiveAllowKernelConfig(repo)).toBe(false);
    let [, errs] = validatePlan(repo, planKey, ctx);
    expect(errs.some((e) => e.includes("ts/packages/hub/src/sample.ts"))).toBe(true);

    // Key 1 = false, Key 2 = true -> rejected
    writeFileSync(
      join(planRepoDir, ".agent", "dispatch.config.json"),
      JSON.stringify({ self_iterate: { enabled: true, allow_kernel_modification: true } }, null, 2),
      "utf8",
    );
    expect(effectiveAllowKernelConfig(repo)).toBe(true);
    const mdWithoutKey1 = buildL1ContractMd({
      taskId: "t001-sample",
      baseSha: head,
      targetFile: "ts/packages/hub/src/sample.ts",
      checkCmd: "bun --version",
      allowKernelSelfModify: false,
    });
    writeFileSync(join(repo.plansDir, `${planKey}.md`), mdWithoutKey1, "utf8");
    res = await runPd(new Hub(planRepoDir), ["derive-json", planKey, "--force"]);
    expect(res[0]).toBe(0);
    [, errs] = validatePlan(repo, planKey, ctx);
    expect(errs.some((e) => e.includes("ts/packages/hub/src/sample.ts"))).toBe(true);

    // Both Key 1 = true AND Key 2 = true -> kernel TS unlocked, while .agent/** and AGENTS.md remain protected
    writeFileSync(join(repo.plansDir, `${planKey}.md`), mdWithKey1, "utf8");
    res = await runPd(new Hub(planRepoDir), ["derive-json", planKey, "--force"]);
    expect(res[0]).toBe(0);
    [, errs] = validatePlan(repo, planKey, ctx);
    expect(errs).toEqual([]);
    const unlockedPatterns = repoProtectedPaths(repo, ctx, true);
    expect(unlockedPatterns.some((p) => p.includes("ts/packages/"))).toBe(false);
    const lockedPatterns = repoProtectedPaths(repo, ctx, false);
    expect(lockedPatterns.some((p) => p.includes("ts/packages/"))).toBe(true);

    // Part 2: TurnRunner restricts protectKernelTs: false strictly to stage === "5-exec" with both keys
    if (hasNativeExecutables()) {
      const turnRepoDir = join(tmpDir, "double-key-turn");
      const turnHead = initGitRepo(
        turnRepoDir,
        { "ts/packages/hub/src/sample.ts": "export const x = 1;\n" },
        { self_iterate: { enabled: true, allow_kernel_modification: true } },
      );
      const turnHub = new Hub(turnRepoDir);
      turnHub.ensure();
      seedLiveFiles(turnHub.root, "minimax");
      seedLiveFiles(turnHub.root, "stepfun");
      mkdirSync(join(turnRepoDir, ".agent", "plans"), { recursive: true });
      writeFileSync(
        turnHub.statePath(),
        JSON.stringify({ tasks: { T001: { contract: { key: "T001.v1" }, allow_self_modify: true } } }),
        "utf8",
      );
      writeFileSync(
        join(turnRepoDir, ".agent", "plans", "T001.v1.json"),
        JSON.stringify({
          allow_kernel_self_modify: true,
          scope: {
            allowed_modified_files: ["ts/packages/hub/src/sample.ts"],
            forbidden_paths: ["tests/test_gate_T001_*"],
          },
        }),
        "utf8",
      );

      const captured: LaunchWorkerRequest[] = [];
      const prevQuizsCmd = process.env["QUIZS_CMD"];
      process.env["QUIZS_CMD"] = JSON.stringify([process.execPath, QUIZS_CLI_ENTRY]);
      const spy = spyOn(BrokerKernel.prototype, "launchWorker").mockImplementation(async (req) => {
        captured.push(req);
        return {
          attemptId: "att_dk",
          launchId: "lch_dk",
          fence: 1,
          rawExitCode: 0,
          rawSignal: null,
          normalizedCode: 0,
          exitReason: "NORMAL",
          subReason: null,
          leaseExpired: false,
          logicalDisposition: "DELIVERED",
          finalized: true,
          cleanupStatus: "COMPLETE",
          stdoutLog: "",
          stderrLog: "",
          telemetry: null,
        };
      });
      try {
        const tr = new TurnRunner(turnHub);
        await tr.run("contract-glm", "T001-2-contract", turnRepoDir, "role", "prompt");
        expect(captured[0]!.protectKernelTs).toBe(true);
      } finally {
        spy.mockRestore();
        if (prevQuizsCmd === undefined) delete process.env["QUIZS_CMD"];
        else process.env["QUIZS_CMD"] = prevQuizsCmd;
      }

      // Part 3: Real BrokerKernel + LoopbackSseProvider worker enforces protectKernelTs vs unlocked ts/packages/*
      // while .agent/** and AGENTS.md remain denied in both cases.
      const sseEvent = (name: string, data: unknown): string => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
      const sseServer = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages?: Array<{ role: string }> };
          const toolResults = (body.messages ?? []).filter((m) => m.role === "tool");
          const step = toolResults.length;
          res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
          const startFrame = sseEvent("start", { model: "loopback-v1" });
          const usageFrame = sseEvent("usage", {
            observation_id: `obs-${step}`,
            counter_epoch: "e1",
            mode: "final",
            total_input: 10,
            output: 10,
            cost_microusd: "0",
          });
          if (step === 0) {
            res.write(
              startFrame
                + sseEvent("tool_call_delta", {
                  index: 0,
                  id: "call_1",
                  name: "fs_write",
                  arguments: JSON.stringify({
                    path: "src/ts/packages/hub/src/new-sample.ts",
                    mode: "CREATE_ONLY",
                    expected_sha256: null,
                    expected_generation: 0,
                    content: "export const x = 2;\n",
                  }),
                })
                + usageFrame
                + sseEvent("end", { finish_reason: "tool_calls" }),
            );
          } else if (step === 1) {
            res.write(
              startFrame
                + sseEvent("tool_call_delta", {
                  index: 0,
                  id: "call_2",
                  name: "fs_write",
                  arguments: JSON.stringify({
                    path: "src/.agent/evil.json",
                    mode: "CREATE_ONLY",
                    expected_sha256: null,
                    expected_generation: 0,
                    content: "{}",
                  }),
                })
                + usageFrame
                + sseEvent("end", { finish_reason: "tool_calls" }),
            );
          } else if (step === 2) {
            res.write(
              startFrame
                + sseEvent("tool_call_delta", {
                  index: 0,
                  id: "call_3",
                  name: "fs_write",
                  arguments: JSON.stringify({
                    path: "src/AGENTS.override.md",
                    mode: "CREATE_ONLY",
                    expected_sha256: null,
                    expected_generation: 0,
                    content: "# hacked",
                  }),
                })
                + usageFrame
                + sseEvent("end", { finish_reason: "tool_calls" }),
            );
          } else if (step === 3) {
            res.write(
              startFrame
                + sseEvent("tool_call_delta", {
                  index: 0,
                  id: "call_4",
                  name: "mail_send",
                  arguments: JSON.stringify({
                    to: COORDINATOR,
                    kind: "DELIVERY",
                    disposition: "DELIVERED",
                    in_reply_to: null,
                    summary: "done",
                    commit_oid: turnHead,
                    verification: "ok",
                    deviation: "无",
                    decision_needed: "无",
                    evidence_ids: ["draft/report.md"],
                    candidate_manifest_sha256: null,
                  }),
                })
                + usageFrame
                + sseEvent("end", { finish_reason: "tool_calls" }),
            );
          } else {
            res.write(startFrame + sseEvent("text_delta", { text: "done" }) + usageFrame + sseEvent("end", { finish_reason: "stop" }));
          }
          res.end();
        });
      });

      await new Promise<void>((done) => sseServer.listen(0, "127.0.0.1", done));
      const port = (sseServer.address() as { port: number }).port;
      const endpoint = `http://127.0.0.1:${port}/turn`;
      const nativeOpts = process.platform === "win32"
        ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE }
        : {};
      const kernel = await BrokerKernel.open({
        repoRoot: turnRepoDir,
        quizsCommand: [process.execPath, QUIZS_CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
        rebuildLegacyMailboxProjections: false,
        ...nativeOpts,
      });

      try {
        for (const allowKernel of [false, true]) {
          const wt = join(tmpDir, `bk-wt-${allowKernel ? "open" : "closed"}`);
          mkdirSync(join(wt, "ts/packages/hub/src"), { recursive: true });
          mkdirSync(join(wt, ".agent"), { recursive: true });
          writeFileSync(join(wt, "ts/packages/hub/src/sample.ts"), "export const x = 1;\n", "utf8");
          writeFileSync(join(wt, ".agent/dispatch.config.json"), "{}\n", "utf8");
          writeFileSync(join(wt, "AGENTS.md"), "# AGENTS.md\n", "utf8");
          const inputs = join(tmpDir, `bk-in-${allowKernel}`);
          const draft = join(tmpDir, `bk-dr-${allowKernel}`);
          const build = join(tmpDir, `bk-bd-${allowKernel}`);
          const tmpW = join(tmpDir, `bk-tp-${allowKernel}`);
          const pState = join(tmpDir, `bk-pstate-${allowKernel}`);
          for (const d of [inputs, draft, build, tmpW, pState]) mkdirSync(d, { recursive: true });
          writeFileSync(join(draft, "report.md"), "report\n", "utf8");

          const tId = `T001-bk-${allowKernel}`;
          kernel.ensureTask({ taskId: tId, phase: "EXECUTE" });
          const outCome = await kernel.launchWorker({
            taskId: tId,
            workerName: "exec-step",
            role: "executor",
            attemptPurpose: "STAGE",
            phase: "EXECUTE",
            sessionId: `sess-${tId}`,
            promptText: "edit sample.ts",
            roleTools: ["fs_write", "mail_send"],
            readRoots: ["src", "inputs", "build", "tmp", "draft"],
            writeRules: [
              { root: "src", pattern: "**", actions: ["create", "modify", "delete"] },
              { root: "draft", pattern: "**", actions: ["create", "modify", "delete"] },
            ],
            denyRules: [".agent/**", "**/AGENTS.md"],
            backendProfile: "TOOLS_ONLY",
            providerRef: "loopback-sse",
            modelId: "loopback-v1",
            requestedThinkingLevel: "off",
            degradationPolicy: "reject",
            limits: { timeout_ms: 30_000, command_timeout_ms: 5_000 },
            providerBundle: {
              mode: "loopback-sse",
              provider_state_dir: pState,
              test_mode: true,
              loopback_endpoint: endpoint,
            },
            roots: { src: wt, inputs, draft, build, tmp: tmpW },
            protectKernelTs: !allowKernel,
            requireRoleSchemaValidation: false,
          });

          const calls = kernel.controlDb.listAttemptToolCalls(outCome.attemptId);
          const stderrText = existsSync(outCome.stderrLog) ? readFileSync(outCome.stderrLog, "utf8") : "";
          const stdoutText = existsSync(outCome.stdoutLog) ? readFileSync(outCome.stdoutLog, "utf8") : "";
          expect(calls.length, `code=${outCome.rawExitCode}/${outCome.normalizedCode} stdout=${stdoutText} stderr=${stderrText}`).toBeGreaterThanOrEqual(3);
          const callById = (id: string) =>
            calls.find((c) => {
              if (!c.result_json) return false;
              try {
                return (JSON.parse(c.result_json) as { call_id?: string }).call_id === id;
              } catch {
                return false;
              }
            });
          const sampleCall = callById("call_1");
          const agentCall = callById("call_2");
          const agentsMdCall = callById("call_3");
          expect(sampleCall?.status, `sample=${sampleCall?.result_json}`).toBe(allowKernel ? "SUCCEEDED" : "FAILED");
          if (!allowKernel) expect(sampleCall?.result_json ?? "").toContain("POLICY_DENIED");
          expect(agentCall?.status).toBe("FAILED");
          expect(agentCall?.result_json ?? "").toContain("POLICY_DENIED");
          expect(agentsMdCall?.status).toBe("FAILED");
          expect(agentsMdCall?.result_json ?? "").toContain("POLICY_DENIED");
          expect(existsSync(join(wt, "ts/packages/hub/src/new-sample.ts"))).toBe(allowKernel);
          expect(existsSync(join(wt, ".agent/evil.json"))).toBe(false);
          expect(existsSync(join(wt, "AGENTS.override.md"))).toBe(false);
        }
      } finally {
        await kernel.close();
        sseServer.close();
      }
    }
  }, 90_000);

  it("handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn", async () => {
    // 1. Live driver child-runner EXIT_RESTART = 75 loop
    const repo1 = join(tmpDir, "restart-loop-repo");
    initGitRepo(repo1, { "src/a.ts": "// TODO: fix a\nexport const a = 1;\n" });

    // Create a minimal fake CLI script and point THEMIS_CLI / mock spawn? createLiveSelfIterateDriver uses themisCommand() -> [process.execPath, cliMainTs, "--repo", repoRoot, "hub", "run", ...]
    // Wait: let's verify exact args passed by createLiveSelfIterateDriver by testing a repo where hub state transitions via a child script or testing both:
    // A) runSelfIterate with codeFingerprint() changing after Round 1 triggering respawnOnKernelChange with --resume!
    // B) createLiveSelfIterateDriver.executeRound handling EXIT_RESTART=75 via a fake bun wrapper or checking its contract directly.
    const repo2 = join(tmpDir, "resume-respawn-repo");
    const head2 = initGitRepo(repo2, {
      "src/one.ts": "// TODO: one\nexport const one = 1;\n",
      "src/two.ts": "// TODO: two\nexport const two = 2;\n",
    });

    let fpCount = 0;
    const respawnCalls: Array<{ argv: readonly string[]; cwd: string }> = [];
    const executedRounds: number[] = [];

    const driver = makeReadyDriver({
      async executeRound(ctx) {
        executedRounds.push(ctx.round);
        return { taskStatus: "done", landedHead: head2, costUsd: 0.01, tokens: 100, error: null };
      },
    });

    const { out } = makeOut();
    const res1 = await runSelfIterate(
      {
        repo: repo2,
        maxRounds: 2,
        tier: "L1",
        allowDirtyRepo: true,
        allowDirtyKernel: true,
        capUsd: 5,
        capTokens: 10000,
        codeFingerprint: () => {
          fpCount += 1;
          return fpCount === 1 ? "fp-before" : "fp-after";
        },
        respawnOnKernelChange: (argv, cwd) => {
          respawnCalls.push({ argv: [...argv], cwd });
          return EXIT_OK;
        },
      },
      driver,
      out,
    );

    expect(res1.exitCode).toBe(EXIT_OK);
    expect(res1.respawned).toBe(true);
    expect(executedRounds).toEqual([1]);
    expect(respawnCalls).toHaveLength(1);
    const respawnArgv = respawnCalls[0]!.argv;
    expect(respawnArgv).toContain("--resume");
    expect(respawnArgv).toContain("--allow-dirty-repo");
    expect(respawnArgv).toContain("--allow-dirty-kernel");
    expect(respawnArgv).toContain("--max-rounds");

    // Verify persisted state after Round 1 shows completed_rounds === 1 and Round 2 --resume continues cleanly
    const midState = readSelfIterateState(repo2);
    expect(midState?.completed_rounds).toBe(1);
    expect(midState?.stop_reason).toBe("restarted_for_kernel_reload");
    expect(existsSync(selfIterateLockPath(repo2))).toBe(false);

    const res2 = await runSelfIterate(
      {
        repo: repo2,
        maxRounds: 2,
        tier: "L1",
        allowDirtyRepo: true,
        allowDirtyKernel: true,
        resume: true,
        codeFingerprint: () => "fp-stable",
      },
      driver,
      out,
    );
    expect(res2.exitCode).toBe(EXIT_OK);
    expect(res2.state.status).toBe("completed");
    expect(res2.state.completed_rounds).toBe(2);
    expect(res2.state.rounds).toHaveLength(2);
    expect(executedRounds).toEqual([1, 2]);
    expect(res2.state.rounds[1]!.candidate_id).not.toBe(res2.state.rounds[0]!.candidate_id);

    // 2. Verify createLiveSelfIterateDriver().executeRound retries on EXIT_RESTART=75,
    //    forwards --allow-dirty-kernel ONLY when ctx.allowDirtyKernel === true,
    //    and does not deadlock when child emits >128 KiB to stdout & stderr.
    const hub1 = new Hub(repo1);
    hub1.ensure();
    const traceFile = join(tmpDir, "child-stub-invocations.jsonl");
    const stubScript = join(tmpDir, "hub-run-stub.ts");
    writeFileSync(
      stubScript,
      [
        'import { appendFileSync, readFileSync, writeFileSync } from "node:fs";',
        'import { join } from "node:path";',
        "const args = process.argv.slice(2);",
        `const trace = ${JSON.stringify(traceFile)};`,
        'const repoIdx = args.indexOf("--repo");',
        'const repoDir = repoIdx >= 0 ? args[repoIdx + 1]! : process.cwd();',
        'const taskIdx = args.indexOf("--task");',
        'const taskId = taskIdx >= 0 ? args[taskIdx + 1]! : "T001";',
        "const prior = (() => { try { return readFileSync(trace, 'utf8').trim().split(/\\r?\\n/).filter(Boolean).length; } catch { return 0; } })();",
        'appendFileSync(trace, JSON.stringify({ call: prior + 1, args }) + "\\n", "utf8");',
        'process.stdout.write("O".repeat(140 * 1024));',
        'process.stderr.write("E".repeat(140 * 1024));',
        "if (prior % 2 === 0) {",
        "  process.exit(75);",
        "}",
        'const statePath = join(repoDir, ".agent", "mailbox", "ledger", "state.json");',
        'const st = JSON.parse(readFileSync(statePath, "utf8"));',
        'st.tasks[taskId].status = "done";',
        'writeFileSync(statePath, JSON.stringify(st, null, 2), "utf8");',
        "process.exit(0);",
        "",
      ].join("\n"),
      "utf8",
    );

    const setT001Active = async (): Promise<void> => {
      const state = hub1.loadState();
      state.tasks().set(
        "T001",
        new Map<string, PyValue>([
          ["task", "T001"],
          ["status", "active"],
        ]),
      );
      await hub1.saveState(state);
    };

    const origSpawn = cp.spawn;
    const spawnSpy = spyOn(cp, "spawn").mockImplementation(((_cmd: string, args?: readonly string[], opts?: cp.SpawnOptions) =>
      origSpawn(process.execPath, [stubScript, ...(args ?? [])], opts ?? {})) as typeof cp.spawn);

    try {
      const liveDriver = createLiveSelfIterateDriver();
      const candidate = scanSelfIterateCandidates(repo1)[0]!;
      const baseHead = gitCmd(repo1, ["rev-parse", "HEAD"]);

      await setT001Active();
      const outcomeCleanKernel = await liveDriver.executeRound({
        repoRoot: repo1,
        hub: hub1,
        round: 1,
        taskId: "T001",
        candidate,
        tier: "L1",
        baseHead,
        allowDirtyKernel: false,
        allowSelfModify: false,
        gatePostMode: "contract_checks",
      });
      expect(outcomeCleanKernel.taskStatus).toBe("done");
      expect(outcomeCleanKernel.restarts).toBe(1);
      expect(outcomeCleanKernel.error).toBeNull();

      await setT001Active();
      const outcomeDirtyKernel = await liveDriver.executeRound({
        repoRoot: repo1,
        hub: hub1,
        round: 2,
        taskId: "T001",
        candidate,
        tier: "L1",
        baseHead,
        allowDirtyKernel: true,
        allowSelfModify: false,
        gatePostMode: "contract_checks",
      });
      expect(outcomeDirtyKernel.taskStatus).toBe("done");
      expect(outcomeDirtyKernel.restarts).toBe(1);
      expect(outcomeDirtyKernel.error).toBeNull();

      const calls = readFileSync(traceFile, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line) as { call: number; args: string[] });
      expect(calls).toHaveLength(4);
      expect(calls[0]!.args).not.toContain("--allow-dirty-kernel");
      expect(calls[1]!.args).not.toContain("--allow-dirty-kernel");
      expect(calls[2]!.args).toContain("--allow-dirty-kernel");
      expect(calls[3]!.args).toContain("--allow-dirty-kernel");
      expect(EXIT_RESTART).toBe(75);
    } finally {
      spawnSpy.mockRestore();
    }
  }, 60_000);

  it("supports config set self_iterate.* and config validate round-trip", async () => {
    const repoDir = join(tmpDir, "config-roundtrip");
    initGitRepo(repoDir);
    const kit = kitAt(repoDir);
    const { out } = makeOut();

    const sets: Array<[string, string]> = [
      ["self_iterate.enabled", "true"],
      ["self_iterate.allow_kernel_modification", "true"],
      ["self_iterate.default_tier", "L1"],
      ["self_iterate.max_rounds", "5"],
      ["self_iterate.max_consecutive_failures", "3"],
      ["self_iterate.total_cap_usd", "12.5"],
      ["self_iterate.total_cap_tokens", "250000"],
      ["self_iterate.max_wall_seconds", "3600"],
      ["self_iterate.post_round_checks", '["bun run typecheck"]'],
    ];

    for (const [key, value] of sets) {
      const code = await runConfig(
        { command: ["config", "set"], repo: repoDir, key, value, yes: true, context: { kit_root: repoDir, lock_wait_seconds: 5 } },
        out,
      );
      expect(code, `config set ${key}`).toBe(0);
    }

    const repo = new Repo(repoDir);
    const cfg = loadConfig(repo);
    expect(validateConfig(cfg, repo, kit)).toEqual([]);
    const valCode = await runConfig(
      { command: ["config", "validate"], repo: repoDir, json: true, context: { kit_root: repoDir, lock_wait_seconds: 5 } },
      out,
    );
    expect(valCode).toBe(0);

    // Invalid self_iterate values fail validation
    const invalidCfg = loads(
      JSON.stringify({
        self_iterate: {
          max_rounds: 99,
          unknown_key: 1,
        },
      }),
    ) as PyDict;
    const errors = validateConfig(invalidCfg, repo, kit);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("self_iterate"))).toBe(true);
  });

  it("checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true)", async () => {
    // 1. Unconfigured repo: read-only checkSelfIterateReadiness + fail-fast runSelfIterate
    const uncfgRepo = join(tmpDir, "readiness-unconfigured");
    initGitRepo(uncfgRepo, { "src/app.ts": "// TODO: item\nexport const v = 1;\n" });

    const rUn = await checkSelfIterateReadiness(uncfgRepo, {
      checkQuizsCommand: () => [process.execPath, QUIZS_CLI_ENTRY],
      checkNativeExecutables: () => ({
        dir: join(REPO_ROOT, "dist", "native"),
        worktreeRunnerExe: WORKTREE_RUNNER_EXE,
        worktreeFsExe: WORKTREE_FS_EXE,
        brokerPipeExe: BROKER_PIPE_EXE,
      }),
    });
    expect(rUn.ready).toBe(false);
    expect(rUn.mode).toBe("unconfigured");
    expect(rUn.blockers.length).toBeGreaterThan(0);
    expect(rUn.next_steps.length).toBeGreaterThan(0);
    expect(existsSync(join(uncfgRepo, ".agent", "mailbox"))).toBe(false);

    const { out } = makeOut();
    const blockedRes = await runSelfIterate({ repo: uncfgRepo, maxRounds: 1 }, undefined, out);
    expect(blockedRes.exitCode).toBe(EXIT_BLOCKED);
    expect(blockedRes.state.status).toBe("blocked");
    expect(blockedRes.state.stop_reason).toBe("readiness_blocked");
    // Git working tree remains clean (self-iterate state is gitignored)
    expect(gitCmd(uncfgRepo, ["status", "--porcelain"])).toBe("");
    expect(existsSync(join(uncfgRepo, ".agent", "mailbox"))).toBe(false);

    // 2. Configured 6-role readiness: strict 3-file quizsLiveFiles + hub_roles.exec.profile === roles.execution.profile
    const liveRepo = join(tmpDir, "readiness-live");
    const validConfig = {
      runtimes: {
        rt1: { adapter: "quizs" },
      },
      profiles: {
        "p-deepseek": { runtime: "rt1", model: { provider: "deepseek", id: "deepseek-chat" } },
        "p-minimax": { runtime: "rt1", model: { provider: "minimax", id: "MiniMax-M3.1-Flash" } },
        "p-stepfun": { runtime: "rt1", model: { provider: "stepfun", id: "step-5" } },
      },
      roles: {
        execution: { mode: "headless", profile: "p-stepfun" },
      },
      hub_roles: {
        coordinator: { profile: "p-deepseek" },
        planner: { profile: "p-deepseek" },
        contract: { profile: "p-minimax" },
        gate: { profile: "p-stepfun" },
        audit: { profile: "p-minimax" },
        exec: { profile: "p-stepfun" },
      },
    };
    initGitRepo(liveRepo, {}, validConfig);
    const hub = new Hub(liveRepo);
    hub.ensure();
    seedLiveFiles(hub.root, "deepseek");
    seedLiveFiles(hub.root, "minimax");
    seedLiveFiles(hub.root, "stepfun");

    const nativeStub = {
      dir: join(REPO_ROOT, "dist", "native"),
      worktreeRunnerExe: WORKTREE_RUNNER_EXE,
      worktreeFsExe: WORKTREE_FS_EXE,
      brokerPipeExe: BROKER_PIPE_EXE,
    };
    const rOk = await checkSelfIterateReadiness(liveRepo, {
      checkQuizsCommand: () => [process.execPath, QUIZS_CLI_ENTRY],
      checkNativeExecutables: () => nativeStub,
    });
    expect(rOk.ready, JSON.stringify(rOk.blockers)).toBe(true);
    expect(rOk.mode).toBe("live");
    expect(rOk.roles).toHaveLength(6);
    expect(rOk.roles.every((r) => r.ready)).toBe(true);

    // Mismatched hub_roles.exec.profile vs roles.execution.profile -> ready: false
    writeFileSync(
      join(liveRepo, ".agent", "dispatch.config.json"),
      JSON.stringify({
        ...validConfig,
        roles: { execution: { mode: "headless", profile: "p-minimax" } },
      }),
      "utf8",
    );
    const rMismatch = await checkSelfIterateReadiness(liveRepo, {
      checkQuizsCommand: () => [process.execPath, QUIZS_CLI_ENTRY],
      checkNativeExecutables: () => nativeStub,
    });
    expect(rMismatch.ready).toBe(false);
    expect(rMismatch.blockers.some((b) => b.includes("不一致"))).toBe(true);

    // Restore profile match, break one of the 3 live files (missing qualification.json) -> ready: false
    writeFileSync(join(liveRepo, ".agent", "dispatch.config.json"), JSON.stringify(validConfig), "utf8");
    rmSync(join(hub.root, "quizs-live", "stepfun", "qualification.json"));
    const rMissingFile = await checkSelfIterateReadiness(liveRepo, {
      checkQuizsCommand: () => [process.execPath, QUIZS_CLI_ENTRY],
      checkNativeExecutables: () => nativeStub,
    });
    expect(rMissingFile.ready).toBe(false);
    expect(rMissingFile.mode).toBe("unconfigured");

    // 3. Global-only hub_roles blocker: global config has hub_roles while repo .agent/dispatch.config.json lacks hub_roles
    const globalOnlyRepo = join(tmpDir, "readiness-global-only-hub-roles");
    const repoNoHubRolesConfig = {
      runtimes: validConfig.runtimes,
      profiles: validConfig.profiles,
      roles: validConfig.roles,
    };
    initGitRepo(globalOnlyRepo, {}, repoNoHubRolesConfig);
    const hubGlobal = new Hub(globalOnlyRepo);
    hubGlobal.ensure();
    seedLiveFiles(hubGlobal.root, "deepseek");
    seedLiveFiles(hubGlobal.root, "minimax");
    seedLiveFiles(hubGlobal.root, "stepfun");
    const globalCfgPath = globalLayout().configPath;
    mkdirSync(join(globalCfgPath, ".."), { recursive: true });
    writeFileSync(globalCfgPath, JSON.stringify(validConfig, null, 2), "utf8");

    const rGlobalOnly = await checkSelfIterateReadiness(globalOnlyRepo, {
      checkQuizsCommand: () => [process.execPath, QUIZS_CLI_ENTRY],
      checkNativeExecutables: () => nativeStub,
    });
    expect(rGlobalOnly.ready).toBe(false);
    expect(rGlobalOnly.blockers.some((b) => b.includes("hub_roles") && b.includes("全局配置"))).toBe(true);
    expect(rGlobalOnly.next_steps.some((s) => s.includes("--merge-global prefer-global"))).toBe(true);
    expect(rGlobalOnly.next_steps.some((s) => s.includes("config hub set <post> <profile>"))).toBe(true);

    // 4. All 14 account providers: API key account providers set auth_mode="api" & --mode api_key next_steps,
    //    OAuth account providers set auth_mode="subscription", and both become ready when accounts are active.
    const accountRepo = join(tmpDir, "readiness-account-providers");
    const accountConfig = {
      runtimes: { rt1: { adapter: "quizs" } },
      profiles: {
        "p-openai": { runtime: "rt1", model: { provider: "openai-api", id: "gpt-5" }, account: "acct-openai" },
        "p-gemini": { runtime: "rt1", model: { provider: "gemini-oauth", id: "gemini-2.5-pro" }, account: "acct-gemini" },
        "p-deepseek-acct": { runtime: "rt1", model: { provider: "deepseek", id: "deepseek-reasoner" }, account: "acct-deepseek" },
        "p-copilot": { runtime: "rt1", model: { provider: "copilot-oauth", id: "gpt-4o" }, account: "acct-copilot" },
      },
      roles: { execution: { mode: "headless", profile: "p-openai" } },
      hub_roles: {
        coordinator: { profile: "p-gemini" },
        planner: { profile: "p-gemini" },
        contract: { profile: "p-deepseek-acct" },
        gate: { profile: "p-copilot" },
        audit: { profile: "p-openai" },
        exec: { profile: "p-openai" },
      },
    };
    initGitRepo(accountRepo, {}, accountConfig);

    const rMissingAccts = await checkSelfIterateReadiness(accountRepo, {
      checkQuizsCommand: () => [process.execPath, QUIZS_CLI_ENTRY],
      checkNativeExecutables: () => nativeStub,
      checkAccount: async () => ({ recordExists: false, hasSecret: false, status: "missing_secret" }),
    });
    expect(rMissingAccts.ready).toBe(false);
    expect(rMissingAccts.roles.find((r) => r.post === "exec")?.auth_mode).toBe("api");
    expect(rMissingAccts.roles.find((r) => r.post === "contract")?.auth_mode).toBe("api");
    expect(rMissingAccts.roles.find((r) => r.post === "coordinator")?.auth_mode).toBe("subscription");
    expect(rMissingAccts.roles.find((r) => r.post === "gate")?.auth_mode).toBe("subscription");
    expect(rMissingAccts.next_steps.some((s) => s.includes("--provider openai-api --account acct-openai --mode api_key"))).toBe(true);
    expect(rMissingAccts.next_steps.some((s) => s.includes("--provider deepseek-api --account acct-deepseek --mode api_key"))).toBe(true);
    expect(rMissingAccts.next_steps.some((s) => s.includes("--provider gemini-oauth --account acct-gemini") && !s.includes("--mode api_key"))).toBe(true);
    expect(rMissingAccts.next_steps.some((s) => s.includes("--provider copilot-oauth --account acct-copilot"))).toBe(true);

    const rReadyAccts = await checkSelfIterateReadiness(accountRepo, {
      checkQuizsCommand: () => [process.execPath, QUIZS_CLI_ENTRY],
      checkNativeExecutables: () => nativeStub,
      checkAccount: async () => ({ recordExists: true, hasSecret: true, status: "active" }),
    });
    expect(rReadyAccts.ready, JSON.stringify(rReadyAccts.blockers)).toBe(true);
    expect(rReadyAccts.mode).toBe("live");
    expect(rReadyAccts.roles.every((r) => r.ready)).toBe(true);
  });

  it("enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify", async () => {
    const { out } = makeOut();

    // 1. Dirty repo refusal
    const dirtyRepo = join(tmpDir, "guard-dirty");
    initGitRepo(dirtyRepo, { "src/a.ts": "// TODO: x\n" });
    writeFileSync(join(dirtyRepo, "untracked.txt"), "dirty\n", "utf8");
    const dirtyRes = await runSelfIterate({ repo: dirtyRepo }, makeReadyDriver(), out);
    expect(dirtyRes.exitCode).toBe(EXIT_BLOCKED);
    expect(dirtyRes.state.stop_reason).toBe("dirty_repo_blocked");

    // 2. DirLock concurrency conflict
    const lockRepo = join(tmpDir, "guard-lock");
    initGitRepo(lockRepo, { "src/a.ts": "// TODO: x\n" });
    const heldLock = new DirLock(selfIterateLockPath(lockRepo), 1).acquire();
    try {
      const lockRes = await runSelfIterate({ repo: lockRepo, lockWaitSeconds: 0.1 }, makeReadyDriver(), out);
      expect(lockRes.exitCode).toBe(EXIT_BLOCKED);
      expect(lockRes.state.stop_reason).toBe("lock_blocked");
    } finally {
      heldLock.release();
    }

    // 3. Missing Key 2 when allowKernelModify is passed
    const key2Repo = join(tmpDir, "guard-key2");
    initGitRepo(key2Repo, { "src/a.ts": "// TODO: x\n" }, { self_iterate: { allow_kernel_modification: false } });
    const key2Res = await runSelfIterate({ repo: key2Repo, allowKernelModify: true }, makeReadyDriver(), out);
    expect(key2Res.exitCode).toBe(EXIT_BLOCKED);
    expect(key2Res.state.stop_reason).toBe("missing_kernel_key2");

    // 4. max_consecutive_failures guard
    const failRepo = join(tmpDir, "guard-failures");
    initGitRepo(failRepo, {
      "src/a.ts": "// TODO: a\n",
      "src/b.ts": "// TODO: b\n",
      "src/c.ts": "// TODO: c\n",
    });
    const failRes = await runSelfIterate(
      { repo: failRepo, maxRounds: 5, maxFailures: 2 },
      makeReadyDriver({
        async executeRound() {
          return { taskStatus: "failed", landedHead: null, costUsd: 0.01, tokens: 100, error: "boom" };
        },
      }),
      out,
    );
    expect(failRes.exitCode).toBe(EXIT_FAIL);
    expect(failRes.state.status).toBe("failed");
    expect(failRes.state.stop_reason).toBe("max_consecutive_failures");
    expect(failRes.state.consecutive_failures).toBe(2);
    expect(failRes.state.rounds).toHaveLength(2);

    // 5. total_cap_usd guard
    const usdRepo = join(tmpDir, "guard-usd");
    initGitRepo(usdRepo, { "src/a.ts": "// TODO: a\n", "src/b.ts": "// TODO: b\n" });
    const usdRes = await runSelfIterate(
      { repo: usdRepo, maxRounds: 5, capUsd: 0.1 },
      makeReadyDriver({
        async executeRound(ctx) {
          return { taskStatus: "done", landedHead: ctx.baseHead, costUsd: 0.12, tokens: 50, error: null };
        },
      }),
      out,
    );
    expect(usdRes.exitCode).toBe(EXIT_OK);
    expect(usdRes.state.status).toBe("stopped");
    expect(usdRes.state.stop_reason).toBe("budget_usd_exceeded");
    expect(usdRes.state.completed_rounds).toBe(1);

    // 6. total_cap_tokens guard
    const tokRepo = join(tmpDir, "guard-tokens");
    initGitRepo(tokRepo, { "src/a.ts": "// TODO: a\n", "src/b.ts": "// TODO: b\n" });
    const tokRes = await runSelfIterate(
      { repo: tokRepo, maxRounds: 5, capTokens: 500 },
      makeReadyDriver({
        async executeRound(ctx) {
          return { taskStatus: "done", landedHead: ctx.baseHead, costUsd: 0.01, tokens: 600, error: null };
        },
      }),
      out,
    );
    expect(tokRes.exitCode).toBe(EXIT_OK);
    expect(tokRes.state.status).toBe("stopped");
    expect(tokRes.state.stop_reason).toBe("budget_tokens_exceeded");

    // 7. max_wall_seconds guard (0 -> immediately stops before round 1)
    const wallRepo = join(tmpDir, "guard-wall");
    initGitRepo(wallRepo, { "src/a.ts": "// TODO: a\n" });
    const wallRes = await runSelfIterate(
      { repo: wallRepo, maxRounds: 3, maxWallSeconds: 0 },
      makeReadyDriver(),
      out,
    );
    expect(wallRes.exitCode).toBe(EXIT_OK);
    expect(wallRes.state.status).toBe("stopped");
    expect(wallRes.state.stop_reason).toBe("wall_clock_exceeded");

    // 8. Converged no-candidates stop
    const convRepo = join(tmpDir, "guard-converged");
    initGitRepo(convRepo, { "src/clean.ts": "export const clean = 1;\n", "test/clean.test.ts": "import '../src/clean';\n" });
    const convRes = await runSelfIterate({ repo: convRepo, maxRounds: 3 }, makeReadyDriver(), out);
    expect(convRes.exitCode).toBe(EXIT_OK);
    expect(convRes.state.status).toBe("completed");
    expect(convRes.state.stop_reason).toBe("converged_no_candidates");
    expect(convRes.state.completed_rounds).toBe(0);

    // 9. .stop marker stops loop cleanly between rounds
    const stopRepo = join(tmpDir, "guard-stop");
    initGitRepo(stopRepo, { "src/a.ts": "// TODO: a\n", "src/b.ts": "// TODO: b\n" });
    const stopRes = await runSelfIterate(
      { repo: stopRepo, maxRounds: 3 },
      makeReadyDriver({
        async executeRound(ctx) {
          requestSelfIterateStop(stopRepo);
          return { taskStatus: "done", landedHead: ctx.baseHead, costUsd: 0.01, tokens: 10, error: null };
        },
      }),
      out,
    );
    expect(stopRes.exitCode).toBe(EXIT_OK);
    expect(stopRes.state.status).toBe("stopped");
    expect(stopRes.state.stop_reason).toBe("stop_requested");
    expect(stopRes.state.completed_rounds).toBe(1);

    // 10. post_verify_ok === false halts immediately with post_verify_failed
    const pvRepo = join(tmpDir, "guard-post-verify");
    initGitRepo(pvRepo, { "src/a.ts": "// TODO: a\n", "src/b.ts": "// TODO: b\n" });
    const pvRes = await runSelfIterate(
      { repo: pvRepo, maxRounds: 3 },
      makeReadyDriver({
        async verifyPostRound() {
          return { ok: false, summary: "typecheck failed after landing" };
        },
      }),
      out,
    );
    expect(pvRes.exitCode).toBe(EXIT_FAIL);
    expect(pvRes.state.status).toBe("failed");
    expect(pvRes.state.stop_reason).toBe("post_verify_failed");
    expect(pvRes.state.rounds).toHaveLength(1);
    expect(pvRes.state.rounds[0]!.post_verify_ok).toBe(false);

    // 11. Status snapshot reflects latest persisted state
    const snap = await getSelfIterateStatus(pvRepo, { testDriver: true });
    expect(snap.state?.stop_reason).toBe("post_verify_failed");
    expect(snap.readiness.mode).toBe("offline_stub");
  }, 30_000);

  it("discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps", async () => {
    const repo = join(tmpDir, "discover-repo");
    const head = initGitRepo(repo, {
      "src/missing-test.ts": "export const m = 1;\n",
      "src/with-todo.ts": "// TODO: clean up\nexport const t = 2;\n",
      "docs/guide.md": "See [broken](docs/does-not-exist.md) for info.\n",
    });

    const first = scanSelfIterateCandidates(repo, { limit: 10, tier: "L1" });
    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(first.some((c) => c.category === "code_defect")).toBe(true);
    expect(first.some((c) => c.category === "test_gap")).toBe(true);

    // Deduplication via attemptedIds & activeTargetFiles
    const filtered = scanSelfIterateCandidates(repo, {
      limit: 10,
      attemptedIds: [first[0]!.id],
      activeTargetFiles: [first[1]!.target_files[0]!],
    });
    expect(filtered.some((c) => c.id === first[0]!.id)).toBe(false);
    expect(filtered.some((c) => c.target_files.includes(first[1]!.target_files[0]!))).toBe(false);

    // Model discovery hook filters invalid/protected/external-path candidates
    const committedSet = new Set(["src/missing-test.ts", "src/with-todo.ts", "docs/guide.md", "AGENTS.md"]);
    const badModel = validateModelCandidate(
      repo,
      {
        slug: "bad-agents",
        title: "Do not allow AGENTS.md",
        tier: "L1",
        priority: 100,
        category: "improvement",
        target_files: ["AGENTS.md"],
        allow_kernel_self_modify: false,
        brief: "Edit `AGENTS.md`",
        rationale: "bad",
      },
      committedSet,
      { alwaysProtected: compilePatterns([...PROTECTED_PATTERNS], true), kernelProtected: compilePatterns([], true) },
      new Set(),
      new Set(),
      false,
    );
    expect(badModel).toBeNull();

    const discovered = await discoverSelfIterateCandidates(
      {
        repoRoot: repo,
        tier: "L1",
        allowKernelModify: false,
        limit: 10,
        attemptedCandidateIds: [candidateIdFor("code_defect", ["src/with-todo.ts"], "fix-with-todo-todo-1")],
        activeTargetFiles: [],
        priorRounds: [],
        baseHead: head,
      },
      async () => [
        {
          slug: "escape-path",
          title: "Invalid path escape",
          tier: "L1",
          priority: 99,
          category: "improvement",
          target_files: ["../outside/file.ts"],
          allow_kernel_self_modify: false,
          brief: "bad escape",
          rationale: "bad",
        },
        {
          slug: "model-improvement",
          title: "Improve missing-test helper",
          tier: "L1",
          priority: 99,
          category: "improvement",
          target_files: ["src/missing-test.ts"],
          allow_kernel_self_modify: false,
          brief: "Refactor `src/missing-test.ts` cleanly.",
          rationale: "clean refactor",
        },
      ],
    );
    expect(discovered.some((c) => c.slug === "escape-path")).toBe(false);
    expect(discovered[0]?.slug).toBe("model-improvement");
    expect(discovered[0]?.source).toBe("model_discovery");

    // Gate 2 regression: committed git mode 120000 symlink & dirty root doc / no-backtick brief guards
    const targetBlob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: repo,
      input: "src/missing-test.ts",
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    gitCmd(repo, ["update-index", "--add", "--cacheinfo", `120000,${targetBlob},src/sym-link.ts`]);
    gitCmd(repo, ["commit", "-q", "-m", "add committed symlink"]);

    const symScan = scanSelfIterateCandidates(repo, { limit: 20, tier: "L1" });
    expect(symScan.some((c) => c.target_files.includes("src/sym-link.ts"))).toBe(false);
    const symModel = validateModelCandidate(
      repo,
      {
        slug: "bad-symlink",
        title: "Reject committed symlink",
        tier: "L1",
        priority: 95,
        category: "improvement",
        target_files: ["src/sym-link.ts"],
        allow_kernel_self_modify: false,
        brief: "Should reject git mode 120000 symlink",
        rationale: "symlink guard",
      },
      new Set([...committedSet, "src/sym-link.ts"]),
      { alwaysProtected: compilePatterns([...PROTECTED_PATTERNS], true), kernelProtected: compilePatterns([], true) },
      new Set(),
      new Set(),
      false,
    );
    expect(symModel).toBeNull();

    // Uncommitted dirty root doc (README.md) is excluded by scan and rejected by validateModelCandidate even without backticked paths
    writeFileSync(join(repo, "README.md"), "# Test Repo\nSee [broken](docs/does-not-exist.md) dirty edit\n", "utf8");
    const dirtyDocScan = scanSelfIterateCandidates(repo, { limit: 20, tier: "L1" });
    expect(dirtyDocScan.some((c) => c.target_files.includes("README.md"))).toBe(false);
    const dirtyModel = validateModelCandidate(
      repo,
      {
        slug: "dirty-readme-no-backticks",
        title: "Reject dirty target without backticks",
        tier: "L1",
        priority: 95,
        category: "docs_sync",
        target_files: ["README.md"],
        allow_kernel_self_modify: false,
        brief: "Update root readme without any backticked file paths in brief.",
        rationale: "dirty guard",
      },
      new Set([...committedSet, "README.md"]),
      { alwaysProtected: compilePatterns([...PROTECTED_PATTERNS], true), kernelProtected: compilePatterns([], true) },
      new Set(),
      new Set(),
      false,
    );
    expect(dirtyModel).toBeNull();
  });
});
