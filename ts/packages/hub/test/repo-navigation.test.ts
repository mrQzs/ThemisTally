// T112 C1: 1-plan <-> 2-contract 代码地图（## Repo navigation）内核反查直通与 runJev 规范切片净化测试
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import { initFileAttributes } from "@themis/base/native";
import { loads, type PyDict, type PyValue } from "@themis/base/pyjson";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import type { PeerIdentity } from "@themis/broker/ipc";
import { issueLaunchTicket } from "@themis/broker/ticket";
import type { V2LaunchManifest, V2Role } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import { acceptContract, bumpContractVersion, REAL_DEPS } from "@themis/hub/accept";
import { Engine } from "@themis/hub/engine";
import { gateProbeShortCircuitClaims } from "@themis/hub/exec";
import { Hub } from "@themis/hub/mailbox";
import {
  prepareContractForJev,
  readBaseSnapshotText,
  renderRepoNavigationSection,
  resolveContractRepoNavigation,
  upsertRepoNavigationSection,
  validatePlanRepoNavigation,
} from "@themis/hub/navigation";
import {
  extractNormativeContract,
  locateNormalizedSubstring,
  locateUniqueNormalizedSpan,
  normativeContractSha256,
} from "@themis/hub/normative";
import { dropDynamicExecSections, finishExec, REAL_EXEC_DEPS } from "@themis/hub/runexec";
import { hotfixReason } from "@themis/hub/taskstate";
import { gateClaimFingerprint } from "@themis/hub/triage";
import { runPd } from "@themis/hub/runpd";
import { schemaProblems } from "@themis/hub/schema";
import { readDraftDeliverable } from "@themis/hub/turn";

await initFileAttributes();

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");

const tempRoots: string[] = [];
const openDbs: ControlDb[] = [];

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore already closed
    }
  }
  while (tempRoots.length > 0) {
    rmSync(tempRoots.pop()!, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

function initBaseRepo(prefix = "themis-c1-"): { root: string; base: string; hub: Hub } {
  const root = makeTempDir(prefix);
  mkdirSync(join(root, "pkg"), { recursive: true });
  writeFileSync(
    join(root, "pkg", "base.ts"),
    [
      "export function alpha(): string { return 'ALPHA_SENTINEL'; }",
      "export function repeatedA(): string { return 'REPEATED_SENTINEL'; }",
      "export function repeatedB(): string { return 'REPEATED_SENTINEL'; }",
      "// non-bmp emoji 😀 stays intact",
      "export function omega(): string { return 'OMEGA_SENTINEL'; }",
    ].join("\r\n") + "\r\n",
    "utf8",
  );
  writeFileSync(join(root, "README.md"), "# c1 fixture\n", "utf8");
  writeFileSync(join(root, ".gitignore"), ".agent/\n", "utf8");
  git(root, "init", "-q");
  git(root, "config", "user.email", "t112@example.invalid");
  git(root, "config", "user.name", "t112");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  const base = git(root, "rev-parse", "HEAD");
  const hub = new Hub(root);
  hub.ensure();
  return { root, base, hub };
}

function makeNavItem(overrides: Record<string, PyValue> = {}): PyDict {
  const item: PyDict = new Map<string, PyValue>([
    ["nav_id", "NAV-1"],
    ["kind", "CALL_CHAIN_ENTRY"],
    ["file", "pkg/base.ts"],
    ["verbatim_anchor", "export function alpha(): string { return 'ALPHA_SENTINEL'; }"],
    ["note", "调用链入口定位说明"],
  ]);
  for (const [k, v] of Object.entries(overrides)) item.set(k, v);
  return item;
}

function validContractMarkdown(baseSha: string, taskKey = "t112"): string {
  return [
    `# TASK: ${taskKey}`,
    "",
    "## Identity",
    "- plan_version: 1",
    "- repository: fixture",
    `- base_sha: ${baseSha}`,
    "- risk_level: medium",
    "- authorized_actions: local_edit, local_test",
    "- integration_actions: local_branch, merge",
    "- executor: stepfun/step-5 · thinking high",
    "",
    "## Goal",
    "Deliver C1 repo navigation and JEV normative slice purification.",
    "",
    "## Non-goals",
    "- 不改动业务无关文件。",
    "",
    "## Repository facts",
    "- `pkg/base.ts` 已导出 `alpha` 与 `omega`。",
    "",
    "## Scope",
    "- allowed_modified_files: `pkg/base.ts`",
    "- allowed_new_files: `pkg/new.ts`",
    "- allowed_deleted_files: 无",
    "- forbidden_paths: `tests/test_gate_t112_*.py`",
    "- dependency_changes: forbidden",
    "",
    "## Behavior contract",
    "- 核实后的代码地图仅写入只读 `## Repo navigation` 节，不参与规范契约哈希。",
    "",
    "## Steps",
    "1. 在内核落盘代码地图并通过验收。",
    "",
    "## Validation commands",
    "- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t112_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0",
    "",
    "## Definition of done",
    "- D01：代码地图反查与双视图隔离通过；证据：G01；目的：避免 5-exec 信息饥饿",
    "",
    "## Stop conditions",
    "- 任一必跑命令连续失败且定位不明时停止。",
    "",
    "## Budget",
    "- max_attempts_total: 4",
    "- max_wall_seconds_per_attempt: 600",
    "- max_wall_seconds_total: 2400",
    "",
    "## Forbidden",
    "- 禁止修改门禁测试文件与锁定配置。",
    "",
    "## Report back",
    "- 按合同汇报每条 DoD 证据。",
    "",
  ].join("\n");
}

function setupBrokerAttempt(
  role: "planner" | "contractor",
  draftFiles: Record<string, string>,
): {
  dir: string;
  adj: BrokerAdjudicator;
  peer: PeerIdentity;
  attemptId: string;
  draftDir: string;
  bootstrap: () => Promise<void>;
} {
  const dir = makeTempDir(`broker-c1-${role}-`);
  const srcDir = join(dir, "src");
  const buildDir = join(dir, "build");
  const tmpDir = join(dir, "tmp");
  const draftDir = join(dir, "draft");
  for (const d of [srcDir, buildDir, tmpDir, draftDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(draftDir, "report.md"), "# report\n", "utf8");
  writeFileSync(join(draftDir, "state.md"), "# state\n", "utf8");
  for (const [rel, content] of Object.entries(draftFiles)) {
    writeFileSync(join(draftDir, rel), content, "utf8");
  }

  const db = ControlDb.open(join(dir, "control.db"));
  openDbs.push(db);
  const now = utcNow();
  const attemptId = `att_${randomUUID()}`;
  const taskId = role === "planner" ? "T112-1-plan" : "T112-2-contract";
  const sessionId = `sess_${randomUUID()}`;
  const kernelEpoch = "epoch_c1";
  const phase = role === "planner" ? "PLAN" : "CONTRACT";
  const workerName = role === "planner" ? "planner-opus" : "contract-glm";

  const manifest: V2LaunchManifest = {
    schema_version: "2.0",
    launch_id: `lch_${randomUUID()}`,
    project_id: "proj_c1",
    task_id: taskId,
    attempt_id: attemptId,
    worker_name: workerName,
    role: role as V2Role,
    attempt_purpose: "STAGE",
    session_id: sessionId,
    phase,
    stage_revision: 1,
    state_version: 2,
    kernel_epoch: kernelEpoch,
    fence: 1,
    config_revision: 1,
    policy_sha256: sha256Prefixed("policy_c1"),
    prompt_artifact_id: "art_prompt",
    context_artifact_ids: [],
    source_manifest_sha256: sha256Prefixed("src_c1"),
    role_tools: [...V2_TOOLS],
    read_roots: ["src", "build", "tmp", "draft"],
    write_rules: [{ root: "draft", pattern: "**", actions: ["create", "modify"] }],
    deny_rules: [],
    backend_profile: "TOOLS_ONLY",
    provider_ref: "loopback-sse",
    model_id: "mock-model",
    requested_thinking_level: "off",
    degradation_policy: "reject",
    limits: {
      timeout_ms: 60_000,
      command_timeout_ms: 10_000,
      memory_limit_bytes: 536_870_912,
      pids_limit: 32,
      max_tool_calls: 64,
      max_inference_calls: 16,
      log_limit_bytes: 1_048_576,
      total_log_limit_bytes: 4_194_304,
      context_budget_tokens: 32_000,
      output_budget_tokens: 4_096,
    },
    inbox_msg_ids: [],
    carry_source: null,
    runner_profiles: {},
  };
  const manifestSha = sha256Prefixed(canonicalJson(manifest));

  db.db
    .prepare(
      `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
       VALUES(?, 'proj_c1', ?, 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
    )
    .run(taskId, phase, manifest.policy_sha256, now, now);
  db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)").run(sessionId, taskId, role, now);
  db.db
    .prepare(
      `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
       VALUES(?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
    )
    .run(attemptId, taskId, sessionId, workerName, role, phase, kernelEpoch, Math.floor(performance.now()) + 60_000, manifestSha, sha256Prefixed("ws"), now);

  const adj = new BrokerAdjudicator({
    controlDb: db,
    repoRoot: dir,
    kernelEpoch,
    hubSchemasDir: HUB_SCHEMAS_DIR,
  });
  adj.registerAttempt({
    manifest,
    launchManifestSha256: manifestSha,
    roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
    turnDeadlineMonoMs: Math.floor(performance.now()) + 60_000,
    requireRoleSchemaValidation: true,
  });

  const peer: PeerIdentity = { clientPid: process.pid, processStartId: `proc_${randomUUID()}` };
  const bootstrap = async (): Promise<void> => {
    const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch, grantManifestSha256: manifestSha });
    const res = await adj.handleRpc(
      "worker.bootstrap",
      {
        ticket: ticket.plaintextToken,
        pid: peer.clientPid,
        process_start_id: peer.processStartId,
        launch_manifest_sha256: manifestSha,
      },
      peer,
    );
    expect("error" in res).toBe(false);
  };

  return { dir, adj, peer, attemptId, draftDir, bootstrap };
}

describe("C1-1: locateUniqueNormalizedSpan 唯一反查与防代码泄漏", () => {
  test("跨行空白与 CRLF 差异下精准反算 1-based 行号并支持非 BMP 字符", () => {
    const src = "header 😀\r\n  export   function  alpha() {\r\n    return 'ALPHA';\r\n  }\r\nfooter\r\n";
    const match = locateUniqueNormalizedSpan(src, "export function alpha() {\n  return 'ALPHA';\n}");
    expect(match).toEqual({ ok: true, startLine: 2, endLine: 4 });
  });

  test("准确拦截 NOT_FOUND / AMBIGUOUS / TOO_SHORT / SPAN_TOO_LONG", () => {
    const src = "line one unique\nrepeat token here\nmiddle\nrepeat token here\n";
    expect(locateUniqueNormalizedSpan(src, "nonexistent anchor text").ok).toBe(false);
    expect(locateUniqueNormalizedSpan(src, "nonexistent anchor text")).toMatchObject({ ok: false, reason: "NOT_FOUND" });
    expect(locateUniqueNormalizedSpan(src, "repeat token here")).toEqual({
      ok: false,
      reason: "AMBIGUOUS",
      detail: "在目标文件中命中多处，请补充上下 1..2 行上下文使其唯一",
    });
    expect(locateUniqueNormalizedSpan("😀😀", "😀😀", 10)).toMatchObject({ ok: false, reason: "TOO_SHORT" });

    const fortyLines = Array.from({ length: 40 }, (_, i) => `unique_line_${i + 1}`).join("\n");
    expect(locateUniqueNormalizedSpan(fortyLines, fortyLines, 10, 35)).toMatchObject({ ok: false, reason: "SPAN_TOO_LONG" });
  });

  test("readBaseSnapshotText 拒绝目录与非法路径，validatePlanRepoNavigation 拦截代码围栏与多行伪代码", () => {
    const { root, base, hub } = initBaseRepo("themis-c1-plan-");
    const ts: PyDict = new Map<string, PyValue>([["base_head", base]]);
    expect(readBaseSnapshotText(hub, ts, "pkg")).toBeNull();
    expect(readBaseSnapshotText(hub, ts, "./pkg/base.ts")).toBeNull();
    expect(readBaseSnapshotText(hub, ts, "pkg/../pkg/base.ts")).toBeNull();
    expect(readBaseSnapshotText(hub, ts, "pkg/base.ts")).toContain("ALPHA_SENTINEL");

    const badNotes = ["```ts\nconst x = 1;\n```", "+ diff line", "first\nsecond\nthird"];
    for (const note of badNotes) {
      const [records, problems] = validatePlanRepoNavigation(
        hub,
        ts,
        new Map<string, PyValue>([["repo_navigation", [makeNavItem({ note })]]]),
      );
      expect(records).toBeNull();
      expect(problems.length).toBeGreaterThan(0);
    }
  });
});

describe("C1-2: 1-plan -> 2-contract 端到端合并、derive-json/validate 兼容与 C2 自动钩子", () => {
  test("Engine verifyDelivery/afterDelivery 验证落盘 verified_plan_nav，acceptContract 合并写入 ## Repo navigation 并通过真实 validate", async () => {
    const { root, base, hub } = initBaseRepo("themis-c1-e2e-");
    const engine = new Engine(hub);
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T112"],
      ["contract_task", "t112"],
      ["title", "T112 C1"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>()],
      ["decisions", [new Map<string, PyValue>([["msg", "m-owner"], ["text", "站主确认按 C1 实施"]])]],
    ]);

    const nav1 = makeNavItem({ nav_id: "NAV-1" });
    const nav2 = makeNavItem({
      nav_id: "NAV-2",
      kind: "REUSABLE_HELPER",
      verbatim_anchor: "export function omega(): string { return 'OMEGA_SENTINEL'; }",
      note: "待合同剔除的可复用函数",
    });
    const planOutput: PyDict = new Map<string, PyValue>([
      ["report", "# 规划报告\n已完成代码探查。"],
      ["external_facts", []],
      ["repo_navigation", [nav1, nav2]],
    ]);

    expect(await engine.verifyDelivery(ts, "planner-opus", "1-plan", planOutput, new Map())).toEqual([]);
    await engine.afterDelivery(ts, "1-plan", new Map(), planOutput);

    const verifiedPlanNav = ts.get("verified_plan_nav") as PyDict[];
    expect(verifiedPlanNav).toHaveLength(2);
    expect(verifiedPlanNav[0]?.get("start_line")).toBe(1n);
    expect(verifiedPlanNav[1]?.get("start_line")).toBe(5n);

    // 2-contract 剔除 NAV-2 并补充 EX-1
    const extra1 = makeNavItem({
      nav_id: "EX-1",
      kind: "PITFALL_OR_INVARIANT",
      verbatim_anchor: "// non-bmp emoji 😀 stays intact",
      note: "历史陷阱：保留非 BMP 码点行号",
    });
    const contractOutput: PyDict = new Map<string, PyValue>([
      ["contract_md", validContractMarkdown(base)],
      ["omit_plan_nav_ids", ["NAV-2"]],
      ["extra_navigation", [extra1]],
      [
        "gate_compat",
        [
          new Map<string, PyValue>([
            ["file", "tests/test_gate_t105_baseline.py"],
            ["test", "test_example"],
            ["old", "old_line"],
            ["new", "new_line"],
          ]),
        ],
      ],
    ]);

    const problems = await acceptContract(hub, ts, contractOutput, REAL_DEPS);
    expect(problems).toEqual([]);

    const mdPath = join(root, ".agent", "plans", "t112.v1.md");
    const jsonPath = join(root, ".agent", "plans", "t112.v1.json");
    expect(existsSync(mdPath)).toBe(true);
    expect(existsSync(jsonPath)).toBe(true);

    const md = readFileSync(mdPath, "utf8");
    const navHeadingIdx = md.indexOf("\n## Repo navigation\n");
    expect(navHeadingIdx).toBeGreaterThan(0);
    expect(md).toContain("- NAV-1 [CALL_CHAIN_ENTRY] `pkg/base.ts`:L1-L1");
    expect(md).toContain("- EX-1 [PITFALL_OR_INVARIANT] `pkg/base.ts`:L4-L4");
    expect(md).not.toContain("NAV-2");
    expect(md.indexOf("\n## Forbidden\n")).toBeLessThan(navHeadingIdx);
    expect(navHeadingIdx).toBeLessThan(md.indexOf("\n## 门禁推代对照"));
    expect(md.indexOf("\n## 门禁推代对照")).toBeLessThan(md.indexOf("\n## 站主决定"));

    const [validateCode] = await runPd(hub, ["validate", "t112.v1"]);
    expect(validateCode).toBe(0);

    // 预留 C2 autoNavItems 钩子测试
    const autoItem: PyDict = new Map<string, PyValue>([
      ["nav_id", "AUTO-1"],
      ["kind", "PITFALL_OR_INVARIANT"],
      ["file", "pkg/base.ts"],
      ["start_line", 2n],
      ["end_line", 3n],
      ["anchor_preview", "export function repeatedA()"],
      ["note", "C2 自动注入禁扰锚点"],
    ]);
    const [mergedWithAuto, autoProblems] = resolveContractRepoNavigation(
      hub,
      ts,
      "## Goal\nok\n",
      new Map<string, PyValue>([["omit_plan_nav_ids", ["NAV-2"]]]),
      [autoItem],
    );
    expect(autoProblems).toEqual([]);
    expect(mergedWithAuto.map((i) => i.get("nav_id"))).toEqual(["NAV-1", "AUTO-1"]);
  }, 30_000);

  test("拦截手写 ## Repo navigation、不存在的 omit_plan_nav_ids 与 extra_navigation: null", async () => {
    const { base, hub } = initBaseRepo("themis-c1-reject-");
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T112"],
      ["contract_task", "t112"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>()],
      ["verified_plan_nav", [new Map<string, PyValue>([["nav_id", "NAV-1"], ["kind", "CALL_CHAIN_ENTRY"], ["file", "pkg/base.ts"], ["start_line", 1n], ["end_line", 1n], ["anchor_preview", "alpha"], ["note", "说明"]])]],
    ]);

    const handWritten = validContractMarkdown(base) + "\n## Repo navigation\n- NAV-1 hand written\n";
    const p1 = await acceptContract(hub, ts, new Map<string, PyValue>([["contract_md", handWritten]]), REAL_DEPS);
    expect(p1[0]).toContain("不要手写 ## Repo navigation");

    const p2 = await acceptContract(
      hub,
      ts,
      new Map<string, PyValue>([
        ["contract_md", validContractMarkdown(base)],
        ["omit_plan_nav_ids", ["NAV-99"]],
      ]),
      REAL_DEPS,
    );
    expect(p2.join("\n")).toContain("NAV-99");

    const [, p3] = resolveContractRepoNavigation(
      hub,
      ts,
      "## Goal\nkeep\n",
      new Map<string, PyValue>([["extra_navigation", null]]),
    );
    expect(p3).toEqual(["extra_navigation 必须是数组"]);
  });
});

describe("C1-3: 双视图不变式（规范哈希剥离 vs 升版与返工保留）", () => {
  test("有/无/修改 ## Repo navigation 规范哈希逐字节一致，且 bumpContractVersion / dropDynamicExecSections 保留该节", async () => {
    const { root, base, hub } = initBaseRepo("themis-c1-dual-");
    const baseMd = validContractMarkdown(base);
    const navItems: PyDict[] = [
      new Map<string, PyValue>([
        ["nav_id", "NAV-1"],
        ["kind", "CALL_CHAIN_ENTRY"],
        ["file", "pkg/base.ts"],
        ["start_line", 1n],
        ["end_line", 1n],
        ["anchor_preview", "export function alpha()"],
        ["note", "独特导航哨兵 NAV_ONLY_MARKER"],
      ]),
    ];
    const sectionA = renderRepoNavigationSection(base, navItems);
    const withNavA = upsertRepoNavigationSection(baseMd, sectionA);
    const navItemB: PyDict = new Map<string, PyValue>(navItems[0] as Map<string, PyValue>);
    navItemB.set("note", "改写后的导航说明 DIFFERENT_NAV_MARKER");
    const withNavB = upsertRepoNavigationSection(
      baseMd,
      renderRepoNavigationSection(base, [navItemB]),
    );

    expect(extractNormativeContract(withNavA)).toBe(extractNormativeContract(baseMd));
    expect(normativeContractSha256(withNavA)).toBe(normativeContractSha256(baseMd));
    expect(normativeContractSha256(withNavB)).toBe(normativeContractSha256(baseMd));

    // 用 ## Repo navigation 里的文字冒充规范合同原文引用必须被拒
    const quoteCheck = locateNormalizedSubstring(extractNormativeContract(withNavA), "独特导航哨兵 NAV_ONLY_MARKER");
    expect(quoteCheck).toEqual({ matched: false, startLine: null, endLine: null });

    // 真实 acceptContract -> bumpContractVersion -> dropDynamicExecSections 全程保留 ## Repo navigation
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T112"],
      ["contract_task", "t112"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>()],
      ["verified_plan_nav", navItems],
    ]);
    expect(await acceptContract(hub, ts, new Map<string, PyValue>([["contract_md", baseMd]]), REAL_DEPS)).toEqual([]);
    expect(await bumpContractVersion(hub, ts)).toEqual([]);
    const v2Md = readFileSync(join(root, ".agent", "plans", "t112.v2.md"), "utf8");
    expect(v2Md).toContain("## Repo navigation");
    expect(v2Md).toContain("独特导航哨兵 NAV_ONLY_MARKER");
    expect((ts.get("contract") as PyDict).has("repo_navigation")).toBe(true);

    // 模拟追加 Rework / Tombstone 后执行 dropDynamicExecSections，仅剥离 Rework/Tombstone，保留 ## Repo navigation
    const withRework = `${v2Md}\n## Rework（返工第 1 轮，内核追加）\n- rework body\n\n## Tombstone（负空间墓志铭）\n- tomb body\n`;
    const afterDrop = dropDynamicExecSections(withRework);
    expect(afterDrop).toContain("## Repo navigation");
    expect(afterDrop).toContain("独特导航哨兵 NAV_ONLY_MARKER");
    expect(afterDrop).not.toContain("## Rework");
    expect(afterDrop).not.toContain("## Tombstone");

    // 幂等更新当合同已含 ## 门禁推代对照 时，依然插在其前面且不漏围栏代码
    const withFenceInOldNav =
      `${baseMd}\n## Repo navigation\n\`\`\`md\n## Fake heading\n\`\`\`\n\n## 门禁推代对照\n- compat line\n`;
    const upserted = upsertRepoNavigationSection(withFenceInOldNav, sectionA);
    expect(upserted).not.toContain("## Fake heading");
    expect(upserted.indexOf("## Repo navigation")).toBeLessThan(upserted.indexOf("## 门禁推代对照"));
  }, 30_000);
});

describe("C1-4: prepareContractForJev 规范切片净化与高权威章节保护", () => {
  test("剥离 Repo navigation / Rework，压缩超长 Repository facts / Steps，完整保留高权威尾节", () => {
    const longContract = [
      "# TASK: t112",
      "",
      "## Identity",
      "- plan_version: 2",
      "- base_sha: abcdef123456",
      "- executor: stepfun/step-5",
      "- repository: ThemisTally",
      "",
      "## Goal",
      "GOAL_PROTECTED_SENTINEL",
      "",
      "## Repository facts",
      "F".repeat(9000),
      "",
      "## Scope",
      "SCOPE_PROTECTED_SENTINEL",
      "",
      "## Public surface",
      "SURFACE_PROTECTED_SENTINEL",
      "",
      "## Behavior contract",
      "BEHAVIOR_PROTECTED_SENTINEL",
      "",
      "## Steps",
      "S".repeat(500),
      "",
      "## Validation commands",
      "VALIDATION_PROTECTED_SENTINEL",
      "",
      "## Definition of done",
      "DOD_PROTECTED_SENTINEL",
      "",
      "## Stop conditions",
      "STOP_PROTECTED_SENTINEL",
      "",
      "## Forbidden",
      "FORBIDDEN_PROTECTED_SENTINEL",
      "",
      "## Repo navigation",
      "- NAV-1 NAV_MUST_BE_STRIPPED",
      "",
      "## Rework（返工第 1 轮，内核追加）",
      "- REWORK_MUST_BE_STRIPPED",
      "",
    ].join("\n");

    const sliced = prepareContractForJev(longContract, 8000);
    expect([...sliced].length).toBeLessThanOrEqual(8000);
    expect(sliced).not.toContain("NAV_MUST_BE_STRIPPED");
    expect(sliced).not.toContain("REWORK_MUST_BE_STRIPPED");
    expect(sliced).not.toContain("plan_version: 2");
    expect(sliced).toContain("...[truncated low-priority section for JEV]...");
    for (const sentinel of [
      "GOAL_PROTECTED_SENTINEL",
      "SCOPE_PROTECTED_SENTINEL",
      "SURFACE_PROTECTED_SENTINEL",
      "BEHAVIOR_PROTECTED_SENTINEL",
      "VALIDATION_PROTECTED_SENTINEL",
      "DOD_PROTECTED_SENTINEL",
      "STOP_PROTECTED_SENTINEL",
      "FORBIDDEN_PROTECTED_SENTINEL",
    ]) {
      expect(sliced).toContain(sentinel);
    }
    // Repository facts 压缩后已足够满足 8000，后续 Steps 保持完整不被误伤
    expect(sliced).toContain("S".repeat(500));
  });
});

describe("C1-5: Schema 11 关键字合规与 Broker/Hub 旁路 fail-closed 对齐", () => {
  test("planner.json 与 contract.json 严格遵守 SCHEMA_KEYWORDS 子集", () => {
    for (const file of ["planner.json", "contract.json"]) {
      const schema = loads(readFileSync(join(HUB_SCHEMAS_DIR, file), "utf8"));
      expect(schemaProblems(schema)).toEqual([]);
    }
  });

  async function callBrokerMailSend(ctx: ReturnType<typeof setupBrokerAttempt>) {
    await ctx.bootstrap();
    const rpc = (await ctx.adj.handleRpc(
      "worker.tool",
      {
        attempt_id: ctx.attemptId,
        kernel_epoch: "epoch_c1",
        fence: 1,
        call_id: `call_${randomUUID()}`,
        accepted_response_id: "resp_1",
        call_index: 0,
        operation_key: `op_${randomUUID()}`,
        tool: "mail_send",
        arguments: {
          to: "womovie-c8",
          kind: "DELIVERY",
          disposition: "DELIVERED",
          summary: "交付",
          verification: "已自查",
          deviation: "无",
          decision_needed: "无",
          evidence_ids: [],
          in_reply_to: null,
          candidate_manifest_sha256: null,
          commit_oid: null,
        },
      },
      ctx.peer,
    )) as { result?: { ok?: boolean; error?: { message?: string } }; error?: { message?: string } };
    return rpc.result ?? { ok: false, error: rpc.error };
  }

  test("Broker planner draft/repo-navigation.json 与 Hub readDraftDeliverable 双路径一致且 fail-closed", async () => {
    const validNav = [
      {
        nav_id: "NAV-1",
        kind: "CALL_CHAIN_ENTRY",
        file: "pkg/base.ts",
        verbatim_anchor: "export function alpha(): string { return 'ALPHA_SENTINEL'; }",
        note: "入口说明文本",
      },
    ];
    const okCtx = setupBrokerAttempt("planner", {
      "external-facts.json": "[]",
      "repo-navigation.json": JSON.stringify(validNav),
    });
    const okRes = await callBrokerMailSend(okCtx);
    expect(okRes["ok"]).toBe(true);

    const hubParsed = readDraftDeliverable("planner", okCtx.draftDir, null, okCtx.dir);
    expect(hubParsed).not.toBeNull();
    expect(hubParsed).toBeInstanceOf(Map);
    const hubNav = (hubParsed as PyDict).get("repo_navigation") as PyDict[];
    expect(Array.isArray(hubNav)).toBe(true);
    expect(hubNav[0]).toBeInstanceOf(Map);
    expect(hubNav[0]?.get("nav_id")).toBe("NAV-1");

    // 畸形/空文件/非法 nav_id 在 Broker 侧归因到 draft/repo-navigation.json
    for (const badRaw of ["", "{bad-json", JSON.stringify([{ ...validNav[0], nav_id: "BAD-1" }])]) {
      const badCtx = setupBrokerAttempt("planner", {
        "external-facts.json": "[]",
        "repo-navigation.json": badRaw,
      });
      const badRes = await callBrokerMailSend(badCtx);
      expect(badRes["ok"]).toBe(false);
      const errObj = badRes["error"] as { message?: string } | undefined;
      expect(errObj?.message ?? "").toContain("draft/repo-navigation.json");
    }
  });

  test("Broker contractor draft/contract-meta.json 放行 omit_plan_nav_ids 与 extra_navigation 并正确归因错误", async () => {
    const validMeta = {
      omit_plan_nav_ids: ["NAV-2"],
      extra_navigation: [
        {
          nav_id: "EX-1",
          kind: "REUSABLE_HELPER",
          file: "pkg/base.ts",
          verbatim_anchor: "export function omega(): string { return 'OMEGA_SENTINEL'; }",
          note: "补充复用函数说明",
        },
      ],
    };
    const okCtx = setupBrokerAttempt("contractor", {
      "contract.md": "# TASK: t112\n",
      "contract-meta.json": JSON.stringify(validMeta),
    });
    const okRes = await callBrokerMailSend(okCtx);
    expect(okRes["ok"]).toBe(true);

    const badCtx = setupBrokerAttempt("contractor", {
      "contract.md": "# TASK: t112\n",
      "contract-meta.json": JSON.stringify({ omit_plan_nav_ids: ["INVALID"] }),
    });
    const badRes = await callBrokerMailSend(badCtx);
    expect(badRes["ok"]).toBe(false);
    const errObj = badRes["error"] as { message?: string } | undefined;
    expect(errObj?.message ?? "").toContain("draft/contract-meta.json");
  });
});

describe("T112 运行时修复: finishExec 自动识别锁定门禁探针 [THEMIS:SHORT_CIRCUIT]", () => {
  function setupAttemptWithGateLog(root: string, logContent: string, passed = false): string {
    const runDir = join(root, ".agent", "runs", "t112", "attempt-001");
    const checksDir = join(runDir, "checks", "01");
    mkdirSync(checksDir, { recursive: true });
    writeFileSync(join(runDir, "state.json"), JSON.stringify({ state: "TIMEOUT", exit_code: 15 }), "utf8");
    writeFileSync(join(runDir, "scope.json"), JSON.stringify({ violations: [], files: ["pkg/base.ts"] }), "utf8");
    writeFileSync(join(runDir, "observations.json"), JSON.stringify({ collect_errors: [] }), "utf8");
    writeFileSync(join(checksDir, "G01.log"), logContent, "utf8");
    writeFileSync(
      join(checksDir, "checks.json"),
      JSON.stringify({
        results: [
          {
            id: "G01",
            argv: ["python", "-m", "pytest", "tests/test_gate_t112_baseline.py", "-q"],
            log: "01/G01.log",
            passed,
            exit_code: passed ? 0 : 1,
          },
        ],
      }),
      "utf8",
    );
    return runDir;
  }

  test("执行端超时无报告时，finishExec 从 G01.log 识别 entered=True ReferenceError 探针崩溃并置位 gate_claim 解锁热修补", async () => {
    const { root, base, hub } = initBaseRepo("themis-c1-rt-");
    const logContent = [
      "E       gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）:",
      'E       __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"repeatedAnchor is not defined"}',
      "FAILED tests/test_gate_t112_baseline.py::test_dynamic_read_base - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）:",
      '__THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"repeatedAnchor is not defined"}',
    ].join("\n");
    const runDir = setupAttemptWithGateLog(root, logContent);
    const mdPath = join(root, ".agent", "plans", "t112.v1.md");
    const jsonPath = join(root, ".agent", "plans", "t112.v1.json");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    writeFileSync(mdPath, validContractMarkdown(base), "utf8");
    writeFileSync(jsonPath, JSON.stringify({ budget: { max_attempts_total: 4 } }), "utf8");

    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T112"],
      ["contract_task", "t112"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>([["key", "t112.v1"], ["version", 1n], ["md", ".agent/plans/t112.v1.md"], ["json", ".agent/plans/t112.v1.json"]])],
      ["oracle", new Map<string, PyValue>([["sha", base], ["files", ["tests/test_gate_t112_baseline.py"]]])],
      ["audit_post", new Map<string, PyValue>()],
    ]);

    const direct = gateProbeShortCircuitClaims(runDir, ts);
    expect(direct).toHaveLength(1);
    expect(direct[0]).toContain("repeatedAnchor is not defined");

    const fakeDeps = {
      ...REAL_EXEC_DEPS,
      runPd: async () => [1, "G01 failed"] as [number, string],
    };
    const fields = await finishExec(hub, ts, runDir, 15n, fakeDeps);
    const exec = ts.get("exec") as PyDict;
    expect(exec.get("gate_claim")).toBe(true);
    expect((exec.get("gate_claims") as string[])[0]).toContain("repeatedAnchor is not defined");
    expect(hotfixReason(ts)).toBe("执行端说门禁测试有错");
    expect(String(fields.get("需协调人决定"))).toContain("热修补");

    // 若协调端已驳回同指纹，再次核验自动被 P1 黑名单抑制
    const { fingerprint } = gateClaimFingerprint(hub, ts);
    ts.set("rejected_gate_claims", [fingerprint]);
    await finishExec(hub, ts, runDir, 15n, fakeDeps);
    expect((ts.get("exec") as PyDict).get("gate_claim")).toBeUndefined();
  });

  test("不对 entered=False 缺导出编译错误、超时或正常业务 AssertionError 误报门禁崩溃", () => {
    const { root, base } = initBaseRepo("themis-c1-rt-neg-");
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T112"],
      ["contract_task", "t112"],
      ["base_head", base],
      ["oracle", new Map<string, PyValue>([["sha", base], ["files", ["tests/test_gate_t112_baseline.py"]]])],
    ]);
    const nonGateFaultLogs = [
      'gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: Export named "foo" not found',
      "gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 超时（90s）: timeout",
      'AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__\n__THEMIS_ENVELOPE__{"entered":true,"errName":"AssertionError"}',
    ];
    for (const log of nonGateFaultLogs) {
      const runDir = setupAttemptWithGateLog(root, log);
      expect(gateProbeShortCircuitClaims(runDir, ts)).toEqual([]);
    }
    // [THEMIS:PROBE_USAGE_ERROR] 一律判定为探针用法错误
    const usageDir = setupAttemptWithGateLog(root, "GateProbeUsageError: [THEMIS:PROBE_USAGE_ERROR] run_bun_probe: source 含 bun:test 导入");
    expect(gateProbeShortCircuitClaims(usageDir, ts)).toHaveLength(1);
  });
});
