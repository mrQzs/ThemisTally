// T113 C2: 合同交差四类一阶扇出预检（fanout.ts）、fanout_waivers 豁免闭环与活跃变异锚点自动排雷导航测试
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import { initFileAttributes } from "@themis/base/native";
import { loads, type PyDict, type PyKey, type PyValue } from "@themis/base/pyjson";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import type { PeerIdentity } from "@themis/broker/ipc";
import { issueLaunchTicket } from "@themis/broker/ticket";
import type { V2LaunchManifest } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import { acceptContract, bumpContractVersion, REAL_DEPS } from "@themis/hub/accept";
import { Engine } from "@themis/hub/engine";
import { runContractFanoutProbe } from "@themis/hub/fanout";
import { Hub } from "@themis/hub/mailbox";
import { schemaProblems } from "@themis/hub/schema";
import { renderRoutineBrief } from "@themis/hub/taskstate";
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

function putFile(root: string, rel: string, content: string): void {
  const full = join(root, ...rel.split("/"));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

function initFanoutFixture(prefix = "themis-c2-"): { root: string; base: string; hub: Hub; ts: PyDict } {
  const root = makeTempDir(prefix);
  putFile(
    root,
    "ts/packages/hub/package.json",
    JSON.stringify({
      name: "@themis/hub",
      exports: {
        "./a": "./src/a.ts",
        "./wild/*": "./src/wild/*.ts",
        "./cond": { types: "./src/a.ts" },
      },
    }),
  );
  putFile(
    root,
    "ts/packages/other/package.json",
    JSON.stringify({
      name: "@themis/other",
      exports: { "./c": "./src/c.ts" },
    }),
  );
  putFile(
    root,
    "ts/packages/hub/src/a.ts",
    "// 😀 header\r\nexport const alpha = 1;\r\nexport const beta = 2;\r\nexport type Gamma = string;\r\n",
  );
  putFile(
    root,
    "ts/packages/hub/src/b.ts",
    [
      "export const unrelated = 123;",
      'import { type Gamma, alpha as a1 } from "./a.ts";',
      'export * from "./a.ts";',
      "// import { commented } from './a.ts';",
    ].join("\n") + "\n",
  );
  putFile(
    root,
    "ts/packages/other/src/c.ts",
    'import def, { beta as b2 } from "@themis/hub/a";\nexport const useC = [def, b2];\n',
  );
  putFile(root, "ts/packages/hub/src/ignored.test.ts", 'import { alpha } from "./a.ts";\n');
  putFile(
    root,
    "ts/mutations/active.ts.json",
    JSON.stringify({
      mutations: [
        { name: "live", file: "ts/packages/hub/src/a.ts", old: "export const alpha = 1;\r\nexport const beta = 2;" },
        { name: "absent", file: "ts/packages/hub/src/a.ts", old: "DOES_NOT_EXIST_IN_BASE" },
      ],
    }),
  );
  putFile(
    root,
    "ts/mutations/retired.ts.json",
    JSON.stringify({
      mutations: [{ name: "gone", file: "ts/packages/hub/src/b.ts", old: "export const unrelated = 123;" }],
    }),
  );
  putFile(
    root,
    "ts/packages/contracts/test/mutation-specs.test.ts",
    'const RETIRED_PRE_CUTOVER_SPECS = new Set([\n  "retired.ts.json",\n]);\n',
  );
  putFile(root, "scripts/hub/schemas/audit.json", "{}\n");
  putFile(root, ".gitignore", ".agent/\n");

  git(root, "init", "-q");
  git(root, "config", "user.email", "t113@example.invalid");
  git(root, "config", "user.name", "t113");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  const base = git(root, "rev-parse", "HEAD");
  const hub = new Hub(root);
  hub.ensure();
  const ts: PyDict = new Map<string, PyValue>([
    ["task", "T113"],
    ["contract_task", "t113"],
    ["base_head", base],
    ["contract", new Map<string, PyValue>([["version", 0n], ["key", "t113"]])],
    ["workspaces", new Map<string, PyValue>([["base", new Map<string, PyValue>([["path", root], ["commit", base]])]])],
  ]);
  return { root, base, hub, ts };
}

function makeScope(modified: string[] = [], added: string[] = [], deleted: string[] = []): PyDict {
  return new Map<string, PyValue>([
    [
      "scope",
      new Map<string, PyValue>([
        ["allowed_modified_files", modified],
        ["allowed_new_files", added],
        ["allowed_deleted_files", deleted],
      ]),
    ],
  ]);
}

function makeWaiver(ruleId: string, targetPath: string, reason = "确认范围完整且不破坏外部调用与锚点"): PyDict {
  return new Map<string, PyValue>([
    ["rule_id", ruleId],
    ["target_path", targetPath],
    ["reason", reason],
  ]);
}

function makeSurface(item: Record<string, PyValue>): PyDict {
  return new Map<string, PyValue>([
    ["policy", "FROZEN_PUBLIC_SURFACE"],
    ["items", [new Map<string, PyValue>(Object.entries(item))]],
  ]);
}

function setupContractorBroker(draftFiles: Record<string, string>) {
  const dir = makeTempDir("broker-c2-");
  const srcDir = join(dir, "src");
  const buildDir = join(dir, "build");
  const tmpDir = join(dir, "tmp");
  const draftDir = join(dir, "draft");
  for (const d of [srcDir, buildDir, tmpDir, draftDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(draftDir, "report.md"), "# report\n", "utf8");
  writeFileSync(join(draftDir, "state.md"), "# state\n", "utf8");
  writeFileSync(join(draftDir, "contract.md"), "# TASK: t113\n", "utf8");
  for (const [rel, content] of Object.entries(draftFiles)) {
    writeFileSync(join(draftDir, rel), content, "utf8");
  }

  const db = ControlDb.open(join(dir, "control.db"));
  openDbs.push(db);
  const now = utcNow();
  const attemptId = `att_${randomUUID()}`;
  const taskId = "T113-2-contract";
  const sessionId = `sess_${randomUUID()}`;
  const kernelEpoch = "epoch_c2";

  const manifest: V2LaunchManifest = {
    schema_version: "2.0",
    launch_id: `lch_${randomUUID()}`,
    project_id: "proj_c2",
    task_id: taskId,
    attempt_id: attemptId,
    worker_name: "contract-glm",
    role: "contractor",
    attempt_purpose: "STAGE",
    session_id: sessionId,
    phase: "CONTRACT",
    stage_revision: 1,
    state_version: 2,
    kernel_epoch: kernelEpoch,
    fence: 1,
    config_revision: 1,
    policy_sha256: sha256Prefixed("policy_c2"),
    prompt_artifact_id: "art_prompt",
    context_artifact_ids: [],
    source_manifest_sha256: sha256Prefixed("src_c2"),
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
       VALUES(?, 'proj_c2', 'CONTRACT', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
    )
    .run(taskId, manifest.policy_sha256, now, now);
  db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'contractor', ?)").run(sessionId, taskId, now);
  db.db
    .prepare(
      `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
       VALUES(?, ?, ?, 'contract-glm', 'contractor', 'CONTRACT', 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
    )
    .run(attemptId, taskId, sessionId, kernelEpoch, Math.floor(performance.now()) + 60_000, manifestSha, sha256Prefixed("ws"), now);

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
  const sendMail = async () => {
    const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch, grantManifestSha256: manifestSha });
    const boot = await adj.handleRpc(
      "worker.bootstrap",
      { ticket: ticket.plaintextToken, pid: peer.clientPid, process_start_id: peer.processStartId, launch_manifest_sha256: manifestSha },
      peer,
    );
    expect("error" in boot).toBe(false);
    const rpc = (await adj.handleRpc(
      "worker.tool",
      {
        attempt_id: attemptId,
        kernel_epoch: kernelEpoch,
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
          summary: "合同交付",
          verification: "已自查",
          deviation: "无",
          decision_needed: "无",
          evidence_ids: [],
          in_reply_to: null,
          candidate_manifest_sha256: null,
          commit_oid: null,
        },
      },
      peer,
    )) as { result?: { ok?: boolean; error?: { message?: string } }; error?: { message?: string } };
    return rpc.result ?? { ok: false, error: rpc.error };
  };

  return { dir, draftDir, sendMail };
}

describe("C2-1: Schema 11 关键字、Broker Adjudicator 与 Hub readDraftDeliverable 双端闭环", () => {
  test("contract.json 严守 11 关键字子集，合法 fanout_waivers 双端提取一致，非法值 Fail-Closed", async () => {
    const schema = loads(readFileSync(join(HUB_SCHEMAS_DIR, "contract.json"), "utf8"));
    expect(schemaProblems(schema)).toEqual([]);

    const validMeta = {
      fanout_waivers: [
        {
          rule_id: "PRESERVE_MUTATION_SPEC_ANCHORS",
          target_path: "ts/packages/hub/src/accept.ts",
          reason: "增量插入不改既有变异锚点行",
        },
      ],
    };
    const okFx = setupContractorBroker({ "contract-meta.json": JSON.stringify(validMeta) });
    const okRes = await okFx.sendMail();
    expect(okRes.ok).toBe(true);

    const hubOut = readDraftDeliverable("contractor", okFx.draftDir, null, okFx.dir) as PyDict;
    const waivers = hubOut.get("fanout_waivers") as PyDict[];
    expect(Array.isArray(waivers)).toBe(true);
    expect(waivers).toHaveLength(1);
    expect(waivers[0]?.get("rule_id")).toBe("PRESERVE_MUTATION_SPEC_ANCHORS");

    // 非法 rule_id、reason 过短、null、非数组均被 Broker 归因至 draft/contract-meta.json
    const badPayloads = [
      JSON.stringify({ fanout_waivers: null }),
      JSON.stringify({ fanout_waivers: {} }),
      JSON.stringify({ fanout_waivers: [{ rule_id: "UNKNOWN", target_path: "a.ts", reason: "足够长的理由文本" }] }),
      JSON.stringify({ fanout_waivers: [{ rule_id: "PRESERVE_MUTATION_SPEC_ANCHORS", target_path: "a.ts", reason: "太短" }] }),
    ];
    for (const raw of badPayloads) {
      const badFx = setupContractorBroker({ "contract-meta.json": raw });
      const badRes = await badFx.sendMail();
      expect(badRes.ok).toBe(false);
      expect(badRes.error?.message ?? "").toContain("draft/contract-meta.json");
    }

    // Hub 侧对 null 与非数组严格 Fail-Closed 返回 null
    for (const badVal of [null, {}, "invalid", 42]) {
      const fx = setupContractorBroker({ "contract-meta.json": JSON.stringify({ fanout_waivers: badVal }) });
      expect(readDraftDeliverable("contractor", fx.draftDir, null, fx.dir)).toBeNull();
    }
  });
});

describe("C2-2: 四类一阶扇出预检、豁免与 AUTO-MUT-* 自动排雷导航", () => {
  test("无 Scope 极简合同短路；1a 硬拦截不可豁免；1b 私有新模块可豁免且忽略测试与非 ts 文件", () => {
    const f = initFanoutFixture("themis-c2-r1-");
    expect(runContractFanoutProbe(f.hub, f.ts, new Map(), null, new Map())).toEqual({
      blockingProblems: [],
      autoNavItems: [],
      auditPreWarningsMd: "",
    });

    const unmapped = "ts/packages/hub/src/brandnew.ts";
    const surf = makeSurface({ surface_id: "PS-1", kind: "EXPORT_SYMBOL", entry_path: unmapped });
    const r1a = runContractFanoutProbe(
      f.hub,
      f.ts,
      makeScope([], [unmapped]),
      surf,
      new Map<string, PyValue>([["fanout_waivers", [makeWaiver("INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", unmapped)]]]),
    );
    expect(r1a.blockingProblems.some((p) => p.startsWith("[1a]"))).toBe(true);
    expect(r1a.blockingProblems.some((p) => p.startsWith("[1b]"))).toBe(false);

    // 通配导出与列入 package.json 均放行 1a
    expect(
      runContractFanoutProbe(f.hub, f.ts, makeScope(["ts/packages/hub/package.json"], [unmapped]), surf, new Map()).blockingProblems,
    ).toEqual([]);
    expect(
      runContractFanoutProbe(
        f.hub,
        f.ts,
        makeScope(),
        makeSurface({ surface_id: "PS-2", kind: "TYPE_SHAPE", entry_path: "ts/packages/hub/src/wild/helper.ts" }),
        new Map(),
      ).blockingProblems,
    ).toEqual([]);

    // 1b: 私有新 .ts 拦截、测试/非 .ts 放行、填豁免放行
    expect(runContractFanoutProbe(f.hub, f.ts, makeScope([], ["ts/packages/hub/src/priv.ts"]), null, new Map()).blockingProblems[0]).toContain("[1b]");
    expect(
      runContractFanoutProbe(f.hub, f.ts, makeScope([], ["ts/packages/hub/src/priv.test.ts", "ts/packages/hub/src/readme.md"]), null, new Map()).blockingProblems,
    ).toEqual([]);
    expect(
      runContractFanoutProbe(
        f.hub,
        f.ts,
        makeScope([], ["ts/packages/hub/src/priv.ts"]),
        null,
        new Map<string, PyValue>([["fanout_waivers", [makeWaiver("INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", "ts/packages/hub/src/priv.ts")]]]),
      ).blockingProblems,
    ).toEqual([]);
  });

  test("规则 2 隔离退役清单、豁免后生成 7 键 AUTO-MUT-* 并遵守 30 条上限，修改清单附一审提醒", () => {
    const f = initFanoutFixture("themis-c2-r2-");
    // 仅命中 retired.ts.json 的 b.ts 零误报
    expect(runContractFanoutProbe(f.hub, f.ts, makeScope(["ts/packages/hub/src/b.ts"]), null, new Map()).blockingProblems).toEqual([]);

    // 命中 active.ts.json 的 a.ts 无豁免硬拦截
    const blocked = runContractFanoutProbe(f.hub, f.ts, makeScope(["ts/packages/hub/src/a.ts"]), null, new Map());
    expect(blocked.blockingProblems).toHaveLength(1);
    expect(blocked.blockingProblems[0]).toContain("[2] ts/packages/hub/src/a.ts");
    expect(blocked.blockingProblems[0]).toContain("ts/mutations/active.ts.json");

    // 豁免后放行并生成 7 键 AUTO-MUT-1
    const waived = runContractFanoutProbe(
      f.hub,
      f.ts,
      makeScope(["ts/packages/hub/src/a.ts"]),
      null,
      new Map<string, PyValue>([["fanout_waivers", [makeWaiver("PRESERVE_MUTATION_SPEC_ANCHORS", "ts/packages/hub/src/a.ts")]]]),
    );
    expect(waived.blockingProblems).toEqual([]);
    expect(waived.autoNavItems).toHaveLength(1);
    const nav0 = waived.autoNavItems[0]!;
    expect([...nav0.keys()]).toEqual(["nav_id", "kind", "file", "start_line", "end_line", "anchor_preview", "note"]);
    expect(nav0.get("nav_id")).toBe("AUTO-MUT-1");
    expect(nav0.get("start_line")).toBe(2n);
    expect(nav0.get("end_line")).toBe(3n);
    expect(nav0.get("anchor_preview")).toBe("export const alpha = 1;");

    // 30 条上限保护：已有 30 条规划导航时不追加 AUTO-MUT-*
    const fullTs: PyDict = new Map<PyKey, PyValue>(f.ts);
    fullTs.set(
      "verified_plan_nav",
      Array.from({ length: 30 }, (_, i) => new Map<string, PyValue>([["nav_id", `NAV-${i + 1}`]])),
    );
    const capped = runContractFanoutProbe(
      f.hub,
      fullTs,
      makeScope(["ts/packages/hub/src/a.ts"]),
      null,
      new Map<string, PyValue>([["fanout_waivers", [makeWaiver("PRESERVE_MUTATION_SPEC_ANCHORS", "ts/packages/hub/src/a.ts")]]]),
    );
    expect(capped.blockingProblems).toEqual([]);
    expect(capped.autoNavItems).toHaveLength(0);

    // 清单本身在 Scope 内：放行并追加变异清单修改提醒
    const specInScope = runContractFanoutProbe(
      f.hub,
      f.ts,
      makeScope(["ts/packages/hub/src/a.ts", "ts/mutations/active.ts.json"]),
      null,
      new Map(),
    );
    expect(specInScope.blockingProblems).toEqual([]);
    expect(specInScope.auditPreWarningsMd).toContain("变异清单修改提醒");
    expect(specInScope.auditPreWarningsMd).toContain("ts/mutations/active.ts.json");
  });

  test("规则 3 Schema 联动与规则 4 反向静态 import（含 type 剥离、多语句不串行、删除阻断、无 workspaces 退回 HEAD 直读）", () => {
    const f = initFanoutFixture("themis-c2-r34-");
    // 删除 workspaces.base，验证主仓 HEAD === base_head 次快路径正常工作
    f.ts.delete("workspaces");

    const sBlock = runContractFanoutProbe(f.hub, f.ts, makeScope(["scripts/hub/schemas/audit.json"]), null, new Map());
    expect(sBlock.blockingProblems[0]).toContain("[3]");
    expect(
      runContractFanoutProbe(
        f.hub,
        f.ts,
        makeScope(["scripts/hub/schemas/audit.json"]),
        null,
        new Map<string, PyValue>([["fanout_waivers", [makeWaiver("SCHEMA_META_ONLY_NO_CONSUMER_CHANGE", "scripts/hub/schemas/audit.json")]]]),
      ).blockingProblems,
    ).toEqual([]);

    // 规则 4 删除被外部导入的 a.ts -> 硬拦截
    const delRes = runContractFanoutProbe(
      f.hub,
      f.ts,
      makeScope([], [], ["ts/packages/hub/src/a.ts"]),
      null,
      new Map<string, PyValue>([["fanout_waivers", [makeWaiver("PRESERVE_MUTATION_SPEC_ANCHORS", "ts/packages/hub/src/a.ts")]]]),
    );
    expect(delRes.blockingProblems.some((p) => p.startsWith("[4] 删除 ts/packages/hub/src/a.ts"))).toBe(true);
    // 确认 b.ts 第 2 行（非第 1 行）导入 Gamma, alpha（不误报 type），第 3 行 export * 报 *，注释与 test 被忽略
    expect(delRes.blockingProblems[0]).toContain("ts/packages/hub/src/b.ts:L2 → Gamma, alpha");
    expect(delRes.blockingProblems[0]).toContain("ts/packages/hub/src/b.ts:L3 → *");
    expect(delRes.blockingProblems[0]).toContain("ts/packages/other/src/c.ts:L1 → default, beta");
    expect(delRes.blockingProblems[0]).not.toContain("ignored.test.ts");
    expect(delRes.blockingProblems[0]).not.toContain("commented");
  });
});

describe("C2-3: acceptContract / bumpContractVersion 与 4-audit-pre 双路径 brief 注入闭环", () => {
  test("acceptContract 零副作用拦截、豁免通过写入 AUTO-MUT-* 与 fanout_audit_warnings 并跨升版继承，注入例行与协调人 4-audit-pre brief", async () => {
    const f = initFanoutFixture("themis-c2-accept-");
    const contractMd = [
      "# TASK: t113",
      "",
      "## Identity",
      "- plan_version: 1",
      `- base_sha: ${f.base}`,
      "- repository: fixture",
      "",
      "## Goal",
      "Verify C2 fanout integration end-to-end.",
      "",
      "## Scope",
      "- allowed_modified_files: `ts/packages/hub/src/a.ts`",
      "- allowed_new_files: 无",
      "- allowed_deleted_files: 无",
      "- forbidden_paths: `tests/**`",
      "",
      "## Forbidden",
      "- forbidden",
      "",
    ].join("\n");
    const deps = {
      ...REAL_DEPS,
      runPd: async () => [0, ""] as [number, string],
      contractRequirements: async () => [],
      budgetProblems: async () => [],
      revalidateContract: async () => [],
    };

    // 1) 无豁免阻断且零磁盘/账本副作用
    const blocked = await acceptContract(f.hub, f.ts, new Map<string, PyValue>([["contract_md", contractMd]]), deps);
    expect(blocked[0]).toContain("[2]");
    expect(existsSync(join(f.root, ".agent", "plans"))).toBe(false);

    // 2) 豁免通过：自动写入 AUTO-MUT-1 至 ## Repo navigation 且保存 fanout_audit_warnings
    const ok = await acceptContract(
      f.hub,
      f.ts,
      new Map<string, PyValue>([
        ["contract_md", contractMd],
        ["fanout_waivers", [makeWaiver("PRESERVE_MUTATION_SPEC_ANCHORS", "ts/packages/hub/src/a.ts")]],
      ]),
      deps,
    );
    expect(ok).toEqual([]);
    const v1Md = readFileSync(join(f.root, ".agent", "plans", "t113.v1.md"), "utf8");
    expect(v1Md).toContain("## Repo navigation");
    expect(v1Md).toContain("AUTO-MUT-1");
    expect(v1Md).toContain("`ts/packages/hub/src/a.ts`:L2-L3");
    expect(v1Md).not.toContain("undefined");

    const contractObj = f.ts.get("contract") as PyDict;
    const warnings = contractObj.get("fanout_audit_warnings") as string;
    expect(warnings).toContain("## 一阶反向引用扇出核查清单");
    expect(warnings).toContain("`ts/packages/other/src/c.ts`:L1 → default, beta");

    // 3) bumpContractVersion 继承 fanout_audit_warnings
    expect(await bumpContractVersion(f.hub, f.ts)).toEqual([]);
    expect((f.ts.get("contract") as PyDict).get("fanout_audit_warnings")).toBe(warnings);

    // 4) 例行流转 renderRoutineBrief 注入 4-audit-pre，但热修补与 7-audit-post 跳过
    f.ts.set("oracle", new Map<string, PyValue>());
    f.ts.set("stages", new Map<string, PyValue>([["4-audit-pre", new Map()], ["7-audit-post", new Map()]]));
    const routineBrief = renderRoutineBrief(f.root, f.ts, new Map<string, PyValue>([["suffix", "4-audit-pre"], ["type", "开工"]]));
    expect(routineBrief).toContain(warnings);
    const hotfixTs: PyDict = new Map<PyKey, PyValue>(f.ts);
    hotfixTs.set("hotfix", new Map<string, PyValue>([["reason", "门禁返工"]]));
    expect(renderRoutineBrief(f.root, hotfixTs, new Map<string, PyValue>([["suffix", "4-audit-pre"], ["type", "开工"]]))).not.toContain("一阶反向引用扇出核查清单");

    // 5) 协调人 Engine.deliverCoordinatorLetter 派发 4-audit-pre 时通过 briefPrefix 注入且不重复
    const state = f.hub.loadState();
    f.ts.set("status", "active");
    f.ts.set("jev_enabled", false);
    (f.ts.get("contract") as PyDict).set("validated", true);
    (f.ts.get("stages") as PyDict).set("1-plan", new Map<string, PyValue>([["status", "delivered"]]));
    (f.ts.get("stages") as PyDict).set("2-contract", new Map<string, PyValue>([["status", "delivered"]]));
    (f.ts.get("stages") as PyDict).set("3-gate-pre", new Map<string, PyValue>([["status", "delivered"]]));
    (f.ts.get("stages") as PyDict).set("4-audit-pre", new Map<string, PyValue>([["status", "idle"]]));
    (f.ts.get("oracle") as PyDict).set("sha", f.base);
    (f.ts.get("oracle") as PyDict).set("baseline_ok", true);
    (f.ts.get("oracle") as PyDict).set("locked", true);
    (state.tasks() as PyDict).set("T113", f.ts);
    await f.hub.saveState(state);

    const engine = new Engine(f.hub);
    const letter = new Map<string, PyValue>([
      ["to", "audit-sonnet"],
      ["type", "开工"],
      ["task_id", "T113-4-audit-pre"],
      ["in_reply_to", "none"],
      ["摘要", "启动一审"],
      ["提交", "无"],
      ["验证", "无"],
      ["偏离", "无"],
      ["需协调人决定", "无"],
      ["证据", "无"],
      ["brief", "# 协调人任务书\n请审查合同与基准测试。"],
    ]);
    const deliveryRes = await engine.deliverCoordinatorLetter(state, letter);
    expect(deliveryRes).toBeNull();
    const coordBrief = readFileSync(join(f.root, ".agent", "mailbox", "tasks", "T113-4-audit-pre", "brief.md"), "utf8");
    expect(coordBrief).toContain("## 一阶反向引用扇出核查清单");
    expect(coordBrief).toContain("# 协调人任务书");
  });

  test("在真实 ThemisTally 仓库基线上扫描耗时合理且准确识别 engine.ts 活跃变异清单", () => {
    const head = git(REPO_ROOT, "rev-parse", "HEAD");
    const hub = new Hub(REPO_ROOT);
    const ts: PyDict = new Map<string, PyValue>([
      ["base_head", head],
      ["workspaces", new Map<string, PyValue>([["base", new Map<string, PyValue>([["path", REPO_ROOT], ["commit", head]])]])],
    ]);
    const t0 = performance.now();
    const res = runContractFanoutProbe(hub, ts, makeScope(["ts/packages/hub/src/engine.ts"]), null, new Map());
    const elapsedMs = performance.now() - t0;
    expect(res.blockingProblems.some((p) => p.includes("ts/mutations/hub-i1.ts.json"))).toBe(true);
    expect(elapsedMs).toBeLessThan(2000);
  });
});
