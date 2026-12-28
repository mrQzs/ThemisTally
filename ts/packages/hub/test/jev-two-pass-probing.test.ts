// T118 J1：JEV 粗细两级并发微切片探针、零自由文本热力定位与 gating 返工全链路测试。
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { initFileAttributes } from "@themis/base/native";
import { pyGet, pyItem, pyStrValue } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, dumps } from "@themis/base/pyjson";
import { redactState } from "@themis/base/secrets";
import { type Settings, settingsFromConfig } from "@themis/config/decisions";
import {
  extractContractMiddleExcerpt,
  formatJevGatingReworkBlockers,
  packJevStateWithinCap,
  runCoarseToFineProbing,
  splitPatchByFile,
} from "@themis/hub/jev-two-pass";
import { carrySource, reworkSection } from "@themis/hub/exec";
import { Hub } from "@themis/hub/mailbox";
import { normativeContractSha256 } from "@themis/hub/normative";
import { type ExecDeps, REAL_EXEC_DEPS, runJev, startRework } from "@themis/hub/runexec";
import { guard, newTaskState } from "@themis/hub/taskstate";

const REPO_DECISIONS_DIR = fileURLToPath(new URL("../../../../plugins/decisions", import.meta.url));

async function loadRealReportScreenBattery(): Promise<PyDict> {
  const batteries = await REAL_EXEC_DEPS.loadLockedBatteries(REPO_DECISIONS_DIR);
  return pyItem(batteries, "report-screen") as PyDict;
}

describe("T118 JEV 粗细两级微切片探针与 gating 返工闭环", () => {
  // 场景 1：extractContractMiddleExcerpt
  test("场景 1: extractContractMiddleExcerpt 码点边界与非 BMP 支持", () => {
    expect(extractContractMiddleExcerpt("a".repeat(6000))).toBeNull();

    const s6001 = "a".repeat(2950) + "M".repeat(101) + "z".repeat(2950);
    const mid101 = extractContractMiddleExcerpt(s6001);
    expect(mid101).toBe("M".repeat(101));
    expect([...(mid101 ?? "")].length).toBe(101);

    const s8000 = "h".repeat(2950) + "K".repeat(2100) + "t".repeat(2950);
    const mid2100 = extractContractMiddleExcerpt(s8000);
    expect(mid2100).toBe("K".repeat(2100));
    expect([...(mid2100 ?? "")].length).toBe(2100);

    const emoji = "😀".repeat(6001);
    const emojiMid = extractContractMiddleExcerpt(emoji);
    expect(emojiMid).not.toBeNull();
    expect([...(emojiMid ?? "")].length).toBe(101);
    expect([...emoji].length).toBe(6001);
  });

  // 场景 2：splitPatchByFile
  test("场景 2: splitPatchByFile 多文件切分、超 5600 确定性截断与空输入", () => {
    expect(splitPatchByFile("").size).toBe(0);
    expect(splitPatchByFile("not a unified diff").size).toBe(0);

    const blockA = `diff --git a/src/a.ts b/src/a.ts\nindex 111..222 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-oldA\n+newA\n`;
    const blockB = `diff --git a/src/b.ts b/src/b.ts\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1 +1 @@\n-oldB\n+newB\n`;
    const twoSplit = splitPatchByFile(blockA + blockB);
    expect([...twoSplit.keys()]).toEqual(["src/a.ts", "src/b.ts"]);
    expect(twoSplit.get("src/a.ts")).toBe(blockA);
    expect(twoSplit.get("src/b.ts")).toBe(blockB);

    const huge = `diff --git a/src/huge.ts b/src/huge.ts\nindex 1..2 100644\n--- a/src/huge.ts\n+++ b/src/huge.ts\n@@ -1 +1 @@\n-old\n+${"x".repeat(7000)}\n@@ -9 +9 @@\n-tailOld\n+tailNew\n`;
    const hugeSplit = splitPatchByFile(huge);
    const hugeOut = hugeSplit.get("src/huge.ts") ?? "";
    expect([...hugeOut].length).toBeLessThanOrEqual(5600);
    expect(hugeOut.startsWith("diff --git a/src/huge.ts b/src/huge.ts\n")).toBe(true);
    expect(hugeOut.includes("@@ -1 +1 @@")).toBe(true);
    expect(hugeOut.includes("+tailNew")).toBe(false);
  });

  // 场景 3：packJevStateWithinCap
  test("场景 3: packJevStateWithinCap 脱敏在前、<=19200 封顶、不改入参与幂等", () => {
    const small: PyDict = new Map<string, PyValue>([
      ["contract_markdown", "short contract"],
      ["exec_summary", "short summary"],
    ]);
    expect(packJevStateWithinCap(small)).toEqual(redactState(small)[0] as PyDict);

    const overCap: PyDict = new Map<string, PyValue>([
      ["contract_middle_excerpt", "m".repeat(7000)],
      ["exec_summary", "e".repeat(7000)],
      ["diff_summary", "d".repeat(7000)],
      ["planned_goal", "p".repeat(7000)],
      ["contract_markdown", "c".repeat(7000)],
      ["secret_token", `ghp_${"A".repeat(36)}`],
    ]);
    const packed1 = packJevStateWithinCap(overCap, 19200);
    const measured = [...dumps(redactState(packed1)[0], { ensureAscii: false, separators: [",", ":"] })].length;
    expect(measured).toBeLessThanOrEqual(19200);
    expect(dumps(packed1).includes("ghp_")).toBe(false);
    expect((overCap.get("contract_middle_excerpt") as string).length).toBe(7000);

    const packed2 = packJevStateWithinCap(packed1, 19200);
    expect(packed2).toEqual(packed1);
  });

  // 场景 4 & 5：低水位 LOW_WATERMARK 与单切片零冗余 SINGLE_SLICE
  test("场景 4 & 5: Pass 1 低水位与单切片零冗余（兼容历史字符串 DoD）", async () => {
    const battery = await loadRealReportScreenBattery();
    const settings = settingsFromConfig(new Map());
    const singleState: PyDict = new Map<string, PyValue>([
      ["definition_of_done", ["legacy string dod"]],
      ["observations", new Map<string, PyValue>([["changed_files", ["README.md"]]])],
      ["exec_summary", "E".repeat(6000)],
    ]);
    const context: PyDict = new Map<string, PyValue>([["task", "T118"], ["stage", "6j-jev"]]);

    let fineCalls = 0;
    const low = await runCoarseToFineProbing({
      suffix: "6j-jev",
      battery,
      state: singleState,
      pass1Result: new Map<string, PyValue>([
        ["status", "answered"],
        ["answers", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.21]])]])],
      ]),
      executorReportJson: new Map(),
      patchText: "",
      settings,
      ledger: "decisions.jsonl",
      context,
      ask: async () => {
        fineCalls++;
        return new Map();
      },
      nowMs: () => 1000,
      deadlineMs: 21000,
    });
    expect(fineCalls).toBe(0);
    expect(low.get("localization_status")).toBe("LOW_WATERMARK");
    expect((low.get("heatmaps") as PyDict).size).toBe(0);
    expect(low.get("hotspots")).toEqual([]);

    const single = await runCoarseToFineProbing({
      suffix: "6j-jev",
      battery,
      state: singleState,
      pass1Result: new Map<string, PyValue>([
        ["status", "answered"],
        ["answers", new Map<string, PyValue>([
          ["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.91]])],
          ["scope_creep", new Map<string, PyValue>([["type", "noul"], ["noul", 0.87]])],
        ])],
      ]),
      executorReportJson: new Map(),
      patchText: "",
      settings,
      ledger: "decisions.jsonl",
      context,
      ask: async () => {
        fineCalls++;
        return new Map();
      },
      nowMs: () => 1000,
      deadlineMs: 21000,
    });
    expect(fineCalls).toBe(0);
    expect(single.get("localization_status")).toBe("SINGLE_SLICE");
    const scopeHeat = (single.get("heatmaps") as PyDict).get("scope_creep") as PyDict[];
    expect(scopeHeat.length).toBe(1);
    expect(scopeHeat[0]?.get("slice_id")).toBe("F01");
    expect(scopeHeat[0]?.get("prob")).toBe(0.87);
  });

  // 场景 6：4 条业务 DoD + 3 个改动文件（6j-jev 并发屏障、物理隔离、题库与前三热点）
  test("场景 6: 6j-jev 7 个微切片并发屏障、物理隔离与热力/热点排序", async () => {
    const battery = await loadRealReportScreenBattery();
    const origQuestions = pyItem(battery, "questions") as PyDict;
    const origClaimsQ = origQuestions.get("claims_unsupported") as PyDict;
    const origScopeQ = origQuestions.get("scope_creep") as PyDict;

    const dod = ["D01", "D02", "D03", "D04"].map(
      (id) => new Map<string, PyValue>([["id", id], ["text", `clause ${id}`], ["evidence", "command"]]),
    );
    const state: PyDict = new Map<string, PyValue>([
      ["definition_of_done", dod],
      ["contract_scope", new Map<string, PyValue>([["allowed_modified_files", ["a.ts", "b.ts"]], ["allowed_new_files", ["c.ts"]]])],
      ["observations", new Map<string, PyValue>([["changed_files", ["a.ts", "b.ts", "c.ts"]]])],
      ["contract_markdown", "keep base contract"],
      ["exec_summary", "E".repeat(9000)],
      ["diff_summary", "F".repeat(9000)],
    ]);
    const settings = settingsFromConfig(new Map());
    settings.mode = "on";
    settings.configured_mode = "on";
    settings.budget_seconds = 10.5;
    settings.timeout_seconds = 10.0;
    const settingsSnapshot = { ...settings };

    const pass1: PyDict = new Map<string, PyValue>([
      ["status", "answered"],
      ["answers", new Map<string, PyValue>([
        ["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.58]])],
        ["scope_creep", new Map<string, PyValue>([["type", "noul"], ["noul", 0.61]])],
      ])],
    ]);

    interface CapturedCall { s: Settings; b: PyDict; st: PyDict; ctx: PyDict }
    const calls: CapturedCall[] = [];
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolveBarrier) => {
      releaseBarrier = resolveBarrier;
    });

    const ask = async (s: Settings, _ledger: string, b: PyValue, st: PyValue, ctx: PyDict): Promise<PyValue> => {
      calls.push({ s, b: b as PyDict, st: st as PyDict, ctx });
      if (calls.length === 7) releaseBarrier();
      await Promise.race([
        barrier,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Fine slices were not invoked concurrently")), 3000)),
      ]);
      const axis = ctx.get("slice_axis");
      const sid = ctx.get("slice_id");
      const q = axis === "dod" ? "claims_unsupported" : "scope_creep";
      let prob = 0.11;
      if (axis === "dod") {
        prob = sid === "D01" ? 0.09 : sid === "D02" ? 0.12 : sid === "D03" ? 0.88 : 0.11;
      } else {
        prob = sid === "F02" ? 0.79 : 0.10;
      }
      return new Map<string, PyValue>([
        ["status", "answered"],
        ["answers", new Map<string, PyValue>([[q, new Map<string, PyValue>([["type", "noul"], ["noul", prob]])]])],
      ]);
    };

    const context: PyDict = new Map<string, PyValue>([["task", "T118"], ["stage", "6j-jev"]]);
    const result = await runCoarseToFineProbing({
      suffix: "6j-jev",
      battery,
      state,
      pass1Result: pass1,
      executorReportJson: new Map(),
      patchText: "",
      settings,
      ledger: "decisions.jsonl",
      context,
      ask,
      nowMs: () => 1000,
      deadlineMs: 21000,
    });

    expect(calls.length).toBe(7);
    expect(calls.map((c) => `${String(c.ctx.get("slice_axis"))}:${String(c.ctx.get("slice_id"))}`)).toEqual([
      "dod:D01", "dod:D02", "dod:D03", "dod:D04", "file:F01", "file:F02", "file:F03",
    ]);
    for (const c of calls) {
      expect(c.b).toBeInstanceOf(Map);
      expect(c.b.get("id")).toBe(battery.get("id"));
      expect(c.b.get("version")).toBe(battery.get("version"));
      expect(c.b.get("sha256")).toBe(battery.get("sha256"));
      expect(c.b.get("thresholds")).toEqual(battery.get("thresholds"));
      const qs = c.b.get("questions") as PyDict;
      if (c.ctx.get("slice_axis") === "dod") {
        expect([...qs.keys()]).toEqual(["claims_unsupported"]);
        expect(qs.get("claims_unsupported")).toEqual(origClaimsQ);
      } else {
        expect([...qs.keys()]).toEqual(["scope_creep"]);
        expect(qs.get("scope_creep")).toEqual(origScopeQ);
      }
      expect(c.ctx.get("probe_pass")).toBe("fine_slice");
      expect(c.s.mode).toBe("on");
      expect(c.s.points).toEqual(["report-screen"]);
      expect([...dumps(redactState(c.st)[0], { ensureAscii: false, separators: [",", ":"] })].length).toBeLessThanOrEqual(19200);
    }
    expect(calls[0]?.st).not.toBe(calls[1]?.st);
    expect(calls[0]?.st.get("definition_of_done")).not.toBe(calls[1]?.st.get("definition_of_done"));
    expect((calls[0]?.st.get("definition_of_done") as PyValue[]).length).toBe(1);
    expect((state.get("definition_of_done") as PyValue[]).length).toBe(4);
    expect((state.get("exec_summary") as string).length).toBe(9000);
    expect(settings).toEqual(settingsSnapshot);

    expect(result.get("localization_status")).toBe("PROBED");
    const heatmaps = result.get("heatmaps") as PyDict;
    const claimsEntries = heatmaps.get("claims_unsupported") as PyDict[];
    expect(claimsEntries.map((e) => `${String(e.get("slice_id"))}: ${(e.get("prob") as number).toFixed(2)}`)).toEqual([
      "D01: 0.09", "D02: 0.12", "D03: 0.88", "D04: 0.11",
    ]);
    const hotspots = result.get("hotspots") as PyDict[];
    expect(hotspots.map((h) => h.get("rebuttal_id"))).toEqual(["claims_unsupported.D03", "scope_creep.F02"]);
    expect(hotspots[0]?.get("confidence")).toBeCloseTo(Math.abs(2 * 0.88 - 1), 6);
  });

  // 场景 7 & 8：3j 长合同 >6000 中段摘录、时间预算不足跳过与单切片 Fail-Open
  test("场景 7 & 8: 3j 长合同中段摘录、时间预算 <4000ms 跳过与单切片 Fail-Open", async () => {
    await initFileAttributes();
    const repo = mkdtempSync(join(tmpdir(), "t118-3j-"));
    try {
      for (const args of [["init", "-q"], ["config", "user.email", "t118@example.invalid"], ["config", "user.name", "T118"]]) {
        execFileSync("git", args, { cwd: repo, stdio: "pipe" });
      }
      writeFileSync(join(repo, "README.md"), "# base\n");
      execFileSync("git", ["add", "-A"], { cwd: repo });
      execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: repo });
      const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

      const hub = new Hub(repo);
      hub.ensure();
      const ts = newTaskState("T118", "probe", "Probe", head, true, "2026-01-01T00:00:00Z");
      ts.set("jev_mode", "advisory");
      ts.set("contract", new Map<string, PyValue>([
        ["key", "t118-3j.v1"],
        ["version", 1n],
        ["md", ".agent/plans/t118-3j.v1.md"],
        ["json", ".agent/plans/t118-3j.v1.json"],
      ]));
      mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
      mkdirSync(hub.taskDir("T118-1-plan"), { recursive: true });
      writeFileSync(join(hub.taskDir("T118-1-plan"), "report.md"), "Planned goal");

      const longMd = `# TASK: t118-3j\n\n## Identity\n- plan_version: 1\n- base_sha: ${head}\n\n## Goal\n${"G".repeat(3200)}MIDDLE_SENTINEL_CLAUSE${"H".repeat(3200)}\n`;
      writeFileSync(join(repo, ".agent/plans/t118-3j.v1.md"), longMd);
      writeFileSync(join(repo, ".agent/plans/t118-3j.v1.json"), JSON.stringify({
        title: "Probe 3j",
        definition_of_done: [{ id: "D01", text: "one", evidence: "command" }, { id: "D02", text: "two", evidence: "command" }],
        scope: { allowed_modified_files: ["a.ts", "b.ts"], allowed_new_files: [] },
      }));

      let clockCalls = 0;
      const seenStates: PyDict[] = [];
      const customDeps: ExecDeps = {
        ...REAL_EXEC_DEPS,
        ask: async (_s, _l, _b, st) => {
          seenStates.push(st as PyDict);
          return new Map<string, PyValue>([
            ["status", "answered"],
            ["answers", new Map<string, PyValue>([["direction_mismatch", new Map<string, PyValue>([["type", "noul"], ["noul", 0.75]])]])],
          ]);
        },
      };
      // 第一次调用 nowMs 返回 1000（startedMs），第二次在探针内返回 18000 → remMs = 21000 - 18000 - 1200 = 1800 < 4000
      const fields = await runJev(hub, ts, "3j-jev", customDeps, {
        nowMs: () => {
          clockCalls++;
          return clockCalls === 1 ? 1000 : 18000;
        },
      });
      expect(seenStates.length).toBe(1);
      expect(seenStates[0]?.has("contract_middle_excerpt")).toBe(true);
      expect(String(seenStates[0]?.get("contract_middle_excerpt"))).toContain("MIDDLE_SENTINEL_CLAUSE");
      expect(fields.get("需协调人决定")).toBe("无（JEV 只是参考，门禁不读）");
      const rec3j = pyGet(pyItem(ts, "jev"), "3j-jev") as PyDict;
      expect(rec3j.get("localization_status")).toBe("SKIPPED_TIME_BUDGET");

      // 单切片 Fail-Open：D01 抛错、D02 正常返回 → 不崩且保留 D02 热力
      const battery = await loadRealReportScreenBattery();
      const failOpenRes = await runCoarseToFineProbing({
        suffix: "6j-jev",
        battery,
        state: new Map<string, PyValue>([
          ["definition_of_done", [new Map<string, PyValue>([["id", "D01"]]), new Map<string, PyValue>([["id", "D02"]])]],
        ]),
        pass1Result: new Map<string, PyValue>([
          ["status", "answered"],
          ["answers", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.82]])]])],
        ]),
        executorReportJson: new Map(),
        patchText: "",
        settings: settingsFromConfig(new Map()),
        ledger: "decisions.jsonl",
        context: new Map<string, PyValue>([["task", "T118"], ["stage", "6j-jev"]]),
        ask: async (_s, _l, _b, _st, ctx) => {
          if (ctx.get("slice_id") === "D01") throw new Error("network glitch");
          return new Map<string, PyValue>([
            ["status", "answered"],
            ["answers", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.64]])]])],
          ]);
        },
        nowMs: () => 1000,
        deadlineMs: 21000,
      });
      expect(failOpenRes.get("localization_status")).toBe("PROBED");
      const survived = (failOpenRes.get("heatmaps") as PyDict).get("claims_unsupported") as PyDict[];
      expect(survived.length).toBe(1);
      expect(survived[0]?.get("slice_id")).toBe("D02");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  // 场景 9：formatJevGatingReworkBlockers
  test("场景 9: formatJevGatingReworkBlockers 真实锁定题库英文 criteria、热力与兜底", async () => {
    const battery = await loadRealReportScreenBattery();
    const questions = pyItem(battery, "questions") as PyDict;
    const claimsQ = questions.get("claims_unsupported") as PyDict;
    const criteriaMap = pyItem(claimsQ, "criteria") as PyDict;
    const realCriteria = pyStrValue(pyGet(criteriaMap, "true"));

    expect(formatJevGatingReworkBlockers(null, battery)).toBe("- 6j-jev 未记录具体拦截项（无 action_criteria 与热力数据）");

    const record: PyDict = new Map<string, PyValue>([
      ["action_flags", ["自述完成而无证据（claims_unsupported → 定位病灶: D03=0.88）"]],
      ["action_criteria", new Map<string, PyValue>([["claims_unsupported", realCriteria]])],
      ["heatmaps", new Map<string, PyValue>([[
        "claims_unsupported",
        [
          new Map<string, PyValue>([["slice_id", "D01"], ["label", "D01"], ["prob", 0.09]]),
          new Map<string, PyValue>([["slice_id", "D03"], ["label", "D03"], ["prob", 0.88]]),
        ],
      ]])],
      ["hotspots", [
        new Map<string, PyValue>([
          ["question", "claims_unsupported"],
          ["slice_id", "D03"],
          ["label", "D03"],
          ["prob", 0.88],
          ["confidence", 0.76],
          ["rebuttal_id", "claims_unsupported.D03"],
        ]),
      ]],
    ]);

    const formatted = formatJevGatingReworkBlockers(record, battery);
    expect(formatted).toContain(realCriteria);
    expect(formatted).toContain("- 热力 claims_unsupported：D01: 0.09, D03: 0.88");
    expect(formatted).toContain("- 热点 claims_unsupported → D03（D03）= 0.88（confidence 0.76；rebuttal_id claims_unsupported.D03）");
    expect(formatJevGatingReworkBlockers(record, null)).toContain(realCriteria);
  });

  // 场景 10：guard gating 放行与安全守卫不绕过
  test("场景 10: guard 在 gating 拦截下精确放行 2-contract/5-exec 且保留安全上限", () => {
    const makeState = (mode: string, stage: string, blocked: boolean): PyDict => {
      const ts = newTaskState("T118", "probe", "Probe", "0".repeat(40), true, "2026-01-01T00:00:00Z");
      ts.set("jev_mode", mode);
      ts.set("jev", new Map<string, PyValue>([[stage, new Map<string, PyValue>([["gated_blocked", blocked]])]]));
      return ts;
    };
    const contractMeta = new Map<string, string>([["type", "返工"], ["to", "contract-glm"], ["task-id", "T118-2-contract"]]);
    const execMeta = new Map<string, string>([["type", "返工"], ["to", "exec-step"], ["task-id", "T118-5-exec"]]);

    expect(guard(makeState("gating", "3j-jev", true), contractMeta)).toBeNull();
    expect(guard(makeState("gating", "6j-jev", true), execMeta)).toBeNull();

    for (const mode of ["advisory", "off"]) {
      expect(guard(makeState(mode, "3j-jev", true), contractMeta)).toBe("没有一审或终审退回 2-contract 的记录，也没有内核核验失败，站主也没有指定返工");
      expect(guard(makeState(mode, "6j-jev", true), execMeta)).toBe("没有执行之后的失败记录，也没有终审退回执行端");
    }
    expect(guard(makeState("gating", "3j-jev", false), contractMeta)).toBe("没有一审或终审退回 2-contract 的记录，也没有内核核验失败，站主也没有指定返工");

    const maxed = makeState("gating", "3j-jev", true);
    maxed.set("reworks", new Map<string, PyValue>([["2-contract", 99n]]));
    expect(String(guard(maxed, contractMeta))).toMatch(/已经返工/);

    const l1 = makeState("gating", "3j-jev", true);
    l1.set("tier", "L1");
    expect(String(guard(l1, contractMeta))).toMatch(/L1 轻量模式/);
  });

  // 场景 11 & 12：carrySource / reworkSection / startRework 真实集成链路
  test("场景 11 & 12: 真实 guard → carrySource → startRework 集成闭环与规范哈希不变", async () => {
    await initFileAttributes();
    const repo = mkdtempSync(join(tmpdir(), "t118-rework-"));
    try {
      for (const args of [["init", "-q"], ["config", "user.email", "probe@example.invalid"], ["config", "user.name", "T118"]]) {
        execFileSync("git", args, { cwd: repo, stdio: "pipe" });
      }
      writeFileSync(join(repo, "README.md"), "# base\n");
      execFileSync("git", ["add", "-A"], { cwd: repo });
      execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: repo });
      const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

      const battery = await loadRealReportScreenBattery();
      const questions = pyItem(battery, "questions") as PyDict;
      const claimsQ = questions.get("claims_unsupported") as PyDict;
      const criteriaMap = pyItem(claimsQ, "criteria") as PyDict;
      const realCriteria = pyStrValue(pyGet(criteriaMap, "true"));

      const hub = new Hub(repo);
      hub.ensure();
      const ts = newTaskState("T118", "probe", "Probe", head, true, "2026-01-01T00:00:00Z");
      ts.set("jev_mode", "gating");
      ts.set("jev", new Map<string, PyValue>([["6j-jev", new Map<string, PyValue>([
        ["gated_blocked", true],
        ["action_flags", ["自述完成而无证据（claims_unsupported → 定位病灶: D03=0.88）"]],
        ["action_criteria", new Map<string, PyValue>([["claims_unsupported", realCriteria]])],
        ["heatmaps", new Map<string, PyValue>([[
          "claims_unsupported",
          [
            new Map<string, PyValue>([["slice_id", "D01"], ["label", "D01"], ["prob", 0.09]]),
            new Map<string, PyValue>([["slice_id", "D03"], ["label", "D03"], ["prob", 0.88]]),
          ],
        ]])],
        ["hotspots", []],
      ])]]));
      ts.set("oracle", new Map<string, PyValue>([["sha", head], ["locked", true]]));
      ts.set("contract", new Map<string, PyValue>([
        ["key", "t118-probe.v1"],
        ["version", 1n],
        ["dispatched", false],
        ["md", ".agent/plans/t118-probe.v1.md"],
        ["json", ".agent/plans/t118-probe.v1.json"],
      ]));

      mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
      const v1Md = `# TASK: t118-probe\n\n## Identity\n- plan_version: 1\n- base_sha: ${head}\n- risk_level: medium\n\n## Goal\nKeep normative\n\n## Definition of done\n- D01: one\n\n## Forbidden\n- none\n`;
      writeFileSync(join(repo, ".agent/plans/t118-probe.v1.md"), v1Md);
      writeFileSync(join(repo, ".agent/plans/t118-probe.v1.json"), JSON.stringify({
        title: "Probe",
        definition_of_done: [{ id: "D01", text: "one", evidence: "command" }],
        scope: { allowed_modified_files: ["README.md"], allowed_new_files: [] },
      }));

      const run = join(repo, ".agent", "runs", "attempt-001");
      mkdirSync(join(run, "checks", "001"), { recursive: true });
      writeFileSync(join(run, "meta.json"), JSON.stringify({ base_sha: head }));
      writeFileSync(join(run, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }));
      writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: [], files: [{ path: "README.md" }] }));
      writeFileSync(join(run, "candidate.patch"), "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-# base\n+# changed\n");
      writeFileSync(join(run, "checks", "001", "checks.json"), JSON.stringify({ results: [{ status: "passed" }] }));

      const execMap = ts.get("exec") as PyDict;
      execMap.set("run_dir", run);
      execMap.set("check_ok", true);
      execMap.set("attempts_left", 3n);

      const reworkMeta = new Map<string, string>([["type", "返工"], ["to", "exec-step"], ["task-id", "T118-5-exec"]]);
      expect(guard(ts, reworkMeta)).toBeNull();
      expect(carrySource(hub, ts)).toEqual([run, "jev_gating"]);

      const advisoryTs = newTaskState("T118", "probe", "Probe", head, true, "2026-01-01T00:00:00Z");
      advisoryTs.set("jev_mode", "advisory");
      advisoryTs.set("jev", ts.get("jev") as PyValue);
      advisoryTs.set("exec", new Map<string, PyValue>([["run_dir", run], ["check_ok", true], ["attempts_left", 3n]]));
      expect(carrySource(hub, advisoryTs)).toBeNull();

      const section = reworkSection("attempt-001", head, "BLOCKER_BODY", 1n, "jev_gating");
      expect(section).toContain("### 6j-jev 门禁拦截与二阶分片定位热点（内核结构化探针，非自由文本）");
      expect(section).toContain("- 上一轮已通过自动检查与战后门禁，但在 6j-jev（gating 档位）触发结构化风险拦截：直接针对下方二阶分片探针定位的高风险 DoD 条款或改动文件块补齐真实实现、测试或证据缺口，严禁仅靠改写报告措辞刷低分类器概率。");
      expect(reworkSection("attempt-001", head, "AUDIT_BODY", 1n, "audit")).toContain("### 终审列的阻塞项（原文）");

      const beforeHash = normativeContractSha256(readFileSync(join(repo, ".agent/plans/t118-probe.v1.md"), "utf8"));
      const deps: ExecDeps = {
        ...REAL_EXEC_DEPS,
        runPd: async (_hub, args) => (args[0] === "verdict" ? [0, "verdict=REVISE"] : [0, `commit=${head}`]),
        revalidateContract: async () => [],
        loadLockedBatteries: async () => {
          throw new Error("temporary repo has no locked batteries");
        },
      };
      expect(await startRework(hub, ts, run, "jev_gating", deps)).toBeNull();
      expect((ts.get("contract") as PyDict).get("key")).toBe("t118-probe.v2");

      const v2Md = readFileSync(join(repo, ".agent/plans/t118-probe.v2.md"), "utf8");
      expect(normativeContractSha256(v2Md)).toBe(beforeHash);
      expect(v2Md).toContain("## Rework");
      expect(v2Md).toContain(realCriteria);
      expect(v2Md).toContain("D01: 0.09, D03: 0.88");

      const chain = ts.get("rework_chain") as PyDict[];
      expect(chain.at(-1)?.get("why")).toBe("jev_gating");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
