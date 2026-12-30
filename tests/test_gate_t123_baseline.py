r"""T123 E3 黑盒基准：未完成 DoD 蒸馏、DOD_EVIDENCE 反查与双轨遗留直通。

只调用合同冻结的公开入口；目标新导出在动态用例内部导入。
"""

import re
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
TOMBSTONE = "ts/packages/hub/src/tombstone.ts"
PROMPT = "ts/packages/hub/src/prompt.ts"
RUNEXEC = "ts/packages/hub/src/runexec.ts"
TITLE = "## 最新 attempt 未完成与证据失配 DoD 映射（供蒸馏 tombstone 或返工聚焦，内核）"
GUIDE = "- 蒸馏 `draft/tombstone.json` 时，若失败源于未完成条款或报告证据失配，`falsified_approaches[].failed_check_id` 可填 `\"DOD_EVIDENCE\"` 并引用下方或 `executor-report.json` 中的原文子串："
LEFTOVER_TITLE = "### 上一轮遗留未完成与证据失配 DoD 清单（内核自动提取，本轮须逐项闭合）"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def probe(source):
    return run_bun_probe(source, cwd=str(TS), timeout=120)


def test_static_public_surface_and_consumer_wiring():
    """D01/D02/D05：冻结签名存在，三处消费入口真实接线。"""
    tombstone = read_rel(TOMBSTONE)
    assert re.search(
        r"export\s+function\s+formatUnfinishedDodMapLines\s*\(\s*unfinishedDodMap\s*:\s*PyDict\s*\)\s*:\s*string\[\]",
        tombstone,
    ), "PS-1 精确签名"
    assert re.search(
        r"import\s+(?:type\s+)?\{[^}]*\bauditDodEvidenceMap\b[^}]*\}\s*from\s*[\"']\./dod-evidence\.ts[\"']",
        tombstone, re.S,
    ), "tombstone 必须接入真实审计器"
    assert re.search(r"""failedCheckId\s*===\s*["']DOD_EVIDENCE["']""", tombstone), "DOD_EVIDENCE 分支"
    assert "record.set(\"unfinished_dod_map\"" in tombstone, "PS-2 校验后派生键"
    prompt = read_rel(PROMPT)
    runexec = read_rel(RUNEXEC)
    for text in (prompt, runexec):
        assert re.search(
            r"import\s+(?:type\s+)?\{[^}]*\bformatUnfinishedDodMapLines\b[^}]*\}\s*from\s*[\"']\./tombstone\.ts[\"']",
            text, re.S,
        ), "共享格式化器必须从 tombstone 接入"
    assert TITLE in prompt
    assert LEFTOVER_TITLE in runexec, "遗留小节标题属于 runexec 合同注入"
    normalized_prompt = prompt.replace(chr(92) + "`", "`").replace(chr(92) + '"', '"')
    assert GUIDE in normalized_prompt, "D02 指引行（还原 TS 模板字符串转义）"
    assert "resolveTombstoneUnfinishedLines" in runexec


FORMAT_PROBE = r'''
import assert from "node:assert/strict";
import { formatUnfinishedDodMapLines } from "./packages/hub/src/tombstone.ts";
const CR = String.fromCharCode(13), LF = String.fromCharCode(10), TAB = String.fromCharCode(9);
const entry = (values) => new Map(Object.entries(values));
const map = new Map([
  ["D02", entry({ status: "blocked", impl_location: ` pkg/a.ts${CR}${LF}${TAB}L7 `, test_name: `tests/a.test.ts::case${CR}next`,
    failed_checks: ["V02", 42, "", ` V99${LF}missing `], local_result: ` need${CR}work `, warnings: [" warn one ", 7, "", `warn${LF}two`] })],
  ["D03", entry({ status: 99, impl_location: {}, test_name: null, failed_checks: "V02", local_result: false, warnings: [null, ""] })],
  ["D04", null],
]);
const before = new Map([...map].map(([id, value]) => [id, value instanceof Map ? new Map(value) : value]));
assert.deepEqual(formatUnfinishedDodMapLines(new Map()), []);
for (const value of [null, undefined, "bad", 42, []]) assert.deepEqual(formatUnfinishedDodMapLines(value), []);
const lines = formatUnfinishedDodMapLines(map);
assert.equal(lines.length, 3);
assert.equal(lines[0], "- D02 [blocked] impl=pkg/a.ts L7 | test=tests/a.test.ts::case next | 失败/缺失检查=V02, V99 missing | 详情=need work；告警：warn one；warn two");
assert.equal(lines[1], "- D03 [not_done] impl=未填 | test=未填 | 失败/缺失检查=无 | 详情=无");
assert.equal(lines[2], "- D04 [not_done] impl=未填 | test=未填 | 失败/缺失检查=无 | 详情=无");
assert.ok(lines.every((line) => !line.includes(CR) && !line.includes(LF)));
assert.deepEqual(map, before, "formatter must not mutate its input");
const long = "x".repeat(500);
assert.ok(formatUnfinishedDodMapLines(new Map([["D05", entry({ local_result: long })]])).at(0).includes(long));
const nested = entry({ local_result: "safe", failed_checks: ["V01"], warnings: ["w"] });
const outer = new Map([["D05", nested]]);
const outerBefore = new Map([["D05", new Map(nested)]]);
formatUnfinishedDodMapLines(outer);
assert.deepEqual(outer, outerBefore, "nested values must not mutate");
const symbol = Symbol("id");
assert.ok(formatUnfinishedDodMapLines(new Map([[symbol, entry({})]])).at(0).startsWith("- Symbol(id) [not_done]"));
'''


def test_dynamic_formatter_exact_fields_fold_and_purity():
    """D01：真实导出逐字段、降级、CR/LF 折叠、插入顺序与纯函数。"""
    probe(FORMAT_PROBE)


FIXTURE_SETUP = r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { Engine } from "@themis/hub/engine";
import { turnPrompt } from "@themis/hub/prompt";
import { formatUnfinishedDodMapLines, validateTombstone } from "@themis/hub/tombstone";
import { auditDodEvidenceMap } from "@themis/hub/dod-evidence";
import { STAGE_ORDER } from "@themis/hub/constants";
const roots: string[] = [];
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text, "utf8"); };
const writeJson = (path, value) => write(path, JSON.stringify(value, (_k, v) => v instanceof Map ? Object.fromEntries(v) : v));
const map = (entries) => new Map(entries);
const py = (value) => value instanceof Map ? new Map([...value].map(([k, v]) => [k, py(v)]))
  : Array.isArray(value) ? value.map(py) : value && typeof value === "object" ? new Map(Object.entries(value).map(([k, v]) => [k, py(v)])) : value;
const snapshot = (value) => JSON.stringify(value, (_k, v) => typeof v === "bigint" ? v.toString() : v instanceof Map ? [...v] : v);
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "themis-t123-")); roots.push(root);
  mkdirSync(join(root, "pkg"), { recursive: true });
  write(join(root, "pkg", "base.ts"), "export function alpha(): string { return 'ALPHA_SENTINEL'; }\nexport const omega = 7;\n");
  write(join(root, "README.md"), "# T123 fixture\n"); write(join(root, ".gitignore"), ".agent/\n");
  git(root, "init", "-q"); git(root, "config", "user.email", "probe@example.invalid"); git(root, "config", "user.name", "T123 probe");
  git(root, "add", "-A"); git(root, "commit", "-qm", "base"); const base = git(root, "rev-parse", "HEAD");
  const hub = new Hub(root); hub.ensure();
  const run = join(root, ".agent", "runs", "t123", "attempt-001"); mkdirSync(run, { recursive: true });
  writeJson(join(run, "contract.json"), { definition_of_done: [
    { id: "D01", text: "finish alpha" }, { id: "D02", text: "finish omega", evidence: ["command"] },
  ] });
  writeJson(join(root, ".agent", "plans", "t123.json"), { definition_of_done: [{ id: "D01", text: "finish alpha" }, { id: "D02", text: "finish omega", evidence: ["command"] }] });
  writeJson(join(run, "scope.json"), { files: [], violations: [] }); write(join(run, "candidate.patch"), "");
  writeJson(join(run, "meta.json"), { plan_version: 1, base_sha: base }); writeJson(join(run, "state.json"), { state: "NEEDS_REVIEW" });
  mkdirSync(join(run, "checks", "01"), { recursive: true });
  writeJson(join(run, "checks", "01", "checks.json"), { results: [{ id: "V01", status: "failed" }] });
  write(join(run, "checks", "01", "item.log"), "real failed check\n");
  const stages = new Map(); for (const suffix of STAGE_ORDER) stages.set(suffix, new Map([["status", suffix === "2-contract" ? "delivered" : "failed"]]));
  const ts: PyDict = new Map<string, PyValue>([
    ["task", "T123"], ["contract_task", "t123"], ["title", "t123"], ["tier", "L2"], ["status", "active"], ["base_head", base],
    ["contract", new Map<string, PyValue>([["key", "t123"], ["version", 1n], ["written_version", 1n], ["dispatched", false]])],
    ["oracle", new Map<string, PyValue>([["sha", base], ["files", []]])],
    ["exec", new Map<string, PyValue>([["run_dir", run], ["check_ok", false]])], ["audit_pre", new Map()], ["audit_post", new Map()],
    ["stages", stages], ["gate_post", new Map()], ["jev", new Map()], ["notes", []], ["reworks", new Map()],
  ]);
  return { root, hub, run, base, ts };
}
const reportEntry = (id, extra = {}) => ({ dod_id: id, status: "not_done", impl_location: "pkg/base.ts:L1-L1#alpha",
  test_name: "tests/a.test.ts::case", check_ids: ["V01"], local_result: "evidence remains", ...extra });
const unfinishedReport = () => ({ note: "DOD_REPORT_SENTINEL", dod_evidence_map: [
  reportEntry("D02", { local_result: "need\r\nwork" }),
  reportEntry("D03", { status: "done", check_ids: ["V02"], local_result: "claimed done" }),
] });
function putReport(f, report) {
  writeJson(join(f.run, "executor-report.json"), report);
  const [md] = [join(f.root, ".agent", "plans", "t123.v1.md")];
  const audited = auditDodEvidenceMap(f.hub, f.ts, f.run);
  assert.ok(audited.unfinishedDodMap.size > 0, "fixture must produce real unfinished DoD evidence");
  return { audited, lines: formatUnfinishedDodMapLines(audited.unfinishedDodMap), md };
}
const rawTombstone = (quote = "DOD_REPORT_SENTINEL") => new Map<string, PyValue>([
  ["schema_version", "themis.tombstone.v1"], ["task_id", "T123"], ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
  ["falsified_approaches", [new Map<string, PyValue>([["attempt", "attempt-001"], ["what_was_tried", "assumed clauses complete"],
    ["failed_check_id", "DOD_EVIDENCE"], ["evidence_quote", quote]])]], ["overlooked_repo_anchors", []],
]);
function contractMarkdown(base) {
  return [
    "# TASK: t123", "", "## Identity", "- plan_version: 1", `- base_sha: ${base}`, "- repository: ThemisTally", "- risk_level: medium",
    "- authorized_actions: local_edit, local_test", "- integration_actions: local_branch, merge", "- executor: stepfun/step-5 · thinking high", "",
    "## Goal", "Deliver the tombstone DoD loop.", "", "## Non-goals", "- 不改动无关文件。", "",
    "## Repository facts", "- `pkg/base.ts` exports alpha.", "", "## Scope",
    "- allowed_modified_files:", "  - pkg/base.ts", "- allowed_new_files: 无", "- allowed_deleted_files: 无",
    "- forbidden_paths:", "  - tests/test_gate_t123_*.py", "- dependency_changes: forbidden", "",
    "## Behavior contract", "- 未完成条款必须直通下一轮。", "", "## Steps", "1. 实现并验证。", "",
    "## Validation commands", "- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t123_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0", "",
    "## Definition of done", "- D01：未完成条款直通；证据：G01；目的：避免漏项", "", "## Stop conditions",
    "- 任一必要检查失败且原因不明时停止。", "", "## Budget", "- max_attempts_total: 4",
    "- max_wall_seconds_per_attempt: 600", "- max_wall_seconds_total: 2400", "",
    "## Report back", "- 按合同汇报每条 DoD 证据。", "", "## Forbidden", "- 禁止修改门禁测试。", "",
    "## Repo navigation", "> 以下代码定位由内核在基线经原文唯一性反查自动生成。", "",
    "- NAV-1 [CALL_CHAIN_ENTRY] `pkg/base.ts`:L1-L1 — 调用链入口定位说明（锚点：`export function alpha(): string { return 'ALPHA_SENTINEL'; }`）", "",
  ].join("\n");
}
'''


def test_dynamic_prompt_isolated_section_failure_rework_and_empty():
    """D02：失败/返工独立触发，旧标题隔离，空映射不加空节。"""
    probe(FIXTURE_SETUP + r'''
const TITLE = "## 最新 attempt 未完成与证据失配 DoD 映射（供蒸馏 tombstone 或返工聚焦，内核）";
const GUIDE = "- 蒸馏 `draft/tombstone.json` 时，若失败源于未完成条款或报告证据失配，`falsified_approaches[].failed_check_id` 可填 `\"DOD_EVIDENCE\"` 并引用下方或 `executor-report.json` 中的原文子串：";
const f = fixture(); const { lines } = putReport(f, unfinishedReport());
const render = () => turnPrompt(f.hub, f.ts, "womovie-c8", "T123", [], f.root);
const failed = render();
assert.ok(failed.includes("## 执行端收敛分析（内核）"));
assert.ok(failed.includes(TITLE)); assert.ok(failed.includes(GUIDE));
for (const line of lines) assert.ok(failed.includes(line), line);
(f.ts.get("exec") as Map<string, PyValue>).set("check_ok", true);
(f.ts.get("audit_post") as Map<string, PyValue>).set("verdict", "返工");
const rework = render();
assert.ok(rework.includes(TITLE)); assert.ok(rework.includes(GUIDE));
assert.ok(!rework.includes("执行端收敛分析"), "T106 title isolation");
for (const line of lines) assert.ok(rework.includes(line), line);
(f.ts.get("audit_post") as Map<string, PyValue>).set("verdict", "通过");
const clean = render(); assert.ok(!clean.includes(TITLE)); assert.ok(!clean.includes("执行端收敛分析"));
(f.ts.set("audit_post", new Map())); assert.ok(!render().includes(TITLE));
(f.ts.set("exec", new Map([["check_ok", true]]))); assert.ok(!render().includes(TITLE));
const g = fixture(); const empty = turnPrompt(g.hub, g.ts, "womovie-c8", "T123", [], g.root);
assert.ok(!empty.includes(TITLE), "missing report must not create an empty section");
writeJson(join(g.run, "checks", "01", "checks.json"), { results: [{ id: "V01", status: "passed" }] });
write(join(g.root, "pkg", "base.test.ts"), "export const covered = true;\n");
git(g.root, "add", "pkg/base.test.ts"); git(g.root, "commit", "-qm", "clean test evidence");
(g.ts.get("oracle") as Map<string, PyValue>).set("sha", git(g.root, "rev-parse", "HEAD"));
writeJson(join(g.run, "executor-report.json"), { dod_evidence_map: [
  reportEntry("D01", { status: "done", impl_location: "pkg/base.ts:L1-L1#alpha", test_name: "pkg/base.test.ts::case" }),
  reportEntry("D02", { status: "done", impl_location: "pkg/base.ts:L2-L2#omega", test_name: "pkg/base.test.ts::case" }),
] });
assert.equal(auditDodEvidenceMap(g.hub, g.ts, g.run).unfinishedDodMap.size, 0, "fixture must be a genuinely clean audit");
assert.deepEqual(auditDodEvidenceMap(g.hub, g.ts, g.run).warnings, [], "clean fixture must not carry evidence warnings");
assert.ok(!turnPrompt(g.hub, g.ts, "womovie-c8", "T123", [], g.root).includes(TITLE), "empty audit map must not create a section");
for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
''')


def test_dynamic_dod_evidence_lookup_derived_map_and_archive():
    """D03/D04/D07：报告/摘要反查、拒收边界、条件派生与真实归档。"""
    probe(FIXTURE_SETUP + r'''
const f = fixture(); const { audited, lines } = putReport(f, unfinishedReport());
const tsBefore = snapshot(f.ts), raw = rawTombstone(); const rawBefore = snapshot(raw);
const [record, reason] = validateTombstone(f.hub, f.ts, "5-exec", raw);
assert.equal(reason, null); assert.ok(record instanceof Map);
const attached = record!.get("unfinished_dod_map");
assert.ok(attached instanceof Map); assert.deepEqual([...attached.keys()], [...audited.unfinishedDodMap.keys()]);
assert.equal(attached.size, audited.unfinishedDodMap.size);
const first = attached.get("D02") as Map<string, PyValue>;
assert.deepEqual([...first.keys()], ["status", "contract_text", "impl_location", "test_name", "failed_checks", "local_result", "warnings"]);
assert.equal(first.get("local_result"), audited.unfinishedDodMap.get("D02").get("local_result"));
assert.equal(first.get("local_result"), "need\r\nwork", "derived map preserves the auditor's raw local_result");
assert.equal(lines[1], "- D02 [not_done] impl=pkg/base.ts:L1-L1#alpha | test=tests/a.test.ts::case | 失败/缺失检查=V01 | 详情=need work");
assert.ok(lines.every((line) => !line.includes(String.fromCharCode(13)) && !line.includes(String.fromCharCode(10))));
assert.ok(first.get("warnings") instanceof Array);
assert.equal(snapshot(f.ts), tsBefore); assert.equal(snapshot(raw), rawBefore);
const archive = await new Engine(f.hub).archiveTombstoneEvidence(f.ts, record!);
const archived = JSON.parse(readFileSync(join(f.root, archive), "utf8"));
assert.ok(archived.evidence_path); assert.ok(!(archived.unfinished_dod_map instanceof Map));
assert.equal(typeof archived.unfinished_dod_map, "object");
assert.ok(archived.unfinished_dod_map.D02); assert.deepEqual(archived.unfinished_dod_map.D02.failed_checks, ["V01"]);
assert.ok(archived.unfinished_dod_map.D02.warnings instanceof Array);
const [fromSummary, summaryReason] = validateTombstone(f.hub, f.ts, "5-exec", rawTombstone("失败/缺失检查=V01"));
assert.equal(summaryReason, null); assert.ok(fromSummary instanceof Map);
assert.ok(lines.some((line) => line.includes("失败/缺失检查=V01")));
const [fake, fakeReason] = validateTombstone(f.hub, f.ts, "5-exec", rawTombstone("invented evidence sentence"));
assert.equal(fake, null);
assert.equal(fakeReason, "falsified_approaches[0].evidence_quote 在 DOD_EVIDENCE 语料中未找到");
const unknownRaw = rawTombstone(); (unknownRaw.get("falsified_approaches") as PyDict[])[0]!.set("failed_check_id", "UNKNOWN");
const [, unknownWhy] = validateTombstone(f.hub, f.ts, "5-exec", unknownRaw);
assert.ok(unknownWhy!.includes("在 attempt 的检查中未找到失败项"));
const withInput = rawTombstone(); withInput.set("unfinished_dod_map", new Map());
const [extra, extraWhy] = validateTombstone(f.hub, f.ts, "5-exec", withInput);
assert.equal(extra, null); assert.ok(extraWhy!.includes("tombstone 含多余字段 unfinished_dod_map"));
const empty = fixture(); const [, emptyWhy] = validateTombstone(empty.hub, empty.ts, "5-exec", rawTombstone("anything"));
assert.equal(emptyWhy, "falsified_approaches[0] DOD_EVIDENCE 语料为空");
writeJson(join(empty.run, "contract.json"), { definition_of_done: [] });
writeJson(join(empty.root, ".agent", "plans", "t123.json"), { definition_of_done: [] });
write(join(empty.run, "executor-report.json"), "");
const [, emptyFileWhy] = validateTombstone(empty.hub, empty.ts, "5-exec", rawTombstone("anything"));
assert.equal(emptyFileWhy, "falsified_approaches[0] DOD_EVIDENCE 语料为空");
write(join(empty.run, "executor-report.json"), "{}\n");
const [, emptyObjectWhy] = validateTombstone(empty.hub, empty.ts, "5-exec", rawTombstone("anything"));
assert.equal(emptyObjectWhy, "falsified_approaches[0].evidence_quote 在 DOD_EVIDENCE 语料中未找到", "{} is a non-empty corpus, not empty evidence");
write(join(empty.run, "executor-report.json"), "abcde\n");
const [fiveRecord, fiveWhy] = validateTombstone(empty.hub, empty.ts, "5-exec", rawTombstone("abcde"));
assert.equal(fiveRecord, null);
assert.equal(fiveWhy, "falsified_approaches[0].evidence_quote 在 DOD_EVIDENCE 语料中未找到", "5 normalized code points are below the minimum");
write(join(empty.run, "executor-report.json"), "abcdef\n");
const [sixRecord, sixWhy] = validateTombstone(empty.hub, empty.ts, "5-exec", rawTombstone("abcdef"));
assert.equal(sixWhy, null); assert.ok(sixRecord instanceof Map, "6 normalized code points must match");
const trackA = fixture(); const { audited: trackAAudit } = putReport(trackA, unfinishedReport());
write(join(trackA.root, ".agent", "mailbox", "tasks", "T123-2-contract", "report.md"), "TRACK_A_REPORT_SENTINEL\n");
const [trackARecord, trackAWhy] = validateTombstone(trackA.hub, trackA.ts, "2-contract", rawTombstone("TRACK_A_REPORT_SENTINEL"));
assert.equal(trackAWhy, null, "valid track-A report quote must pass");
assert.ok(trackARecord instanceof Map);
assert.ok(trackAAudit.unfinishedDodMap.size > 0, "fixture must prove latest attempt has a non-empty audit map");
assert.ok(!trackARecord!.has("unfinished_dod_map"), "track A must not derive unfinished_dod_map");
const clean = fixture(); writeJson(join(clean.run, "executor-report.json"), { note: "nothing unfinished" });
const [cleanRecord, cleanWhy] = validateTombstone(clean.hub, clean.ts, "5-exec", rawTombstone("nothing unfinished"));
assert.equal(cleanWhy, null); assert.ok(!cleanRecord!.has("unfinished_dod_map"));
const cleanExec = clean.ts.get("exec") as Map<string, PyValue>; cleanExec.set("run_dir", join(clean.root, "missing-attempt"));
const [missingDirRecord, missingDirWhy] = validateTombstone(clean.hub, clean.ts, "5-exec", rawTombstone("nothing unfinished"));
assert.equal(missingDirWhy, null); assert.ok(!missingDirRecord!.has("unfinished_dod_map"));
const noExec = fixture(); noExec.ts.set("exec", new Map()); putReport(noExec, unfinishedReport());
const [fallbackRecord, fallbackWhy] = validateTombstone(noExec.hub, noExec.ts, "5-exec", rawTombstone("DOD_REPORT_SENTINEL"));
assert.equal(fallbackWhy, null); assert.ok((fallbackRecord!.get("unfinished_dod_map") as Map).size > 0, "contract_task fallback must find latest attempt");
const noTask = fixture(); putReport(noTask, unfinishedReport()); noTask.ts.set("exec", new Map()); noTask.ts.set("contract_task", "");
mkdirSync(join(noTask.root, ".agent", "runs", "attempt-001"), { recursive: true });
noTask.ts.set("audit_history", [new Map([["blockers", "AUDIT_EMPTY_TASK_SENTINEL"]])]);
const noTaskRaw = rawTombstone("AUDIT_EMPTY_TASK_SENTINEL"); (noTaskRaw.get("falsified_approaches") as PyDict[])[0]!.set("failed_check_id", "AUDIT");
const [noTaskRecord, noTaskWhy] = validateTombstone(noTask.hub, noTask.ts, "5-exec", noTaskRaw);
assert.equal(noTaskWhy, null); assert.ok(!noTaskRecord!.has("unfinished_dod_map"), "empty contract_task must not scan all runs");
for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
''')


REAL_DEPS_PROBE = r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { REAL_EXEC_DEPS, startRework, startTombstoneReset } from "@themis/hub/runexec";
import { runPd } from "@themis/hub/runpd";
import { STAGE_ORDER } from "@themis/hub/constants";
const roots: string[] = [];
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text, "utf8"); };
const writeJson = (path, value) => write(path, JSON.stringify(value));
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "themis-t123-rework-")); roots.push(root);
  mkdirSync(join(root, "pkg"), { recursive: true });
  write(join(root, "pkg", "base.ts"), "export function alpha(): string { return 'ALPHA_SENTINEL'; }\nexport const omega = 7;\n");
  write(join(root, "README.md"), "# T123 fixture\n"); write(join(root, ".gitignore"), ".agent/\n");
  git(root, "init", "-q"); git(root, "config", "user.email", "probe@example.invalid"); git(root, "config", "user.name", "T123 probe");
  git(root, "add", "-A"); git(root, "commit", "-qm", "base"); const base = git(root, "rev-parse", "HEAD");
  const hub = new Hub(root); hub.ensure();
  const run = join(root, ".agent", "runs", "t123", "attempt-001"); mkdirSync(run, { recursive: true });
  writeJson(join(run, "meta.json"), { plan_version: 1, base_sha: base }); writeJson(join(run, "state.json"), { state: "NEEDS_REVIEW" });
  writeJson(join(run, "contract.json"), { definition_of_done: [{ id: "D02", text: "finish omega", evidence: ["command"] }] });
  writeJson(join(run, "scope.json"), { files: [], violations: [] }); write(join(run, "candidate.patch"), "");
  mkdirSync(join(run, "checks", "01"), { recursive: true });
  writeJson(join(run, "checks", "01", "checks.json"), { results: [{ id: "V01", status: "failed" }] });
  write(join(run, "checks", "01", "item.log"), "real failed check\n");
  writeJson(join(run, "executor-report.json"), { note: "PREVIOUS_ATTEMPT_SENTINEL", dod_evidence_map: [{ dod_id: "D02", status: "not_done",
    impl_location: "pkg/base.ts:L1-L1#alpha", test_name: "tests/a.test.ts::case", check_ids: ["V01"], local_result: "remain open" }] });
  write(join(root, "pkg", "candidate.ts"), "export const candidate = 1;\n"); git(root, "add", "-A"); git(root, "commit", "-qm", "candidate"); const tip = git(root, "rev-parse", "HEAD");
  const md = join(root, ".agent", "plans", "t123.v1.md");
  const original = [
    "# TASK: t123", "", "## Identity", "- plan_version: 1", `- base_sha: ${base}`, "- repository: ThemisTally", "- risk_level: medium",
    "- authorized_actions: local_edit, local_test", "- integration_actions: local_branch, merge", "- executor: stepfun/step-5 · thinking high", "",
    "## Goal", "Deliver the tombstone DoD loop.", "", "## Non-goals", "- 不改动无关文件。", "",
    "## Repository facts", "- `pkg/base.ts` exports alpha.", "", "## Scope", "- allowed_modified_files:", "  - pkg/base.ts",
    "- allowed_new_files: 无", "- allowed_deleted_files: 无", "- forbidden_paths:", "  - tests/test_gate_t123_*.py",
    "- dependency_changes: forbidden", "", "## Behavior contract", "- 未完成条款必须直通下一轮。", "", "## Steps", "1. 实现并验证。", "",
    "## Validation commands", "- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t123_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0", "",
    "## Definition of done", "- D01：未完成条款直通；证据：G01；目的：避免漏项", "", "## Stop conditions",
    "- 任一必要检查失败且原因不明时停止。", "", "## Budget", "- max_attempts_total: 4",
    "- max_wall_seconds_per_attempt: 600", "- max_wall_seconds_total: 2400", "", "## Report back", "- 按合同汇报每条 DoD 证据。", "",
    "## Forbidden", "- 禁止修改门禁测试。", "", "## Repo navigation", "> 以下代码定位由内核在基线经原文唯一性反查自动生成。", "",
    "- NAV-1 [CALL_CHAIN_ENTRY] `pkg/base.ts`:L1-L1 — 调用链入口定位说明（锚点：`export function alpha(): string { return 'ALPHA_SENTINEL'; }`）", "",
  ].join("\n");
  write(md, original);
  write(join(root, ".agent", "plans", "t123.md"), original);
  const stages = new Map(); for (const suffix of STAGE_ORDER) stages.set(suffix, new Map([["status", suffix === "5-exec" ? "failed" : "delivered"]]));
  const ts: PyDict = new Map<string, PyValue>([
    ["task", "T123"], ["contract_task", "t123"], ["title", "t123"], ["tier", "L2"], ["status", "active"], ["base_head", base],
    ["contract", new Map<string, PyValue>([["key", "t123.v1"], ["version", 1n], ["written_version", 1n], ["dispatched", false]])],
    ["oracle", new Map<string, PyValue>([["sha", base], ["files", []]])], ["exec", new Map<string, PyValue>([["run_dir", run], ["check_ok", false]])],
    ["audit_pre", new Map()], ["audit_post", new Map()], ["stages", stages], ["gate_post", new Map()], ["jev", new Map()], ["notes", []], ["reworks", new Map()],
    ["rework_chain", [new Map<string, PyValue>([["from", "attempt-000"], ["commit", tip]])]],
  ]);
  const raw = (strategy) => new Map<string, PyValue>([["strategy", strategy], ["falsified_approaches", []], ["overlooked_repo_anchors", []],
    ...(strategy === "KEEP_REWORK_CHAIN" ? [["keep_chain_reason", "失败数严格下降"]] : [])]);
  return { root, hub, run, base, tip, ts, md, original, raw };
}
const calls: string[] = [];
const deps = { ...REAL_EXEC_DEPS, runPd: async (hub: Hub, args: readonly string[]) => {
  calls.push(args[0]!);
  if (args[0] === "verdict") return [0, ""];
  if (args[0] === "branch") return [0, "commit=" + git(hub.repo, "rev-parse", "HEAD")];
  return runPd(hub, args);
} };
const TITLE = "### 上一轮遗留未完成与证据失配 DoD 清单（内核自动提取，本轮须逐项闭合）";
const assertContract = (text) => {
  assert.ok(text.includes(TITLE)); assert.ok(text.includes("- D02 [not_done] impl=pkg/base.ts:L1-L1#alpha | test=tests/a.test.ts::case | 失败/缺失检查=V01 | 详情=remain open"));
  assert.ok(text.includes("## Repo navigation")); assert.ok(text.includes("export function alpha(): string { return 'ALPHA_SENTINEL'; }"));
};
'''


def test_dynamic_reset_raw_pending_fallback_real_revalidation():
    """D05/D08：ORACLE raw pending 从 previous 回退，真实合同重校验后消费。"""
    probe(REAL_DEPS_PROBE + r'''
calls.length = 0;
const f = fixture(); const pending = f.raw("ORACLE_RESET_WITH_TOMBSTONE"); f.ts.set("pending_tombstone", pending);
const problem = await startTombstoneReset(f.hub, f.ts, deps);
assert.equal(problem, null);
const text = readFileSync(f.md, "utf8");
assert.ok(text.includes("## Tombstone（负空间墓志铭，内核校验注入）")); assertContract(text);
assert.ok(!f.ts.has("pending_tombstone")); assert.ok(!f.ts.has("rework_chain"));
assert.ok(calls.includes("derive-json")); assert.ok(calls.includes("validate"));
assert.ok(!pending.has("unfinished_dod_map"), "ORACLE pending remains raw");
for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
''')


def test_dynamic_rework_attached_priority_and_non_map_fallback():
    """D05/D08：attached 优先；raw/非 Map 回退 previous，真实重校验通过。"""
    probe(REAL_DEPS_PROBE + r'''
const attached = new Map<string, PyValue>([["D99", new Map<string, PyValue>([
  ["status", "blocked"], ["contract_text", "attached only"], ["impl_location", "pkg/attached.ts:L1-L1"],
  ["test_name", "tests/attached.test.ts::case"], ["failed_checks", ["V99"]], ["local_result", "ATTACHED_ONLY_SENTINEL"], ["warnings", []],
])]]);
const keep = fixture(); const pending = keep.raw("KEEP_REWORK_CHAIN"); pending.set("unfinished_dod_map", attached); keep.ts.set("pending_tombstone", pending);
calls.length = 0;
const keepProblem = await startRework(keep.hub, keep.ts, keep.run, "failed", deps);
assert.equal(keepProblem, null);
const keepText = readFileSync(keep.md, "utf8");
assert.ok(keepText.includes("### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）")); assert.ok(keepText.includes(TITLE));
assert.ok(keepText.includes("- D99 [blocked] impl=pkg/attached.ts:L1-L1 | test=tests/attached.test.ts::case | 失败/缺失检查=V99 | 详情=ATTACHED_ONLY_SENTINEL"));
assert.ok(!keepText.includes("- D02 [not_done]"), "attached non-empty map must win without rereading disk");
assert.ok(keepText.includes("## Repo navigation")); assert.ok(!keep.ts.has("pending_tombstone"));
assert.ok(calls.includes("derive-json")); assert.ok(calls.includes("validate"));
for (const [mode, attachedValue] of [["missing", undefined], ["non-map", "not-a-map"], ["empty-map", new Map()]] as const) {
  const f = fixture(); const raw = f.raw("KEEP_REWORK_CHAIN");
  if (attachedValue !== undefined) raw.set("unfinished_dod_map", attachedValue);
  f.ts.set("pending_tombstone", raw);
  const problem = await startRework(f.hub, f.ts, f.run, "failed", deps);
  assert.equal(problem, null, mode); assertContract(readFileSync(f.md, "utf8"));
  assert.ok(!f.ts.has("pending_tombstone"));
}
for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
''')


def test_dynamic_empty_leftovers_and_failed_revalidation_atomicity():
    """D05/D08：无遗留不加空节；校验失败保留 pending 与返工链。"""
    probe(REAL_DEPS_PROBE + r'''
for (const route of ["reset", "rework"] as const) {
  const f = fixture(); rmSync(join(f.run, "executor-report.json"));
  const raw = f.raw(route === "reset" ? "ORACLE_RESET_WITH_TOMBSTONE" : "KEEP_REWORK_CHAIN"); f.ts.set("pending_tombstone", raw);
  const problem = route === "reset" ? await startTombstoneReset(f.hub, f.ts, deps) : await startRework(f.hub, f.ts, f.run, "failed", deps);
  assert.equal(problem, null, route);
  const text = readFileSync(f.md, "utf8"); assert.ok(!text.includes(TITLE), route); assert.ok(text.includes("## Repo navigation"));
}
const bad = fixture(); bad.ts.set("pending_tombstone", bad.raw("ORACLE_RESET_WITH_TOMBSTONE"));
const chainBefore = JSON.stringify(bad.ts.get("rework_chain"));
const failureDeps = { ...deps, revalidateContract: async () => ["invalid contract"] };
const problem = await startTombstoneReset(bad.hub, bad.ts, failureDeps);
assert.ok(problem!.includes("invalid contract")); assert.ok(bad.ts.has("pending_tombstone"));
assert.equal(JSON.stringify(bad.ts.get("rework_chain")), chainBefore);
for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
''')
