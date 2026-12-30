import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { STAGE_ORDER } from "../src/constants.ts";
import { auditDodEvidenceMap } from "../src/dod-evidence.ts";
import { Engine } from "../src/engine.ts";
import { Hub } from "../src/mailbox.ts";
import { turnPrompt } from "../src/prompt.ts";
import { runPd } from "../src/runpd.ts";
import { REAL_EXEC_DEPS, startRework, startTombstoneReset } from "../src/runexec.ts";
import { formatUnfinishedDodMapLines, validateTombstone } from "../src/tombstone.ts";

await initFileAttributes();
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const TITLE = "## 最新 attempt 未完成与证据失配 DoD 映射（供蒸馏 tombstone 或返工聚焦，内核）";
const LEFTOVER_TITLE = "### 上一轮遗留未完成与证据失配 DoD 清单（内核自动提取，本轮须逐项闭合）";
const GUIDE = "- 蒸馏 `draft/tombstone.json` 时，若失败源于未完成条款或报告证据失配，`falsified_approaches[].failed_check_id` 可填 `\"DOD_EVIDENCE\"` 并引用下方或 `executor-report.json` 中的原文子串：";

function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
}
function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}
function writeJson(path: string, value: unknown): void {
  write(path, JSON.stringify(value));
}
function contractMarkdown(base: string): string {
  return [
    "# TASK: t123", "", "## Identity", "- plan_version: 1", `- base_sha: ${base}`, "- repository: ThemisTally", "- risk_level: medium",
    "- authorized_actions: local_edit, local_test", "- integration_actions: local_branch, merge", "- executor: stepfun/step-5 · thinking high", "",
    "## Goal", "Deliver the tombstone DoD loop.", "", "## Non-goals", "- 不改动无关文件。", "",
    "## Repository facts", "- `pkg/base.ts` exports alpha.", "", "## Scope", "- allowed_modified_files:", "  - pkg/base.ts",
    "- allowed_new_files: 无", "- allowed_deleted_files: 无", "- forbidden_paths:", "  - tests/test_gate_t123_*.py", "- dependency_changes: forbidden", "",
    "## Behavior contract", "- 未完成条款必须直通下一轮。", "", "## Steps", "1. 实现并验证。", "",
    "## Validation commands", "- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t123_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0", "",
    "## Definition of done", "- D01：未完成条款直通；证据：G01；目的：避免漏项", "", "## Stop conditions", "- 任一必要检查失败且原因不明时停止。", "",
    "## Budget", "- max_attempts_total: 4", "- max_wall_seconds_per_attempt: 600", "- max_wall_seconds_total: 2400", "",
    "## Report back", "- 按合同汇报每条 DoD 证据。", "", "## Forbidden", "- 禁止修改门禁测试。", "", "## Repo navigation",
    "> 以下代码定位由内核在基线经原文唯一性反查自动生成。", "",
    "- NAV-1 [CALL_CHAIN_ENTRY] `pkg/base.ts`:L1-L1 — 调用链入口定位说明（锚点：`export function alpha(): string { return 'ALPHA_SENTINEL'; }`）", "",
  ].join("\n");
}
function fixture(): { root: string; hub: Hub; run: string; base: string; ts: PyDict; md: string; original: string } {
  const root = mkdtempSync(join(tmpdir(), "tombstone-loop-"));
  roots.push(root);
  write(join(root, "pkg", "base.ts"), "export function alpha(): string { return 'ALPHA_SENTINEL'; }\nexport const omega = 7;\n");
  write(join(root, "README.md"), "# T123 fixture\n");
  write(join(root, ".gitignore"), ".agent/\n");
  git(root, "init", "-q");
  git(root, "config", "user.email", "probe@example.invalid");
  git(root, "config", "user.name", "T123 probe");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "base");
  const base = git(root, "rev-parse", "HEAD");
  const hub = new Hub(root);
  hub.ensure();
  const run = join(root, ".agent", "runs", "t123", "attempt-001");
  writeJson(join(run, "contract.json"), { definition_of_done: [
    { id: "D01", text: "finish alpha" }, { id: "D02", text: "finish omega", evidence: ["command"] },
  ] });
  writeJson(join(run, "meta.json"), { plan_version: 1, base_sha: base });
  writeJson(join(run, "state.json"), { state: "NEEDS_REVIEW" });
  writeJson(join(run, "scope.json"), { files: [], violations: [] });
  write(join(run, "candidate.patch"), "");
  writeJson(join(run, "checks", "01", "checks.json"), { results: [{ id: "V01", status: "failed" }] });
  write(join(run, "checks", "01", "item.log"), "real failed check\n");
  const stages = new Map<string, PyValue>();
  for (const suffix of STAGE_ORDER) stages.set(suffix, new Map([["status", suffix === "2-contract" ? "delivered" : "failed"]]));
  const ts: PyDict = new Map<string, PyValue>([
    ["task", "T123"], ["contract_task", "t123"], ["title", "t123"], ["tier", "L2"], ["status", "active"], ["base_head", base],
    ["contract", new Map<string, PyValue>([["key", "t123"], ["version", 1n], ["written_version", 1n], ["dispatched", false]])],
    ["oracle", new Map<string, PyValue>([["sha", base], ["files", []]])],
    ["exec", new Map<string, PyValue>([["run_dir", run], ["check_ok", false]])],
    ["audit_pre", new Map()], ["audit_post", new Map()], ["stages", stages], ["gate_post", new Map()], ["jev", new Map()],
    ["notes", []], ["reworks", new Map()],
  ]);
  const original = contractMarkdown(base);
  const md = join(root, ".agent", "plans", "t123.v1.md");
  write(md, original);
  return { root, hub, run, base, ts, md, original };
}
function reportEntry(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { dod_id: id, status: "not_done", impl_location: "pkg/base.ts:L1-L1#alpha", test_name: "tests/a.test.ts::case",
    check_ids: ["V01"], local_result: "evidence remains", ...extra };
}
function unfinishedReport(): Record<string, unknown> {
  return { note: "DOD_REPORT_SENTINEL", dod_evidence_map: [
    reportEntry("D02", { local_result: "need\r\nwork" }),
    reportEntry("D03", { status: "done", check_ids: ["V02"], local_result: "claimed done" }),
  ] };
}
function putReport(f: ReturnType<typeof fixture>, report: unknown): ReturnType<typeof auditDodEvidenceMap> {
  writeJson(join(f.run, "executor-report.json"), report);
  const audited = auditDodEvidenceMap(f.hub, f.ts, f.run);
  expect(audited.unfinishedDodMap.size).toBeGreaterThan(0);
  return audited;
}
function rawTombstone(quote = "DOD_REPORT_SENTINEL"): PyDict {
  return new Map<string, PyValue>([
    ["schema_version", "themis.tombstone.v1"], ["task_id", "T123"], ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
    ["falsified_approaches", [new Map<string, PyValue>([
      ["attempt", "attempt-001"], ["what_was_tried", "assumed clauses complete"], ["failed_check_id", "DOD_EVIDENCE"], ["evidence_quote", quote],
    ])]], ["overlooked_repo_anchors", []],
  ]);
}

describe("coordinator DoD prompt and shared formatter", () => {
  test("failure and rework sections stay isolated; empty and missing run dirs add nothing", () => {
    const f = fixture();
    const audited = putReport(f, unfinishedReport());
    const lines = formatUnfinishedDodMapLines(audited.unfinishedDodMap);
    const render = (): string => turnPrompt(f.hub, f.ts, "womovie-c8", "T123", [], f.root);
    const failed = render();
    expect(failed).toContain("## 执行端收敛分析（内核）");
    expect(failed).toContain(TITLE);
    expect(failed).toContain(GUIDE);
    for (const line of lines) expect(failed).toContain(line);
    const d02 = lines.find((line) => line.startsWith("- D02 [not_done]"));
    expect(d02).toContain(" impl=");
    expect(d02).toContain(" | test=");
    expect(d02).toContain(" | 失败/缺失检查=");
    expect(d02).toContain(" | 详情=need work");
    expect(d02).not.toContain("\r");
    expect(d02).not.toContain("\n");
    (f.ts.get("exec") as PyDict).set("check_ok", true);
    (f.ts.get("audit_post") as PyDict).set("verdict", "返工");
    const rework = render();
    expect(rework).toContain(TITLE);
    expect(rework).not.toContain("执行端收敛分析");
    (f.ts.get("audit_post") as PyDict).set("verdict", "通过");
    expect(render()).not.toContain(TITLE);
    expect(render()).not.toContain("执行端收敛分析");
    f.ts.set("audit_post", new Map());
    expect(render()).not.toContain(TITLE);
    f.ts.set("exec", new Map([["check_ok", true]]));
    expect(render()).not.toContain(TITLE);
    const empty = fixture();
    expect(turnPrompt(empty.hub, empty.ts, "womovie-c8", "T123", [], empty.root)).not.toContain(TITLE);
  });

  test("formatter folds newlines, handles malformed values and preserves its input", () => {
    const CR = String.fromCharCode(13), LF = String.fromCharCode(10);
    const map = new Map<string, PyValue>([
      ["D02", new Map<string, PyValue>([["status", "blocked"], ["impl_location", ` pkg/a.ts${CR}${LF}L7 `],
        ["test_name", `tests/a.test.ts::case${CR}next`], ["failed_checks", ["V02", 42, "", ` V99${LF}missing `]],
        ["local_result", ` need${CR}work `], ["warnings", [" warn one ", 7, "", `warn${LF}two`]]])],
      ["D03", new Map<string, PyValue>([["status", 99], ["impl_location", new Map()], ["warnings", [null, ""]]])],
      ["D04", null],
    ]);
    const before = structuredClone(map);
    expect(formatUnfinishedDodMapLines(new Map())).toEqual([]);
    for (const value of [null, undefined, "bad", 42, []]) expect(formatUnfinishedDodMapLines(value as unknown as PyDict)).toEqual([]);
    expect(formatUnfinishedDodMapLines(map)).toEqual([
      "- D02 [blocked] impl=pkg/a.ts L7 | test=tests/a.test.ts::case next | 失败/缺失检查=V02, V99 missing | 详情=need work；告警：warn one；warn two",
      "- D03 [not_done] impl=未填 | test=未填 | 失败/缺失检查=无 | 详情=无",
      "- D04 [not_done] impl=未填 | test=未填 | 失败/缺失检查=无 | 详情=无",
    ]);
    expect(map).toEqual(before);
    const fenced = new Map<string, PyValue>([
      [" D05\r\ninjected ", new Map<string, PyValue>([["status", "blocked"], ["local_result", "bad ```ts\nconst x = 1;\n``` fence"]])],
    ]);
    const fencedLine = formatUnfinishedDodMapLines(fenced)[0]!;
    expect(fencedLine).toBe("- D05 injected [blocked] impl=未填 | test=未填 | 失败/缺失检查=无 | 详情=bad ''ts const x = 1; '' fence");
    expect(fencedLine).not.toContain("```");
    expect(fencedLine).not.toContain("\n");
    expect(fencedLine).not.toContain("\r");

    const LS = String.fromCharCode(0x2028);
    const PS = String.fromCharCode(0x2029);
    const NEL = String.fromCharCode(0x85);
    const VT = String.fromCharCode(0x0b);
    const NUL = String.fromCharCode(0x00);
    const unicodeBreak = new Map<string, PyValue>([
      [`D06${LS}## Scope`, new Map<string, PyValue>([
        ["status", "not_done"],
        ["local_result", `before${LS}## Forbidden${PS}after${NEL}end${VT}vt${NUL}nul`],
      ])],
    ]);
    const cleanLine = formatUnfinishedDodMapLines(unicodeBreak)[0]!;
    expect(cleanLine).toBe("- D06 ## Scope [not_done] impl=未填 | test=未填 | 失败/缺失检查=无 | 详情=before ## Forbidden after end vt nul");
    for (const bad of [LS, PS, NEL, VT, NUL]) expect(cleanLine.includes(bad)).toBe(false);
  });
});

describe("DOD_EVIDENCE validation, derivation and archive", () => {
  test("report and summary quotes pass, derive fixed-shape Map, and archive as plain JSON", async () => {
    const f = fixture();
    const audited = putReport(f, unfinishedReport());
    const [record, reason] = validateTombstone({ repo: f.root }, f.ts, "5-exec", rawTombstone());
    expect(reason).toBeNull();
    expect(record).not.toBeNull();
    const attached = record!.get("unfinished_dod_map");
    expect(attached).toBeInstanceOf(Map);
    expect([...(attached as PyDict).keys()]).toEqual([...audited.unfinishedDodMap.keys()]);
    const first = (attached as PyDict).get("D02") as PyDict;
    expect([...first.keys()]).toEqual(["status", "contract_text", "impl_location", "test_name", "failed_checks", "local_result", "warnings"]);
    expect(first.get("local_result")).toBe("need\r\nwork");
    const archive = await new Engine(f.hub).archiveTombstoneEvidence(f.ts, record!);
    expect(existsSync(join(f.root, archive))).toBe(true);
    const archived = JSON.parse(readFileSync(join(f.root, archive), "utf8")) as Record<string, any>;
    expect(archived.evidence_path).toBe(archive);
    expect(archived.unfinished_dod_map).not.toBeInstanceOf(Map);
    expect(archived.unfinished_dod_map.D02.failed_checks).toEqual(["V01"]);
    expect(archived.unfinished_dod_map.D02.warnings).toBeInstanceOf(Array);
    const [fromSummary, summaryReason] = validateTombstone({ repo: f.root }, f.ts, "5-exec", rawTombstone("失败/缺失检查=V01"));
    expect(summaryReason).toBeNull();
    expect(fromSummary).not.toBeNull();
  });

  test("fake and empty evidence, unknown IDs, input key and empty derivation boundaries", () => {
    const f = fixture();
    putReport(f, unfinishedReport());
    const [fake, fakeReason] = validateTombstone({ repo: f.root }, f.ts, "5-exec", rawTombstone("invented evidence sentence"));
    expect(fake).toBeNull();
    expect(fakeReason).toBe("falsified_approaches[0].evidence_quote 在 DOD_EVIDENCE 语料中未找到");
    const empty = fixture();
    const [, emptyWhy] = validateTombstone({ repo: empty.root }, empty.ts, "5-exec", rawTombstone("anything"));
    expect(emptyWhy).toBe("falsified_approaches[0] DOD_EVIDENCE 语料为空");
    const unknown = rawTombstone();
    (unknown.get("falsified_approaches") as PyDict[])[0]!.set("failed_check_id", "UNKNOWN");
    expect(validateTombstone({ repo: f.root }, f.ts, "5-exec", unknown)[1]).toContain("在 attempt 的检查中未找到失败项");
    const withInput = rawTombstone(); withInput.set("unfinished_dod_map", new Map());
    const [extra, extraWhy] = validateTombstone({ repo: f.root }, f.ts, "5-exec", withInput);
    expect(extra).toBeNull();
    expect(extraWhy).toContain("tombstone 含多余字段 unfinished_dod_map");
    const clean = fixture();
    writeJson(join(clean.run, "executor-report.json"), { note: "nothing unfinished" });
    const [cleanRecord, cleanWhy] = validateTombstone({ repo: clean.root }, clean.ts, "5-exec", rawTombstone("nothing unfinished"));
    expect(cleanWhy).toBeNull();
    expect(cleanRecord!.has("unfinished_dod_map")).toBe(false);
    const trackA = fixture();
    putReport(trackA, unfinishedReport());
    write(join(trackA.root, ".agent", "mailbox", "tasks", "T123-2-contract", "report.md"), "TRACK_A_REPORT_SENTINEL\n");
    const [trackARecord, trackAWhy] = validateTombstone({ repo: trackA.root }, trackA.ts, "2-contract", rawTombstone("TRACK_A_REPORT_SENTINEL"));
    expect(trackAWhy).toBeNull();
    expect(trackARecord!.has("unfinished_dod_map")).toBe(false);
    const noExec = fixture(); putReport(noExec, unfinishedReport()); noExec.ts.set("exec", new Map());
    const [fallbackRecord, fallbackWhy] = validateTombstone({ repo: noExec.root }, noExec.ts, "5-exec", rawTombstone());
    expect(fallbackWhy).toBeNull();
    expect((fallbackRecord!.get("unfinished_dod_map") as PyDict).size).toBeGreaterThan(0);
  });

  test("non-directory run_dir and contract_task path traversal guards degrade safely", () => {
    const f = fixture();
    putReport(f, unfinishedReport());
    const regularFile = join(f.root, "not-a-dir.txt");
    write(regularFile, "plain file");
    (f.ts.get("exec") as PyDict).set("run_dir", regularFile);
    expect(() => turnPrompt(f.hub, f.ts, "womovie-c8", "T123", [], f.root)).not.toThrow();
    expect(turnPrompt(f.hub, f.ts, "womovie-c8", "T123", [], f.root)).not.toContain(TITLE);

    f.ts.set("exec", new Map([["run_dir", "   "]]));
    f.ts.set("contract_task", "../t123");
    f.ts.set("audit_history", [new Map([["blockers", "AUDIT_TRAVERSAL_GUARD_SENTINEL"]])]);
    writeJson(join(f.root, ".agent", "t123", "attempt-001", "executor-report.json"), unfinishedReport());
    const auditRaw = rawTombstone("AUDIT_TRAVERSAL_GUARD_SENTINEL");
    (auditRaw.get("falsified_approaches") as PyDict[])[0]!.set("failed_check_id", "AUDIT");
    const [travRecord, travWhy] = validateTombstone({ repo: f.root }, f.ts, "5-exec", auditRaw);
    expect(travWhy).toBeNull();
    expect(travRecord!.has("unfinished_dod_map")).toBe(false);

    f.ts.set("contract_task", "t123");
    const abandonedAttempt = join(f.root, ".agent", "runs", "t123", "attempt-002");
    writeJson(join(abandonedAttempt, "state.json"), { state: "ABANDONED", reason: "env_failed" });
    f.ts.set("exec", new Map([["run_dir", abandonedAttempt]]));
    const [abandonedFallback, abandonedWhy] = validateTombstone({ repo: f.root }, f.ts, "5-exec", rawTombstone());
    expect(abandonedWhy).toBeNull();
    expect((abandonedFallback!.get("unfinished_dod_map") as PyDict).size).toBeGreaterThan(0);
  });
});

function reworkFixture(): ReturnType<typeof fixture> & { tip: string } {
  const f = fixture();
  const original = f.original;
  f.ts.set("contract", new Map<string, PyValue>([["key", "t123.v1"], ["version", 1n], ["written_version", 1n], ["dispatched", false]]));
  write(join(f.root, ".agent", "plans", "t123.md"), original);
  writeJson(join(f.run, "contract.json"), { definition_of_done: [{ id: "D02", text: "finish omega", evidence: ["command"] }] });
  putReport(f, { note: "PREVIOUS_ATTEMPT_SENTINEL", dod_evidence_map: [reportEntry("D02", { local_result: "remain open" })] });
  write(join(f.root, "pkg", "candidate.ts"), "export const candidate = 1;\n");
  git(f.root, "add", "pkg/candidate.ts");
  git(f.root, "commit", "-qm", "candidate");
  const tip = git(f.root, "rev-parse", "HEAD");
  f.ts.set("rework_chain", [new Map<string, PyValue>([["from", "attempt-000"], ["commit", tip]])]);
  return { ...f, tip };
}
const calls: string[] = [];
const deps = { ...REAL_EXEC_DEPS, runPd: async (hub: Hub, args: readonly string[]) => {
  calls.push(args[0]!);
  if (args[0] === "verdict") return [0, ""] as [number, string];
  if (args[0] === "branch") return [0, "commit=" + git(hub.repo, "rev-parse", "HEAD")] as [number, string];
  return runPd(hub, args);
} };
function raw(strategy: string): PyDict {
  return new Map<string, PyValue>([["strategy", strategy], ["falsified_approaches", []], ["overlooked_repo_anchors", []],
    ...(strategy === "KEEP_REWORK_CHAIN" ? [["keep_chain_reason", "失败数严格下降"] as [string, PyValue]] : [])]);
}
function assertContract(text: string): void {
  expect(text).toContain(LEFTOVER_TITLE);
  expect(text).toContain("- D02 [not_done] impl=pkg/base.ts:L1-L1#alpha | test=tests/a.test.ts::case | 失败/缺失检查=V01 | 详情=remain open");
  expect(text).toContain("## Repo navigation");
}

describe("reset and rework leftover injection with real revalidation", () => {
  test("ORACLE raw pending falls back to previous and reset consumes it", async () => {
    calls.length = 0;
    const f = reworkFixture(); const pending = raw("ORACLE_RESET_WITH_TOMBSTONE"); f.ts.set("pending_tombstone", pending);
    expect(await startTombstoneReset(f.hub, f.ts, deps)).toBeNull();
    const text = readFileSync(f.md, "utf8");
    expect(text).toContain("## Tombstone（负空间墓志铭，内核校验注入）"); assertContract(text);
    expect(f.ts.has("pending_tombstone")).toBe(false); expect(f.ts.has("rework_chain")).toBe(false);
    expect(calls).toContain("derive-json"); expect(calls).toContain("validate"); expect(pending.has("unfinished_dod_map")).toBe(false);
  });

  test("KEEP attached priority and raw, non-map and empty-map fallbacks", async () => {
    calls.length = 0;
    const keep = reworkFixture();
    const attached = new Map<string, PyValue>([["D99", new Map<string, PyValue>([
      ["status", "blocked"], ["contract_text", "attached only"], ["impl_location", "pkg/attached.ts:L1-L1"],
      ["test_name", "tests/attached.test.ts::case"], ["failed_checks", ["V99"]], ["local_result", "ATTACHED_ONLY_SENTINEL"], ["warnings", []],
    ])]]);
    const pending = raw("KEEP_REWORK_CHAIN"); pending.set("unfinished_dod_map", attached); keep.ts.set("pending_tombstone", pending);
    expect(await startRework(keep.hub, keep.ts, keep.run, "failed", deps)).toBeNull();
    const keepText = readFileSync(keep.md, "utf8");
    expect(keepText).toContain("### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）"); expect(keepText).toContain(LEFTOVER_TITLE);
    expect(keepText).toContain("- D99 [blocked] impl=pkg/attached.ts:L1-L1 | test=tests/attached.test.ts::case | 失败/缺失检查=V99 | 详情=ATTACHED_ONLY_SENTINEL");
    expect(keepText).not.toContain("- D02 [not_done]"); expect(keepText).toContain("## Repo navigation"); expect(keep.ts.has("pending_tombstone")).toBe(false);
    expect(calls).toContain("derive-json"); expect(calls).toContain("validate");
  });
  for (const [mode, attachedValue] of [["missing", undefined], ["non-map", "not-a-map"], ["empty-map", new Map()]] as const) {
    test(`raw fallback for ${mode}`, async () => {
      const f = reworkFixture(); const value = raw("KEEP_REWORK_CHAIN");
      if (attachedValue !== undefined) value.set("unfinished_dod_map", attachedValue);
      f.ts.set("pending_tombstone", value);
      expect(await startRework(f.hub, f.ts, f.run, "failed", deps)).toBeNull();
      assertContract(readFileSync(f.md, "utf8")); expect(f.ts.has("pending_tombstone")).toBe(false);
    });
  }

  for (const route of ["reset", "rework"] as const) {
    test(`empty leftovers for ${route}`, async () => {
      const f = reworkFixture(); rmSync(join(f.run, "executor-report.json"));
      f.ts.set("pending_tombstone", raw(route === "reset" ? "ORACLE_RESET_WITH_TOMBSTONE" : "KEEP_REWORK_CHAIN"));
      expect(route === "reset" ? await startTombstoneReset(f.hub, f.ts, deps) : await startRework(f.hub, f.ts, f.run, "failed", deps)).toBeNull();
      const text = readFileSync(f.md, "utf8"); expect(text).not.toContain(LEFTOVER_TITLE); expect(text).toContain("## Repo navigation");
      });
  }

  test("failed revalidation keeps pending and chain", async () => {
    const bad = reworkFixture(); bad.ts.set("pending_tombstone", raw("ORACLE_RESET_WITH_TOMBSTONE"));
    const chainBefore = JSON.stringify(bad.ts.get("rework_chain"));
    const failureDeps = { ...deps, revalidateContract: async () => ["invalid contract"] };
    expect(await startTombstoneReset(bad.hub, bad.ts, failureDeps)).toContain("invalid contract");
    expect(bad.ts.has("pending_tombstone")).toBe(true); expect(JSON.stringify(bad.ts.get("rework_chain"))).toBe(chainBefore);
  });
});
