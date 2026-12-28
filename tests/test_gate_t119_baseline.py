r"""T119 J2 黑盒基准：公平 Diff 打包、体量校准与大任务微切片消假阳。

新入口只在动态用例的 Bun 探针内导入；静态用例只核对冻结公开面与真实接线。
目标实现前应当失败在业务断言或新入口缺失，不得发生 Python 收集失败。
"""

from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
MODULE = "ts/packages/hub/src/jev-two-pass.ts"
RUNEXEC = "ts/packages/hub/src/runexec.ts"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def probe(source):
    return run_bun_probe(source, cwd=str(TS), timeout=60)


def test_static_frozen_public_signatures_and_real_wiring():
    """PS-1..PS-9：冻结的公开签名存在，且新模块确实被产品入口导入。"""
    module = read_rel(MODULE)
    runexec = read_rel(RUNEXEC)
    for name, result in (
        ("buildBalancedDiffExcerpt", "BalancedDiffBundle"),
        ("computeJevVolumeProfile", "JevVolumeProfile"),
        ("evaluateCalibratedGating", "JevCalibrationResult"),
    ):
        assert f"export function {name}(" in module, name
        assert f"export interface {result}" in module, result
    for name in (
        "BalancedDiffBundle", "JevVolumeTier", "JevVolumeProfile", "JevVolumeInput",
        "JevCalibrationInput", "JevCalibrationResult",
    ):
        assert name in module, name
    assert 'from "./jev-two-pass.ts"' in runexec
    for name in ("buildBalancedDiffExcerpt", "computeJevVolumeProfile", "evaluateCalibratedGating"):
        assert name in runexec, f"runJev must wire {name}"


def test_static_runexec_balanced_state_and_calibration_wiring():
    """D01/D02/D03/D05：6j 状态、探针阈值覆盖、记录与摘要都接入新纯函数。"""
    text = read_rel(RUNEXEC)
    for marker in (
        "diff_by_file", "volume_profile", "calibration_downgraded",
        "calibration_downgraded_dims", "required_rebuttal_ids",
        "profile.probeWatermark", "profile.effectiveReview", "profile.effectiveAction",
        "- 体量校准档位：", "effectiveThresholds",
    ):
        assert marker in text, marker
    # 显式探针覆盖必须优先于档位缺省，保持 J1 的注入入口。
    assert "probeOptions?.probeWatermark ?? profile.probeWatermark" in text
    assert "probeOptions?.effectiveReview ?? profile.effectiveReview" in text
    assert "packJevStateWithinCap(state)" in text


def test_static_pack_reclaims_diff_detail_before_main_summary():
    """D02：逐文件明细只能先于原缩减顺序整体回收，不能替代主摘要。"""
    text = read_rel(MODULE)
    assert '"diff_by_file"' in text
    assert "diff_by_file" not in text.split("const shrinkOrder =", 1)[1].split("];", 1)[0]
    assert "diff_by_file" not in text.split("const deleteOrder =", 1)[1].split("];", 1)[0]


def test_dynamic_balanced_diff_headers_counts_caps_and_purity():
    """D01：六文件公平配额、真实计数、非 BMP 码点、极小预算与纯函数。"""
    probe(r'''
import assert from "node:assert/strict";
import { buildBalancedDiffExcerpt } from "./packages/hub/src/jev-two-pass.ts";
import { redactState } from "@themis/base/secrets";
const cp = (s) => Array.from(s);
const block = (i) => `diff --git a/f${i}.ts b/f${i}.ts\nindex 1..2 100644\n--- a/f${i}.ts\n+++ b/f${i}.ts\n@@ -1,50 +1,50 @@\n`
  + Array.from({ length: 50 }, (_, j) => `-old${i}-${j}\n+new${i}-${j} 😀\n`).join("");
const patch = Array.from({ length: 6 }, (_, i) => block(i + 1)).join("");
const before = patch;
const bundle = buildBalancedDiffExcerpt(patch);
assert.equal(patch, before, "input string must not be modified");
assert.equal(bundle.changedLines, 600);
assert.equal(bundle.fileLineCounts.size, 6);
assert.equal(bundle.perFileDiffs.size, 6);
assert.ok(cp(bundle.fullExcerpt).length <= 5600);
for (let i = 1; i <= 6; i++) {
  assert.ok(bundle.fullExcerpt.includes(`diff --git a/f${i}.ts b/f${i}.ts\n`), `file header ${i}`);
  assert.ok(bundle.fullExcerpt.includes("@@ -1,50 +1,50 @@"), `hunk header ${i}`);
  assert.equal(bundle.fileLineCounts.get(`f${i}.ts`), 100);
  assert.ok(cp(bundle.perFileDiffs.get(`f${i}.ts`)).length <= 5600);
}
const [redacted] = redactState(bundle.fullExcerpt);
assert.equal(redacted, bundle.fullExcerpt, "bounded excerpt must not be middle-chopped");
assert.deepEqual(buildBalancedDiffExcerpt(patch), bundle, "same input must be deterministic");
for (const cap of [5, 33, 200]) {
  const small = buildBalancedDiffExcerpt(patch, cap);
  assert.ok(cp(small.fullExcerpt).length <= cap, `cap ${cap}`);
  for (const value of small.perFileDiffs.values()) assert.ok(cp(value).length <= 5600);
}
assert.equal(buildBalancedDiffExcerpt(patch, 0).fullExcerpt, "");
const empty = buildBalancedDiffExcerpt("   \n");
assert.deepEqual(empty, { fullExcerpt: "", perFileDiffs: new Map(), changedLines: 0, fileLineCounts: new Map() });
''')


def test_dynamic_diff_fallback_duplicate_paths_and_fair_single_file():
    """D01：无 diff 头回退、同名按序合并、真实行计数与单文件公平截断标记。"""
    probe(r'''
import assert from "node:assert/strict";
import { buildBalancedDiffExcerpt } from "./packages/hub/src/jev-two-pass.ts";
const cp = (s) => Array.from(s);
const unified = "--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n";
const fallback = buildBalancedDiffExcerpt(unified);
assert.deepEqual([...fallback.perFileDiffs.keys()], ["(patch)"]);
assert.equal(fallback.fullExcerpt, unified);
assert.equal(fallback.changedLines, 2);
assert.equal(fallback.fileLineCounts.get("(patch)"), 2);
const a = "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-a1\n+a2\n";
const b = "diff --git a/b.ts b/b.ts\n@@ -1 +1 @@\n-b1\n+b2\n";
const a2 = "diff --git a/a.ts b/a.ts\n@@ -9 +9 @@\n-a9\n+a10\n";
const merged = buildBalancedDiffExcerpt(a + b + a2);
assert.deepEqual([...merged.perFileDiffs.keys()], ["a.ts", "b.ts"]);
assert.equal(merged.perFileDiffs.get("a.ts"), a + a2);
assert.equal(merged.fileLineCounts.get("a.ts"), 4);
assert.equal(merged.changedLines, 6);
assert.equal(buildBalancedDiffExcerpt("index only\nplain prose\n").changedLines, 0);
const huge = "diff --git a/big.ts b/big.ts\n--- a/big.ts\n+++ b/big.ts\n"
  + "@@ -1 +1 @@\n" + Array.from({ length: 800 }, (_, i) => `-v${i}\n+w${i}\n`).join("")
  + "@@ -999 +999 @@\n-last-old\n+last-new\n";
const one = buildBalancedDiffExcerpt(huge, 5600);
assert.ok(cp(one.fullExcerpt).length <= 5600);
assert.ok(one.fullExcerpt.startsWith("diff --git a/big.ts b/big.ts\n"));
assert.ok(one.fullExcerpt.includes("@@ -1 +1 @@"));
assert.ok(one.fullExcerpt.includes("... [file diff truncated fairly] ..."));
assert.ok(cp(one.perFileDiffs.get("big.ts")).length <= 5600);
const emoji = "diff --git a/e.ts b/e.ts\n@@ -1 +1 @@\n-old\n+" + "😀".repeat(300) + "\n";
const emojiBundle = buildBalancedDiffExcerpt(emoji, 340);
assert.ok(cp(emojiBundle.fullExcerpt).length <= 340, "non-BMP budget must use code points");
assert.equal(emojiBundle.changedLines, 2);
''')


def test_dynamic_pack_reclaims_diff_detail_and_preserves_primary_summary():
    """D02：超限先删 diff_by_file，diff_summary 不被整键删除，输入不被改写。"""
    probe(r'''
import assert from "node:assert/strict";
import { packJevStateWithinCap } from "./packages/hub/src/jev-two-pass.ts";
import { redactState } from "@themis/base/secrets";
import { dumps } from "@themis/base/pyjson";
const cp = (s) => Array.from(s);
const state = new Map([
  ["contract_middle_excerpt", "M".repeat(7000)],
  ["diff_summary", "PRIMARY_SUMMARY" + "D".repeat(7000)],
  ["diff_by_file", new Map([["a.ts", "X".repeat(7000)], ["b.ts", "Y".repeat(7000)]])],
  ["executor_report", new Map([["text", "R".repeat(7000)]])],
]);
assert.ok(cp(dumps(redactState(state)[0], { ensureAscii: false, separators: [",", ":"] })).length > 19200, "non-hex detail must survive redaction and exceed the cap");
const packed = packJevStateWithinCap(state);
assert.equal(packed.has("diff_by_file"), false, "detail must be reclaimed first");
assert.ok(String(packed.get("diff_summary")).startsWith("PRIMARY_SUMMARY"), "main summary survives");
assert.equal(packed.has("diff_summary"), true);
assert.equal(state.has("diff_by_file"), true, "input must not be mutated");
assert.equal(state.get("diff_by_file").get("a.ts").length, 7000);
assert.ok(cp(dumps(redactState(packed)[0], { ensureAscii: false, separators: [",", ":"] })).length <= 19200);
assert.deepEqual(packJevStateWithinCap(packed), packed);
''')


def test_dynamic_pack_preserves_oversized_summary_without_file_detail():
    """D02：明细已不存在且主摘要自身超限时，仍保留主摘要、总量、输入不变与幂等。"""
    probe(r'''
import assert from "node:assert/strict";
import { packJevStateWithinCap } from "./packages/hub/src/jev-two-pass.ts";
import { redactState } from "@themis/base/secrets";
import { dumps } from "@themis/base/pyjson";
const cp = (s) => Array.from(s);
const summary = "PRIMARY_SUMMARY" + "S".repeat(20000);
const state = new Map([["diff_summary", summary]]);
const before = dumps(state, { ensureAscii: false, separators: [",", ":"] });

const packed = packJevStateWithinCap(state);
assert.equal(packed.has("diff_summary"), true, "oversized main summary must not be deleted wholesale");
assert.ok(String(packed.get("diff_summary")).startsWith("PRIMARY_SUMMARY"), "main summary content must survive");
assert.equal(state.has("diff_by_file"), false, "input must not gain file detail");
assert.equal(dumps(state, { ensureAscii: false, separators: [",", ":"] }), before, "input must not be mutated");
assert.ok(cp(dumps(redactState(packed)[0], { ensureAscii: false, separators: [",", ":"] })).length <= 19200);
assert.deepEqual(packJevStateWithinCap(packed), packed, "packing must be idempotent");
''')


def test_dynamic_volume_profile_tiers_thresholds_and_objective_inputs():
    """D03：三档客观指标、去重有效路径、空输入回退与规范正文码点。"""
    probe(r'''
import assert from "node:assert/strict";
import { computeJevVolumeProfile } from "./packages/hub/src/jev-two-pass.ts";
const contract = (files, dodCount, chars = 0) => new Map([
  ["definition_of_done", Array.from({ length: dodCount }, (_, i) => new Map([["id", `D${i}`]]))],
  ["scope", new Map([["allowed_modified_files", files], ["allowed_new_files", [" a.ts ", "*.tmp", "x?.ts", "无", "", 7]], ["allowed_deleted_files", ["a.ts"]]])],
]);
const md = (chars) => "# Contract\n\n## Goal\n" + "G".repeat(chars);
const thresholds = new Map([["review", 0.35], ["action", 0.70]]);
const profile = (suffix, c, scopeFileCount, patchFileCount, changedLines, mdText = md(0), t = thresholds) => computeJevVolumeProfile({ suffix, contract: c, scopeFileCount, patchFileCount, changedLines, mdText, thresholds: t });
const small = profile("3j-jev", contract([" a.ts ", "a.ts", "*.tmp", "无", "", 7], 2, 100), 0, 0, 0);
assert.equal(small.tier, "SMALL");
assert.equal(small.fileCount, 1);
assert.equal(small.changedLines, 0);
assert.equal(small.dodCount, 2);
assert.ok(small.normativeChars > 0 && small.normativeChars <= 2500);
assert.equal(small.baseReview, 0.35);
assert.equal(small.baseAction, 0.70);
assert.equal(small.probeWatermark, 0.50);
assert.equal(small.effectiveReview, 0.32);
assert.equal(small.effectiveAction, 0.64);
const medium = profile("3j-jev", contract(["a.ts", "b.ts", "c.ts"], 3, 100), 0, 0, 0);
assert.equal(medium.tier, "MEDIUM");
assert.equal(medium.fileCount, 3);
assert.equal(medium.effectiveReview, 0.35);
assert.equal(medium.effectiveAction, 0.70);
assert.equal(medium.probeWatermark, 0.52);
const large = profile("6j-jev", contract([], 6), 0, 6, 520);
assert.equal(large.tier, "LARGE");
assert.equal(large.fileCount, 6);
assert.equal(large.changedLines, 520);
assert.equal(large.effectiveReview, 0.35);
assert.equal(large.effectiveAction, 0.76);
assert.equal(large.probeWatermark, 0.50);
assert.equal(profile("6j-jev", new Map(), 0, 2, 0, "").tier, "MEDIUM");
assert.equal(profile("3j-jev", new Map(), 0, 0, 0, "").tier, "MEDIUM");
const fromScope = profile("6j-jev", contract([], 1), 2, 6, 249);
assert.equal(fromScope.fileCount, 2, "scope count must take precedence");
assert.equal(fromScope.tier, "MEDIUM");
assert.equal(profile("6j-jev", contract([], 2), 0, 2, 250).tier, "LARGE");
assert.equal(profile("6j-jev", contract(["a.ts"], 2), 1, 1, 40).tier, "SMALL");
assert.equal(profile("6j-jev", contract(["a.ts"], 2), 1, 1, 41).tier, "MEDIUM");
assert.equal(profile("3j-jev", contract(["a.ts", "b.ts", "c.ts", "d.ts"], 2), 0, 0, 0).tier, "MEDIUM");
assert.equal(profile("3j-jev", contract(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"], 2), 0, 0, 0).tier, "LARGE");
assert.equal(profile("3j-jev", contract(["a.ts"], 5), 0, 0, 0).tier, "MEDIUM");
assert.equal(profile("3j-jev", contract(["a.ts"], 6), 0, 0, 0).tier, "LARGE");
assert.equal(profile("3j-jev", contract(["a.ts"], 2, 100), 0, 0, 0, md(2500)).tier, "MEDIUM", "2500 body plus headings is not <=2500");
assert.equal(profile("3j-jev", contract(["a.ts"], 2, 100), 0, 0, 0, md(2400)).tier, "SMALL");
assert.equal(profile("3j-jev", contract(["a.ts"], 2, 100), 0, 0, 0, md(6000)).tier, "LARGE");
const customContract = new Map([
  ["definition_of_done", Array.from({ length: 2 }, (_, i) => new Map([["id", `D${i}`]]))],
  ["scope", new Map([["allowed_modified_files", []], ["allowed_new_files", []], ["allowed_deleted_files", []]])],
]);
const custom = profile("3j-jev", customContract, 0, 0, 0, md(100), new Map([["review", 0.40], ["action", 0.82]]));
assert.equal(custom.fileCount, 0, "explicit empty scope must leave no effective files");
assert.equal(custom.tier, "MEDIUM");
assert.equal(custom.baseReview, 0.40);
assert.equal(custom.baseAction, 0.82);
''')


def test_dynamic_calibrated_gating_downgrade_boundaries_and_invalid_answers():
    """D04：仅 LARGE+PROBED+同题至少两条低分切片降级，0.55 与 score 不降级。"""
    probe(r'''
import assert from "node:assert/strict";
import { evaluateCalibratedGating } from "./packages/hub/src/jev-two-pass.ts";
const profile = (tier) => ({ tier, fileCount: tier === "LARGE" ? 6 : 1, changedLines: tier === "LARGE" ? 520 : 20, dodCount: tier === "LARGE" ? 6 : 2, normativeChars: 100, baseReview: 0.35, baseAction: 0.70, probeWatermark: 0.50, effectiveReview: tier === "SMALL" ? 0.32 : 0.35, effectiveAction: tier === "LARGE" ? 0.76 : tier === "SMALL" ? 0.64 : 0.70 });
const noul = (p) => new Map([["type", "noul"], ["noul", p]]);
const slices = (...probs) => probs.map((p, i) => new Map([["slice_id", `D0${i + 1}`], ["prob", p]]));
const answers = new Map([["claims_unsupported", noul(0.77)], ["scope_creep", noul(0.66)]]);
const evaluate = (tier, heatmaps, localizationStatus = "PROBED", ans = answers) => evaluateCalibratedGating({ profile: profile(tier), answers: ans, heatmaps, localizationStatus, thresholds: new Map([["severity_action", 2]]) });
const low = new Map([["claims_unsupported", slices(0.10, 0.20, 0.25)]]);
const down = evaluate("LARGE", low);
assert.deepEqual(down.flaggedActionQuestions, [], "LARGE action threshold is 0.76, so p1=0.66 must not block");
assert.equal(down.calibrationDowngraded, true);
assert.deepEqual(down.calibrationDowngradedDims, ["claims_unsupported"]);
assert.deepEqual(evaluate("LARGE", new Map([["claims_unsupported", slices(0.10, 0.55)]])).calibrationDowngradedDims, [], "0.55 must not downgrade");
assert.deepEqual(evaluate("LARGE", new Map([["claims_unsupported", slices(0.88, 0.20)]])).flaggedActionQuestions, ["claims_unsupported"]);
assert.deepEqual(evaluate("LARGE", new Map([["claims_unsupported", slices(0.10)]]), "SINGLE_SLICE").calibrationDowngradedDims, []);
assert.deepEqual(evaluate("LARGE", new Map(), "SINGLE_SLICE").calibrationDowngradedDims, []);for (const status of ["SINGLE_SLICE", "SKIPPED_TIME_BUDGET", "LOW_WATERMARK", "NOT_ANSWERED"]) {
  assert.deepEqual(evaluate("LARGE", low, status).calibrationDowngradedDims, [], status);
}
assert.deepEqual(evaluate("MEDIUM", low).calibrationDowngradedDims, []);
assert.deepEqual(evaluate("LARGE", low).flaggedActionQuestions, [], "LARGE p=0.66 is below its 0.76 action threshold");
assert.deepEqual(evaluate("MEDIUM", low).flaggedActionQuestions, ["claims_unsupported"], "MEDIUM p=0.66 remains below its 0.70 action threshold");
assert.deepEqual(evaluate("SMALL", low).flaggedActionQuestions, ["claims_unsupported", "scope_creep"]);
const invalid = evaluate("LARGE", new Map([["claims_unsupported", [null, new Map([["slice_id", 3], ["prob", 0.1]]), new Map([["slice_id", "ok"], ["prob", Number.POSITIVE_INFINITY]])]]]), "PROBED", new Map([["bad", noul(Number.NaN)], ["unknown", new Map([["type", "free"]])], ["claims_unsupported", noul(0.77)]]));
assert.deepEqual(invalid.flaggedActionQuestions, ["claims_unsupported"]);
assert.deepEqual(invalid.calibrationDowngradedDims, []);
assert.deepEqual(evaluateCalibratedGating({ profile: profile("SMALL"), answers: [], heatmaps: {}, localizationStatus: "NOT_ANSWERED", thresholds: new Map() }), { flaggedActionQuestions: [], calibrationDowngraded: false, calibrationDowngradedDims: [], requiredRebuttalIds: [] });
''')


def test_dynamic_required_rebuttal_ids_order_top3_fallback_and_score():
    """D05：双高前三、降级最高分、低概率回退与 score 父题名均确定有序。"""
    probe(r'''
import assert from "node:assert/strict";
import { evaluateCalibratedGating } from "./packages/hub/src/jev-two-pass.ts";
const profile = { tier: "LARGE", fileCount: 6, changedLines: 520, dodCount: 6, normativeChars: 100, baseReview: 0.35, baseAction: 0.70, probeWatermark: 0.50, effectiveReview: 0.35, effectiveAction: 0.76 };
const noul = (p) => new Map([["type", "noul"], ["noul", p]]);
const score = (v, c = 0) => new Map([["type", "score"], ["score", v], ["confidence", c]]);
const entries = (...pairs) => pairs.map(([id, prob]) => new Map([["slice_id", id], ["prob", prob]]));
const evaluate = (answers, heatmaps, status = "PROBED") => evaluateCalibratedGating({ profile, answers, heatmaps, localizationStatus: status, thresholds: new Map([["severity_action", 2]]) });
const hot = evaluate(new Map([["claims_unsupported", noul(0.77)]]), new Map([["claims_unsupported", entries(["D04", 0.70], ["D02", 0.88], ["D01", 0.88], ["D03", 0.88], ["D05", 0.61])]]));
assert.deepEqual(hot.requiredRebuttalIds, ["claims_unsupported.D01", "claims_unsupported.D02", "claims_unsupported.D03"]);
const downgraded = evaluate(new Map([["claims_unsupported", noul(0.77)]]), new Map([["claims_unsupported", entries(["D03", 0.25], ["D01", 0.20], ["D02", 0.24])]]));
assert.equal(downgraded.calibrationDowngraded, true);
assert.deepEqual(downgraded.requiredRebuttalIds, ["claims_unsupported.D03"]);
const low = evaluate(new Map([["claims_unsupported", noul(0.56)]]), new Map([["claims_unsupported", entries(["D01", 0.10], ["D02", 0.25])]]));
assert.deepEqual(low.requiredRebuttalIds, []);
const single = evaluate(new Map([["claims_unsupported", noul(0.64)]]), new Map([["claims_unsupported", entries(["D01", 0.10])]]));
assert.deepEqual(single.requiredRebuttalIds, ["claims_unsupported.D01"]);
const noSlice = evaluate(new Map([["claims_unsupported", noul(0.64)]]), new Map());
assert.deepEqual(noSlice.requiredRebuttalIds, ["claims_unsupported"]);
assert.deepEqual(evaluate(new Map([["claims_unsupported", noul(0.63)]]), new Map()).requiredRebuttalIds, []);
const scores = evaluate(new Map([["risk", score(1.8, 0.50)], ["severity", score(2.0, 0.49)], ["ignored", score(1.0, 0.99)]]), new Map());
assert.deepEqual(scores.flaggedActionQuestions, ["severity"]);
assert.deepEqual(scores.requiredRebuttalIds, ["risk"]);
assert.equal(scores.calibrationDowngraded, false);
const many = evaluate(new Map([["zeta", noul(0.77)], ["alpha", noul(0.77)]]), new Map([["zeta", entries(["Z1", 0.88])], ["alpha", entries(["A1", 0.88])]]));
assert.deepEqual(many.requiredRebuttalIds, ["alpha.A1", "zeta.Z1"]);
''')


def test_dynamic_runjev_small_medium_large_state_record_and_slice_isolation():
    """D02/D03/D04/D05：真实 runJev 接线，SMALL 防漏、LARGE 消假阳及记录/report。"""
    probe(r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { initFileAttributes } from "@themis/base/native";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { newTaskState } from "./packages/hub/src/taskstate.ts";
import { REAL_EXEC_DEPS, runJev } from "./packages/hub/src/runexec.ts";
await initFileAttributes();
const repo = mkdtempSync(join(tmpdir(), "t119-volume-"));
try {
  for (const args of [["init", "-q"], ["config", "user.email", "probe@example.invalid"], ["config", "user.name", "T119"]]) execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  writeFileSync(join(repo, "README.md"), "# base\n");
  execFileSync("git", ["add", "-A"], { cwd: repo });
  execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: repo });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  const hub = new Hub(repo);
  hub.ensure();
  const ts = newTaskState("T119", "probe", "Probe", head, true, "2026-01-01T00:00:00Z");
  ts.set("jev_mode", "gating");
  ts.set("contract", new Map([["key", "t119-probe.v1"], ["version", 1n], ["dispatched", false], ["md", ".agent/plans/t119-probe.v1.md"], ["json", ".agent/plans/t119-probe.v1.json"]]));
  mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
  writeFileSync(join(repo, ".agent", "plans", "t119-probe.v1.md"), "# Contract\n\n## Goal\nKeep normative\n");
  const run = join(repo, ".agent", "runs", "attempt-001");
  mkdirSync(join(run, "checks", "001"), { recursive: true });
  writeFileSync(join(run, "meta.json"), JSON.stringify({ base_sha: head }));
  writeFileSync(join(run, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }));
  writeFileSync(join(run, "observations.json"), JSON.stringify({}));
  writeFileSync(join(run, "executor-report.json"), JSON.stringify({}));
  writeFileSync(join(run, "summary.md"), "S");
  writeFileSync(join(run, "checks", "001", "checks.json"), JSON.stringify({ results: [{ status: "passed" }] }));
  const exec = ts.get("exec");
  exec.set("run_dir", run);
  exec.set("check_ok", true);
  exec.set("attempts_left", 3n);
  const makePatch = (count, lines) => Array.from({ length: count }, (_, i) => `diff --git a/f${i + 1}.ts b/f${i + 1}.ts\n--- a/f${i + 1}.ts\n+++ b/f${i + 1}.ts\n@@ -1,${lines} +1,${lines} @@\n`
    + Array.from({ length: lines }, (_, j) => `-old${i}-${j}\n+new${i}-${j}\n`).join("")).join("");
  const setup = (files, lines, dodCount, patch) => {
    writeFileSync(join(repo, ".agent", "plans", "t119-probe.v1.json"), JSON.stringify({ title: "Probe", definition_of_done: Array.from({ length: dodCount }, (_, i) => ({ id: `D0${i + 1}`, text: `done${i}`, evidence: "command" })), scope: { allowed_modified_files: files } }));
    writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: [], files: files.map((path) => ({ path })) }));
    writeFileSync(join(run, "candidate.patch"), patch);
  };
  const runCase = async (probs) => {
    const pass1Prob = probs.length > 0 ? 0.77 : 0.66;
    const calls = [];
    const deps = { ...REAL_EXEC_DEPS, loadLockedBatteries: async () => REAL_EXEC_DEPS.loadLockedBatteries("../plugins/decisions"), ask: async (settings, _ledger, battery, state, ctx) => {
      calls.push({ state, ctx });
      if (calls.length === 1) {
        assert.equal(settings.timeout_seconds, 10.0);
        assert.equal(settings.budget_seconds, 10.5);
        assert.deepEqual([...ctx.keys()], ["task", "stage"]);
        assert.equal(state.has("diff_by_file"), true);
        assert.ok([...state.get("diff_summary")].length <= 5600);
        return new Map([["status", "answered"], ["answers", new Map([["claims_unsupported", new Map([["type", "noul"], ["noul", pass1Prob]])]])]]);
      }
      assert.equal(state.has("diff_by_file"), false, "fine slices must not inherit full file detail");
      assert.equal(ctx.get("probe_pass"), "fine_slice");
      const idx = Number(String(ctx.get("slice_id")).replace(/[^0-9]/g, "")) - 1;
      const p = ctx.get("slice_axis") === "dod" && idx >= 0 && idx < probs.length ? probs[idx] : 0.10;
      return new Map([["status", "answered"], ["answers", new Map([["claims_unsupported", new Map([["type", "noul"], ["noul", p]])]])]]);
    } };
    await runJev(hub, ts, "6j-jev", deps, { nowMs: () => 1000 });
    return { record: ts.get("jev").get("6j-jev"), calls };
  };
  setup(["f1.ts"], 20, 2, makePatch(1, 20));
  const small = await runCase([]);
  assert.equal(small.record.get("volume_profile").get("tier"), "SMALL");
  assert.equal(small.record.get("gated_blocked"), true, "SMALL 0.66 must still block");
  setup(["f1.ts", "f2.ts", "f3.ts"], 30, 3, makePatch(3, 30));
  const medium = await runCase([]);
  assert.equal(medium.record.get("volume_profile").get("tier"), "MEDIUM");
  assert.equal(medium.record.get("gated_blocked"), false, "MEDIUM 0.66 must not block");
  setup(Array.from({ length: 6 }, (_, i) => `f${i + 1}.ts`), 87, 6, makePatch(6, 87));
  const large = await runCase([0.10, 0.20, 0.25, 0.15, 0.18, 0.12]);
  const record = large.record;
  const volume = record.get("volume_profile");
  assert.equal(volume.get("tier"), "LARGE");
  assert.equal(volume.get("fileCount"), 6n);
  assert.equal(volume.get("changedLines"), 1044n);
  assert.equal(volume.get("dodCount"), 6n);
  assert.equal(volume.get("effectiveAction"), 0.76);
  assert.deepEqual([...volume.keys()], ["tier", "fileCount", "changedLines", "dodCount", "normativeChars", "baseReview", "baseAction", "probeWatermark", "effectiveReview", "effectiveAction"]);
  assert.deepEqual([...record.keys()], ["status", "reason", "answers", "battery", "battery_version", "at", "mode", "action_flags", "gated_blocked", "localization_status", "heatmaps", "hotspots", "action_criteria", "volume_profile", "calibration_downgraded", "calibration_downgraded_dims", "required_rebuttal_ids"]);
  assert.equal(record.get("gated_blocked"), false);
  assert.equal(record.get("calibration_downgraded"), true);
  assert.deepEqual(record.get("calibration_downgraded_dims"), ["claims_unsupported"]);
  assert.equal(record.get("required_rebuttal_ids").length, 1);
  assert.ok(record.get("required_rebuttal_ids")[0].startsWith("claims_unsupported."));
  assert.ok(large.calls.length >= 3, "large task must have successful fine slices");
  const report = readFileSync(join(repo, ".agent", "mailbox", "tasks", "T119-6j-jev", "report.md"), "utf8");
  assert.ok(report.includes("- 体量校准档位：LARGE（files=6, lines=1044, dod=6 -> review=0.35, action=0.76, watermark=0.50）"));
  assert.ok(report.includes("- localization_status:"));
} finally {
  rmSync(repo, { recursive: true, force: true });
}
''')

