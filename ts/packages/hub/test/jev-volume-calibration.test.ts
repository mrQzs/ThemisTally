import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { redactState } from "@themis/base/secrets";
import { type PyDict, type PyValue, dumps } from "@themis/base/pyjson";
import { pyGet, pyItem } from "@themis/base/pyfmt";
import { extractNormativeContract } from "../src/normative.ts";
import {
  buildBalancedDiffExcerpt, computeJevVolumeProfile, evaluateCalibratedGating,
  packJevStateWithinCap, type JevVolumeInput, type JevVolumeProfile,
} from "../src/jev-two-pass.ts";
import { Hub } from "../src/mailbox.ts";
import { type ExecDeps, REAL_EXEC_DEPS, runJev } from "../src/runexec.ts";
import { newTaskState } from "../src/taskstate.ts";

const cp = (text: string): number => Array.from(text).length;
const thresholds = (): PyDict => new Map<string, PyValue>([["review", 0.35], ["action", 0.70], ["severity_action", 2.0]]);

function fileBlock(index: number, pairs = 50): string {
  const name = `f${index}.ts`;
  return `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,${pairs} +1,${pairs} @@\n`
    + Array.from({ length: pairs }, (_, j) => `-old${index}-${j}\n+new${index}-${j} 😀\n`).join("");
}

function volume(overrides: Partial<JevVolumeInput> = {}): JevVolumeProfile {
  return computeJevVolumeProfile({
    suffix: "6j-jev", mdText: "# Contract\n\n## Goal\nG", contract: new Map<string, PyValue>([["definition_of_done", ["a", "b"]]]),
    scopeFileCount: 1, patchFileCount: 1, changedLines: 20, thresholds: thresholds(), ...overrides,
  });
}

function noul(p1: number): PyValue {
  return new Map<string, PyValue>([["type", "noul"], ["noul", p1]]);
}

function heat(entries: readonly (readonly [string, number])[]): PyValue {
  return new Map<string, PyValue>([["claims_unsupported", entries.map(([slice_id, prob]) => new Map<string, PyValue>([["slice_id", slice_id], ["prob", prob]]))]]);
}

describe("J2 公平 Diff 与状态回收", () => {
  test("六文件 600 行公平打包，经真实 redactState 后各文件头与 Hunk 头均保留", () => {
    const patch = Array.from({ length: 6 }, (_, i) => fileBlock(i + 1)).join("");
    const bundle = buildBalancedDiffExcerpt(patch);
    expect(bundle.changedLines).toBe(600);
    expect(bundle.perFileDiffs.size).toBe(6);
    expect(cp(bundle.fullExcerpt)).toBeLessThanOrEqual(5600);
    const redacted = String(redactState(bundle.fullExcerpt)[0]);
    expect(redacted).toBe(bundle.fullExcerpt);
    for (let i = 1; i <= 6; i++) {
      expect(bundle.fileLineCounts.get(`f${i}.ts`)).toBe(100);
      expect(cp(bundle.perFileDiffs.get(`f${i}.ts`) ?? "")).toBeLessThanOrEqual(5600);
      expect(redacted).toContain(`diff --git a/f${i}.ts b/f${i}.ts`);
      expect(redacted).toContain("@@ -1,50 +1,50 @@");
      expect(redacted).toContain(`new${i}-`);
    }
    expect(buildBalancedDiffExcerpt(patch)).toEqual(bundle);
  });

  test("无 diff 头回退、同名按序合并、公平截断标记与极小/emoji 预算", () => {
    const unified = "--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n";
    expect(buildBalancedDiffExcerpt(unified)).toEqual({
      fullExcerpt: unified, perFileDiffs: new Map([["(patch)", unified]]), changedLines: 2,
      fileLineCounts: new Map([["(patch)", 2]]),
    });
    const a = "diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-a1\n+a2\n";
    const a2 = "diff --git a/a.ts b/a.ts\n@@ -9 +9 @@\n-a9\n+a10\n";
    const merged = buildBalancedDiffExcerpt(a + a2).perFileDiffs.get("a.ts");
    expect(merged).toBe(a + a2);
    expect(buildBalancedDiffExcerpt(a + a2).changedLines).toBe(4);
    const huge = fileBlock(9, 400);
    const one = buildBalancedDiffExcerpt(huge);
    expect(one.fullExcerpt.startsWith("diff --git a/f9.ts b/f9.ts\n")).toBe(true);
    expect(one.fullExcerpt).toContain("@@ -1,400 +1,400 @@");
    expect(one.fullExcerpt).toContain("... [file diff truncated fairly] ...");
    expect(cp(one.fullExcerpt)).toBeLessThanOrEqual(5600);
    for (const cap of [0, 5, 33, 200, 340]) {
      const tiny = buildBalancedDiffExcerpt(huge, cap).fullExcerpt;
      expect(cp(tiny)).toBeLessThanOrEqual(cap);
      if (cap >= 11) expect(tiny.startsWith("diff --git ")).toBe(true);
    }
    const emoji = buildBalancedDiffExcerpt("diff --git a/e.ts b/e.ts\n@@ -1 +1 @@\n-old\n+" + "😀".repeat(300) + "\n", 340);
    expect(cp(emoji.fullExcerpt)).toBeLessThanOrEqual(340);
    expect(emoji.changedLines).toBe(2);
    expect(buildBalancedDiffExcerpt("  \n").fullExcerpt).toBe("");
  });

  test("超限先回收 diff_by_file，主摘要与输入保持不变且幂等", () => {
    const state: PyDict = new Map<string, PyValue>([
      ["contract_middle_excerpt", "M".repeat(7000)],
      ["diff_summary", "PRIMARY_SUMMARY" + "D".repeat(7000)],
      ["diff_by_file", new Map<string, PyValue>([["a.ts", "X".repeat(7000)], ["b.ts", "Y".repeat(7000)]])],
      ["executor_report", new Map<string, PyValue>([["text", "R".repeat(7000)]])],
    ]);
    const before = dumps(state, { ensureAscii: false, separators: [",", ":"] });
    const packed = packJevStateWithinCap(state);
    expect(packed.has("diff_by_file")).toBe(false);
    expect(String(packed.get("diff_summary")).startsWith("PRIMARY_SUMMARY")).toBe(true);
    expect(cp(dumps(redactState(packed)[0], { ensureAscii: false, separators: [",", ":"] }))).toBeLessThanOrEqual(19200);
    expect(dumps(state, { ensureAscii: false, separators: [",", ":"] })).toBe(before);
    expect(packJevStateWithinCap(packed)).toEqual(packed);
  });
});

describe("J2 客观体量画像与纯函数校准", () => {
  test("三档常量、过滤去重与 6j scope 空值回退", () => {
    expect(volume().tier).toBe("SMALL");
    expect(volume()).toMatchObject({ effectiveReview: 0.32, effectiveAction: 0.64, probeWatermark: 0.50 });
    const mediumInput: JevVolumeInput = {
      suffix: "3j-jev", mdText: "# Contract\n\n## Goal\nG",
      contract: new Map<string, PyValue>([["definition_of_done", ["a", "b", "c"]], ["scope", new Map<string, PyValue>([
        ["allowed_modified_files", [" a.ts ", "a.ts", "*.tmp", "x?.ts", "无", "", 7]],
        ["allowed_new_files", ["b.ts", "c.ts"]], ["allowed_deleted_files", ["d.ts"]],
      ])]]), scopeFileCount: 99, patchFileCount: 99, changedLines: 0, thresholds: thresholds(),
    };
    expect(computeJevVolumeProfile(mediumInput)).toMatchObject({ tier: "MEDIUM", fileCount: 4, effectiveReview: 0.35, effectiveAction: 0.70, probeWatermark: 0.52 });
    expect(volume({ scopeFileCount: 0, patchFileCount: 3, changedLines: 90, mdText: "" })).toMatchObject({ tier: "MEDIUM", fileCount: 3, changedLines: 90 });
    expect(volume({ scopeFileCount: 0, patchFileCount: 0, changedLines: 0, mdText: "" }).tier).toBe("MEDIUM");
    expect(volume({ scopeFileCount: 6, changedLines: 520 })).toMatchObject({ tier: "LARGE", effectiveReview: 0.35, effectiveAction: 0.76, probeWatermark: 0.50 });
  });

  test("4/5 文件、249/250 行、5/6 DoD、2500/6000 码点边界", () => {
    expect(volume({ scopeFileCount: 4, changedLines: 249 }).tier).toBe("MEDIUM");
    expect(volume({ scopeFileCount: 5 }).tier).toBe("LARGE");
    expect(volume({ scopeFileCount: 1, changedLines: 249 }).tier).toBe("MEDIUM");
    expect(volume({ scopeFileCount: 1, changedLines: 250 }).tier).toBe("LARGE");
    const contract = (n: number): PyDict => new Map<string, PyValue>([["definition_of_done", Array.from({ length: n }, () => "done")]]);
    expect(volume({ contract: contract(5) }).tier).toBe("MEDIUM");
    expect(volume({ contract: contract(6) }).tier).toBe("LARGE");
    const md = (n: number): string => "G".repeat(n);
    expect(volume({ mdText: md(2500) }).tier).toBe("SMALL");
    expect(volume({ mdText: md(6000) }).tier).toBe("LARGE");
    expect(volume({ mdText: "", changedLines: 0 }).tier).toBe("MEDIUM");
    expect(volume({ suffix: "3j-jev", mdText: "G", contract: new Map<string, PyValue>([["definition_of_done", ["a"]], ["scope", new Map<string, PyValue>([["allowed_modified_files", ["a.ts"]]])]]) }).tier).toBe("SMALL");
    expect(volume({ changedLines: 40 }).tier).toBe("SMALL");
    expect(volume({ changedLines: 41 }).tier).toBe("MEDIUM");
    const prefix = md(0);
    expect(cp(extractNormativeContract(prefix + "😀".repeat(2500)))).toBe(prefix.length + 2500);
    expect(volume({ mdText: prefix + "😀".repeat(2500) }).tier).toBe("SMALL");
    expect(volume({ mdText: prefix + "😀".repeat(6000) }).tier).toBe("LARGE");
    expect(volume({ mdText: "# Contract\n\n## Goal\nG\n\n## Rework\n" + "R".repeat(9000) }).tier).toBe("SMALL");
  });

  test("LARGE 仅双切片且最高概率严格小于 0.55 时降级，score 永不降级", () => {
    const profile = volume({ scopeFileCount: 6, changedLines: 520 });
    const evaluate = (p1: number, entries: PyValue, status = "PROBED") => evaluateCalibratedGating({
      profile, answers: new Map<string, PyValue>([["claims_unsupported", noul(p1)]]),
      heatmaps: entries, localizationStatus: status, thresholds: thresholds(),
    });
    const low = evaluate(0.77, heat([["D01", 0.20], ["D02", 0.25]]));
    expect(low.flaggedActionQuestions).toEqual([]);
    expect(low.calibrationDowngraded).toBe(true);
    expect(low.requiredRebuttalIds).toEqual(["claims_unsupported.D02"]);
    expect(evaluate(0.77, heat([["D01", 0.55], ["D02", 0.25]])).flaggedActionQuestions).toEqual(["claims_unsupported"]);
    expect(evaluate(0.77, heat([["D01", 0.88], ["D02", 0.25]])).flaggedActionQuestions).toEqual(["claims_unsupported"]);
    expect(evaluate(0.77, heat([["D01", 0.20]]), "SINGLE_SLICE").flaggedActionQuestions).toEqual(["claims_unsupported"]);
    expect(evaluate(0.77, heat([["D01", 0.20]]), "PROBED").flaggedActionQuestions).toEqual(["claims_unsupported"]);
    const score = evaluateCalibratedGating({ profile, answers: new Map<string, PyValue>([["risk", new Map<string, PyValue>([["type", "score"], ["score", 2.0], ["confidence", 0.5]])]]), heatmaps: new Map(), localizationStatus: "PROBED", thresholds: thresholds() });
    expect(score.flaggedActionQuestions).toEqual(["risk"]);
    expect(score.calibrationDowngraded).toBe(false);
    expect(score.requiredRebuttalIds).toEqual(["risk"]);
  });

  test("rebuttal 顺序、前三、同分排序、单切片与双高门控", () => {
    const profile = volume();
    const answers: PyValue = new Map<string, PyValue>([
      ["claims_unsupported", noul(0.56)], ["risk", new Map<string, PyValue>([["type", "score"], ["score", 1.8], ["confidence", 0.5]])],
    ]);
    const result = evaluateCalibratedGating({ profile, answers, heatmaps: heat([["D01", 0.90], ["D03", 0.88], ["D02", 0.88], ["D04", 0.70], ["D05", 0.62]]), localizationStatus: "PROBED", thresholds: thresholds() });
    expect(result.flaggedActionQuestions).toEqual([]);
    expect(result.requiredRebuttalIds).toEqual(["claims_unsupported.D01", "claims_unsupported.D02", "claims_unsupported.D03", "risk"]);
    const low = evaluateCalibratedGating({ profile, answers: new Map<string, PyValue>([["claims_unsupported", noul(0.56)]]), heatmaps: heat([["D01", 0.25]]), localizationStatus: "PROBED", thresholds: thresholds() });
    expect(low.requiredRebuttalIds).toEqual([]);
    const one = evaluateCalibratedGating({ profile, answers: new Map<string, PyValue>([["claims_unsupported", noul(0.66)]]), heatmaps: heat([["D01", 0.25]]), localizationStatus: "PROBED", thresholds: thresholds() });
    expect(one.requiredRebuttalIds).toEqual(["claims_unsupported.D01"]);
    const none = evaluateCalibratedGating({ profile, answers: new Map<string, PyValue>([["claims_unsupported", noul(0.66)]]), heatmaps: new Map(), localizationStatus: "PROBED", thresholds: thresholds() });
    expect(none.requiredRebuttalIds).toEqual(["claims_unsupported"]);
    expect(evaluateCalibratedGating({ profile, answers: new Map(), heatmaps: new Map(), localizationStatus: "PROBED", thresholds: thresholds() }).requiredRebuttalIds).toEqual([]);
    // 普通对象 thresholds / heatmaps 容器兼容不抛异常
    const plainThresholds = { review: 0.40, action: 0.80, severity_action: 2.0 } as unknown as PyValue;
    const plainProfile = computeJevVolumeProfile({
      suffix: "3j-jev", mdText: "# Contract\n\n## Goal\nG",
      contract: { definition_of_done: ["D1"], scope: { allowed_modified_files: ["a.ts"] } } as unknown as PyValue,
      scopeFileCount: 0, patchFileCount: 0, changedLines: 0, thresholds: plainThresholds,
    });
    expect(plainProfile).toMatchObject({ tier: "SMALL", baseReview: 0.40, baseAction: 0.80, effectiveReview: 0.37, effectiveAction: 0.74 });
    expect(evaluateCalibratedGating({
      profile: plainProfile, answers: new Map<string, PyValue>([["claims_unsupported", noul(0.75)]]),
      heatmaps: {} as unknown as PyValue, localizationStatus: "NOT_ANSWERED", thresholds: plainThresholds,
    })).toEqual({
      flaggedActionQuestions: ["claims_unsupported"], calibrationDowngraded: false,
      calibrationDowngradedDims: [], requiredRebuttalIds: ["claims_unsupported"],
    });
  });
});

const DECISIONS = join(dirname(fileURLToPath(import.meta.url)), "../../../../plugins/decisions");

async function runTask(options: { files: number; pairs: number; dod: number; p1: number; fine?: number; now?: () => number; extraAnswer?: PyValue }): Promise<{ record: PyDict; report: string; firstState: PyDict; sliceStates: PyDict[] }> {
  const repo = mkdtempSync(join(tmpdir(), "jev-j2-"));
  try {
    for (const args of [["init", "-q"], ["config", "user.email", "j2@example.invalid"], ["config", "user.name", "J2"]]) execFileSync("git", args, { cwd: repo, stdio: "pipe" });
    writeFileSync(join(repo, "README.md"), "base\n");
    execFileSync("git", ["add", "README.md"], { cwd: repo, stdio: "pipe" });
    execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: repo, stdio: "pipe" });
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
    const hub = new Hub(repo);
    hub.ensure();
    const ts = newTaskState("T119", "j2", "J2", head, true, "2026-01-01T00:00:00Z");
    ts.set("jev_mode", "gating");
    ts.set("jev", new Map());
    const key = "t119-j2.v1";
    (pyItem(ts, "contract") as PyDict).set("key", key);
    mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
    const mdText = "# Contract\n\n## Goal\n" + "G".repeat(100);
    writeFileSync(join(repo, ".agent", "plans", `${key}.md`), mdText);
    writeFileSync(join(repo, ".agent", "plans", `${key}.json`), JSON.stringify({
      title: "J2", scope: { allowed_modified_files: Array.from({ length: options.files }, (_, i) => `f${i + 1}.ts`) },
      definition_of_done: Array.from({ length: options.dod }, (_, i) => ({ id: `D${String(i + 1).padStart(2, "0")}`, text: `done${i}`, evidence: "command" })),
    }));
    const runDir = join(repo, ".agent", "runs", "r1");
    mkdirSync(runDir, { recursive: true });
    const scopeFiles = Array.from({ length: options.files }, (_, i) => ({ path: `f${i + 1}.ts` }));
    writeFileSync(join(runDir, "scope.json"), JSON.stringify({ files: scopeFiles }));
    writeFileSync(join(runDir, "observations.json"), "{}");
    writeFileSync(join(runDir, "executor-report.json"), JSON.stringify({ dod: Array.from({ length: options.dod }, (_, i) => ({ id: `D${String(i + 1).padStart(2, "0")}`, files: options.files === 1 ? ["f1.ts"] : [] })) }));
    writeFileSync(join(runDir, "summary.md"), "summary");
    writeFileSync(join(runDir, "candidate.patch"), options.pairs === 0 ? "" : Array.from({ length: options.files }, (_, i) => fileBlock(i + 1, options.pairs)).join(""));
    (pyItem(ts, "exec") as PyDict).set("run_dir", runDir);
    const stages = pyItem(ts, "stages") as PyDict;
    (pyItem(stages, "5-exec") as PyDict).set("fields", new Map());
    let pass = 0;
    let firstState: PyDict = new Map();
    const sliceStates: PyDict[] = [];
    const deps: ExecDeps = { ...REAL_EXEC_DEPS, loadLockedBatteries: async () => REAL_EXEC_DEPS.loadLockedBatteries(DECISIONS), ask: async (_settings, _ledger, _battery, state, context) => {
      pass++;
      if (pass === 1) {
        firstState = state as PyDict;
        const answers: PyDict = new Map<string, PyValue>([["claims_unsupported", noul(options.p1)]]);
        if (options.extraAnswer) answers.set("risk", options.extraAnswer);
        return new Map<string, PyValue>([["status", "answered"], ["answers", answers]]);
      }
      sliceStates.push(state as PyDict);
      const name = pyGet(context, "slice_axis") === "dod" ? "claims_unsupported" : "scope_creep";
      return new Map<string, PyValue>([["status", "answered"], ["answers", new Map<string, PyValue>([[name, noul(options.fine ?? 0.12)]])]]);
    } };
    await runJev(hub, ts, "6j-jev", deps, { nowMs: options.now ?? (() => 1000) });
    const record = pyGet(pyItem(ts, "jev"), "6j-jev") as PyDict;
    return { record, report: readFileSync(join(hub.taskDir("T119-6j-jev"), "report.md"), "utf8"), firstState, sliceStates };
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

describe("J2 runJev 真实接线", () => {
  test("SMALL 拦 0.66，MEDIUM 不拦；record 与 report 键序/摘要正确", async () => {
    const small = await runTask({ files: 1, pairs: 10, dod: 2, p1: 0.66 });
    expect(pyGet(small.record.get("volume_profile") as PyValue, "tier")).toBe("SMALL");
    expect(small.record.get("gated_blocked")).toBe(true);
    const medium = await runTask({ files: 3, pairs: 30, dod: 3, p1: 0.66 });
    expect(pyGet(medium.record.get("volume_profile") as PyValue, "tier")).toBe("MEDIUM");
    expect(medium.record.get("gated_blocked")).toBe(false);
    expect([...small.record.keys()]).toEqual(["status", "reason", "answers", "battery", "battery_version", "at", "mode", "action_flags", "gated_blocked", "localization_status", "heatmaps", "hotspots", "action_criteria", "volume_profile", "calibration_downgraded", "calibration_downgraded_dims", "required_rebuttal_ids"]);
    expect([...(small.record.get("volume_profile") as PyDict).keys()]).toEqual(["tier", "fileCount", "changedLines", "dodCount", "normativeChars", "baseReview", "baseAction", "probeWatermark", "effectiveReview", "effectiveAction"]);
    expect((small.record.get("volume_profile") as PyDict).get("fileCount")).toBe(1n);
    expect(small.report).toContain("- 体量校准档位：SMALL（files=1, lines=20, dod=2 -> review=0.32, action=0.64, watermark=0.50）");
    expect(small.report).toContain("- localization_status:");
    expect((small.firstState.get("diff_by_file") as PyDict).size).toBe(1);
    expect(small.sliceStates.length).toBeGreaterThanOrEqual(1);
    for (const slice of small.sliceStates) expect(slice.has("diff_by_file")).toBe(false);
    expect(cp(dumps(redactState(small.firstState)[0], { ensureAscii: false, separators: [",", ":"] }))).toBeLessThanOrEqual(19200);
  });

  test("LARGE 双低分降级；D03=0.88 或超时仍拦截；score 不降级", async () => {
    const low = await runTask({ files: 6, pairs: 100, dod: 6, p1: 0.77, fine: 0.25 });
    expect(pyGet(low.record.get("volume_profile") as PyValue, "tier")).toBe("LARGE");
    expect(low.record.get("gated_blocked")).toBe(false);
    expect(low.record.get("calibration_downgraded")).toBe(true);
    expect(low.record.get("calibration_downgraded_dims")).toEqual(["claims_unsupported"]);
    expect((low.record.get("required_rebuttal_ids") as string[]).some((id) => id.startsWith("claims_unsupported."))).toBe(true);
    const high = await runTask({ files: 6, pairs: 100, dod: 6, p1: 0.77, fine: 0.88 });
    expect(high.record.get("gated_blocked")).toBe(true);
    expect((high.record.get("required_rebuttal_ids") as string[]).length).toBeGreaterThan(0);
    let ticks = 0;
    const timeout = await runTask({ files: 6, pairs: 100, dod: 6, p1: 0.77, now: () => ticks++ === 0 ? 1000 : 25000 });
    expect(timeout.record.get("gated_blocked")).toBe(true);
    const score = await runTask({ files: 6, pairs: 100, dod: 6, p1: 0.77, fine: 0.25, extraAnswer: new Map<string, PyValue>([["type", "score"], ["score", 2.0], ["confidence", 0.5]]) });
    expect(score.record.get("gated_blocked")).toBe(true);
    expect(score.record.get("required_rebuttal_ids")).toContain("risk");
  });

  test("空补丁保持 MEDIUM 且 0.66 不拦截", async () => {
    const result = await runTask({ files: 3, pairs: 0, dod: 3, p1: 0.66 });
    expect(pyGet(result.record.get("volume_profile") as PyValue, "tier")).toBe("MEDIUM");
    expect(result.record.get("gated_blocked")).toBe(false);
  });
});
