// T111 G3 战后变异动态配额、--deselect 真实杀死矩阵、7-audit-post 越界缺陷零返工直通
// 以及本次 L2 实战暴露的 5 项 TT 运行时修复的完整单测与集成测试。
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initFileAttributes } from "@themis/base/native";
import { PyOut } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { cmdMutate } from "@themis/dispatcher/mutate";
import { ProviderPermitStore } from "@themis/quizs-base/permits";
import { computeBallotBudgetTarget, validateBallotBeforeSend, verifyBallotContext } from "../src/ballot.ts";
import { applyBudgetRaise } from "../src/commands.ts";
import { OWNER, STAGE_ORDER } from "../src/constants.ts";
import { contractPaths } from "../src/contract.ts";
import { Engine, REAL_ENGINE_DEPS } from "../src/engine.ts";
import { REAL_GATE_POST_DEPS, acceptGatePost, candidateDefects, runMutations } from "../src/gatepost.ts";
import { renderLetter } from "../src/letters.ts";
import { Hub, ledgerEvents } from "../src/mailbox.ts";
import {
  computeMutationQuota,
  defectRulingProblems,
  deriveDeselectedSpec,
  mutationQuotaProblems,
  parseCandidatePatchForQuota,
  validateCandidateDefectsGrounding,
} from "../src/mutation-quota.ts";
import { turnPrompt } from "../src/prompt.ts";
import { SCHEMA_KEYWORDS } from "../src/schema.ts";
import { guard, invalidateAfter, newTaskState } from "../src/taskstate.ts";
import { classifyWorkerOutcomeFailure, readDraftDeliverable, reclaimExpiredTurnTmpDirs, removeDirJunctionSafe } from "../src/turn.ts";
import { QUIZS_BEHAVIOR_ERRORS, QUIZS_CANCELLED, QUIZS_OUTPUT_STOP, QUIZS_PERMIT_HELD } from "../src/constants.ts";

await initFileAttributes();

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const cleanupRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupRoots.push(dir);
  return dir;
}

afterEach(() => {
  while (cleanupRoots.length > 0) {
    const dir = cleanupRoots.pop();
    if (dir) removeDirJunctionSafe(dir);
  }
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
}

function initGitFixture(prefix: string): { root: string; sha: string; hub: Hub } {
  const root = makeTempDir(prefix);
  const hub = new Hub(root);
  hub.ensure();
  git(root, "init", "-q");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.invalid");
  writeFileSync(join(root, "anchor.ts"), "header\nexport const verifiedAnchor = 111;\nfooter\n", "utf8");
  writeFileSync(join(root, ".gitignore"), ".agent/\n", "utf8");
  git(root, "add", ".");
  git(root, "commit", "-qm", "base");
  const sha = git(root, "rev-parse", "HEAD");
  return { root, sha, hub };
}

function makeMutation(name: string, file: string, old: string, extra: Record<string, PyValue> = {}): PyDict {
  return new Map<string, PyValue>([["name", name], ["file", file], ["old", old], ["new", "__BAD__"], ...Object.entries(extra)]);
}

function makeMeta(
  name: string,
  overrides: Record<string, PyValue> = {},
): PyDict {
  return new Map<string, PyValue>([
    ["name", name],
    ["category", "BRANCH_OR_BOUNDARY"],
    ["equivalent_kind", "NONE"],
    ["equivalent_guard_file", ""],
    ["equivalent_guard_quote", ""],
    ...Object.entries(overrides),
  ]);
}

describe("D01/D02/D03: 动态配额、Patch 解析、Hunk 作用域、必测接线与 equivalent 双锁", () => {
  test("computeMutationQuota 按公式计算且保证防死锁不变式", () => {
    expect(computeMutationQuota(0, 0)).toEqual({ minTotal: 0, maxTotal: 4 });
    expect(computeMutationQuota(0, 999)).toEqual({ minTotal: 0, maxTotal: 4 });
    expect(computeMutationQuota(1, 30)).toEqual({ minTotal: 1, maxTotal: 7 });
    expect(computeMutationQuota(4, 200)).toEqual({ minTotal: 4, maxTotal: 16 });
    expect(computeMutationQuota(30, 150)).toEqual({ minTotal: 30, maxTotal: 34 });
    for (const [m, l] of [[0, 10], [1, 1], [5, 1000], [25, 0], [50, 500]] as const) {
      const q = computeMutationQuota(m, l);
      expect(q.maxTotal).toBeGreaterThanOrEqual(m + 4);
      expect(q.maxTotal).toBeGreaterThanOrEqual(q.minTotal);
    }
  });

  test("parseCandidatePatchForQuota 支持 CRLF、注释与空行过滤、区间合并、新文件与无 hunk 降级", () => {
    const patch = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,2 +1,4 @@",
      " keep",
      "-deleted()",
      "+const x = 1;",
      "+",
      "+// comment",
      "@@ -4,1 +5,2 @@",
      "+/* block",
      "+const y = 2;",
      "diff --git a/tests/ignored.test.ts b/tests/ignored.test.ts",
      "--- a/tests/ignored.test.ts",
      "+++ b/tests/ignored.test.ts",
      "@@ -1 +1 @@",
      "+import { nope } from './nope';",
    ].join("\r\n");
    const stats = parseCandidatePatchForQuota(patch, ["src/a.ts"]);
    expect(stats.executableLines).toBe(2);
    expect([...stats.executableLinesByFile]).toEqual([["src/a.ts", 2]]);
    expect([...stats.modifiedRanges]).toEqual([["src/a.ts", [[1, 6]]]]);
    expect(stats.hasNewFileOrCrossFileWiring).toBe(false);

    const degraded = parseCandidatePatchForQuota("plain text without diff", ["src/a.ts"]);
    expect(degraded.executableLines).toBe(0);
    expect(degraded.modifiedRanges.size).toBe(0);
    expect(degraded.hasNewFileOrCrossFileWiring).toBe(false);
  });

  test("mutationQuotaProblems 覆盖总配额、单文件上限、噪音、Hunk ±3 边界、必测接线、category 虚标、LITERAL 占比与 equivalent 双锁", () => {
    const workspace = makeTempDir("t111-quota-");
    mkdirSync(join(workspace, "pkg"), { recursive: true });
    const srcLines = Array.from({ length: 20 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n") + "\n";
    writeFileSync(join(workspace, "pkg", "a.ts"), srcLines, "utf8");
    writeFileSync(join(workspace, "pkg", "guard.ts"), "export function guardCheck(x: string) { if (alreadyChecked(x)) return true; return false; }\n", "utf8");

    const patch = "diff --git a/pkg/a.ts b/pkg/a.ts\n--- a/pkg/a.ts\n+++ b/pkg/a.ts\n@@ -10 +10 @@\n-old\n+const line10 = 10;\n";
    const baseInput = { workspace, changedNonTestFiles: ["pkg/a.ts"], patchText: patch, unmutatedCount: 0 };

    // Hunk ±3 边界精确校验（10 ± 3 => [7, 13] 命中，6 与 14 拒收）
    expect(mutationQuotaProblems({ ...baseInput, spec: new Map([["mutations", [makeMutation("at7", "pkg/a.ts", "const line7 = 7;")]]]), output: new Map() })).toEqual([]);
    expect(mutationQuotaProblems({ ...baseInput, spec: new Map([["mutations", [makeMutation("at13", "pkg/a.ts", "const line13 = 13;")]]]), output: new Map() })).toEqual([]);
    expect(mutationQuotaProblems({ ...baseInput, spec: new Map([["mutations", [makeMutation("at6", "pkg/a.ts", "const line6 = 6;")]]]), output: new Map() }).some((p) => p.includes("未落在本次 candidate.patch 修改区间内"))).toBe(true);
    expect(mutationQuotaProblems({ ...baseInput, spec: new Map([["mutations", [makeMutation("at14", "pkg/a.ts", "const line14 = 14;")]]]), output: new Map() }).some((p) => p.includes("未落在本次 candidate.patch 修改区间内"))).toBe(true);

    // 日志噪音拦截
    for (const noisyOld of ["console.info('x');", "logger.debug(v);", "log.warn(msg);"]) {
      expect(mutationQuotaProblems({ ...baseInput, spec: new Map([["mutations", [makeMutation("log", "pkg/a.ts", noisyOld)]]]), output: new Map() }).some((p) => p.includes("纯日志输出"))).toBe(true);
    }

    // equivalent 双锁：同文件已有非等价变异 / 单文件 2 条 / 全局 3 条 / 伪造上游守卫 / meta 矛盾
    const normal = makeMutation("normal", "pkg/a.ts", "const line10 = 10;");
    const eq1 = makeMutation("eq1", "pkg/a.ts", "const line10 = 10;", { equivalent: "unreachable" });
    const eq2 = makeMutation("eq2", "pkg/guard.ts", "return false;", { equivalent: "unreachable" });
    const eq3 = makeMutation("eq3", "pkg/c.ts", "return 0;", { equivalent: "unreachable" });
    expect(mutationQuotaProblems({ workspace, changedNonTestFiles: ["pkg/a.ts"], patchText: "", unmutatedCount: 0, spec: new Map([["mutations", [normal, eq1]]]), output: new Map() }).some((p) => p.includes("已有非等价变异"))).toBe(true);
    expect(mutationQuotaProblems({ workspace, changedNonTestFiles: ["pkg/a.ts", "pkg/guard.ts", "pkg/c.ts"], patchText: "", unmutatedCount: 0, spec: new Map([["mutations", [eq1, eq2, eq3]]]), output: new Map() }).some((p) => p.includes("全清单 equivalent 变异 3 条"))).toBe(true);
    expect(mutationQuotaProblems({
      workspace,
      changedNonTestFiles: ["pkg/a.ts"],
      patchText: "",
      unmutatedCount: 0,
      spec: new Map([["mutations", [eq1]]]),
      output: new Map([["mutation_meta", [makeMeta("eq1", { equivalent_kind: "DEFENSIVE_UPSTREAM_GUARD", equivalent_guard_file: "pkg/guard.ts", equivalent_guard_quote: "alreadyChecked(x)" })]]]),
    })).toEqual([]);
    expect(mutationQuotaProblems({
      workspace,
      changedNonTestFiles: ["pkg/a.ts"],
      patchText: "",
      unmutatedCount: 0,
      spec: new Map([["mutations", [eq1]]]),
      output: new Map([["mutation_meta", [makeMeta("eq1", { equivalent_kind: "DEFENSIVE_UPSTREAM_GUARD", equivalent_guard_file: "pkg/guard.ts", equivalent_guard_quote: "nonexistentGuardCall()" })]]]),
    }).some((p) => p.includes("equivalent_guard_quote"))).toBe(true);
  });
});

describe("D04/D05: candidate_defects 双原文反查、透传、--deselect 派生与 acceptGatePost 真实变异矩阵", () => {
  test("candidateDefects 兼容三字段并原样透传三锚点（去空白）", () => {
    const out = new Map<string, PyValue>([
      ["candidate_defects", [
        new Map<string, PyValue>([["test", " t1 "], ["contract", " c1 "], ["where", " a.ts:1 "]]),
        new Map<string, PyValue>([
          ["test", " t2 "], ["contract", " c2 "], ["where", " b.ts:2 "],
          ["dod_id", " D02 "], ["normative_quote", " 规范原文子串 "], ["candidate_quote", " const x = 1; "],
        ]),
      ]],
    ]);
    const [defects, probs] = candidateDefects(out);
    expect(probs).toEqual([]);
    expect(defects.length).toBe(2);
    expect(defects[0]!.has("dod_id")).toBe(false);
    expect(defects[1]!.get("dod_id")).toBe("D02");
    expect(defects[1]!.get("normative_quote")).toBe("规范原文子串");
    expect(defects[1]!.get("candidate_quote")).toBe("const x = 1;");
  });

  test("validateCandidateDefectsGrounding 覆盖合同反查、DoD、路径安全、候选源码反查、空合同 fail-closed 与历史免疫", () => {
    const root = makeTempDir("t111-ground-");
    const ws = join(root, "ws");
    mkdirSync(join(ws, "src"), { recursive: true });
    writeFileSync(join(ws, "src", "mod.ts"), "export function calc(n: number) { return n + 1; }\n", "utf8");
    const hub = new Hub(root);
    const ts: PyDict = new Map<string, PyValue>([["contract", new Map([["key", "t111.v1"]])]]);
    const [mdPath] = contractPaths(hub, ts);
    mkdirSync(dirname(mdPath), { recursive: true });
    writeFileSync(mdPath, "## Behavior contract\n- 正常路径必须返回 n + 1。\n\n## Definition of done\n- D01：返回 n + 1。\n\n## Rework\n- 仅存在于动态节的伪造句。\n", "utf8");

    const ok = new Map<string, PyValue>([
      ["test", "tests/test_gate_t111_whitebox.py::test_calc"],
      ["contract", "正常路径必须返回 n + 1。"],
      ["where", "src/mod.ts:1"],
      ["dod_id", "D01"],
      ["normative_quote", "正常路径必须返回 n + 1。"],
      ["candidate_quote", "return n + 1;"],
    ]);
    expect(validateCandidateDefectsGrounding(hub, ts, ws, [ok])).toEqual([]);
    expect(validateCandidateDefectsGrounding(hub, new Map(), ws, [])).toEqual([]);
    expect(validateCandidateDefectsGrounding(hub, new Map(), ws, [ok]).some((p) => p.includes("读不到生效合同"))).toBe(true);

    // 动态尾节不能冒充规范正文
    const dynamicQuote = new Map(ok);
    dynamicQuote.set("normative_quote", "仅存在于动态节的伪造句。");
    expect(validateCandidateDefectsGrounding(hub, ts, ws, [dynamicQuote]).some((p) => p.includes("不是规范合同正文的原文子串"))).toBe(true);

    // 显式给了过短的 candidate_quote 必须拒收
    const shortCand = new Map(ok);
    shortCand.set("candidate_quote", "abc");
    expect(validateCandidateDefectsGrounding(hub, ts, ws, [shortCand]).some((p) => p.includes("缺 candidate_quote"))).toBe(true);

    // 历史免疫（支持完整 nodeid 或短函数名）
    const immuneTs = new Map(ts);
    immuneTs.set("dismissed_whitebox_tests", ["test_calc"]);
    expect(validateCandidateDefectsGrounding(hub, immuneTs, ws, [ok]).some((p) => p.includes("此前已被终审裁定"))).toBe(true);
  });

  test("acceptGatePost 红灯分支：伪造原文当场拒；真实原文自动派生 --deselect 跑完变异矩阵后记 defects 与 deselected_mutations_ok", async () => {
    const { root, sha, hub } = initGitFixture("t111-accept-post-");
    const runDir = join(root, ".agent", "runs", "t111", "attempt-001");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "scope.json"), JSON.stringify({ files: [{ path: "anchor.ts", status: "M" }] }), "utf8");
    writeFileSync(
      join(runDir, "candidate.patch"),
      "diff --git a/anchor.ts b/anchor.ts\n--- a/anchor.ts\n+++ b/anchor.ts\n@@ -2 +2 @@\n-old\n+export const verifiedAnchor = 111;\n",
      "utf8",
    );
    const ts = newTaskState("T111", "g3", "G3", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    ts.set("tier", "L2");
    (ts.get("contract") as PyDict).set("key", "t111.v1");
    (ts.get("exec") as PyDict).set("run_dir", runDir);
    (ts.get("workspaces") as PyDict).set("post-attempt-001", new Map<string, PyValue>([["path", root], ["baseline_status", []]]));
    const [mdPath] = contractPaths(hub, ts);
    mkdirSync(dirname(mdPath), { recursive: true });
    writeFileSync(mdPath, "## Behavior contract\n- 候选必须导出 verifiedAnchor 常量。\n\n## Definition of done\n- D01：导出 verifiedAnchor。\n", "utf8");

    const whitebox = "tests/test_gate_t111_whitebox.py";
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, whitebox), "def test_ok(): assert True\ndef test_undefined_edge(): assert False\n", "utf8");
    writeFileSync(
      join(root, "mutation-spec.json"),
      JSON.stringify({
        commands: [{ id: "W1", argv: ["python", "-m", "pytest", whitebox, "-q"] }],
        mutations: [{ name: "m1", file: "anchor.ts", old: "export const verifiedAnchor = 111;", new: "export const verifiedAnchor = 0;" }],
      }),
      "utf8",
    );

    const runPdCalls: string[][] = [];
    const deps = {
      ...REAL_GATE_POST_DEPS,
      runSupervised: async (_cmd: readonly string[], opts: { stdout: { path: string } | "pipe" }) => {
        if (typeof opts.stdout === "object" && "path" in opts.stdout) {
          writeFileSync(
            opts.stdout.path,
            `=========================== short test summary info ===========================\nFAILED ${whitebox}::test_undefined_edge - AssertionError\n1 failed, 3 passed in 0.12s\n`,
            "utf8",
          );
        }
        return { exit_code: 1, timed_out: false, wall_seconds: 0.12, stdout: "", stderr: "" };
      },
      runPd: async (_hub: Hub, args: readonly string[]) => {
        runPdCalls.push([...args]);
        if (args.includes("--check-anchors")) return [0, "OK"] as [number, string];
        const outDir = args[args.indexOf("--out") + 1]!;
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, "mutations.json"), JSON.stringify({ code: 0, results: [{ id: "m1", status: "caught" }], counts: { caught: 1 } }), "utf8");
        return [0, "caught"] as [number, string];
      },
    };

    // 1. 伪造合同原文 → 当场拒收且不得写 defects / deselected_mutations_ok
    const forgedOut = new Map<string, PyValue>([
      ["mutation_spec_file", "mutation-spec.json"],
      ["candidate_defects", [
        new Map<string, PyValue>([
          ["test", `${whitebox}::test_undefined_edge`],
          ["contract", "伪造的合同条款完全不存在"],
          ["where", "anchor.ts:2"],
          ["normative_quote", "伪造的合同条款完全不存在"],
          ["candidate_quote", "verifiedAnchor = 111;"],
        ]),
      ]],
    ]);
    const forgedProblems = await acceptGatePost(hub, ts, root, forgedOut, deps as never);
    expect(forgedProblems.some((p) => p.includes("不是规范合同正文的原文子串"))).toBe(true);
    expect((ts.get("gate_post") as PyDict).has("defects")).toBe(false);
    expect((ts.get("gate_post") as PyDict).get("deselected_mutations_ok")).toBeUndefined();
    expect(runPdCalls.length).toBe(0);

    // 2. 真实合同原文 + 真实源码引用 → 自动派生 --deselect 跑完变异矩阵
    const validOut = new Map<string, PyValue>([
      ["mutation_spec_file", "mutation-spec.json"],
      ["candidate_defects", [
        new Map<string, PyValue>([
          ["test", `${whitebox}::test_undefined_edge`],
          ["contract", "候选必须导出 verifiedAnchor 常量。"],
          ["where", "anchor.ts:2"],
          ["dod_id", "D01"],
          ["normative_quote", "候选必须导出 verifiedAnchor 常量。"],
          ["candidate_quote", "export const verifiedAnchor = 111;"],
        ]),
      ]],
    ]);
    const okProblems = await acceptGatePost(hub, ts, root, validOut, deps as never);
    expect(okProblems).toEqual([]);
    const gp = ts.get("gate_post") as PyDict;
    expect(gp.get("ok")).toBe(false);
    expect(gp.get("deselected_mutations_ok")).toBe(true);
    expect(gp.get("deselect_nodes")).toEqual([`${whitebox}::test_undefined_edge`]);
    expect(String(gp.get("mutate_exec_spec"))).toContain("-deselected.json");
    expect((gp.get("defects") as PyDict[]).length).toBe(1);
    const execSpecArg = runPdCalls[1]![runPdCalls[1]!.indexOf("--spec") + 1]!;
    const execSpecJson = JSON.parse(readFileSync(execSpecArg, "utf8")) as { commands: Array<{ argv: string[] }> };
    expect(execSpecJson.commands[0]!.argv).toEqual([
      "python", "-m", "pytest", whitebox, "-q", "--deselect", `${whitebox}::test_undefined_edge`,
    ]);
  });

  test("deriveDeselectedSpec 不修改入参并在 0 绿灯时补入 baselinePath", () => {
    const wb = "tests/test_gate_t111_whitebox.py";
    const bl = "tests/test_gate_t111_baseline.py";
    const spec: PyDict = new Map<string, PyValue>([
      ["commands", [new Map<string, PyValue>([["argv", ["python", "-m", "pytest", wb, "-q"]]])]],
      ["mutations", []],
    ]);
    const derived0 = deriveDeselectedSpec(spec, wb, [`${wb}::test_a`, `${wb}::test_a`], 0, bl);
    expect((derived0.get("commands") as PyDict[])[0]!.get("argv")).toEqual(["python", "-m", "pytest", wb, "-q", "--deselect", `${wb}::test_a`, bl]);
    expect((spec.get("commands") as PyDict[])[0]!.get("argv")).toEqual(["python", "-m", "pytest", wb, "-q"]);
    const derivedPos = deriveDeselectedSpec(spec, wb, [`${wb}::test_a`], 3, bl);
    expect((derivedPos.get("commands") as PyDict[])[0]!.get("argv")).toEqual(["python", "-m", "pytest", wb, "-q", "--deselect", `${wb}::test_a`]);
  });
});

describe("D06/D07/D08: 7-audit-post 逐条裁决、真实 workerJob 零返工直通、返工过滤与 contract_checks 豁免", () => {
  test("真实 Engine.workerJob 交付时序：全部 DISMISSED 直接通过 -> guard 放行 -> handlePass 附备注且不清举证 -> 返工过滤 -> invalidateAfter('5-exec') 保留免疫表", async () => {
    const { root, sha, hub } = initGitFixture("t111-lifecycle-");
    mkdirSync(hub.taskDir("T111"), { recursive: true });
    mkdirSync(hub.taskDir("T111-7-audit-post"), { recursive: true });
    const ts = newTaskState("T111", "lifecycle", "G3 Lifecycle", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    ts.set("tier", "L2");
    (ts.get("contract") as PyDict).set("key", "t111.v1");
    (ts.get("contract") as PyDict).set("validated", true);
    (ts.get("contract") as PyDict).set("sha256", "a".repeat(64));
    (ts.get("oracle") as PyDict).set("sha", sha);
    (ts.get("exec") as PyDict).set("run_dir", join(root, ".agent", "runs", "t111", "attempt-001"));
    (ts.get("workspaces") as PyDict).set("post-attempt-001", new Map<string, PyValue>([["path", root], ["commit", sha], ["patched", true], ["baseline_status", []]]));
    const stages = ts.get("stages") as PyDict;
    for (const s of STAGE_ORDER) {
      stages.set(s, new Map<string, PyValue>([["status", s === "7-audit-post" ? "idle" : "delivered"]]));
    }
    const [mdPath] = contractPaths(hub, ts);
    mkdirSync(dirname(mdPath), { recursive: true });
    writeFileSync(mdPath, "## Behavior contract\n- 核心逻辑必须严格按合同执行。\n\n## Definition of done\n- D07：完整保留矩阵举证。\n", "utf8");

    const wbTest1 = "tests/test_gate_t111_whitebox.py::test_undefined_edge";
    const gp = new Map<string, PyValue>([
      ["ran", true],
      ["ok", false],
      ["defects", [new Map<string, PyValue>([["test", wbTest1], ["contract", "越界苛求"], ["where", "anchor.ts:2"]])]],
      ["deselected_mutations_ok", true],
      ["mutate_exec_spec", "stage/mutation-spec-deselected.json"],
      ["deselect_nodes", [wbTest1]],
      ["mutation_counts", new Map<string, PyValue>([["caught", 4n]])],
      ["whitebox_counts", new Map<string, PyValue>([["passed", 2n], ["failed", 1n]])],
      ["mutate_spec", "stage/mutation-spec.json"],
    ]);
    ts.set("gate_post", gp);
    const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T111", ts]])]]);
    await hub.saveState(state);

    // 1. 直接 verifyDelivery 拒收反例：漏填 rulings / CONFIRMED 判通过 / 阻塞项非无 / 未跑矩阵
    const directEngine = new Engine(hub);
    const baseFields = new Map<string, PyValue>([["结论", "通过"], ["退回", "无"], ["阻塞项", "无"]]);
    expect((await directEngine.verifyDelivery(ts, "audit-sonnet", "7-audit-post", new Map(), baseFields)).length).toBeGreaterThan(0);
    const confirmedOut = new Map<string, PyValue>([["defect_rulings", [new Map<string, PyValue>([["test", wbTest1], ["ruling", "CONFIRMED_CONTRACT_BUG"], ["normative_evidence_quote", "核心逻辑必须严格按合同执行。"], ["note", "必须按合同修复此问题"]])]]]);
    expect((await directEngine.verifyDelivery(ts, "audit-sonnet", "7-audit-post", confirmedOut, baseFields)).some((p) => p.includes("CONFIRMED_CONTRACT_BUG"))).toBe(true);
    const dismissedOut = new Map<string, PyValue>([["defect_rulings", [new Map<string, PyValue>([["test", wbTest1], ["ruling", "DISMISSED_UNDEFINED_BOUNDARY"], ["normative_evidence_quote", "ABSENT_IN_NORMATIVE_CONTRACT"], ["note", "合同未定义该边界条件"]])]]]);
    expect((await directEngine.verifyDelivery(ts, "audit-sonnet", "7-audit-post", dismissedOut, new Map([["结论", "通过"], ["退回", "无"], ["阻塞项", "还有别的问题"]]))).some((p) => p.includes("阻塞项"))).toBe(true);
    gp.set("deselected_mutations_ok", false);
    expect((await directEngine.verifyDelivery(ts, "audit-sonnet", "7-audit-post", dismissedOut, baseFields)).some((p) => p.includes("deselected_mutations_ok"))).toBe(true);
    gp.set("deselected_mutations_ok", true);
    expect(await directEngine.verifyDelivery(ts, "audit-sonnet", "7-audit-post", dismissedOut, baseFields)).toEqual([]);

    // 2. 真实 workerJob 交付：全部驳回判通过
    const inbox = hub.inbox("audit-sonnet");
    mkdirSync(inbox, { recursive: true });
    const in1 = join(inbox, "start-audit.md");
    writeFileSync(
      in1,
      renderLetter(
        new Map([["msg-id", "m-audit-1"], ["from", "womovie-c8"], ["to", "audit-sonnet"], ["task-id", "T111-7-audit-post"], ["in-reply-to", "none"], ["type", "开工"]]),
        new Map<string, PyValue>([["摘要", "终审"]]),
      ),
      "utf8",
    );
    const passOutput = new Map<string, PyValue>([
      ["defect_rulings", dismissedOut.get("defect_rulings")!],
      ["report", "终审报告：驳回越界白盒用例"],
      ["state", "done"],
      ["letter", new Map<string, PyValue>([
        ["type", "交付"], ["in_reply_to", "m-audit-1"], ["摘要", "终审通过"], ["提交", "无"], ["验证", "通过"],
        ["偏离", "无"], ["需协调人决定", "无"], ["下游须知", "无"], ["证据", "无"],
        ["结论", "通过"], ["退回", "无"], ["阻塞项", "无"],
      ])],
    ]);
    const fakeRunner = {
      turnLimit: null as number | null,
      async run() {
        return new Map<string, PyValue>([["turn_id", "t-pass"], ["turn_dir", join(root, "turn-pass")], ["violations", []], ["output", passOutput]]);
      },
    };
    const passEngine = new Engine(hub, fakeRunner as never, "T111", {
      ...REAL_ENGINE_DEPS,
      rolePrompt: () => "role",
      applyCandidate: async () => root,
      finalize: async () => [true, "PASS\nabc1234"],
      tidyFinished: async () => [],
    });
    await passEngine.workerJob(hub.loadState(), "audit-sonnet", [in1]);

    const saved = hub.loadState().tasks().get("T111") as PyDict;
    const savedGp = saved.get("gate_post") as PyDict;
    expect(savedGp.get("ok")).toBe(true);
    expect(savedGp.has("defects")).toBe(false);
    expect(savedGp.get("dismissed_defects")).toEqual([`[DISMISSED_UNDEFINED_BOUNDARY] ${wbTest1}：合同未定义该边界条件`]);
    expect(savedGp.get("deselected_mutations_ok")).toBe(true);
    expect(savedGp.get("mutate_exec_spec")).toBe("stage/mutation-spec-deselected.json");
    expect((saved.get("audit_post") as PyDict).get("verdict")).toBe("通过");
    expect(saved.get("dismissed_whitebox_tests")).toEqual([wbTest1]);
    expect(saved.get("advisory_boundary_notes")).toEqual([`[DISMISSED_UNDEFINED_BOUNDARY] ${wbTest1}：合同未定义该边界条件`]);
    expect(ledgerEvents(hub).filter((e) => e instanceof Map && e.get("event") === "audit_post.defects_dismissed").length).toBe(1);

    // 3. guard 放行结项 + handlePass 附入站主非阻塞备注且不清状态层
    expect(guard(saved, new Map([["type", "通过"], ["to", "exec-step"], ["task-id", "T111-5-exec"]]))).toBeNull();
    const curState = hub.loadState();
    await passEngine.handlePass(curState, new Map([["task-id", "T111"]]));
    const ownerLetters = hub.unread(OWNER);
    expect(ownerLetters.length).toBeGreaterThan(0);
    const ownerBody = readFileSync(ownerLetters.at(-1)!, "utf8");
    expect(ownerBody).toContain("终审已驳回越界白盒苛求并记为非阻塞备注：");
    expect(ownerBody).toContain(wbTest1);
    const doneTs = hub.loadState().tasks().get("T111") as PyDict;
    expect(doneTs.get("status")).toBe("done");
    expect((doneTs.get("gate_post") as PyDict).get("ok")).toBe(true);
    expect((doneTs.get("gate_post") as PyDict).get("mutate_exec_spec")).toBe("stage/mutation-spec-deselected.json");

    // 4. 返工分支：混合 CONFIRMED + DISMISSED，验证 audit_history 过滤与 invalidateAfter("5-exec") 保留免疫表
    const wbConfirmed = "tests/test_gate_t111_whitebox.py::test_real_bug";
    const wbDismissed2 = "tests/test_gate_t111_whitebox.py::test_gate_typo";
    doneTs.set("status", "active");
    doneTs.set("gate_post", new Map<string, PyValue>([
      ["ok", false],
      ["deselected_mutations_ok", true],
      ["defects", [
        new Map<string, PyValue>([["test", wbConfirmed], ["contract", "核心逻辑必须严格按合同执行。"], ["where", "anchor.ts:2"]]),
        new Map<string, PyValue>([["test", wbDismissed2], ["contract", "门禁端误读"], ["where", "anchor.ts:2"]]),
      ]],
    ]));
    await hub.saveState(new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T111", doneTs]])]]));
    const in2 = join(inbox, "rework-audit.md");
    writeFileSync(
      in2,
      renderLetter(
        new Map([["msg-id", "m-audit-2"], ["from", "womovie-c8"], ["to", "audit-sonnet"], ["task-id", "T111-7-audit-post"], ["in-reply-to", "none"], ["type", "开工"]]),
        new Map<string, PyValue>([["摘要", "终审2"]]),
      ),
      "utf8",
    );
    const reworkOutput = new Map<string, PyValue>([
      ["defect_rulings", [
        new Map<string, PyValue>([["test", wbConfirmed], ["ruling", "CONFIRMED_CONTRACT_BUG"], ["normative_evidence_quote", "核心逻辑必须严格按合同执行。"], ["note", "请修复核心逻辑缺陷"]]),
        new Map<string, PyValue>([["test", wbDismissed2], ["ruling", "DISMISSED_GATE_TEST_DEFECT"], ["normative_evidence_quote", "ABSENT_IN_NORMATIVE_CONTRACT"], ["note", "白盒测试本身写错无需修改代码"]]),
      ]],
      ["report", "返工报告"],
      ["state", "rework"],
      ["letter", new Map<string, PyValue>([
        ["type", "交付"], ["in_reply_to", "m-audit-2"], ["摘要", "返工执行端"], ["提交", "无"], ["验证", "未通过"],
        ["偏离", "无"], ["需协调人决定", "无"], ["下游须知", "无"], ["证据", "无"],
        ["结论", "返工"], ["退回", "执行端"], ["阻塞项", "执行端须修复核心逻辑缺陷"],
      ])],
    ]);
    const reworkRunner = {
      turnLimit: null as number | null,
      async run() {
        return new Map<string, PyValue>([["turn_id", "t-rework"], ["turn_dir", join(root, "turn-rework")], ["violations", []], ["output", reworkOutput]]);
      },
    };
    const reworkEngine = new Engine(hub, reworkRunner as never, "T111", {
      ...REAL_ENGINE_DEPS,
      rolePrompt: () => "role",
      applyCandidate: async () => root,
    });
    await reworkEngine.workerJob(hub.loadState(), "audit-sonnet", [in2]);
    const afterRework = hub.loadState().tasks().get("T111") as PyDict;
    const hist = afterRework.get("audit_history") as PyDict[];
    const lastBlockers = String(hist.at(-1)!.get("blockers"));
    expect(lastBlockers).toContain("执行端须修复核心逻辑缺陷");
    expect(lastBlockers).toContain(`[CONFIRMED_CONTRACT_BUG] ${wbConfirmed}：请修复核心逻辑缺陷`);
    expect(lastBlockers).toContain(`终审已驳回、免改的越界白盒用例（返工时不要照它们改）：${wbDismissed2}`);
    expect((afterRework.get("gate_post") as PyDict).has("defects")).toBe(true);
    expect((afterRework.get("gate_post") as PyDict).get("ok")).toBe(false);
    expect(afterRework.get("dismissed_whitebox_tests")).toEqual([wbTest1, wbDismissed2]);
    expect((afterRework.get("advisory_boundary_notes") as string[]).length).toBe(2);

    // 直接验证 afterDelivery 在原阻塞项为 "无" 时不保留 "无"
    const directFields = new Map<string, PyValue>([["结论", "返工"], ["退回", "执行端"], ["阻塞项", "无"]]);
    await reworkEngine.afterDelivery(afterRework, "7-audit-post", directFields, reworkOutput);
    const directBlockers = String((afterRework.get("audit_history") as PyDict[]).at(-1)!.get("blockers"));
    expect(directBlockers.startsWith("无")).toBe(false);
    expect(directBlockers).toContain(`[CONFIRMED_CONTRACT_BUG] ${wbConfirmed}：请修复核心逻辑缺陷`);

    // invalidateAfter("5-exec") 清空 gate_post，但绝不清免疫表、非阻塞备注与 audit_history
    invalidateAfter(afterRework, "5-exec");
    expect((afterRework.get("gate_post") as PyDict).size).toBe(0);
    expect(afterRework.get("dismissed_whitebox_tests")).toEqual([wbTest1, wbDismissed2]);
    expect((afterRework.get("advisory_boundary_notes") as string[]).length).toBe(2);
    expect((afterRework.get("audit_history") as PyDict[]).length).toBe(3);
  });

  test("D08: contract_checks 战后模式完全豁免", async () => {
    const { root, sha, hub } = initGitFixture("t111-cc-");
    const ts = newTaskState("T111", "cc", "CC Mode", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    ts.set("tier", "L2");
    ts.set("gate_post_mode", "contract_checks");
    ts.set("gate_post", new Map<string, PyValue>([["defects", [new Map([["test", "V01"], ["contract", "c"], ["where", "a.ts:1"]])]]]));
    const engine = new Engine(hub);
    const probs = await engine.verifyDelivery(ts, "audit-sonnet", "7-audit-post", new Map(), new Map([["结论", "通过"], ["退回", "无"], ["阻塞项", "无"]]));
    expect(probs.length).toBe(1);
    expect(probs[0]).toContain("战后门禁举证了 1 处候选缺陷，不能判通过");

    const prompt = turnPrompt(hub, ts, "gate-sonnet", "T111-6-gate-post", [], root);
    expect(prompt).toContain("contract_checks");
    expect(prompt).not.toContain("战后变异动态配额与 --deselect 协议");
  });

  test("D09: gate.json 与 audit.json 严格遵守 11 关键字子集且保留原 required", () => {
    const allowed = new Set<string>(SCHEMA_KEYWORDS);
    const walk = (node: PyValue): void => {
      expect(node).toBeInstanceOf(Map);
      const map = node as PyDict;
      for (const k of map.keys()) expect(allowed.has(String(k))).toBe(true);
      const props = map.get("properties");
      if (props instanceof Map) for (const v of props.values()) walk(v);
      if (map.has("items")) walk(map.get("items")!);
    };
    for (const file of ["gate.json", "audit.json"]) {
      const schema = loads(readFileSync(join(REPO_ROOT, "scripts", "hub", "schemas", file), "utf8")) as PyDict;
      expect(schema.get("required")).toEqual(["letter", "report", "state"]);
      expect(schema.get("additionalProperties")).toBe(false);
      walk(schema);
    }
  });
});

describe("TT 运行时 5 项修复回归测试", () => {
  test("Fix #1 (gate_probe.py): _BUN_PRELOAD_CODE 展开 AggregateError.errors 暴露编译/语法错误明细", () => {
    const res = spawnSync(
      "python",
      [
        "-c",
        [
          "import sys",
          `sys.path.insert(0, ${JSON.stringify(join(REPO_ROOT, "scripts", "hub"))})`,
          "import gate_probe",
          "try:",
          "  gate_probe.run_bun_probe('const e = new AggregateError([Object.assign(new Error(\"Unexpected token at col 7\"), { position: { file: \"broken.ts\", line: 42, column: 7 } })], \"Bundle failed\"); throw e;')",
          "except gate_probe.GateProbeShortCircuitError as exc:",
          "  print(str(exc))",
        ].join("\n"),
      ],
      { cwd: REPO_ROOT, encoding: "utf8", timeout: 30_000, windowsHide: true },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("broken.ts:42:7");
    expect(res.stdout).toContain("Unexpected token at col 7");
  });

  test("Fix #2 (turn.ts): removeDirJunctionSafe 不沿联接/符号链接下降且清理只读文件；reclaimExpiredTurnTmpDirs 只清已结束回合", () => {
    const outer = makeTempDir("t111-jsafe-");
    const preciousDir = join(outer, "precious-main-repo");
    const tmpDir = join(outer, "turn-tmp");
    mkdirSync(preciousDir, { recursive: true });
    mkdirSync(join(tmpDir, "sub"), { recursive: true });
    writeFileSync(join(preciousDir, "must-survive.txt"), "keep-me", "utf8");
    const roFile = join(tmpDir, "sub", "pack.idx");
    writeFileSync(roFile, "readonly-git-pack", "utf8");
    chmodSync(roFile, 0o444);
    const linkPath = join(tmpDir, "linked-repo");
    symlinkSync(preciousDir, linkPath, process.platform === "win32" ? "junction" : "dir");
    expect(lstatSync(linkPath).isSymbolicLink()).toBe(true);

    removeDirJunctionSafe(tmpDir);
    expect(existsSync(tmpDir)).toBe(false);
    expect(readFileSync(join(preciousDir, "must-survive.txt"), "utf8")).toBe("keep-me");

    // reclaimExpiredTurnTmpDirs 只清有 result.json 的旧回合，不碰当前回合与运行中回合
    const agentTurns = join(outer, "turns");
    const doneTurn = join(agentTurns, "t-done");
    const runningTurn = join(agentTurns, "t-running");
    const curTurn = join(agentTurns, "t-current");
    for (const d of [doneTurn, runningTurn, curTurn]) mkdirSync(join(d, "tmp"), { recursive: true });
    writeFileSync(join(doneTurn, "result.json"), "{}", "utf8");
    writeFileSync(join(doneTurn, "tmp", "junk.bin"), "junk", "utf8");
    writeFileSync(join(runningTurn, "tmp", "active.bin"), "active", "utf8");
    writeFileSync(join(curTurn, "tmp", "cur.bin"), "cur", "utf8");

    const reclaimed = reclaimExpiredTurnTmpDirs(agentTurns, "t-current");
    expect(reclaimed).toBe(1);
    expect(existsSync(join(doneTurn, "tmp"))).toBe(false);
    expect(existsSync(join(runningTurn, "tmp", "active.bin"))).toBe(true);
    expect(existsSync(join(curTurn, "tmp", "cur.bin"))).toBe(true);
  });

  test("Fix #4 (permits.ts): reclaimDeadUnknownRemote 只回收死进程（owner_alive=false）许可，活进程许可原样保留", async () => {
    const stateDir = makeTempDir("t111-permits-");
    const permitsModuleUrl = new URL("../../quizs-base/src/permits.ts", import.meta.url).href;
    // 子进程获取许可并 dispatch 后关闭退出，留下 owner_alive=false 的 unknown_remote
    const child = spawnSync(
      process.execPath,
      [
        "--eval",
        `import { ProviderPermitStore } from ${JSON.stringify(permitsModuleUrl)};
         const s = new ProviderPermitStore(${JSON.stringify(stateDir)});
         const p = await s.acquire({ scope: "scope-dead", capacity: 2, attemptId: "preq_dead_1", signal: new AbortController().signal });
         p.dispatch();
         s.close();`,
      ],
      { encoding: "utf8", timeout: 15_000, windowsHide: true },
    );
    expect(child.status).toBe(0);

    const store = new ProviderPermitStore(stateDir);
    try {
      // 当前活进程也占 1 个槽并进入 unknown_remote
      const livePermit = await store.acquire({ scope: "scope-dead", capacity: 2, attemptId: "preq_live_1", signal: new AbortController().signal });
      livePermit.dispatch();
      livePermit.finish("unknown_remote");

      expect(store.inspect("scope-dead").occupied).toBe(2);
      const released = store.reclaimDeadUnknownRemote("scope-dead");
      expect(released.map((r) => r.attempt_id)).toEqual(["preq_dead_1"]);
      expect(store.inspect("scope-dead").occupied).toBe(1);
      expect(store.listOpen().map((p) => [p.attempt_id, p.owner_alive])).toEqual([["preq_live_1", true]]);
      livePermit.close();
    } finally {
      store.close();
    }
  });

  test("Fix #5 (ballot.ts + commands.ts): max_attempts_total=10 已用 10 次允许选票 +1(->11) 并端到端升版；verified_context 支持安全运行态报告并拒收越界/非白名单路径", async () => {
    const { root, sha, hub } = initGitFixture("t111-ballot-fix5-");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    mkdirSync(join(root, ".agent", "runs", "t111", "attempt-010"), { recursive: true });
    for (let i = 1; i <= 10; i += 1) {
      const attDir = join(root, ".agent", "runs", "t111", `attempt-${String(i).padStart(3, "0")}`);
      mkdirSync(join(attDir, "claim"), { recursive: true });
      writeFileSync(join(attDir, "claim", "claimed.json"), JSON.stringify({ timeout_seconds: 1800 }), "utf8");
    }
    const summaryRel = ".agent/runs/t111/attempt-010/summary.md";
    writeFileSync(join(root, summaryRel), "# Summary\n- 状态：**TIMEOUT**\n- 停在 G01 4/11 需要追加预算。\n", "utf8");

    const contractMd = `# TASK: t111\n\n## Identity\n- plan_version: 1\n- base_sha: ${sha}\n\n## Goal\n测试选票追加 +1。\n\n## Scope\n- allowed_modified_files:\n  - anchor.ts\n\n## Budget\n- max_attempts_total: 10\n- max_wall_seconds_total: 24000\n`;
    writeFileSync(join(root, ".agent", "plans", "t111.v1.md"), contractMd, "utf8");
    writeFileSync(
      join(root, ".agent", "plans", "t111.v1.json"),
      JSON.stringify({
        task_id: "t111",
        plan_version: 1,
        base_sha: sha,
        budget: { max_attempts_total: 10, max_wall_seconds_per_attempt: 2400, max_wall_seconds_total: 24000 },
      }),
      "utf8",
    );

    const ts = newTaskState("T111", "ballot", "Ballot Fix 5", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    ts.set("tier", "L2");
    (ts.get("contract") as PyDict).set("key", "t111.v1");
    (ts.get("contract") as PyDict).set("version", 1n);
    (ts.get("contract") as PyDict).set("written_version", 1n);
    (ts.get("contract") as PyDict).set("validated", true);
    (ts.get("contract") as PyDict).set("dispatched", true);
    (ts.get("oracle") as PyDict).set("sha", sha);
    (ts.get("exec") as PyDict).set("run_dir", join(root, ".agent", "runs", "t111", "attempt-010"));

    // ① max_attempts_total=10, attemptsStarted=10 时 +1 -> 11 必须通过预校验
    const calc = computeBallotBudgetTarget({ repo: root }, ts, "1");
    expect(calc.error).toBeNull();
    expect(calc.targetAttempts).toBe(11n);

    // ② verified_context 允许引用 .agent/runs/.../summary.md，但拒绝 .agent/mailbox/ledger/... 与路径穿越
    const okCtx = verifyBallotContext(root, sha, [
      { file_path: summaryRel, verbatim_quote: "停在 G01 4/11 需要追加预算。", fact_note: "实跑摘要" },
    ]);
    expect(okCtx.reason).toBeNull();
    expect(okCtx.verified![0]!.startLine).toBe(3);

    writeFileSync(join(root, ".agent", "mailbox", "ledger", "secret-state.json"), '{"token":"nope-should-not-read"}\n', "utf8");
    const blockedLedger = verifyBallotContext(root, sha, [
      { file_path: ".agent/mailbox/ledger/secret-state.json", verbatim_quote: "nope-should-not-read", fact_note: "禁读账本" },
    ]);
    expect(blockedLedger.verified).toBeNull();

    const blockedEscape = verifyBallotContext(root, sha, [
      { file_path: ".agent/runs/../../anchor.ts", verbatim_quote: "export const verifiedAnchor = 111;", fact_note: "路径穿越" },
    ]);
    expect(blockedEscape.verified).toBeNull();

    // 完整 validateBallotBeforeSend + applyBudgetRaise 端到端通过（10 -> 11）
    const question = new Map<string, PyValue>([
      ["to", OWNER], ["type", "提问"], ["task_id", "T111"],
      ["摘要", "预算耗尽请选择"], ["提交", "无"], ["验证", "无"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"],
    ]);
    const ballot = {
      schema_version: "themis.ballot.v1",
      ballot_id: "B-PLUS1",
      task_id: "T111",
      question_summary: "10 次预算已满，是否追加 1 次",
      verified_context: [{ file_path: summaryRel, verbatim_quote: "停在 G01 4/11 需要追加预算。", fact_note: "attempt-010 摘要" }],
      options: [
        { key: "A", label: "追加 1 次", impact: "上限升至 11", action_kind: "GRANT_BUDGET_AND_EXEC", target_stage: "5-exec", mark_facts_checked: false, extra_attempts: "1", exec_mode: "CARRY", action_note: "追加一次冲刺" },
        { key: "B", label: "停止任务", impact: "结束 T111", action_kind: "STOP_TASK", target_stage: "none", mark_facts_checked: false, extra_attempts: "0", exec_mode: "NONE", action_note: "停止主任务" },
      ],
      recommended_key: "A",
    };
    const [record, reason] = validateBallotBeforeSend({ repo: root }, ts, [question], ballot);
    expect(reason).toBeNull();
    expect(record).not.toBeNull();

    const state = hub.loadState();
    state.tasks().set("T111", ts);
    await hub.saveState(state);
    const raised = await applyBudgetRaise(
      hub,
      state,
      ts,
      "T111",
      11n,
      "选票追加 1 次",
      { saveState: true, extraAttempts: 1n },
      { ...REAL_ENGINE_DEPS, revalidateContract: async () => [] },
    );
    expect(raised.get("attempts")).toEqual([10n, 11n]);
  });

  test("Fix #3 (turn.ts + worker-run.ts): BUDGET_EXHAUSTED 归类为行为错而非 api_error，exit_code 19 携带 stderr 摘要，畸形 gate-post.json fail-closed", () => {
    const dir = makeTempDir("t111-draft-failclosed-");
    writeFileSync(join(dir, "report.md"), "report", "utf8");
    writeFileSync(join(dir, "state.md"), "state", "utf8");
    for (const bad of ["", "{broken", "[]"]) {
      writeFileSync(join(dir, "gate-post.json"), bad, "utf8");
      expect(readDraftDeliverable("gate-post", dir, "{}", dir)).toBeNull();
    }

    // 1. exit_code 15 + BUDGET_EXHAUSTED => behaviorError（不升级站主，不标 timedOut/CANCELLED）
    const budgetClass = classifyWorkerOutcomeFailure(15, { error_class: "BUDGET_EXHAUSTED" }, "", "");
    expect(budgetClass.timedOut).toBe(false);
    expect(budgetClass.apiErr).toBeNull();
    expect(budgetClass.behaviorError).toBe(QUIZS_BEHAVIOR_ERRORS["BUDGET_EXHAUSTED"]!);

    // 2. exit_code 15 + TIMEOUT => timedOut=true, QUIZS_CANCELLED
    const timeoutClass = classifyWorkerOutcomeFailure(15, { error_class: "TIMEOUT" }, "", "");
    expect(timeoutClass.timedOut).toBe(true);
    expect(timeoutClass.apiErr).toBe(QUIZS_CANCELLED);
    expect(timeoutClass.behaviorError).toBeNull();

    // 3. exit_code 15 + raw_bytes => QUIZS_OUTPUT_STOP
    const outClass = classifyWorkerOutcomeFailure(15, { error_class: "OUTPUT_BUDGET_EXCEEDED" }, "", "raw_bytes exceeded");
    expect(outClass.timedOut).toBe(true);
    expect(outClass.apiErr).toBe(QUIZS_OUTPUT_STOP);

    // 4. exit_code 19 + stderr => apiErr 带底层 stderr 报错明细
    const err19 = classifyWorkerOutcomeFailure(19, { error_class: "TypeError" }, "", "worker run failed (exit_code=19, error_class=TypeError): Cannot read properties of undefined\n");
    expect(err19.timedOut).toBe(false);
    expect(err19.apiErr).toContain("quizs worker run 退出码 19");
    expect(err19.apiErr).toContain("Cannot read properties of undefined");
  });
});

describe("对抗自审加固回归测试", () => {
  test("parseCandidatePatchForQuota: hunk 内 +++ / --- 代码行不破坏当前文件追踪与行数统计", () => {
    const patch = [
      "diff --git a/pkg/a.ts b/pkg/a.ts",
      "--- a/pkg/a.ts",
      "+++ b/pkg/a.ts",
      "@@ -1,2 +1,4 @@",
      " const x = 0;",
      "+++ count;",
      "--- count;",
      "+const after = 1;",
      " const end = 2;",
      "--- a/pkg/b.ts",
      "+++ b/pkg/b.ts",
      "@@ -1 +1 @@",
      "-const b0 = 0;",
      "+const b1 = 1;",
    ].join("\n");
    const stats = parseCandidatePatchForQuota(patch, ["pkg/a.ts", "pkg/b.ts"]);
    // pkg/a.ts 中 "+++ count;" 是新增可执行行（内容 "++ count;"），"+const after = 1;" 是新增可执行行；pkg/b.ts 中 "+const b1 = 1;" 是新增可执行行
    expect(stats.executableLinesByFile.get("pkg/a.ts")).toBe(2);
    expect(stats.executableLinesByFile.get("pkg/b.ts")).toBe(1);
    expect(stats.executableLines).toBe(3);
    expect(stats.modifiedRanges.get("pkg/a.ts")).toEqual([[1, 4]]);
    expect(stats.modifiedRanges.get("pkg/b.ts")).toEqual([[1, 1]]);
  });

  test("mutationQuotaProblems: 非数组 mutation_meta 被明确拒收；readDraftDeliverable 对非法字段类型 fail-closed", () => {
    const ws = makeTempDir("t111-nonarray-meta-");
    writeFileSync(join(ws, "a.ts"), "export const x = 1;\n", "utf8");
    const spec = new Map<string, PyValue>([["mutations", [makeMutation("m1", "a.ts", "export const x = 1;")]]]);
    const patch = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-export const x = 0;\n+export const x = 1;\n";
    const probs = mutationQuotaProblems({
      spec,
      output: new Map<string, PyValue>([["mutation_meta", "not-an-array"]]),
      workspace: ws,
      changedNonTestFiles: ["a.ts"],
      patchText: patch,
      unmutatedCount: 0,
    });
    expect(probs.some((p) => p.includes("mutation_meta 必须是数组"))).toBe(true);

    const draftDir = makeTempDir("t111-bad-gatepost-fields-");
    writeFileSync(join(draftDir, "report.md"), "ok", "utf8");
    writeFileSync(join(draftDir, "state.md"), "ok", "utf8");
    for (const payload of [
      JSON.stringify({ mutation_meta: "bad" }),
      JSON.stringify({ candidate_defects: { a: 1 } }),
      JSON.stringify({ unmutated: 123 }),
      JSON.stringify({ mutation_spec_file: 42 }),
    ]) {
      writeFileSync(join(draftDir, "gate-post.json"), payload, "utf8");
      expect(readDraftDeliverable("gate-post", draftDir, "{}", draftDir)).toBeNull();
    }
  });

  test("validateCandidateDefectsGrounding: 支持 :line:col 与 :L1-L2，拒绝 Windows 盘符绕过", () => {
    const { root, sha, hub } = initGitFixture("t111-where-hardening-");
    const ts = newTaskState("T111", "where", "Where Hardening", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    (ts.get("contract") as PyDict).set("key", "t111.v1");
    const [mdPath] = contractPaths(hub, ts);
    mkdirSync(dirname(mdPath), { recursive: true });
    writeFileSync(mdPath, "# TASK: t111\n\n## Behavior contract\n- 锚点常量必须等于 111 不可漂移。\n\n## Definition of done\n- D01: 校验锚点\n", "utf8");

    const okDefects = [
      new Map<string, PyValue>([
        ["test", "tests/wb.py::test_col"],
        ["contract", "锚点常量必须等于 111 不可漂移。"],
        ["where", "anchor.ts:2:5"],
        ["candidate_quote", "verifiedAnchor = 111"],
      ]),
      new Map<string, PyValue>([
        ["test", "tests/wb.py::test_range"],
        ["contract", "锚点常量必须等于 111 不可漂移。"],
        ["where", "anchor.ts:L1-L3"],
        ["candidate_quote", "verifiedAnchor = 111"],
      ]),
    ];
    expect(validateCandidateDefectsGrounding(hub, ts, root, okDefects)).toEqual([]);

    const badDrive = [
      new Map<string, PyValue>([
        ["test", "tests/wb.py::test_drive"],
        ["contract", "锚点常量必须等于 111 不可漂移。"],
        ["where", "C:123"],
      ]),
    ];
    expect(validateCandidateDefectsGrounding(hub, ts, root, badDrive).some((p) => p.includes("不是候选工作区里的相对路径"))).toBe(true);
  });

  test("Engine.verifyDelivery (7-audit-post): 无候选缺陷时拒收非空 defect_rulings；runMutations 失败时清除陈旧 deselected_mutations_ok", async () => {
    const { root, sha, hub } = initGitFixture("t111-stray-ruling-");
    const ts = newTaskState("T111", "stray", "Stray Ruling", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    ts.set("tier", "L2");
    (ts.get("contract") as PyDict).set("key", "t111.v1");
    ts.set("gate_post", new Map<string, PyValue>([["ok", true], ["deselected_mutations_ok", true]]));
    const engine = new Engine(hub);
    const strayOut = new Map<string, PyValue>([
      ["defect_rulings", [new Map<string, PyValue>([["test", "tests/wb.py::test_x"], ["ruling", "DISMISSED_UNDEFINED_BOUNDARY"], ["normative_evidence_quote", "ABSENT_IN_NORMATIVE_CONTRACT"], ["note", "多余裁决条目"]])]],
    ]);
    const probs = await engine.verifyDelivery(
      ts,
      "audit-sonnet",
      "7-audit-post",
      strayOut,
      new Map([["结论", "通过"], ["退回", "无"], ["阻塞项", "无"]]),
    );
    expect(probs.some((p) => p.includes("没有候选缺陷时 defect_rulings 必须省略或写 []"))).toBe(true);

    // runMutations 传 deselectNodes 但 mutate 失败时，必须删掉旧的 deselected_mutations_ok=true
    const runDir = join(root, ".agent", "runs", "t111", "attempt-001");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "scope.json"), JSON.stringify({ files: [{ path: "anchor.ts", status: "M" }] }), "utf8");
    writeFileSync(
      join(runDir, "candidate.patch"),
      "diff --git a/anchor.ts b/anchor.ts\n--- a/anchor.ts\n+++ b/anchor.ts\n@@ -1,3 +1,3 @@\n header\n-export const verifiedAnchor = 0;\n+export const verifiedAnchor = 111;\n footer\n",
      "utf8",
    );
    (ts.get("exec") as PyDict).set("run_dir", runDir);
    const wbRel = "tests/test_gate_t111_whitebox.py";
    const baseRel = "tests/test_gate_t111_baseline.py";
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, wbRel), "def test_a(): assert True\n", "utf8");
    writeFileSync(join(root, baseRel), "def test_b(): assert True\n", "utf8");
    const specPath = join(root, "mutation-spec.json");
    writeFileSync(
      specPath,
      JSON.stringify({
        command: ["pytest", wbRel],
        mutations: [{ name: "m1", file: "anchor.ts", old: "export const verifiedAnchor = 111;", new: "export const verifiedAnchor = 0;" }],
      }),
      "utf8",
    );
    ts.set("gate_pre", new Map<string, PyValue>([["tests", [baseRel]]]));
    const stageDir = hub.taskDir("T111-6-gate-post");
    mkdirSync(stageDir, { recursive: true });
    const seenArgs: string[][] = [];
    const failRes = await runMutations(
      hub,
      ts,
      root,
      stageDir,
      new Map<string, PyValue>([["mutation_spec_file", "mutation-spec.json"]]),
      {
        ...REAL_GATE_POST_DEPS,
        runPd: async (_h, args) => {
          seenArgs.push([...args]);
          if (args.includes("--check-anchors")) return [0, "OK"];
          return [1, "SURVIVED m1"];
        },
      },
      [`${wbRel}::test_a`],
    );
    expect(seenArgs.length).toBe(2);
    expect(failRes.length).toBeGreaterThan(0);
    expect((ts.get("gate_post") as PyDict).has("deselected_mutations_ok")).toBe(false);
  });

  test("classifyWorkerOutcomeFailure 兜底 stderr BUDGET_EXHAUSTED；verifyBallotContext 拒收运行态 symlink 并支持已提交 .agent/plans 回退 git", () => {
    const fallback = classifyWorkerOutcomeFailure(15, null, "", "worker run stopped: BUDGET_EXHAUSTED (tool_calls=80/80)\n");
    expect(fallback.timedOut).toBe(false);
    expect(fallback.apiErr).toBeNull();
    expect(fallback.behaviorError).toBe(QUIZS_BEHAVIOR_ERRORS["BUDGET_EXHAUSTED"]!);

    // 根路径保护：传入短根路径不应抛错也不应做任何删除
    expect(() => removeDirJunctionSafe("/")).not.toThrow();
    expect(() => removeDirJunctionSafe("C:\\")).not.toThrow();

    const { root } = initGitFixture("t111-ballot-hardening-");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    mkdirSync(join(root, ".agent", "runs", "t111"), { recursive: true });
    // 强行提交一个 .agent/plans/committed.md，随后从工作区删除，验证 git 回退
    const committedRel = ".agent/plans/committed.md";
    writeFileSync(join(root, committedRel), "# Committed Plan\n- 规范条目：必须保留只读回退能力。\n", "utf8");
    git(root, "add", "-f", committedRel);
    git(root, "commit", "-qm", "add committed plan");
    const newSha = git(root, "rev-parse", "HEAD");
    rmSync(join(root, committedRel));
    expect(existsSync(join(root, committedRel))).toBe(false);

    const gitFallbackRes = verifyBallotContext(root, newSha, [
      { file_path: committedRel, verbatim_quote: "规范条目：必须保留只读回退能力。", fact_note: "已提交但本地删除的合同" },
    ]);
    expect(gitFallbackRes.reason).toBeNull();
    expect(gitFallbackRes.verified![0]!.startLine).toBe(2);

    // 运行态目录下的 symlink 指向仓外敏感文件：必须被拒绝
    const outsideDir = makeTempDir("t111-outside-secret-");
    const secretFile = join(outsideDir, "secret.txt");
    writeFileSync(secretFile, "TOP_SECRET_OUTSIDE_REPO_CONTENT_123456\n", "utf8");
    const linkFile = join(root, ".agent", "runs", "t111", "leak.md");
    let linkCreated = false;
    try {
      symlinkSync(secretFile, linkFile, "file");
      linkCreated = true;
    } catch {
      // Windows 无开发者模式/管理员权限时可能无法建文件 symlink，改测目录 junction
      symlinkSync(outsideDir, join(root, ".agent", "runs", "t111", "leakdir"), "junction");
    }
    const leakPath = linkCreated ? ".agent/runs/t111/leak.md" : ".agent/runs/t111/leakdir/secret.txt";
    const blocked = verifyBallotContext(root, newSha, [
      { file_path: leakPath, verbatim_quote: "TOP_SECRET_OUTSIDE_REPO_CONTENT_123456", fact_note: "越界符号链接" },
    ]);
    expect(blocked.verified).toBeNull();
  });
});

describe("对抗自审 #2：深度边界与真实集成验证", () => {
  test("Fix #1 加固 (gate_probe.py): 单错误 BuildMessage 同样暴露 file:line:col 而非裸 Unexpected ;", () => {
    const res = spawnSync(
      "python",
      [
        "-c",
        [
          "import sys, tempfile",
          "from pathlib import Path",
          `sys.path.insert(0, ${JSON.stringify(join(REPO_ROOT, "scripts", "hub"))})`,
          "import gate_probe",
          `ts_dir = Path(${JSON.stringify(join(REPO_ROOT, "ts"))}).resolve()`,
          "with tempfile.TemporaryDirectory(dir=ts_dir) as d:",
          "  bad = Path(d) / 'single_err.ts'",
          "  bad.write_text('export const a = 1;\\nexport const b = 2;\\nexport const x = ;\\n', encoding='utf-8')",
          "  rel = './' + bad.relative_to(ts_dir).as_posix()",
          "  try:",
          "    gate_probe.run_bun_probe(f'import {{ a }} from \"{rel}\"; console.log(a);')",
          "  except gate_probe.GateProbeShortCircuitError as exc:",
          "    print(str(exc))",
        ].join("\n"),
      ],
      { cwd: REPO_ROOT, encoding: "utf8", timeout: 30_000, windowsHide: true },
    );
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("single_err.ts:3:");
    expect(res.stdout).toContain("Unexpected ;");
  });

  test("parseCandidatePatchForQuota: 裸 unified diff 不泄漏新文件标记、空上下文行不破坏跨文件边界、0 字节新文件仍计入接线", () => {
    // 1. untracked 测试文件 --- /dev/null 后接既有跟踪文件 --- a/pkg/a.ts，不得把 pkg/a.ts 误标成新文件
    const bareNewTestThenExisting = [
      "--- /dev/null",
      "+++ b/tests/new.test.ts",
      "@@ -0,0 +1 @@",
      "+expect(1).toBe(1);",
      "--- a/pkg/a.ts",
      "+++ b/pkg/a.ts",
      "@@ -1 +1 @@",
      "-const v = 0;",
      "+const v = 1;",
    ].join("\n");
    const s1 = parseCandidatePatchForQuota(bareNewTestThenExisting, ["pkg/a.ts"]);
    expect(s1.hasNewFileOrCrossFileWiring).toBe(false);
    expect(s1.executableLines).toBe(1);
    expect(s1.modifiedRanges.get("pkg/a.ts")).toEqual([[1, 1]]);

    // 2. 裸多文件 diff 中文件 1 含空白剥离后的空上下文行 ""，不得破坏文件 2 的头与统计
    const strippedBlankContext = [
      "--- a/pkg/a.ts",
      "+++ b/pkg/a.ts",
      "@@ -1,3 +1,3 @@",
      " const a = 1;",
      "",
      "-const b = 2;",
      "+const b = 3;",
      "--- a/pkg/b.ts",
      "+++ b/pkg/b.ts",
      "@@ -1 +1 @@",
      "-const c = 1;",
      "+const c = 2;",
    ].join("\n");
    const s2 = parseCandidatePatchForQuota(strippedBlankContext, ["pkg/a.ts", "pkg/b.ts"]);
    expect(s2.executableLinesByFile.get("pkg/a.ts")).toBe(1);
    expect(s2.executableLinesByFile.get("pkg/b.ts")).toBe(1);
    expect(s2.modifiedRanges.get("pkg/a.ts")).toEqual([[1, 3]]);
    expect(s2.modifiedRanges.get("pkg/b.ts")).toEqual([[1, 1]]);

    // 3. 0 字节新建源码文件（仅有 new file mode，无 ---/+++）仍触发必测接线
    const emptyNewFile = [
      "diff --git a/pkg/empty.ts b/pkg/empty.ts",
      "new file mode 100644",
      "index 0000000..e69de29",
    ].join("\n");
    const s3 = parseCandidatePatchForQuota(emptyNewFile, ["pkg/empty.ts"]);
    expect(s3.hasNewFileOrCrossFileWiring).toBe(true);
  });

  test("validateCandidateDefectsGrounding: ## Rework 内伪造 ## Definition of done 无法冒充 dod_id，且支持 :line:col-line:col", () => {
    const { root, sha, hub } = initGitFixture("t111-dod-normative-");
    const ts = newTaskState("T111", "dod", "DoD Normative Only", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    (ts.get("contract") as PyDict).set("key", "t111.v1");
    const [mdPath] = contractPaths(hub, ts);
    mkdirSync(dirname(mdPath), { recursive: true });
    writeFileSync(
      mdPath,
      [
        "# TASK: t111",
        "",
        "## Behavior contract",
        "- 锚点常量必须等于 111 不可漂移。",
        "",
        "## Definition of done",
        "- D01：真实 DoD。",
        "",
        "## Rework",
        "- 返工说明中夹带伪造条目：",
        "- D88：伪造 DoD 不得被识别。",
      ].join("\n"),
      "utf8",
    );

    const spoofed = [
      new Map<string, PyValue>([
        ["test", "tests/wb.py::test_spoof"],
        ["contract", "锚点常量必须等于 111 不可漂移。"],
        ["where", "anchor.ts:1:1-2:10"],
        ["dod_id", "D88"],
        ["candidate_quote", "verifiedAnchor = 111"],
      ]),
    ];
    const spoofProbs = validateCandidateDefectsGrounding(hub, ts, root, spoofed);
    expect(spoofProbs.some((p) => p.includes("dod_id=D88"))).toBe(true);

    const validColRange = [
      new Map<string, PyValue>([
        ["test", "tests/wb.py::test_range_col"],
        ["contract", "锚点常量必须等于 111 不可漂移。"],
        ["where", "anchor.ts:1:1-2:10"],
        ["dod_id", "D01"],
        ["candidate_quote", "verifiedAnchor = 111"],
      ]),
    ];
    expect(validateCandidateDefectsGrounding(hub, ts, root, validColRange)).toEqual([]);
  });

  test("Fix #2 加固 (turn.ts): removeDirJunctionSafe 支持超 260 字符深目录、只读子目录且保护 \\\\?\\C:\\ 根路径", () => {
    expect(() => removeDirJunctionSafe("\\\\?\\C:\\")).not.toThrow();
    expect(() => removeDirJunctionSafe("\\\\?\\D:\\")).not.toThrow();

    const outer = makeTempDir("t111-longpath-");
    const precious = join(outer, "precious");
    mkdirSync(precious, { recursive: true });
    writeFileSync(join(precious, "keep.txt"), "keep", "utf8");

    const tmpRoot = join(outer, "tmp");
    let deep = tmpRoot;
    for (let i = 0; i < 10; i += 1) {
      deep = join(deep, `segment_${String(i).padStart(2, "0")}_aaaaaaaaaaaaaaaaaaaaaaaaaaaa`);
    }
    expect(deep.length).toBeGreaterThan(260);
    const fsDeep = process.platform === "win32" ? `\\\\?\\${deep}` : deep;
    mkdirSync(fsDeep, { recursive: true });
    const leafFile = join(fsDeep, "payload.txt");
    writeFileSync(leafFile, "deep-payload", "utf8");
    chmodSync(leafFile, 0o444);
    symlinkSync(precious, join(tmpRoot, "link-to-precious"), process.platform === "win32" ? "junction" : "dir");

    removeDirJunctionSafe(tmpRoot);
    expect(existsSync(tmpRoot)).toBe(false);
    expect(readFileSync(join(precious, "keep.txt"), "utf8")).toBe("keep");
  });

  test("Fix #3 加固 (turn.ts): 多行 exit_code=19 堆栈提取真实报错行而非末尾帧；QUEUE_TIMEOUT/CONTEXT_BUDGET_EXCEEDED 精确归类；gate-post.json 拒收未知键与 null", () => {
    const multiLineStderr = [
      "worker run failed (exit_code=19, error_class=TypeError): TypeError: Cannot read properties of undefined (reading 'model')",
      "    at runWorkerV2 (ts/packages/quizs-core/src/worker-run.ts:512:18)",
      "    at async runWorkerRunArgv (ts/packages/quizs-cli/src/worker-run-cmd.ts:69:12)",
      "    at async main (ts/packages/quizs-cli/src/main.ts:115:12)",
    ].join("\n");
    const err19 = classifyWorkerOutcomeFailure(19, { error_class: "TypeError" }, "", multiLineStderr);
    expect(err19.timedOut).toBe(false);
    expect(err19.apiErr).toContain("TypeError: Cannot read properties of undefined");
    expect(err19.apiErr).not.toContain("at async main");

    const queueTimeout = classifyWorkerOutcomeFailure(15, { error_class: "QUEUE_TIMEOUT" }, "", "");
    expect(queueTimeout.timedOut).toBe(false);
    expect(queueTimeout.apiErr).toBe(QUIZS_PERMIT_HELD);
    expect(queueTimeout.behaviorError).toBeNull();

    const ctxBudget = classifyWorkerOutcomeFailure(15, { error_class: "CONTEXT_BUDGET_EXCEEDED" }, "", "");
    expect(ctxBudget.timedOut).toBe(false);
    expect(ctxBudget.apiErr).toBeNull();
    expect(ctxBudget.behaviorError).toBe(QUIZS_BEHAVIOR_ERRORS["CONTEXT_BUDGET_EXCEEDED"]!);

    const draftDir = makeTempDir("t111-gatepost-strict-");
    writeFileSync(join(draftDir, "report.md"), "ok", "utf8");
    writeFileSync(join(draftDir, "state.md"), "ok", "utf8");
    for (const payload of [
      JSON.stringify({ unknown_field: true }),
      JSON.stringify({ mutation_spec_file: null }),
      JSON.stringify({ mutation_meta: null }),
      JSON.stringify({ downstream_notes: 123 }),
    ]) {
      writeFileSync(join(draftDir, "gate-post.json"), payload, "utf8");
      expect(readDraftDeliverable("gate-post", draftDir, "{}", draftDir)).toBeNull();
    }
  });

  test("runMutations 空 deselectNodes 与提前失败路径均清除陈旧 deselected_mutations_ok / mutate_exec_spec / deselect_nodes", async () => {
    const { root, sha, hub } = initGitFixture("t111-stale-clear-");
    const ts = newTaskState("T111", "stale", "Stale Clear", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    (ts.get("contract") as PyDict).set("key", "t111.v1");
    const runDir = join(root, ".agent", "runs", "t111", "attempt-001");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "scope.json"), JSON.stringify({ files: [{ path: "anchor.ts", status: "M" }] }), "utf8");
    (ts.get("exec") as PyDict).set("run_dir", runDir);
    ts.set(
      "gate_post",
      new Map<string, PyValue>([
        ["deselected_mutations_ok", true],
        ["mutate_exec_spec", "stale-deselected.json"],
        ["deselect_nodes", ["tests/wb.py::old_red"]],
      ]),
    );
    const stageDir = hub.taskDir("T111-6-gate-post");
    mkdirSync(stageDir, { recursive: true });

    // 空 deselectNodes 且缺失 mutation-spec.json 提前失败 -> 三个陈旧键必须全清
    const probs = await runMutations(hub, ts, root, stageDir, new Map(), REAL_GATE_POST_DEPS, []);
    expect(probs.length).toBeGreaterThan(0);
    const gp = ts.get("gate_post") as PyDict;
    expect(gp.has("deselected_mutations_ok")).toBe(false);
    expect(gp.has("mutate_exec_spec")).toBe(false);
    expect(gp.has("deselect_nodes")).toBe(false);
  });

  test("真实 mutate.ts (cmdMutate) + 真实 pytest --deselect 集成测试（含空格参数化 nodeid 与 0 绿灯补 baseline）", async () => {
    const { root, sha, hub } = initGitFixture("t111-real-mutate-deselect-");
    const ws = makeTempDir("t111-real-mutate-ws-");
    writeFileSync(join(ws, "calc.py"), "def add_one(x: int) -> int:\n    return x + 1\n", "utf8");
    mkdirSync(join(ws, "tests"), { recursive: true });
    const baseRel = "tests/test_gate_t111_baseline.py";
    const wbRel = "tests/test_gate_t111_whitebox.py";
    writeFileSync(
      join(ws, baseRel),
      "import sys, pathlib\nsys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))\nfrom calc import add_one\n\ndef test_baseline_add():\n    assert add_one(2) == 3\n",
      "utf8",
    );
    // 场景 A：1 绿灯 + 1 含空格参数化红灯 nodeid
    writeFileSync(
      join(ws, wbRel),
      [
        "import sys, pathlib, pytest",
        "sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))",
        "from calc import add_one",
        "",
        "def test_green_path():",
        "    assert add_one(5) == 6",
        "",
        "@pytest.mark.parametrize('label', ['a b'])",
        "def test_param_red(label):",
        "    assert add_one(5) == 999, label",
        "",
      ].join("\n"),
      "utf8",
    );
    const runDir = join(root, ".agent", "runs", "t111", "attempt-001");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "scope.json"), JSON.stringify({ files: [{ path: "calc.py", status: "M" }] }), "utf8");
    writeFileSync(
      join(runDir, "candidate.patch"),
      "diff --git a/calc.py b/calc.py\n--- a/calc.py\n+++ b/calc.py\n@@ -1,2 +1,2 @@\n def add_one(x: int) -> int:\n-    return x\n+    return x + 1\n",
      "utf8",
    );
    const spec = {
      commands: [{ id: "W1", argv: ["python", "-m", "pytest", wbRel, "-q"] }],
      mutations: [{ name: "M01_add", file: "calc.py", old: "return x + 1", new: "return x + 2" }],
    };
    writeFileSync(join(ws, "mutation-spec.json"), JSON.stringify(spec, null, 2), "utf8");

    class CaptureOut extends PyOut {
      readonly chunks: string[] = [];
      override print(text = ""): void { this.chunks.push(`${text}\n`); }
      override write(text: string): void { this.chunks.push(text); }
      override printErr(text = ""): void { this.chunks.push(`${text}\n`); }
    }

    const realMutateDeps = {
      ...REAL_GATE_POST_DEPS,
      runPd: async (_h: Hub, args: readonly string[]): Promise<[number, string]> => {
        const treeIdx = args.indexOf("--tree");
        const specIdx = args.indexOf("--spec");
        const outIdx = args.indexOf("--out");
        const checkAnchors = args.includes("--check-anchors");
        const pyOut = new CaptureOut();
        const code = await cmdMutate(
          {
            repo: null,
            run_dir: null,
            spec: args[specIdx + 1]!,
            keep_workspace: false,
            tree: args[treeIdx + 1]!,
            out: outIdx >= 0 ? args[outIdx + 1]! : null,
            check_anchors: checkAnchors,
          },
          pyOut,
          () => null,
        );
        return [code, pyOut.chunks.join("")];
      },
    };

    const ts = newTaskState("T111", "real-mutate", "Real Mutate", sha, false, "2026-12-24T00:00:00Z");
    ts.set("contract_task", "t111");
    (ts.get("contract") as PyDict).set("key", "t111.v1");
    (ts.get("exec") as PyDict).set("run_dir", runDir);
    ts.set("gate_post", new Map<string, PyValue>([["whitebox_counts", new Map<string, PyValue>([["passed", 1n], ["failed", 1n]])]]));
    const stageDir = hub.taskDir("T111-6-gate-post");
    mkdirSync(stageDir, { recursive: true });

    const output = new Map<string, PyValue>([["mutation_spec_file", "mutation-spec.json"]]);
    const probsA = await runMutations(hub, ts, ws, stageDir, output, realMutateDeps, [`${wbRel}::test_param_red[a b]`]);
    expect(probsA).toEqual([]);
    const gpA = ts.get("gate_post") as PyDict;
    expect(gpA.get("deselected_mutations_ok")).toBe(true);
    expect((gpA.get("mutation_counts") as PyDict).get("caught")).toBe(1n);

    // 场景 B：0 绿灯（白盒文件仅含 1 条红灯用例）-> 自动补 baseline 避免 pytest 退出码 5，真实 mutate 抓住变异
    writeFileSync(
      join(ws, wbRel),
      "import sys, pathlib\nsys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))\nfrom calc import add_one\n\ndef test_only_red():\n    assert add_one(5) == 999\n",
      "utf8",
    );
    ts.set("gate_post", new Map<string, PyValue>([["whitebox_counts", new Map<string, PyValue>([["passed", 0n], ["failed", 1n]])]]));
    const probsB = await runMutations(hub, ts, ws, stageDir, output, realMutateDeps, [`${wbRel}::test_only_red`]);
    expect(probsB).toEqual([]);
    const gpB = ts.get("gate_post") as PyDict;
    expect(gpB.get("deselected_mutations_ok")).toBe(true);
    expect((gpB.get("mutation_counts") as PyDict).get("caught")).toBe(1n);
  }, 60_000);
});
