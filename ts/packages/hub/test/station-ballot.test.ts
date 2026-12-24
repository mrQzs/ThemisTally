// T108 P3: 仓库原文自证拦截、可选式站主闭卷选票、锁内单跳恢复与 P2 coordinatorTurn 旁路透传真实模块测试
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson as jcsCanonicalJson } from "@themis/base/jcs";
import { initFileAttributes } from "@themis/base/native";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import type { PeerIdentity } from "@themis/broker/ipc";
import { issueLaunchTicket } from "@themis/broker/ticket";
import type { V2LaunchManifest } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import { ConfigError } from "@themis/config/validate";
import { EXIT_STALE } from "@themis/config/transaction";
import { Repo } from "@themis/dispatcher/repo";
import {
  buildOracleResetTombstone,
  checkProtectedPaths,
  computeBallotBudgetTarget,
  issueBallotForSend,
  parseOwnerBallotChoice,
  validateBallotBeforeSend,
  validateRepoBounceBeforeSend,
} from "../src/ballot.ts";
import { applyBudgetRaise, cmdSend, hubReply, ownerLetter, ownerSend, taskFacts } from "../src/commands.ts";
import { COORDINATOR, EXIT_BLOCKED, EXIT_USAGE, KERNEL, OWNER, STAGE_ORDER } from "../src/constants.ts";
import { Engine, type EngineRunner } from "../src/engine.ts";
import { HubError } from "../src/errors.ts";
import { parseLetter } from "../src/letters.ts";
import { Hub, canonicalJson } from "../src/mailbox.ts";
import { outputSpec, turnPrompt } from "../src/prompt.ts";
import { REAL_EXEC_DEPS, startTombstoneReset, type ExecDeps } from "../src/runexec.ts";
import { validateTombstone } from "../src/tombstone.ts";
import { readDraftDeliverable } from "../src/turn.ts";
import { readBudgetQueue } from "../src/budgetqueue.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");

initFileAttributes();

function git(cwd: string, ...args: string[]): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", stdio: "pipe", windowsHide: true });
  return (res.stdout ?? "").trim();
}

function initGitRepo(dir: string): void {
  spawnSync("git", ["init", "-q"], { cwd: dir, stdio: "pipe", windowsHide: true });
  spawnSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir, stdio: "pipe", windowsHide: true });
  spawnSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "pipe", windowsHide: true });
}

function ledgerEvents(hub: Hub): Array<Record<string, unknown>> {
  if (!existsSync(hub.ledger())) return [];
  return readFileSync(hub.ledger(), "utf8")
    .trim()
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function validContractMd(baseSha: string, maxAttempts = 5, maxWall = 12000): string {
  return [
    "# TASK: t108",
    "",
    "## Identity",
    "- plan_version: 1",
    "- repository: ThemisTally",
    `- base_sha: ${baseSha}`,
    "- risk_level: low",
    "- authorized_actions: local_edit, local_test",
    "- integration_actions: local_branch, merge",
    "- executor: role:execution",
    "",
    "## Goal",
    "验证站主闭卷选票与仓库自证恢复机制。",
    "",
    "## Non-goals",
    "- 不触碰范围外文件。",
    "",
    "## Repository facts",
    "- anchor.ts 存在。",
    "",
    "## Scope",
    "- allowed_modified_files:",
    "  - anchor.ts",
    "- allowed_new_files: 无",
    "- allowed_deleted_files: 无",
    "- forbidden_paths:",
    "  - tests/test_gate_t108_*.py",
    "  - tests/locked.py",
    "- dependency_changes: forbidden",
    "",
    "## Behavior contract",
    "- 保持单跳恢复与原子性。",
    "",
    "## Steps",
    "1. 按选票或自证引用推进。",
    "",
    "## Setup",
    "- 无",
    "",
    "## Validation commands",
    "- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t108_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\\d+ passed`",
    "",
    "## Definition of done",
    "- D01：单跳恢复完整闭环；证据：G01；目的：验收闭环。",
    "",
    "## Stop conditions",
    "- 范围冲突时停止。",
    "",
    "## Budget",
    `- max_attempts_total: ${maxAttempts}`,
    "- max_wall_seconds_per_attempt: 1800",
    `- max_wall_seconds_total: ${maxWall}`,
    "- cost_budget: tracking-only",
    "",
    "## Report back",
    "- 提交执行报告。",
    "",
    "## Forbidden",
    "- 不修改禁改路径。",
    "",
  ].join("\n");
}

function makeOption(
  key: "A" | "B" | "C",
  action: "CHECK_FACTS_AND_START" | "OWNER_REWORK_STAGE" | "GRANT_BUDGET_AND_EXEC" | "STOP_TASK" = "CHECK_FACTS_AND_START",
  target: "1-plan" | "2-contract" | "3-gate-pre" | "5-exec" | "6-gate-post" | "none" = "3-gate-pre",
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    key,
    label: `选项 ${key}`,
    impact: "按既定状态机恢复",
    action_kind: action,
    target_stage: target,
    mark_facts_checked: false,
    extra_attempts: "0",
    exec_mode: "NONE",
    action_note: "严格遵循仓库与合同原文恢复",
    ...extra,
  };
}

function makeBallot(id = "B108", options = [makeOption("A"), makeOption("B")], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: "themis.ballot.v1",
    ballot_id: id,
    task_id: "T108",
    question_summary: "请选择下一步确定性恢复动作",
    verified_context: [{ file_path: "anchor.ts", verbatim_quote: "const verifiedAnchor = 108;", fact_note: "仓库代码锚点已核实" }],
    options,
    recommended_key: "A",
    ...extra,
  };
}

function makeBounce(
  citations = [{ source_kind: "CODEBASE", locator: "anchor.ts", verbatim_quote: "const verifiedAnchor = 108;" }],
  note = "上述仓库原文已明确回答问题，照此恢复",
  taskId = "T108-3-gate-pre",
): Record<string, unknown> {
  return {
    schema_version: "themis.repo-bounce.v1",
    task_id: taskId,
    citations,
    grounding_note: note,
  };
}

// ============================================================================
// D01: Hub 与 Broker 旁路提取与坏输入一致性
// ============================================================================

describe("D01: Hub 与 Broker 可选旁路提取与坏输入可恢复拒绝", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  async function brokerMailSendWithDraft(draftFiles: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "t108-broker-"));
    roots.push(dir);
    for (const name of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, name), { recursive: true });
    for (const [name, content] of Object.entries(draftFiles)) {
      writeFileSync(join(dir, "draft", name), content, "utf8");
    }
    const controlDb = ControlDb.open(join(dir, ".agent", "control.db"));
    try {
      const attemptId = `att_${randomUUID()}`;
      const taskId = "task_t108_disp";
      const kernelEpoch = "epoch_t108";
      const manifest: V2LaunchManifest = {
        schema_version: "2.0",
        launch_id: `lch_${randomUUID()}`,
        project_id: "proj_t108",
        task_id: taskId,
        attempt_id: attemptId,
        worker_name: "womovie-c8",
        role: "dispatcher",
        attempt_purpose: "COORDINATE",
        session_id: `sess_${taskId}`,
        phase: "EXECUTE",
        stage_revision: 1,
        state_version: 2,
        kernel_epoch: kernelEpoch,
        fence: 1,
        config_revision: 1,
        policy_sha256: sha256Prefixed("policy"),
        prompt_artifact_id: "art_prompt",
        context_artifact_ids: [],
        source_manifest_sha256: sha256Prefixed("sources"),
        role_tools: [...V2_TOOLS],
        read_roots: ["src", "build", "tmp", "draft"],
        write_rules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
        deny_rules: [],
        backend_profile: "TOOLS_ONLY",
        provider_ref: "loopback-sse",
        model_id: "loopback-v1",
        requested_thinking_level: "off",
        degradation_policy: "reject",
        limits: {
          timeout_ms: 60_000,
          command_timeout_ms: 10_000,
          memory_limit_bytes: 512 * 1024 * 1024,
          pids_limit: 32,
          max_tool_calls: 64,
          max_inference_calls: 16,
          log_limit_bytes: 1024 * 1024,
          total_log_limit_bytes: 4 * 1024 * 1024,
          context_budget_tokens: 32_000,
          output_budget_tokens: 4_096,
        },
        inbox_msg_ids: [],
        carry_source: null,
        runner_profiles: {},
      };
      const manifestSha = sha256Prefixed(jcsCanonicalJson(manifest));
      const now = utcNow();
      controlDb.db.prepare(
        `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, ?, 'EXECUTE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
      ).run(taskId, manifest.project_id, manifest.policy_sha256, now, now);
      controlDb.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'dispatcher', ?)").run(manifest.session_id, taskId, now);
      controlDb.db.prepare(
        `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w_disp', 'dispatcher', 'EXECUTE', 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
      ).run(attemptId, taskId, manifest.session_id, kernelEpoch, Math.floor(performance.now() + 60_000), manifestSha, sha256Prefixed("ws0"), now);
      const ticket = issueLaunchTicket(controlDb, { attemptId, kernelEpoch, grantManifestSha256: manifestSha });
      const adjudicator = new BrokerAdjudicator({ controlDb, repoRoot: dir, kernelEpoch, hubSchemasDir: HUB_SCHEMAS_DIR });
      adjudicator.registerAttempt({
        manifest,
        launchManifestSha256: manifestSha,
        roots: { src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft: join(dir, "draft") },
        turnDeadlineMonoMs: Math.floor(performance.now() + 60_000),
        requireRoleSchemaValidation: true,
      });
      const peer: PeerIdentity = { clientPid: process.pid, processStartId: "t108-broker-test" };
      await adjudicator.handleRpc("worker.bootstrap", {
        ticket: ticket.plaintextToken,
        pid: process.pid,
        process_start_id: "t108-broker-test",
        launch_manifest_sha256: manifestSha,
      }, peer);
      const response = await adjudicator.handleRpc("worker.tool", {
        attempt_id: attemptId,
        kernel_epoch: kernelEpoch,
        fence: 1,
        call_id: "call_mail_1",
        accepted_response_id: "resp_1",
        call_index: 0,
        operation_key: `op_${randomUUID()}`,
        tool: "mail_send",
        arguments: {
          to: "gate-sonnet",
          in_reply_to: null,
          kind: "HANDOFF",
          disposition: "HANDOFF",
          summary: "T108 protocol",
          verification: "无",
          deviation: "无",
          decision_needed: "无",
          evidence_ids: [],
          candidate_manifest_sha256: null,
          commit_oid: null,
        },
      }, peer);
      return response.result as { ok?: boolean; error?: { message?: string } | null };
    } finally {
      controlDb.close();
    }
  }

  test("Broker 与 Hub 对两类可选旁路的合法与坏输入保持一致拒绝，且 Broker 错误含路径", async () => {
    const validBounce = makeBounce();
    const validBallot = makeBallot();

    // 缺文件：Broker 通过，Hub 不挂键
    const okAbsent = await brokerMailSendWithDraft({ "coordinator-letters.json": "[]", "state.md": "s" });
    expect(okAbsent.ok).toBe(true);

    // 合法文件：Broker 通过
    const okBoth = await brokerMailSendWithDraft({
      "coordinator-letters.json": "[]",
      "state.md": "s",
      "repo-bounce.json": JSON.stringify(validBounce),
      "ballot.json": JSON.stringify(validBallot),
    });
    expect(okBoth.ok).toBe(true);

    // 坏输入：Broker 与 Hub 全部拒绝，Broker 错误含 draft/<file>
    for (const [fileName, sample] of [["repo-bounce.json", validBounce], ["ballot.json", validBallot]] as const) {
      const badPayloads = [
        "   ",
        "{broken",
        "[]",
        "null",
        "42",
        "\"str\"",
        JSON.stringify({ ...sample, extra_field: true }),
        JSON.stringify({ ...sample, schema_version: "themis.wrong.v9" }),
      ];
      for (const bad of badPayloads) {
        const draftDir = mkdtempSync(join(tmpdir(), "t108-hub-draft-"));
        roots.push(draftDir);
        writeFileSync(join(draftDir, "coordinator-letters.json"), "[]");
        writeFileSync(join(draftDir, "state.md"), "s");
        writeFileSync(join(draftDir, fileName), bad);
        expect(readDraftDeliverable("dispatcher", draftDir, "{}", "")).toBeNull();

        const res = await brokerMailSendWithDraft({
          "coordinator-letters.json": "[]",
          "state.md": "s",
          [fileName]: bad,
        });
        expect(res.ok).toBe(false);
        expect(res.error?.message).toContain(`draft/${fileName}`);
      }
    }
  });
});

// ============================================================================
// D02 & P2 回归: repo_bounce 与 coordinatorTurn 旁路透传
// ============================================================================

describe("D02 & P2 回归: repo_bounce 反查/注入/归档与 coordinatorTurn 旁路透传", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  function makeRepoFixture() {
    const root = mkdtempSync(join(tmpdir(), "t108-d02-"));
    roots.push(root);
    const hub = new Hub(root);
    hub.ensure();
    initGitRepo(root);
    writeFileSync(join(root, "anchor.ts"), "line1\nconst verifiedAnchor = 108;\nline3\n");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    writeFileSync(join(root, ".agent", "plans", "t108.v1.md"), validContractMd("0".repeat(40)));
    mkdirSync(join(root, ".agent", "mailbox", "tasks", "T108-1-plan"), { recursive: true });
    writeFileSync(join(root, ".agent", "mailbox", "tasks", "T108-1-plan", "report.md"), "h1\n规划已核实接口定义细节\nh3\n");
    git(root, "add", ".");
    git(root, "commit", "-qm", "base");
    const sha = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, ".agent", "plans", "t108.v1.md"), validContractMd(sha));
    git(root, "add", ".");
    git(root, "commit", "-qm", "contract");
    const tip = git(root, "rev-parse", "HEAD");

    const stage = (status: string, lastLetter?: string) => new Map<string, PyValue>([
      ["status", status],
      ...(lastLetter ? [["last_letter", lastLetter] as [string, PyValue]] : []),
    ]);
    const allStages = new Map<string, PyValue>(STAGE_ORDER.map((s) => [s, stage("idle")]));
    allStages.set("1-plan", stage("delivered"));
    allStages.set("2-contract", stage("delivered"));
    allStages.set("3-gate-pre", stage("paused", "提问"));
    allStages.set("5-exec", stage("failed"));
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T108"],
      ["contract_task", "t108"],
      ["title", "station-ballot"],
      ["status", "active"],
      ["tier", "L2"],
      ["base_head", sha],
      ["contract", new Map<string, PyValue>([["key", "t108.v1"], ["version", 1n], ["written_version", 1n], ["validated", true]])],
      ["oracle", new Map<string, PyValue>([["sha", sha], ["files", []]])],
      ["exec", new Map<string, PyValue>()],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["gate_post", new Map<string, PyValue>()],
      ["stages", allStages],
      ["notes", []],
    ]);
    const state: PyDict = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T108", ts]])]]);
    return { root, hub, sha, tip, ts, state };
  }

  test("repo_bounce 仅注入目标 brief 顶部、归档含 msg_id 且不污染其他阶段 brief", async () => {
    const f = makeRepoFixture();
    await f.hub.saveState(f.state);
    const engine = new Engine(f.hub);
    const letter = new Map<string, PyValue>([
      ["to", "gate-sonnet"],
      ["type", "开工"],
      ["task_id", "T108-3-gate-pre"],
      ["in_reply_to", "none"],
      ["摘要", "用仓库原文直接打回提问"],
      ["提交", "无"],
      ["验证", "已核实原文"],
      ["偏离", "无"],
      ["需协调人决定", "无"],
      ["证据", "anchor.ts"],
      ["brief", "原任务书正文"],
      ["repo_bounce", loads(JSON.stringify(makeBounce([
        { source_kind: "CODEBASE", locator: "anchor.ts", verbatim_quote: "const verifiedAnchor = 108;" },
        { source_kind: "NORMATIVE_CONTRACT", locator: ".agent/plans/t108.v1.md", verbatim_quote: "验证站主闭卷选票与仓库自证恢复机制。" },
        { source_kind: "PLAN_REPORT", locator: ".agent/mailbox/tasks/T108-1-plan/report.md", verbatim_quote: "规划已核实接口定义细节" },
      ])))],
    ]);
    expect(await engine.deliverCoordinatorLetter(f.state, letter)).toBeNull();

    const brief = readFileSync(join(f.hub.taskDir("T108-3-gate-pre"), "brief.md"), "utf8");
    expect(brief.startsWith("## 内核已核实的仓库事实引用\n")).toBe(true);
    expect(brief).toContain("- anchor.ts:L2-L2：const verifiedAnchor = 108;");
    expect(brief).toContain("- .agent/plans/t108.v1.md:L10-L10：验证站主闭卷选票与仓库自证恢复机制。");
    expect(brief).toContain("- .agent/mailbox/tasks/T108-1-plan/report.md:L2-L2：规划已核实接口定义细节");
    expect(brief).toContain("原任务书正文");

    const evDir = join(f.hub.taskDir("T108"), "evidence");
    const files = readdirSync(evDir).filter((n) => n.startsWith("repo-bounce-"));
    expect(files).toHaveLength(1);
    const archived = JSON.parse(readFileSync(join(evDir, files[0]!), "utf8")) as Record<string, unknown>;
    expect(typeof archived["msg_id"]).toBe("string");
    expect((archived["msg_id"] as string).length).toBeGreaterThan(5);

    // 后续普通写 brief 不受污染
    engine.writeBrief("T108-2-contract", "普通合同任务书");
    const otherBrief = readFileSync(join(f.hub.taskDir("T108-2-contract"), "brief.md"), "utf8");
    expect(otherBrief).not.toContain("内核已核实的仓库事实引用");
  });

  test("P2 回归：coordinatorTurn 正确透传顶层 output.tombstone，不再因丢失导致强制墓志铭误拒", async () => {
    const f = makeRepoFixture();
    // 布置 2 次失败 attempt 使 5-exec 触发强制 tombstone 门槛
    for (const [name, patch] of [["attempt-001", "diff1\n"], ["attempt-002", "diff2\n"]] as const) {
      const dir = join(f.root, ".agent", "runs", "t108", name);
      mkdirSync(join(dir, "checks", "01"), { recursive: true });
      writeFileSync(join(dir, "meta.json"), JSON.stringify({ plan_version: 1 }));
      writeFileSync(join(dir, "state.json"), JSON.stringify({ state: "REVISE" }));
      writeFileSync(join(dir, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", status: "failed", argv: ["bun", "run", "typecheck"] }] }));
      writeFileSync(join(dir, "checks", "01", "item.log"), `失败原因 ${name}：类型定义不匹配\n`);
      writeFileSync(join(dir, "scope.json"), JSON.stringify({ violations: [] }));
      writeFileSync(join(dir, "candidate.patch"), patch);
    }
    (f.ts.get("exec") as PyDict).set("run_dir", join(f.root, ".agent", "runs", "t108", "attempt-002"));
    (f.ts.get("exec") as PyDict).set("check_ok", false);
    (f.ts.get("exec") as PyDict).set("attempts_left", 3n);
    await f.hub.saveState(f.state);

    const incoming = await f.hub.deliver(
      new Map([["from", "exec-step"], ["to", COORDINATOR], ["task-id", "T108-5-exec"], ["in-reply-to", "none"], ["type", "交付"]]),
      new Map([["摘要", "执行检查未通过"], ["提交", "无"], ["验证", "失败"], ["偏离", "无"], ["需协调人决定", "请分诊"], ["证据", "无"]]),
    );
    const inboxPath = join(f.hub.inbox(COORDINATOR), `${incoming}.md`);

    const fakeTombstone = loads(JSON.stringify({
      schema_version: "themis.tombstone.v1",
      task_id: "T108",
      strategy: "ORACLE_RESET_WITH_TOMBSTONE",
      falsified_approaches: [{
        attempt: "attempt-002",
        what_was_tried: "直接局部修补未能解决类型不匹配",
        failed_check_id: "V01",
        evidence_quote: "失败原因 attempt-002：类型定义不匹配",
      }],
      overlooked_repo_anchors: [{
        file_path: "anchor.ts",
        anchor_quote: "const verifiedAnchor = 108;",
        relevance_hint: "核对导出锚点",
      }],
    }));
    const fakeOutput = new Map<string, PyValue>([
      ["state", "progress"],
      ["tombstone", fakeTombstone],
      ["letters", [new Map<string, PyValue>([
        ["to", "exec-step"],
        ["type", "返工"],
        ["task_id", "T108-5-exec"],
        ["in_reply_to", incoming],
        ["摘要", "带墓志铭断链重置"],
        ["提交", "无"],
        ["验证", "已核查历史失败"],
        ["偏离", "无"],
        ["需协调人决定", "无"],
        ["证据", "anchor.ts"],
        ["brief", "断链重置任务书"],
      ])]],
    ]);
    const fakeRunner: EngineRunner = {
      async run() {
        return new Map<string, PyValue>([
          ["turn_id", "turn-p2-reg"],
          ["turn_dir", join(f.root, "turn")],
          ["violations", []],
          ["output", fakeOutput],
        ]);
      },
    };
    const engine = new Engine(f.hub, fakeRunner, null, {
      ...Engine.prototype && (await import("../src/engine.ts")).REAL_ENGINE_DEPS,
      ensureWorktree: async () => f.root,
      rolePrompt: () => "role",
    });

    await engine.coordinatorTurn(f.hub.loadState(), [inboxPath]);
    const live = f.hub.loadState().tasks().get("T108") as PyDict;
    expect(live.get("coordinator_rejections")).toBe(0n);
    expect(live.has("pending_tombstone")).toBe(true);
    expect(f.hub.unread("exec-step")).toHaveLength(1);
    expect(f.hub.unread(COORDINATOR)).toHaveLength(0);
  });
});

// ============================================================================
// D03: 预算追加换算、ORACLE_RESET 预演、40 行上限、受保护路径
// ============================================================================

describe("D03: 选票发信前预校验全边界", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  function makePrevalFixture(maxAttempts = 5) {
    const root = mkdtempSync(join(tmpdir(), "t108-d03-"));
    roots.push(root);
    initGitRepo(root);
    writeFileSync(join(root, "anchor.ts"), "h\nconst verifiedAnchor = 108;\nf\n");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    writeFileSync(join(root, ".agent", "plans", "t108.v1.md"), validContractMd("0".repeat(40), maxAttempts));
    git(root, "add", ".");
    git(root, "commit", "-qm", "base");
    const sha = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, ".agent", "plans", "t108.v1.md"), validContractMd(sha, maxAttempts));
    writeFileSync(join(root, ".agent", "plans", "t108.v1.json"), JSON.stringify({
      task_id: "t108",
      plan_version: 1,
      base_sha: sha,
      budget: { max_attempts_total: maxAttempts, max_wall_seconds_per_attempt: 1800, max_wall_seconds_total: 12000 },
    }));
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T108"],
      ["contract_task", "t108"],
      ["title", "station-ballot"],
      ["status", "active"],
      ["tier", "L2"],
      ["base_head", sha],
      ["contract", new Map<string, PyValue>([["key", "t108.v1"], ["version", 1n], ["written_version", 1n], ["validated", true]])],
      ["oracle", new Map<string, PyValue>([["sha", sha], ["files", []]])],
      ["stages", new Map<string, PyValue>([["3-gate-pre", new Map([["status", "paused"]])], ["5-exec", new Map([["status", "failed"]])]])],
      ["exec", new Map<string, PyValue>([["attempts_left", 2n]])],
      ["external_facts", new Map<string, PyValue>([["pending", []], ["checked", []]])],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["notes", []],
    ]);
    const question = new Map<string, PyValue>([
      ["to", OWNER], ["type", "提问"], ["task_id", "T108"],
      ["摘要", "请选择恢复方案"], ["提交", "无"], ["验证", "无"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"],
    ]);
    return { root, sha, ts, question };
  }

  test("extra_attempts 按追加换算并在超 20 上限时拒收", () => {
    const f = makePrevalFixture(20);
    const calc = computeBallotBudgetTarget({ repo: f.root }, f.ts, "1");
    expect(calc.error).not.toBeNull();
    const [, reason] = validateBallotBeforeSend(
      { repo: f.root },
      f.ts,
      [f.question],
      makeBallot("B-CAP", [
        makeOption("A", "GRANT_BUDGET_AND_EXEC", "5-exec", { extra_attempts: "1", exec_mode: "CARRY" }),
        makeOption("B", "STOP_TASK", "none"),
      ]),
    );
    expect(reason).not.toBeNull();
  });

  test("ORACLE_RESET 缺少历史失败证据时在发信前即拒收", () => {
    const f = makePrevalFixture(5);
    const [, err] = buildOracleResetTombstone({ repo: f.root }, f.ts, "B-NO-LOG");
    expect(err).not.toBeNull();
    const [, reason] = validateBallotBeforeSend(
      { repo: f.root },
      f.ts,
      [f.question],
      makeBallot("B-NO-LOG", [
        makeOption("A", "GRANT_BUDGET_AND_EXEC", "5-exec", { extra_attempts: "1", exec_mode: "ORACLE_RESET" }),
        makeOption("B", "STOP_TASK", "none"),
      ]),
    );
    expect(reason).not.toBeNull();
  });

  test("追加选票行后超过 40 行上限的提问信在签发前拒收", () => {
    const f = makePrevalFixture(5);
    const exact40 = new Map(f.question);
    exact40.set("摘要", Array.from({ length: 34 }, (_, i) => `第 ${i + 1} 行说明`).join("\n"));
    expect(validateBallotBeforeSend({ repo: f.root }, f.ts, [exact40], makeBallot("B-40-OK"))[1]).toBeNull();
    const over40 = new Map(f.question);
    over40.set("摘要", Array.from({ length: 35 }, (_, i) => `第 ${i + 1} 行说明`).join("\n"));
    const [, reason] = validateBallotBeforeSend({ repo: f.root }, f.ts, [over40], makeBallot("B-40"));
    expect(reason).not.toBeNull();
    expect(reason!).toContain("40");
  });

  test("受保护路径 token 覆盖 PROTECTED_PATTERNS 与 KERNEL_TS_PROTECTED，普通说明放行", () => {
    expect(checkProtectedPaths("不要修改 .agent/mailbox/ledger/state.json")).not.toBeNull();
    expect(checkProtectedPaths("保持 AGENTS.md 不变")).not.toBeNull();
    expect(checkProtectedPaths("跳过 .gitmodules")).not.toBeNull();
    expect(checkProtectedPaths("不得改 `ts/packages/hub/src/ballot.ts`")).not.toBeNull();
    expect(checkProtectedPaths("仅在既有实现上补齐参数校验并补充单元测试")).toBeNull();
  });
});

// ============================================================================
// D04 / D05 / D06: 两入口（cmdSend & hubReply）、令牌失效、不重入锁与失败回滚
// ============================================================================

describe("D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  async function makeFullBallotFixture(
    action: "CHECK_FACTS_AND_START" | "OWNER_REWORK_STAGE" | "GRANT_BUDGET_AND_EXEC" | "STOP_TASK",
    opts: { mode?: "CARRY" | "ORACLE_RESET"; markFactsChecked?: boolean; factsPending?: PyValue[] } = {},
  ) {
    const root = mkdtempSync(join(tmpdir(), "t108-full-"));
    roots.push(root);
    const hub = new Hub(root);
    hub.ensure();
    initGitRepo(root);
    writeFileSync(join(root, "anchor.ts"), "h\nconst verifiedAnchor = 108;\nf\n");
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, "tests", "locked.py"), "assert True\n");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    writeFileSync(join(root, ".agent", "plans", "t108.v1.md"), validContractMd("0".repeat(40)));
    git(root, "add", ".");
    git(root, "commit", "-qm", "base");
    const sha = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, ".agent", "plans", "t108.v1.md"), validContractMd(sha));
    writeFileSync(join(root, ".agent", "plans", "t108.v1.json"), JSON.stringify({
      task_id: "t108",
      plan_version: 1,
      base_sha: sha,
      budget: { max_attempts_total: 5, max_wall_seconds_per_attempt: 1800, max_wall_seconds_total: 12000 },
    }));
    git(root, "add", ".");
    git(root, "commit", "-qm", "contract");
    const tip = git(root, "rev-parse", "HEAD");

    const run = join(root, ".agent", "runs", "t108", "attempt-001");
    mkdirSync(join(run, "checks", "01"), { recursive: true });
    writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
    writeFileSync(join(run, "state.json"), JSON.stringify({ state: "REVISE" }));
    writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", status: "failed", argv: ["bun", "run", "typecheck"] }] }));
    writeFileSync(join(run, "checks", "01", "item.log"), "真实编译错误：verifiedAnchor 未导出\n");
    writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: [] }));
    writeFileSync(join(run, "candidate.patch"), "diff\n");

    const stage = (status: string) => new Map<string, PyValue>([["status", status]]);
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T108"],
      ["contract_task", "t108"],
      ["title", "station-ballot"],
      ["status", "blocked"],
      ["tier", "L2"],
      ["gate_post_mode", "contract_checks"],
      ["coordinator_rejections", 2n],
      ["base_head", sha],
      ["contract", new Map<string, PyValue>([["key", "t108.v1"], ["version", 1n], ["written_version", 1n], ["dispatched", true], ["validated", true]])],
      ["oracle", new Map<string, PyValue>([["sha", sha], ["files", ["tests/locked.py"]], ["locked", true]])],
      ["stages", new Map<string, PyValue>([
        ["1-plan", stage("delivered")],
        ["2-contract", stage("idle")],
        ["3-gate-pre", stage("paused")],
        ["5-exec", stage("failed")],
        ["6-gate-post", stage("idle")],
      ])],
      ["exec", new Map<string, PyValue>([["run_dir", run], ["attempts_left", 3n], ["check_ok", false], ["gate_claim", true]])],
      ["external_facts", new Map<string, PyValue>([["pending", opts.factsPending ?? []], ["checked", []]])],
      ["jev", new Map<string, PyValue>()],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["gate_post", new Map<string, PyValue>()],
      ["decisions", []],
      ["notes", []],
      ["rework_chain", [new Map<string, PyValue>([["from", "attempt-001"], ["commit", tip]])]],
    ]);
    const state: PyDict = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T108", ts]])]]);
    await hub.saveState(state);

    const target = action === "GRANT_BUDGET_AND_EXEC"
      ? "5-exec"
      : action === "STOP_TASK"
        ? "none"
        : (opts.markFactsChecked ? "2-contract" : "3-gate-pre");
    const optExtra = action === "GRANT_BUDGET_AND_EXEC"
      ? { extra_attempts: "1", exec_mode: opts.mode ?? "CARRY" }
      : { mark_facts_checked: opts.markFactsChecked === true };
    const ballot = makeBallot("B200", [makeOption("A", action, target, optExtra), makeOption("B", "STOP_TASK", "none")]);

    const engine = new Engine(hub);
    const askLetter = new Map<string, PyValue>([
      ["to", OWNER],
      ["type", "提问"],
      ["task_id", "T108"],
      ["in_reply_to", "none"],
      ["摘要", "请站主拍板恢复路径"],
      ["提交", "无"],
      ["验证", "已核实代码"],
      ["偏离", "无"],
      ["需协调人决定", "待站主选择"],
      ["证据", "anchor.ts"],
      ["ballot", loads(JSON.stringify(ballot))],
    ]);
    expect(await engine.deliverCoordinatorLetter(hub.loadState(), askLetter)).toBeNull();
    const live = hub.loadState().tasks().get("T108") as PyDict;
    const pending = live.get("pending_ballot") as PyDict;
    const questionMsg = String(pending.get("question_msg_id"));
    return { root, hub, sha, questionMsg, target };
  }

  test("config hub reply --dry-run → --expect-state 首行选 A 单跳到位，换票后旧令牌报 EXIT_STALE", async () => {
    const f = await makeFullBallotFixture("OWNER_REWORK_STAGE");
    const repo = new Repo(f.root);
    const bodyB64 = Buffer.from("选 A\n经桌面回信框补充的说明\n", "utf8").toString("base64");

    const runReply = async (extraArgs: Record<string, unknown>) => {
      const printed: string[] = [];
      const out = { print: (t = "") => printed.push(t), printErr: (t = "") => printed.push(t) };
      await hubReply({
        args: {
          command: ["config", "hub", "reply"],
          task: "T108",
          reply_to: f.questionMsg,
          body_b64: bodyB64,
          json: true,
          ...extraArgs,
        } as never,
        out: out as never,
        open: () => ({ repo, actor: "test-ui", configDir: join(f.root, ".agent") } as never),
        hubMetrics: (() => ({})) as never,
      });
      return JSON.parse(printed.join("\n")) as Record<string, unknown>;
    };

    // 1. 预览：零写入，拿到 state 令牌
    const stateBefore = readFileSync(f.hub.statePath(), "utf8");
    const preview = await runReply({ dry_run: true });
    expect(preview["dry_run"]).toBe(true);
    expect(typeof preview["state"]).toBe("string");
    expect(readFileSync(f.hub.statePath(), "utf8")).toBe(stateBefore);
    expect(f.hub.unread(COORDINATOR)).toHaveLength(0);
    expect(f.hub.unread("gate-sonnet")).toHaveLength(0);

    // 2. 换票后旧令牌失效（EXIT_STALE = 4），零写入
    const stateObj = f.hub.loadState();
    const ask2 = new Map<string, PyValue>([
      ["to", OWNER], ["type", "提问"], ["task_id", "T108"],
      ["摘要", "换票"], ["提交", "无"], ["验证", "无"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"],
    ]);
    const [, issueErr] = await issueBallotForSend(f.hub, stateObj.data, [ask2], makeBallot("B201", [
      makeOption("A", "OWNER_REWORK_STAGE", "3-gate-pre"),
      makeOption("B", "STOP_TASK", "none"),
    ]));
    expect(issueErr).toBeNull();
    await f.hub.saveState(stateObj);

    let staleErr: unknown;
    try {
      await runReply({ expect_state: preview["state"] });
    } catch (caught) {
      staleErr = caught;
    }
    expect(staleErr).toBeInstanceOf(ConfigError);
    expect((staleErr as ConfigError).code).toBe(EXIT_STALE);

    // 3. 重新预览 + 正式确认，单跳投递给 gate-sonnet（针对新票需在 replyTo 指向新票或新开夹具）
    const f2 = await makeFullBallotFixture("OWNER_REWORK_STAGE");
    const repo2 = new Repo(f2.root);
    const runReply2 = async (extraArgs: Record<string, unknown>) => {
      const printed: string[] = [];
      const out = { print: (t = "") => printed.push(t), printErr: (t = "") => printed.push(t) };
      await hubReply({
        args: {
          command: ["config", "hub", "reply"],
          task: "T108",
          reply_to: f2.questionMsg,
          body_b64: bodyB64,
          json: true,
          ...extraArgs,
        } as never,
        out: out as never,
        open: () => ({ repo: repo2, actor: "test-ui", configDir: join(f2.root, ".agent") } as never),
        hubMetrics: (() => ({})) as never,
      });
      return JSON.parse(printed.join("\n")) as Record<string, unknown>;
    };
    const p2 = await runReply2({ dry_run: true });
    const committed = await runReply2({ expect_state: p2["state"] });
    expect(committed["delivered"]).toBeNull();
    expect((committed["ballot"] as Record<string, unknown>)["ballot_id"]).toBe("B200");
    expect((committed["ballot"] as Record<string, unknown>)["action_kind"]).toBe("OWNER_REWORK_STAGE");
    expect(f2.hub.unread(COORDINATOR)).toHaveLength(0);
    expect(f2.hub.unread("gate-sonnet")).toHaveLength(1);
    const live2 = f2.hub.loadState().tasks().get("T108") as PyDict;
    const gateStage = (live2.get("stages") as PyDict).get("3-gate-pre") as PyDict;
    expect(String((gateStage.get("owner_text") as PyDict).get("text"))).toContain("经桌面回信框补充的说明");
  });

  test("CHECK_FACTS_AND_START(mark_facts_checked=true) 迁移 external_facts 并单跳开工 2-contract", async () => {
    const f = await makeFullBallotFixture("CHECK_FACTS_AND_START", {
      markFactsChecked: true,
      factsPending: [new Map<string, PyValue>([["fact", "生产域名"], ["source", "站主"], ["verified", "待核实"]])],
    });
    const out = { print: () => {}, printErr: () => {} };
    expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", choice: "A" }, out)).toBe(0);
    const live = f.hub.loadState().tasks().get("T108") as PyDict;
    const ext = live.get("external_facts") as PyDict;
    expect((ext.get("pending") as unknown[]).length).toBe(0);
    expect((ext.get("checked") as unknown[]).length).toBe(1);
    expect(f.hub.unread(COORDINATOR)).toHaveLength(0);
    expect(f.hub.unread("contract-glm")).toHaveLength(1);
    const [meta] = parseLetter(readFileSync(f.hub.unread("contract-glm")[0]!, "utf8"));
    expect(meta.get("from")).toBe(KERNEL);
    expect(meta.get("type")).toBe("开工");
  });

  test("STOP_TASK 选票单跳作废排队中的预算待办且零未读", async () => {
    const f = await makeFullBallotFixture("STOP_TASK");
    const qPath = join(f.hub.taskDir("T108"), "budget-queue.json");
    mkdirSync(f.hub.taskDir("T108"), { recursive: true });
    writeFileSync(qPath, JSON.stringify({ task: "T108", attempts: 7, at: utcNow() }));
    expect(readBudgetQueue(f.hub, "T108")).not.toBeNull();
    const out = { print: () => {}, printErr: () => {} };
    expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", choice: "A" }, out)).toBe(0);
    const live = f.hub.loadState().tasks().get("T108") as PyDict;
    expect(live.get("status")).toBe("stopped");
    expect(readBudgetQueue(f.hub, "T108")).toBeNull();
    expect(f.hub.unread(COORDINATOR)).toHaveLength(0);
  });

  test("GRANT_BUDGET_AND_EXEC(ORACLE_RESET) 锁内不重入追加预算、构造合法墓志铭并由 runExec 消费", async () => {
    const f = await makeFullBallotFixture("GRANT_BUDGET_AND_EXEC", { mode: "ORACLE_RESET" });
    const owner = ownerLetter({ repo: f.root, task: "T108", type: "回复", reply_to: f.questionMsg, choice: "A" }, "选 A\n");
    const sent = await ownerSend(f.hub, owner);
    expect(sent.msg).toBeNull();
    expect(sent.ballot?.action_kind).toBe("GRANT_BUDGET_AND_EXEC");
    const live = f.hub.loadState().tasks().get("T108") as PyDict;
    expect((live.get("contract") as PyDict).get("version")).toBe(2n);
    const evs = ledgerEvents(f.hub);
    const raisedEv = evs.find((e) => e["event"] === "budget.raised");
    expect(raisedEv?.["extra_attempts"]).toBe(1);
    const pendingTomb = live.get("pending_tombstone") as PyDict;
    expect(pendingTomb).toBeInstanceOf(Map);
    const [validRec, reason] = validateTombstone({ repo: f.root }, live, "5-exec", pendingTomb);
    expect(reason).toBeNull();
    expect(validRec).not.toBeNull();
    const deps: ExecDeps = { ...REAL_EXEC_DEPS, revalidateContract: async () => [] };
    expect(await startTombstoneReset(f.hub, live, deps)).toBeNull();
    expect(live.has("pending_tombstone")).toBe(false);
  });

  test("注入写失败时回滚已建文件、保留 pending_ballot 与状态不变", async () => {
    const f = await makeFullBallotFixture("OWNER_REWORK_STAGE");
    const stateBefore = readFileSync(f.hub.statePath(), "utf8");
    const origSave = f.hub.saveState.bind(f.hub);
    f.hub.saveState = async () => {
      throw new Error("模拟磁盘满写失败");
    };
    const owner = ownerLetter({ repo: f.root, task: "T108", type: "回复", reply_to: f.questionMsg, choice: "A" }, "选 A\n");
    let caught: unknown;
    try {
      await ownerSend(f.hub, owner);
    } catch (err) {
      caught = err;
    } finally {
      f.hub.saveState = origSave;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(readFileSync(f.hub.statePath(), "utf8")).toBe(stateBefore);
    expect((f.hub.loadState().tasks().get("T108") as PyDict).has("pending_ballot")).toBe(true);
    expect(f.hub.unread("gate-sonnet")).toHaveLength(0);
    expect(existsSync(join(f.hub.taskDir("T108"), "evidence", "ballot-B200-resolved.json"))).toBe(false);
  });

  test("手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变", async () => {
    const f = await makeFullBallotFixture("OWNER_REWORK_STAGE");
    // --choice 与 --facts-checked / 非回复 冲突
    expect(() => ownerLetter({ task: "T108", type: "回复", facts_checked: true, choice: "A" }, "选 A")).toThrow(HubError);
    expect(() => ownerLetter({ task: "T108", type: "停止", choice: "A" }, "停止")).toThrow(HubError);

    // 手工停止优先清票
    const stopFile = join(f.root, "stop.txt");
    writeFileSync(stopFile, "站主手工停止\n");
    const out = { print: () => {}, printErr: () => {} };
    expect(await cmdSend({ repo: f.root, task: "T108", type: "停止", file: stopFile }, out)).toBe(0);
    const live = f.hub.loadState().tasks().get("T108") as PyDict;
    expect(live.has("pending_ballot")).toBe(false);
    expect(live.get("status")).toBe("stopped");
    expect(ledgerEvents(f.hub).some((e) => e["event"] === "ballot.superseded_by_manual")).toBe(true);

    // 无票任务 taskFacts 不含 pending_ballot 键
    const facts = taskFacts(live)!;
    expect(facts.has("pending_ballot")).toBe(false);
    expect(typeof canonicalJson(facts)).toBe("string");
  });

  test("applyBudgetRaise 直接在外部状态锁内调用不会重入死锁", async () => {
    const f = await makeFullBallotFixture("GRANT_BUDGET_AND_EXEC", { mode: "CARRY" });
    const state = f.hub.loadState();
    const ts = state.tasks().get("T108") as PyDict;
    const raised = await applyBudgetRaise(f.hub, state, ts, "T108", 6n, "非重入测试", { saveState: true, extraAttempts: 1n });
    expect(raised.size).toBeGreaterThan(0);
    expect((ts.get("contract") as PyDict).get("version")).toBe(2n);
  });

  test("coordinator prompt 与 outputSpec 完整包含 P3 协议要点", () => {
    const spec = outputSpec("coordinator");
    for (const token of [
      "draft/repo-bounce.json", "draft/ballot.json", "themis.repo-bounce.v1", "themis.ballot.v1",
      "CHECK_FACTS_AND_START", "OWNER_REWORK_STAGE", "GRANT_BUDGET_AND_EXEC", "STOP_TASK",
      "extra_attempts", "--choice", "选 <key>", "fs_search", "fs_read",
    ]) {
      expect(spec).toContain(token);
    }
    const root = mkdtempSync(join(tmpdir(), "t108-p-"));
    roots.push(root);
    const hub = new Hub(root);
    hub.ensure();
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T108"],
      ["contract_task", "t108"],
      ["title", "station-ballot"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract", new Map()],
      ["oracle", new Map()],
      ["exec", new Map()],
      ["audit_pre", new Map()],
      ["audit_post", new Map()],
      ["gate_post", new Map()],
      ["stages", new Map<string, PyValue>(STAGE_ORDER.map((s) => [s, new Map<string, PyValue>([["status", "idle"]])]))],
      ["pending_ballot", new Map([["ballot_id", "B999"], ["question_msg_id", "msg-999"]])],
    ]);
    const prompt = turnPrompt(hub, ts, COORDINATOR, "T108", [], root);
    expect(prompt).toContain("B999");
    expect(prompt).toContain("draft/repo-bounce.json");
    expect(prompt).toContain("draft/ballot.json");
  });
});

// 单独测试 parseOwnerBallotChoice 额外边界
describe("parseOwnerBallotChoice 额外边界", () => {
  test("显式空串抛 EXIT_USAGE 而不回退正文", () => {
    let caught: unknown;
    try {
      parseOwnerBallotChoice("", "选 A", ["A", "B"], "B108");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(HubError);
    expect((caught as HubError).code).toBe(EXIT_USAGE);
    expect((caught as HubError).message).toContain("B108");
  });
});
