r"""T120 J3 黑盒基准：审核快照脱敏、同源锁与反证归档。

新导出只在用例内导入；基线应在业务断言处失败，不得收集失败。
"""

import json
import re
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
FORENSICS = "ts/packages/hub/src/audit-forensics.ts"
INPUTS = "ts/packages/hub/src/inputs.ts"
ENGINE = "ts/packages/hub/src/engine.ts"
TURN = "ts/packages/hub/src/turn.ts"
ADJUDICATOR = "ts/packages/broker/src/adjudicator.ts"
SCHEMA = "scripts/hub/schemas/audit.json"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def probe(source):
    return run_bun_probe(source, cwd=str(TS), timeout=90)


def test_static_frozen_surface_schema_and_real_wiring():
    """D02/D04：冻结签名和真实白名单接线；运行时闭环另由动态用例证明。"""
    forensics = read_rel(FORENSICS)
    for name in ("isHomologousAuditBinding", "activeJevRebuttalIdsForAudit",
                 "verifyJevAdvisoryRebuttals", "archiveJevAdvisoryRebuttalsEvidence"):
        assert re.search(rf"export\s+function\s+{name}\s*\(", forensics), name
    for name, rel in (("activeJevRebuttalIdsForAudit", INPUTS),
                      ("archiveJevAdvisoryRebuttalsEvidence", ENGINE)):
        assert re.search(
            rf"import\s*\{{[^}}]*\b{name}\b[^}}]*\}}\s*from\s*['\"]\./audit-forensics\.ts['\"]",
            read_rel(rel), re.S,
        ), rel
    for rel in (TURN, ADJUDICATOR):
        text = read_rel(rel)
        match = re.search(r"const\s+AUDITOR_REVIEW_ARRAY_KEYS\s*=\s*\[(.*?)\]\s*as\s+const", text, re.S)
        assert match, rel
        assert '"jev_advisory_rebuttals"' in match.group(1) or "'jev_advisory_rebuttals'" in match.group(1), rel
    schema = json.loads(read_rel(SCHEMA))
    assert schema["additionalProperties"] is False
    assert schema["required"] == ["letter", "report", "state"]
    row = schema["properties"]["jev_advisory_rebuttals"]["items"]
    assert row["type"] == "object"
    assert row["additionalProperties"] is False
    assert row["required"] == ["question_id", "evidence_source", "evidence_quote", "rebuttal_note"]
    for field, lo, hi in (("question_id", 2, 120), ("evidence_source", 1, 260),
                          ("evidence_quote", 8, 300), ("rebuttal_note", 10, 240)):
        assert (row["properties"][field]["minLength"], row["properties"][field]["maxLength"]) == (lo, hi)
    assert row["properties"]["question_id"]["pattern"] == "^[A-Za-z0-9_.-]+$"


# 每个探针自带夹具与辅助函数，避免 bun:test 探针间共享作用域。
FIXTURE = r'''
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
const root = mkdtempSync(join(tmpdir(), "themis-t120-"));
const repo = join(root, "repo");
mkdirSync(join(repo, ".agent"), { recursive: true });
const profiles = {};
const hub_roles = {};
for (const post of ["contract", "gate", "audit", "exec"]) {
  profiles[`p-${post}`] = { runtime: "q", model: { provider: "test", id: `${post}-model` }, account: `${post}-account` };
  hub_roles[post] = { profile: `p-${post}` };
}
const cfg = { runtimes: { q: { adapter: "quizs" } }, profiles, hub_roles, roles: { execution: { mode: "headless", profile: "p-audit" } } };
const writeConfig = () => writeFileSync(join(repo, ".agent", "dispatch.config.json"), JSON.stringify(cfg));
writeConfig();
const hub = new Hub(repo);
const ts = new Map([
  ["task", "T999"], ["contract_task", "t999-gate"], ["tier", "L2"], ["jev_mode", "advisory"],
  ["input_sources", [join(repo, ".agent", "mailbox", "tasks"), join(repo, ".agent", "runs", "t999-gate")]],
  ["contract", new Map([["key", "t999-gate"], ["sha256", "abc"]])],
  ["oracle", new Map([["sha", ""]])],
  ["jev", new Map([["3j-jev", new Map([["status", "answered"], ["required_rebuttal_ids", ["claims_unsupported.D03", "scope_creep.D01"]]])]])],
]);
const cleanup = () => rmSync(root, { recursive: true, force: true });
'''


def test_dynamic_homologous_identity_matrix_and_strict_defaults():
    """D02：真实配置下空/部分/同维度/显式异构与终审 exec 规则。"""
    probe(FIXTURE + r'''
try {
  const { isHomologousAuditBinding: same } = await import("./packages/hub/src/audit-forensics.ts");
  assert.equal(same(repo, "4-audit-pre"), false);
  const write = () => writeConfig();
  const setProfile = (post, field, value) => { cfg.profiles[`p-${post}`][field] = value; write(); };
  setProfile("audit", "account", "gate-account");
  assert.equal(same(repo, "4-audit-pre"), true);
  setProfile("audit", "account", "gate-other-account");
  assert.equal(same(repo, "4-audit-pre"), false, "different valid account IDs are heterologous");
  setProfile("audit", "account", "audit-account");
  cfg.profiles["p-audit"].model.provider = "test";
  cfg.profiles["p-audit"].model.id = "gate-model"; write();
  assert.equal(same(repo, "4-audit-pre"), true, "provider+model pair overlaps");
  cfg.profiles["p-audit"].model.id = "gate-other";
  cfg.profiles["p-audit"].model.provider = "other-provider"; write();
  assert.equal(same(repo, "4-audit-pre"), false, "same model id under another provider is heterologous");
  cfg.profiles["p-audit"].model.provider = "test"; write();
  cfg.hub_roles.audit.profile = "p-gate"; write();
  assert.equal(same(repo, "4-audit-pre"), true, "profile overlaps");
  cfg.hub_roles.audit.profile = "p-audit"; delete cfg.profiles["p-audit"].account; write();
  assert.equal(same(repo, "4-audit-pre"), true, "missing account cannot prove heterologous");
  cfg.profiles["p-audit"].account = "audit-account";
  delete cfg.profiles["p-audit"].model; write();
  assert.equal(same(repo, "4-audit-pre"), true, "audit missing model cannot prove heterologous");
  cfg.profiles["p-audit"].model = { provider: "test", id: "gate-model" }; write();
  delete cfg.hub_roles.gate; write();
  assert.equal(same(repo, "4-audit-pre"), true, "partial hub_roles is locked");
  writeFileSync(join(repo, ".agent", "dispatch.config.json"), "{}");
  assert.equal(same(repo, "7-audit-post"), true, "empty bindings are locked");
  cfg.profiles["p-audit"].account = "audit-account"; cfg.hub_roles.gate = { profile: "p-gate" }; write();
  cfg.hub_roles.audit.profile = "p-gate"; cfg.hub_roles.exec = { profile: "p-contract" }; write();
  assert.equal(same(repo, "7-audit-post"), true, "executionRoleProfile overlap still locks");
  cfg.roles.execution.profile = "p-exec"; cfg.hub_roles.exec = { profile: "p-exec" }; cfg.profiles["p-audit"].model = { provider: "other-provider", id: "other-audit" }; cfg.hub_roles.audit.profile = "p-audit"; write();
  assert.equal(same(repo, "7-audit-post"), false);
  delete cfg.hub_roles.exec; write();
  assert.equal(same(repo, "7-audit-post"), true, "role profile cannot replace exec binding");
} finally { cleanup(); }
''')


def test_dynamic_active_ids_mode_threshold_order_and_downgrade_lock():
    """D02：off/L1、有键优先、码点排序、阈值与异构降级锁。"""
    probe(FIXTURE + r'''
try {
  const { activeJevRebuttalIdsForAudit: active } = await import("./packages/hub/src/audit-forensics.ts");
  cfg.hub_roles.audit.profile = "p-gate"; writeConfig();
  assert.deepEqual(active(hub, ts, "4-audit-pre"), ["claims_unsupported.D03", "scope_creep.D01"]);
  const rec = ts.get("jev").get("3j-jev");
  rec.set("answers", new Map([
    ["z", new Map([["type", "noul"], ["noul", 0.64]])],
    ["a", new Map([["type", "score"], ["score", 1.8], ["confidence", 0.5]])],
    ["skip", new Map([["type", "noul"], ["noul", Number.NaN]])],
  ]));
  rec.set("required_rebuttal_ids", []);
  assert.deepEqual(active(hub, ts, "4-audit-pre"), [], "present empty key must not fall back");
  rec.delete("required_rebuttal_ids");
  assert.deepEqual(active(hub, ts, "4-audit-pre"), ["a", "z"]);
  rec.set("required_rebuttal_ids", ["z", 42, null, "a", "z"]);
  assert.deepEqual(active(hub, ts, "4-audit-pre"), ["z", "a", "z"], "string IDs preserve order and duplicates");
  rec.set("required_rebuttal_ids", "not-an-array");
  assert.deepEqual(active(hub, ts, "4-audit-pre"), [], "present non-array never scans answers");
  rec.delete("required_rebuttal_ids");
  rec.set("answers", "not-a-map");
  assert.deepEqual(active(hub, ts, "4-audit-pre"), []);
  rec.set("answers", new Map());
  rec.set("status", "draft");
  assert.deepEqual(active(hub, ts, "4-audit-pre"), [], "only answered records unlock fallback");
  rec.set("status", "answered");
  rec.set("answers", new Map([
    ["inf-noul", new Map([["type", "noul"], ["noul", Infinity]])],
    ["nan-score", new Map([["type", "score"], ["score", NaN], ["confidence", 0.9]])],
    ["inf-confidence", new Map([["type", "score"], ["score", 2.0], ["confidence", Infinity]])],
    ["short", new Map([["type", "noul"], ["noul", 0.6399]])],
    ["not-map", "answer"],
  ]));
  assert.deepEqual(active(hub, ts, "4-audit-pre"), []);
  ts.set("tier", "L1");
  assert.deepEqual(active(hub, ts, "4-audit-pre"), []);
  ts.set("tier", "L2"); ts.set("jev_mode", "off");
  assert.deepEqual(active(hub, ts, "4-audit-pre"), []);
  ts.set("jev_mode", "advisory");
  rec.set("calibration_downgraded", true);
  cfg.hub_roles.audit.profile = "p-audit"; writeConfig();
  assert.deepEqual(active(hub, ts, "4-audit-pre"), [], "downgraded heterologous remains locked");
  rec.set("calibration_downgraded", false);
  cfg.hub_roles.audit.profile = "p-audit"; writeConfig();
  assert.deepEqual(active(hub, ts, "4-audit-pre"), [], "explicit heterologous unlocks");
  cfg.hub_roles.audit.profile = "p-gate"; writeConfig();
  cfg.profiles["p-gate"].model.provider = "test"; cfg.profiles["p-gate"].model.id = "audit-model"; cfg.hub_roles.audit.profile = "p-gate"; writeConfig();
  rec.set("required_rebuttal_ids", ["z", "a"]);
  assert.deepEqual(active(hub, ts, "4-audit-pre"), ["z", "a"], "same profile locks despite calibration downgrade");
  cfg.profiles["p-gate"].model.id = "gate-other"; rec.delete("required_rebuttal_ids"); writeConfig();
  ts.get("jev").set("6j-jev", new Map([["status", "answered"], ["required_rebuttal_ids", ["final.only"]]]));
  assert.deepEqual(active(hub, ts, "7-audit-post"), ["final.only"]);
  ts.get("jev").set("6j-jev", new Map([["status", "answered"], ["answers", new Map([["final.fallback", new Map([["type", "score"], ["score", 1.8], ["confidence", 0.5]])]])]]));
  assert.deepEqual(active(hub, ts, "7-audit-post"), ["final.fallback"], "6j missing key scans its own answers");
  ts.get("jev").get("3j-jev").set("required_rebuttal_ids", ["wrong.stage"]);
  assert.deepEqual(active(hub, ts, "7-audit-post"), ["final.fallback"], "6j never consumes 3j IDs");
} finally { cleanup(); }
''')


def test_dynamic_stage_inputs_three_redaction_channels_bytes_and_coordinator_passthrough():
    """D01：三路脱敏、阶段切换、UTF-8 字节清单、超限语义与协调人原档。"""
    probe(FIXTURE + r'''
try {
  const { stageInputs, removeInputs } = await import("./packages/hub/src/inputs.ts");
  cfg.hub_roles.audit.profile = "p-gate"; writeConfig();
  const files = {
    ".agent/mailbox/tasks/T999-3j-jev/report.md": "# 判断\nclaims_unsupported p=0.91 scope_expansion\n",
    ".agent/mailbox/tasks/T999-3j-jev/report.prev.md": "# 历史\nclaims_unsupported p=0.92\n",
    ".agent/runs/t999-gate/attempt-a/decisions.jsonl": "{\"p\":0.88}\n",
    ".agent/runs/t999-gate/attempt-a/summary.md": "# 摘要\n\n## 其他\nreport-screen/severity claims_unsupported p=0.88\n正文\n",
    ".agent/mailbox/tasks/T999-3j-jev/report.focus.md": "# 重复\nfocus.one p=0.77\nfocus.two.deep p=0.66\n",
    ".agent/runs/t999-gate/attempt-a/review-brief.md": "# 简报\nreport-screen/noise\n正文\n",
    ".agent/mailbox/tasks/T999-6j-jev/report.md": "# 终审\nfinal.only p=0.95\n",
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(repo, rel, ".."), { recursive: true });
    writeFileSync(join(repo, rel), text);
  }
  ts.get("jev").get("3j-jev").set("required_rebuttal_ids", ["focus.two.deep", "focus.one", "focus.two.deep"]);
  const rootDir = join(root, "inputs");
  const { chmodSync, statSync } = await import("node:fs");
  const inputsRoot = join(root, "repo-hub-inputs");
  const rootArg = join(inputsRoot, "..");
  const [target, index] = stageInputs(hub, ts, "T999-4-audit-pre", { root: rootArg, limit: 10000 });
  const read = (rel) => readFileSync(join(target, rel), "utf8");
  const current = read(".agent/mailbox/tasks/T999-3j-jev/report.md");
  assert.ok(current.includes("延迟核对靶向清单"));
  const focusLines = current.split("\n").filter((line) => line.startsWith("- `"));
  assert.deepEqual(focusLines, [
    "- `focus.two.deep`（靶向焦点：核对 deep 是否有真实实现与通过测试证据支撑）",
    "- `focus.one`（靶向焦点：核对 one 是否有真实实现与通过测试证据支撑）",
    "- `focus.two.deep`（靶向焦点：核对 deep 是否有真实实现与通过测试证据支撑）",
  ]);
  assert.ok(!/0\.\d/.test(current));
  const historical = read(".agent/mailbox/tasks/T999-3j-jev/report.prev.md");
  assert.ok(historical.includes("历史筛查归档") && !historical.includes("claims_unsupported") && !/0\.\d/.test(historical));
  const decision = JSON.parse(read(".agent/runs/t999-gate/attempt-a/decisions.jsonl"));
  assert.equal(decision.status, "redacted_for_audit");
  const summary = read(".agent/runs/t999-gate/attempt-a/summary.md");
  assert.ok(!summary.includes("report-screen/") && !summary.includes("0.88"));
  assert.ok(!summary.includes("## 决策") && !summary.includes("靶向核对项见"), "no decision heading means no insertion");
  assert.ok(summary.includes("正文"));
  assert.ok(read(".agent/runs/t999-gate/attempt-a/review-brief.md").includes("正文"));
  writeFileSync(join(repo, ".agent/runs/t999-gate/attempt-a/summary.md"), "# 摘要\n## 决策\nreport-screen/claims_unsupported p=0.88\n保留\n\n## 其他\n正文\n");
  writeFileSync(join(repo, ".agent/runs/t999-gate/attempt-a/review-brief.md"), Buffer.from([0x23, 0x20, 0xff, 0x0a]));
  const manifest = JSON.parse(readFileSync(join(target, "INPUTS.json"), "utf8"));
  const rows = manifest.files;
  const copied = new Map(rows.map((row) => [row.path, Buffer.from(read(row.path))]));
  for (const row of rows) {
    const dest = join(target, row.path);
    assert.equal(statSync(dest).mode & 0o222, 0, `snapshot must be read-only: ${row.path}`);
    if (process.platform !== "win32") {
      let rejected = false;
      try { writeFileSync(dest, "forbidden"); } catch { rejected = true; }
      assert.equal(rejected, true, `actual write must fail: ${row.path}`);
    }
  }
  const [withHeading] = stageInputs(hub, ts, "T999-4-audit-pre-heading", { root: rootArg, limit: 10000 });
  const headingSummary = readFileSync(join(withHeading, ".agent/runs/t999-gate/attempt-a/summary.md"), "utf8");
  assert.ok(!headingSummary.includes("report-screen/") && !headingSummary.includes("0.88"));
  assert.ok(headingSummary.includes("inputs/.agent/mailbox/tasks/T999-3j-jev/report.md") && headingSummary.includes("正文"));
  const badUtf8 = readFileSync(join(withHeading, ".agent/runs/t999-gate/attempt-a/review-brief.md"), "utf8");
  assert.ok(badUtf8.includes("# 审核快照已脱敏") && badUtf8.includes("裸概率数值已对审核端隐藏"));
  assert.ok(!/0\.\d/.test(badUtf8));
  for (const row of rows) {
    assert.equal(BigInt(row.bytes), BigInt(copied.get(row.path).byteLength), row.path);
  }
  assert.equal(BigInt(index.get("bytes")), rows.reduce((sum, row) => sum + BigInt(row.bytes), 0n));
  removeInputs(withHeading);
  const noLockTs = new Map(ts); noLockTs.delete("jev");
  const [noLock] = stageInputs(hub, noLockTs, "T999-4-audit-pre-nolock", { root: rootArg, limit: 10000 });
  const noLockText = readFileSync(join(noLock, ".agent/mailbox/tasks/T999-3j-jev/report.md"), "utf8");
  assert.ok(noLockText.includes("无高置信覆写锁项") && !noLockText.includes("focus.") && !/0\.\d/.test(noLockText));
  const postTs = new Map(ts); postTs.set("task", "T999");
  postTs.set("jev", new Map([["6j-jev", new Map([["status", "answered"], ["required_rebuttal_ids", ["final.only"]]])]]));
  const [postTarget] = stageInputs(hub, postTs, "T999-7-audit-post", { root: rootArg, limit: 10000 });
  assert.ok(readFileSync(join(postTarget, ".agent/mailbox/tasks/T999-6j-jev/report.md"), "utf8").includes("延迟核对靶向清单"));
  assert.ok(readFileSync(join(postTarget, ".agent/mailbox/tasks/T999-3j-jev/report.md"), "utf8").includes("历史筛查归档"));
  const [coordTarget] = stageInputs(hub, ts, "T999-coordinator", { root: rootArg, limit: 10000 });
  for (const rel of [".agent/mailbox/tasks/T999-3j-jev/report.md", ".agent/runs/t999-gate/attempt-a/decisions.jsonl", ".agent/runs/t999-gate/attempt-a/summary.md"])
    assert.deepEqual(readFileSync(join(coordTarget, rel)), readFileSync(join(repo, rel)), `coordinator A/B/C unchanged: ${rel}`);
  const [limited, limitedIndex] = stageInputs(hub, ts, "T999-4-audit-pre", { root: rootArg, limit: 20 });
  const skippedByPath = new Map(limitedIndex.get("skipped").map((row) => [row.get("path"), row]));
  for (const path of [".agent/mailbox/tasks/T999-3j-jev/report.md", ".agent/mailbox/tasks/T999-3j-jev/report.prev.md", ".agent/mailbox/tasks/T999-6j-jev/report.md", ".agent/runs/t999-gate/attempt-a/summary.md"]) {
    assert.ok(skippedByPath.has(path), `oversized original is skipped: ${path}`);
    assert.equal(skippedByPath.get(path).get("bytes"), BigInt(statSync(join(repo, path)).size), `skipped retains original bytes: ${path}`);
  }
  for (const row of limitedIndex.get("skipped")) assert.equal(row.get("bytes"), BigInt(statSync(join(repo, row.get("path"))).size), "skipped retains original bytes");
  assert.equal(existsSync(join(limited, ".agent/mailbox/tasks/T999-3j-jev/report.md")), false);
  for (const dir of [target, noLock, postTarget, coordTarget, limited]) removeInputs(dir);
} finally { cleanup(); }
''')


def test_dynamic_verify_rebuttals_coverage_duplicates_fields_and_archive_lines():
    """D03：通过强制覆盖、返工豁免、重复/伪造拒收、精确行号归档。"""
    probe(FIXTURE + r'''
try {
  const { verifyJevAdvisoryRebuttals: verify, archiveJevAdvisoryRebuttalsEvidence: archive } = await import("./packages/hub/src/audit-forensics.ts");
  const work = join(root, "work"); mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "sample.ts"), "line one\nconst evidenceAnchor = 42;\nline three\n");
  const postTs = new Map(ts); postTs.set("task", "T999");
  postTs.set("workspaces", new Map([["post-attempt-001", new Map([["path", work]])]]));
  postTs.set("exec", new Map([["run_dir", join(root, "attempt-001")]]));
  const good = (id) => new Map([["question_id", id], ["evidence_source", "sample.ts"], ["evidence_quote", "const evidenceAnchor = 42;"], ["rebuttal_note", "真实源码已实现该约束并通过测试"]]);
  const out = new Map([["jev_advisory_rebuttals", [good("claims_unsupported.D03"), good("scope_creep.D01")]]]);
  postTs.set("contract_task", "t999-gate");
  postTs.set("jev", new Map([["6j-jev", new Map([["status", "answered"], ["required_rebuttal_ids", ["claims_unsupported.D03", "scope_creep.D01"]]])]]));
  cfg.hub_roles.audit.profile = "p-gate"; writeConfig();
  assert.deepEqual(verify(hub, postTs, "7-audit-post", "返工", new Map()), [], "legacy direct call exempt");
  assert.deepEqual(verify(hub, postTs, "7-audit-post", "通过", new Map()), [], "legacy direct pass call remains exempt");
  const missing = verify(hub, postTs, "7-audit-post", "通过", new Map([["review_schema_v2", true]]));
  assert.equal(missing.length, 1);
  assert.ok(missing[0].includes("claims_unsupported.D03") && missing[0].includes("scope_creep.D01"));
  assert.deepEqual(verify(hub, postTs, "7-audit-post", "返工", new Map()), []);
  assert.deepEqual(verify(hub, postTs, "7-audit-post", "通过", out), []);
  const duplicate = new Map([["jev_advisory_rebuttals", [good("claims_unsupported.D03"), good("claims_unsupported.D03")]]]);
  assert.ok(verify(hub, postTs, "7-audit-post", "通过", duplicate).some((x) => x.includes("重复")));
  const forged = new Map([["jev_advisory_rebuttals", [good("claims_unsupported.D03"), new Map([["question_id", "scope_creep.D01"], ["evidence_source", "../escape.ts"], ["evidence_quote", "const evidenceAnchor = 42;"], ["rebuttal_note", "真实源码已实现该约束并通过测试"]])]]]);
  assert.ok(verify(hub, postTs, "7-audit-post", "通过", forged).length > 0);
  const wrong = new Map([["jev_advisory_rebuttals", [new Map([["question_id", "claims_unsupported.D03"], ["evidence_source", "sample.ts"], ["evidence_quote", "not present in this file"], ["rebuttal_note", "真实源码已实现该约束并通过测试"]])]]]);
  assert.ok(verify(hub, postTs, "7-audit-post", "通过", wrong).length > 0);
  assert.equal(await archive(hub, postTs, "7-audit-post", "返工", out), null);
  const path = await archive(hub, postTs, "7-audit-post", "通过", out);
  assert.equal(typeof path, "string");
  assert.ok(path.includes("evidence/jev-rebuttals-") && path.endsWith(".json"));
  const saved = JSON.parse(readFileSync(join(repo, path), "utf8"));
  assert.equal(saved.schema_version, "themis.jev_advisory_rebuttals.v1");
  assert.equal(saved.task_id, "t999-gate-7-audit-post");
  assert.equal(saved.stage, "7-audit-post");
  assert.equal(saved.verdict, "通过");
  assert.equal(saved.contract_sha256, "abc");
  assert.equal(saved.oracle_sha, "");
  assert.equal(saved.jev_stage, "6j-jev");
  assert.equal(saved.homologous, true);
  assert.equal(saved.calibration_downgraded, false);
  assert.equal(saved.required_rebuttal_ids[0], "claims_unsupported.D03");
  assert.equal(saved.rebuttals[0].resolved_start_line, 2);
  assert.equal(saved.rebuttals[0].resolved_end_line, 2);
  assert.equal(saved.rebuttals[0].line_basis, "WORKTREE_FILE");
  assert.equal(await archive(hub, postTs, "7-audit-post", "通过", new Map()), null);
  assert.equal(await archive(hub, postTs, "7-audit-post", "通过", wrong), null);
  const secondPath = await archive(hub, postTs, "7-audit-post", "通过", out);
  assert.notEqual(secondPath, path, "same-second archive must not overwrite");
  const withoutCreatedAt = (file) => { const value = JSON.parse(readFileSync(join(repo, file), "utf8")); delete value.created_at; return value; };
  assert.deepEqual(withoutCreatedAt(secondPath), withoutCreatedAt(path), "same-second archive must preserve all evidence");
  const fieldsFor = (id, source = "sample.ts", quote = "const evidenceAnchor = 42;", note = "真实源码已实现该约束并通过测试") =>
    new Map([["question_id", id], ["evidence_source", source], ["evidence_quote", quote], ["rebuttal_note", note]]);
  const one = (row) => new Map([["jev_advisory_rebuttals", [row]]]);
  for (const [bad, label] of [
    [one(fieldsFor("claims_unsupported.D03", "missing.ts")), "missing file"],
    [one(fieldsFor("claims_unsupported.D03", "/absolute.ts")), "absolute"],
    [one(fieldsFor("claims_unsupported.D03", "C:/escape.ts")), "drive"],
    [one(fieldsFor("claims_unsupported.D03", "dir\\escape.ts")), "backslash"],
    [one(fieldsFor("claims_unsupported.D03", "sample.ts\n")), "control"],
    [one(fieldsFor("claims_unsupported.D03", "../escape.ts")), "dotdot"],
    [one(fieldsFor("claims_unsupported.D03", "sample.ts", "const evidenceAnchor = 42;", "- 代码围栏\n```ts\nx\n```")), "fenced note"],
    [one(fieldsFor("claims_unsupported.D03", "sample.ts", "const evidenceAnchor = 42;", "+ 列表式说明文字")), "list note"],
    [one(fieldsFor("claims_unsupported.D03", "sample.ts", "short"))],
    [new Map([["jev_advisory_rebuttals", "not-array"]])],
    [new Map([["jev_advisory_rebuttals", ["not-map"]]])],
  ]) assert.ok(verify(hub, postTs, "7-audit-post", "通过", bad).length > 0, label);
  const extra = one(fieldsFor("extra.valid"));
  assert.deepEqual(verify(hub, postTs, "7-audit-post", "返工", extra), []);
  const extraField = fieldsFor("extra.valid"); extraField.set("extra_field", "not allowed by field contract");
  assert.ok(verify(hub, postTs, "7-audit-post", "通过", one(extraField)).length > 0, "extra field rejected");
  mkdirSync(join(work, "directory.ts"));
  assert.ok(verify(hub, postTs, "7-audit-post", "通过", one(fieldsFor("claims_unsupported.D03", "directory.ts"))).length > 0, "directory rejected");
  const { symlinkSync } = await import("node:fs");
  const linkedDir = join(work, "linked");
  symlinkSync(work, linkedDir, process.platform === "win32" ? "junction" : "dir");
  const { lstatSync } = await import("node:fs");
  assert.ok(lstatSync(linkedDir).isSymbolicLink() || process.platform === "win32", "link/reparse fixture must exist");
  assert.ok(verify(hub, postTs, "7-audit-post", "通过", one(fieldsFor("claims_unsupported.D03", "linked/sample.ts"))).length > 0, "link/reparse component rejected");
  const { contractPaths } = await import("./packages/hub/src/contract.ts");
  const { dirname } = await import("node:path");
  const [mdPath, jsPath] = contractPaths(hub, postTs);
  mkdirSync(dirname(mdPath), { recursive: true });
  writeFileSync(mdPath, "# 合同\n\n## Definition of done\n- D03：必须保留真实反证原文。\n\n## Repo navigation\nNAV_ONLY_SENTINEL_9911\n", "utf8");
  writeFileSync(jsPath, JSON.stringify({definition_of_done:[{id:"D03",evidence:["V02"]}]}), "utf8");
  const contractOut = one(fieldsFor("claims_unsupported.D03", ".agent/plans/t999-gate.v1.md", "D03：必须保留真实反证原文。"));
  const fullContractOut = new Map([["jev_advisory_rebuttals", [contractOut.get("jev_advisory_rebuttals")[0], fieldsFor("scope_creep.D01")]]]);
  assert.ok(verify(hub, postTs, "7-audit-post", "通过", contractOut).length > 0, "incomplete coverage is rejected");
  assert.equal(await archive(hub, postTs, "7-audit-post", "通过", contractOut), null, "missing coverage still blocks archive");
  assert.deepEqual(verify(hub, postTs, "7-audit-post", "通过", fullContractOut), []);
  const contractPath = await archive(hub, postTs, "7-audit-post", "通过", fullContractOut);
  assert.equal(typeof contractPath, "string");
  const contractSaved = JSON.parse(readFileSync(join(repo, contractPath), "utf8"));
  assert.equal(contractSaved.rebuttals[0].line_basis, "NORMATIVE_CONTRACT");
  assert.equal(contractSaved.rebuttals[0].resolved_file, "NORMATIVE_CONTRACT");
  assert.equal(contractSaved.rebuttals[0].resolved_start_line, 4);
  assert.equal(contractSaved.rebuttals[0].resolved_end_line, 4);
  assert.ok(verify(hub, postTs, "7-audit-post", "通过", one(fieldsFor("claims_unsupported.D03", "NORMATIVE_CONTRACT", "NAV_ONLY_SENTINEL_9911"))).length > 0, "navigation is not normative evidence");
  const { verifyAuditPreForensics, verifyAuditPostForensics } = await import("./packages/hub/src/audit-forensics.ts");
  delete cfg.profiles["p-audit"].model; writeConfig();
  const preFields = new Map([["结论", "返工"], ["退回", "合同端"], ["阻塞项", "无"]]);
  const passFields = new Map([["结论", "通过"], ["退回", "无"], ["阻塞项", "无"]]);
  const preTs = new Map(postTs);
  preTs.set("audit_pre", new Map());
  preTs.set("workspaces", new Map([["gate", new Map([["path", work]])]]));
  preTs.set("jev", new Map([["3j-jev", new Map([["status", "answered"], ["required_rebuttal_ids", ["claims_unsupported.D03", "scope_creep.D01"]]])]]));
  cfg.hub_roles.audit.profile = "p-gate"; writeConfig();
  const preCombined = verifyAuditPreForensics(hub, preTs, "通过", passFields, new Map([["review_schema_v2", true]]));
  assert.ok(preCombined.some((x) => x.includes("claims_unsupported.D03")), "pre total entry merges J3");
  assert.deepEqual(verifyAuditPreForensics(hub, preTs, "返工", preFields, new Map()), [], "rework remains exempt from J3");
  const postCombined = verifyAuditPostForensics(hub, postTs, "7-audit-post", "通过", preFields, one(fieldsFor("claims_unsupported.D03")));
  assert.ok(postCombined.some((x) => x.includes("scope_creep.D01")), "post total entry merges J3");
  const { Engine, REAL_ENGINE_DEPS } = await import("./packages/hub/src/engine.ts");
  const engine = new Engine(hub, {}, "T120", REAL_ENGINE_DEPS);
  postTs.set("audit_post", new Map());
  postTs.set("audit_pre", new Map());
  const jevDir = join(hub.taskDir("t999-gate-7-audit-post"), "evidence");
  const jevFiles = () => readdirSync(jevDir).filter((x) => x.startsWith("jev-rebuttals-") && x.endsWith(".json"));
  const beforeEngine = jevFiles().length;
  await engine.afterDelivery(postTs, "7-audit-post", passFields, out);
  assert.equal(jevFiles().length, beforeEngine + 1, "real afterDelivery archives a valid pass");
  await engine.afterDelivery(postTs, "7-audit-post", preFields, out);
  await engine.afterDelivery(postTs, "7-audit-post", passFields, new Map());
  await engine.afterDelivery(postTs, "7-audit-post", passFields, new Map([["jev_advisory_rebuttals", []]]));
  await engine.afterDelivery(postTs, "7-audit-post", passFields, one(fieldsFor("claims_unsupported.D03")));
  await engine.afterDelivery(postTs, "7-audit-post", passFields, wrong);
  assert.equal(jevFiles().length, beforeEngine + 1, "rework/empty/missing/forged never archive");
  delete cfg.profiles["p-audit"].model; cfg.hub_roles.audit.profile = "p-audit"; writeConfig();
  const preDir = join(hub.taskDir("t999-gate-4-audit-pre"), "evidence");
  mkdirSync(preDir, {recursive:true});
  await engine.afterDelivery(preTs, "4-audit-pre", passFields, out);
  assert.equal(readdirSync(preDir).filter((x) => x.startsWith("jev-rebuttals-") && x.endsWith(".json")).length, 1, "real pre afterDelivery archives valid pass");
} finally { cleanup(); }
''')


def test_dynamic_audit_prompt_documents_cover_j3_rules_and_stage_paths():
    """D04：真实审核提示入口说明四字段、引文/路径、返工豁免与阶段清单。"""
    probe(FIXTURE + r'''
try {
  const { resolve } = await import("node:path");
  const { turnPrompt, rolePrompt } = await import("./packages/hub/src/prompt.ts");
  const { OUTPUT_SPECS, ROLE_EXTRA_OUTPUT } = await import("./packages/hub/src/constants.ts");
  hub.ensure();
  mkdirSync(hub.taskDir("T999"), { recursive: true });
  writeFileSync(join(hub.taskDir("T999"), "brief.md"), "# Brief\n", "utf8");
  const promptTs = new Map(ts);
  promptTs.set("title", "J3 gate");
  promptTs.set("stages", new Map());
  promptTs.set("notes", []);
  promptTs.set("audit_history", []);
  promptTs.set("gate_post", new Map());
  promptTs.set("audit_pre", new Map());
  promptTs.set("audit_post", new Map());
  promptTs.set("workspaces", new Map());
  promptTs.set("exec", new Map());
  promptTs.set("reworks", new Map());
  const pre = turnPrompt(hub, promptTs, "audit-sonnet", "T999-4-audit-pre", [], repo);
  const post = turnPrompt(hub, promptTs, "audit-sonnet", "T999-7-audit-post", [], repo);
  const role = rolePrompt("audit-sonnet");
  const workerTemplate = readFileSync(resolve(process.cwd(), "../scripts/hub/worker.md"), "utf8");
  const blockStart = workerTemplate.indexOf("<!-- 角色:audit -->");
  assert.ok(blockStart >= 0, "real worker template must contain audit role block");
  const blockEnd = workerTemplate.indexOf("<!-- /角色 -->", blockStart);
  assert.ok(blockEnd > blockStart, "audit role block must be closed");
  const worker = workerTemplate.slice(blockStart, blockEnd);
  const checkRules = (text, label) => {
    const rules = text.slice(text.lastIndexOf("jev_advisory_rebuttals") - 200);
    assert.ok(rules.includes("jev_advisory_rebuttals"), `${label}: missing J3 field`);
    for (const field of ["question_id", "evidence_source", "evidence_quote", "rebuttal_note"])
      assert.ok(rules.includes(field), `${label}: missing ${field}`);
    for (const token of ["draft/review.json", "NORMATIVE_CONTRACT", "POSIX", "工作树", "精确", "连续", "原文", "10..240", "代码围栏", "review_schema_v2"])
      assert.ok(rules.includes(token), `${label}: missing rule ${token}`);
    assert.ok(rules.includes("通过") && rules.includes("返工"), `${label}: pass/rework gate`);
    assert.ok(/(?:返工)[\s\S]{0,60}(?:不需|无需|不需要)/.test(rules), `${label}: rework exemption`);
    const passRule = /(?:仅|只有)[\s\S]{0,80}通过[\s\S]{0,200}(?:靶向)?清单/;
    assert.ok(passRule.test(rules), `${label}: pass plus targeted-list condition`);
    assert.ok(/(?:必须|应当|应在|需在)[\s\S]{0,40}(?:填写|提交)[\s\S]{0,60}jev_advisory_rebuttals/.test(rules), `${label}: mandatory rebuttal submission`);
    assert.ok(/jev_advisory_rebuttals[\s\S]{0,60}(?:逐项|每个)[\s\S]{0,60}question_id/.test(rules), `${label}: rebuttal coverage association`);
    assert.ok(rules.includes("开头") && rules.includes("`-`") && rules.includes("`+`"), `${label}: note prefix prohibition`);
    assert.ok(/(?:逐项|每个)[\s\S]{0,60}question_id/.test(rules), `${label}: per-ID coverage`);
    assert.ok(/(?:禁止|不得|不要)[\s\S]{0,30}手写/.test(rules) && rules.includes("自动"), `${label}: automatic v2 marking`);
    assert.ok(rules.includes("裸概率") && /(?:隐藏|脱敏)/.test(rules), `${label}: probability redaction`);
    if (text !== role) assert.ok(!/(?:p\s*=\s*)?0\.\d/.test(rules), `${label}: bare probability leaked`);
    for (const internal of ["isHomologousAuditBinding", "activeJevRebuttalIdsForAudit", "verifyJevAdvisoryRebuttals", "archiveJevAdvisoryRebuttalsEvidence"])
      assert.ok(!rules.includes(internal), `${label}: internal function leaked`);
  };
  for (const [label, text] of [["OUTPUT_SPECS.audit", OUTPUT_SPECS.audit], ["ROLE_EXTRA_OUTPUT.audit", ROLE_EXTRA_OUTPUT.audit], ["worker audit block", worker], ["rendered rolePrompt", role], ["pre turnPrompt", pre], ["post turnPrompt", post]])
    checkRules(text, label);
  const preRules = pre.slice(pre.indexOf("若快照存在"));
  const postRules = post.slice(post.indexOf("若快照存在"));
  assert.match(preRules, /\.agent\/mailbox\/tasks\/T999-3j-jev\/report\.md/);
  assert.match(postRules, /\.agent\/mailbox\/tasks\/T999-6j-jev\/report\.md/);
  assert.ok(!preRules.includes("T999-6j-jev/report.md"), "pre must not point at final JEV report");
  assert.ok(!postRules.includes("T999-3j-jev/report.md"), "post must not point at pre JEV report");
  for (const text of [preRules, postRules]) {
    assert.ok(text.includes("独立") && text.includes("规范合同") && text.includes("源码"), "independent evidence gathering");
    assert.ok(text.includes("异构") && text.includes("清单") && text.includes("校准降级"), "explicit heterologous no-list rule");
    assert.ok(text.includes("8") && /(?:字符|≥)/.test(text), "minimum quote length");
  }
} finally { cleanup(); }
''')


def test_dynamic_real_hub_broker_allowlists_schema_and_v2_marking():
    """D04：真实 Hub/Broker 白名单、自动 v2 打标与运行时 schema 约束。"""
    probe(r'''
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { issueLaunchTicket } from "@themis/broker/ticket";
import { readDraftDeliverable } from "./packages/hub/src/turn.ts";
import { deliveredOutput } from "./packages/hub/src/delivery.ts";
import { schemaErrors } from "./packages/hub/src/schema.ts";
const schemas = resolve("../scripts/hub/schemas");
const root = mkdtempSync(join(tmpdir(), "themis-t120-protocol-"));
const row = {question_id:"claims_unsupported.D03", evidence_source:"sample.ts", evidence_quote:"const evidenceAnchor = 42;", rebuttal_note:"真实源码已实现该约束并通过测试"};
const base = {conclusion:"返工", return_to:"无", blockers:"无"};
let db;
const py = (v) => v instanceof Map ? v : Array.isArray(v) ? v.map(py) : v && typeof v === "object" ? new Map(Object.entries(v).map(([k,x]) => [k,py(x)])) : v;
async function send(review) {
  const attemptId = `att_${randomUUID()}`, taskId = "T120-4-audit-pre", sessionId = `sess_${randomUUID()}`, now = utcNow();
  const dir = join(root, randomUUID());
  for (const part of ["src","build","tmp","draft"]) mkdirSync(join(dir,part), {recursive:true});
  const draft = join(dir,"draft");
  writeFileSync(join(draft,"report.md"), "report"); writeFileSync(join(draft,"state.md"), "state");
  writeFileSync(join(draft,"review.json"), JSON.stringify(review));
  db = ControlDb.open(join(dir,"control.db"));
  const manifest = {schema_version:"2.0", launch_id:`lch_${randomUUID()}`, project_id:"p", task_id:taskId, attempt_id:attemptId, worker_name:"audit-sonnet", role:"auditor", attempt_purpose:"STAGE", session_id:sessionId, phase:"AUDIT_PRE", stage_revision:1, state_version:2, kernel_epoch:"epoch", fence:1, config_revision:1, policy_sha256:sha256Prefixed("p"), prompt_artifact_id:"a", context_artifact_ids:[], source_manifest_sha256:sha256Prefixed("s"), role_tools:[...V2_TOOLS], read_roots:["src","build","tmp","draft"], write_rules:[{root:"draft",pattern:"**",actions:["create"]}], deny_rules:[], backend_profile:"TOOLS_ONLY", provider_ref:"loopback-sse", model_id:"v", requested_thinking_level:"off", degradation_policy:"reject", limits:{timeout_ms:60000,command_timeout_ms:10000,memory_limit_bytes:536870912,pids_limit:32,max_tool_calls:64,max_inference_calls:16,log_limit_bytes:1048576,total_log_limit_bytes:4194304,context_budget_tokens:32000,output_budget_tokens:4096}, inbox_msg_ids:[], carry_source:null, runner_profiles:{}};
  const sha = sha256Prefixed(canonicalJson(manifest));
  db.db.prepare("INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', 'AUDIT_PRE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)").run(taskId,manifest.policy_sha256,now,now);
  db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'auditor', ?)").run(sessionId,taskId,now);
  db.db.prepare("INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w_audit', 'auditor', 'AUDIT_PRE', 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)").run(attemptId,taskId,sessionId,Math.floor(performance.now())+60000,sha,sha256Prefixed("ws"),now);
  const adj = new BrokerAdjudicator({controlDb:db,repoRoot:dir,kernelEpoch:"epoch",hubSchemasDir:schemas});
  adj.registerAttempt({manifest,launchManifestSha256:sha,roots:{src:join(dir,"src"),build:join(dir,"build"),tmp:join(dir,"tmp"),draft},turnDeadlineMonoMs:Math.floor(performance.now())+60000,requireRoleSchemaValidation:true});
  const peer = {clientPid:process.pid,processStartId:"t120"};
  const ticket = issueLaunchTicket(db,{attemptId,kernelEpoch:"epoch",grantManifestSha256:sha});
  const boot = await adj.handleRpc("worker.bootstrap",{ticket:ticket.plaintextToken,pid:process.pid,process_start_id:"t120",launch_manifest_sha256:sha},peer);
  assert.equal("error" in boot,false);
  const result = await adj.handleRpc("worker.tool",{attempt_id:attemptId,kernel_epoch:"epoch",fence:1,call_id:"c",accepted_response_id:"r",call_index:0,operation_key:`op_${randomUUID()}`,tool:"mail_send",arguments:{to:"womovie-c8",kind:"DELIVERY",disposition:"DELIVERED",summary:"ok",verification:"ok",deviation:"无",decision_needed:"无",evidence_ids:[],in_reply_to:null,candidate_manifest_sha256:null,commit_oid:null}},peer);
  const terminal = db.getTerminalOutboxMessage(attemptId);
  const body = terminal && typeof terminal.body_json === "string" ? terminal.body_json : null;
  db.close(); db = null;
  return {dir,draft,result,body};
}
try {
  const mail = JSON.stringify({kind:"DELIVERY",summary:"audit"});
  const hubRead = (text,dir=root) => { mkdirSync(join(dir,"draft"),{recursive:true}); writeFileSync(join(dir,"draft","report.md"),"report"); writeFileSync(join(dir,"draft","state.md"),"state"); writeFileSync(join(dir,"draft","review.json"),text); return readDraftDeliverable("auditor",join(dir,"draft"),mail,dir); };
  const valid = {...base,jev_advisory_rebuttals:[row]};
  const hubOut = hubRead(JSON.stringify(valid));
  assert.ok(hubOut instanceof Map);
  assert.equal(hubOut.get("review_schema_v2"),true);
  assert.deepEqual(hubOut.get("jev_advisory_rebuttals"),[new Map(Object.entries(row))]);
  assert.deepEqual(deliveredOutput("audit",hubOut),[hubOut,null]);
  for (const bad of [{...valid,review_schema_v2:true},{...valid,jev_advisory_rebuttals:null},{...valid,jev_advisory_rebuttals:{}}]) assert.equal(hubRead(JSON.stringify(bad)),null);
  const broker = await send(valid);
  assert.equal(broker.result.result.ok,true,JSON.stringify(broker.result));
  const brokerHub = readDraftDeliverable("auditor",broker.draft,broker.body,broker.dir);
  assert.equal(brokerHub.get("review_schema_v2"),true);
  assert.deepEqual(brokerHub.get("jev_advisory_rebuttals"),[new Map(Object.entries(row))]);
  for (const bad of [{...valid,review_schema_v2:true},{...valid,jev_advisory_rebuttals:null},{...valid,jev_advisory_rebuttals:"x"}]) {
    const rejected = await send(bad);
    assert.equal(rejected.result.result.ok,false,JSON.stringify(bad));
    assert.ok(rejected.result.result.error.message.includes("draft/review.json"));
  }
  const schema = py(JSON.parse(readFileSync(join(schemas,"audit.json"),"utf8")));
  const reb = (changes={}) => py({...row,...changes});
  const delivery = (r) => py({letter:py({type:"交付",in_reply_to:"m",摘要:"ok",提交:"无",验证:"无",偏离:"无",需协调人决定:"无",下游须知:"无",证据:"无",结论:"返工",退回:"无",阻塞项:"无"}),report:"report",state:"state",jev_advisory_rebuttals:[r]});
  assert.deepEqual(schemaErrors(schema,delivery(reb())),[]);
  for (const changes of [{question_id:"x"},{question_id:"bad id"},{question_id:"a".repeat(121)},{evidence_source:""},{evidence_source:"a".repeat(261)},{evidence_quote:"short"},{evidence_quote:"a".repeat(301)},{rebuttal_note:"short"},{rebuttal_note:"a".repeat(241)},{extra_field:"forbidden"}])
    assert.ok(schemaErrors(schema,delivery(reb(changes))).length>0,JSON.stringify(changes));
  for (const key of ["question_id","evidence_source","evidence_quote","rebuttal_note"]) { const r=reb(); r.delete(key); assert.ok(schemaErrors(schema,delivery(r)).length>0); }
} finally { if (db) db.close(); rmSync(root,{recursive:true,force:true}); }
''')
