import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import {
  activeJevRebuttalIdsForAudit,
  archiveJevAdvisoryRebuttalsEvidence,
  isHomologousAuditBinding,
  verifyJevAdvisoryRebuttals,
} from "../src/audit-forensics.ts";
import { contractPaths } from "../src/contract.ts";
import { Engine, type EngineRunner, REAL_ENGINE_DEPS } from "../src/engine.ts";
import { removeInputs, stageInputs } from "../src/inputs.ts";
import { Hub } from "../src/mailbox.ts";
import { turnPrompt } from "../src/prompt.ts";

interface J3Fixture {
  readonly root: string;
  readonly repo: string;
  readonly hub: Hub;
  readonly ts: PyDict;
  readonly cleanup: () => void;
}

function createFixture(task = "T001", contractTask = "t001-j3-gate"): J3Fixture {
  const root = mkdtempSync(join(tmpdir(), "themis-jev-j3-"));
  const repo = join(root, "repo");
  mkdirSync(join(repo, ".agent"), { recursive: true });
  const hub = new Hub(repo);
  hub.ensure();
  const stagedDirs: string[] = [];
  const ts: PyDict = new Map<string, PyValue>([
    ["task", task],
    ["contract_task", contractTask],
    ["tier", "L2"],
    ["jev_mode", "advisory"],
    ["contract", new Map<string, PyValue>([["key", contractTask], ["sha256", "sha256-t001"], ["version", 1n]])],
    ["oracle", new Map<string, PyValue>([["sha", ""]])],
    ["audit_pre", new Map<string, PyValue>()],
    ["audit_post", new Map<string, PyValue>()],
    ["gate_post", new Map<string, PyValue>([["defects", []]])],
    ["audit_history", []],
    ["notes", []],
    ["stages", new Map<string, PyValue>()],
    ["reworks", new Map<string, PyValue>()],
    ["workspaces", new Map<string, PyValue>()],
    ["exec", new Map<string, PyValue>()],
    [
      "jev",
      new Map<string, PyValue>([
        [
          "3j-jev",
          new Map<string, PyValue>([
            ["status", "answered"],
            ["required_rebuttal_ids", ["scope_expansion"]],
          ]),
        ],
        [
          "6j-jev",
          new Map<string, PyValue>([
            ["status", "answered"],
            ["required_rebuttal_ids", ["claims_unsupported.D03"]],
          ]),
        ],
      ]),
    ],
  ]);
  return {
    root,
    repo,
    hub,
    ts,
    cleanup: () => {
      for (const dir of stagedDirs) removeInputs(dir);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function writeDispatchConfig(repo: string, config: Record<string, unknown>): void {
  mkdirSync(join(repo, ".agent"), { recursive: true });
  writeFileSync(join(repo, ".agent", "dispatch.config.json"), JSON.stringify(config, null, 2), "utf8");
}

function makeRebuttalRow(
  questionId: string,
  evidenceSource = "sample.ts",
  evidenceQuote = "const evidenceAnchor = 42;",
  rebuttalNote = "真实工作树源码已实现该契约约束并通过测试验证",
): PyDict {
  return new Map<string, PyValue>([
    ["question_id", questionId],
    ["evidence_source", evidenceSource],
    ["evidence_quote", evidenceQuote],
    ["rebuttal_note", rebuttalNote],
  ]);
}

describe("J3 homologous audit probability redaction and rebuttal lock", () => {
  test("stageInputs redacts all 5 files across 3 channels during 7-audit-post while preserving coordinator bytes", () => {
    const fx = createFixture("T001", "t001-j3-gate");
    const staged: string[] = [];
    try {
      const files: Record<string, string> = {
        ".agent/mailbox/tasks/T001-3j-jev/report.md": "# JEV 3j\n- scope_expansion: p = 0.79\n",
        ".agent/mailbox/tasks/T001-6j-jev/report.md": "# JEV 6j\n- claims_unsupported.D03: p = 0.88\n- tests_weak: p = 0.12\n",
        ".agent/mailbox/tasks/T001-6j-jev/report.prev.md": "# JEV 6j prev\n- claims_unsupported.D03: p = 0.85\n",
        ".agent/runs/t001-j3-gate/attempt-001/decisions.jsonl": "{\"point\":\"report-screen\",\"p\":0.88,\"low\":0.12}\n",
        ".agent/runs/t001-j3-gate/attempt-001/summary.md": [
          "# Attempt 摘要",
          "",
          "## 复审需要关注",
          "- 决策模型提示（report-screen/claims_unsupported p=0.88）：核实声明",
          "- 决策模型提示（report-screen/severity 2.15）：报告可能误导复审者",
          "- 普通核查项保留",
          "",
          "## 决策",
          "- 未支撑声明（claims_unsupported）：p=0.88 · 置信度 0.91",
          "- 测试薄弱（tests_weak）：p=0.12 · 置信度 0.84",
          "",
          "## 检查结果",
          "- V01 pass",
          "",
        ].join("\r\n"),
        ".agent/runs/t001-j3-gate/attempt-001/review-brief.md": [
          "# 复审简报",
          "决策模型提示（report-screen/claims_unsupported p=0.88）",
          "## 决策",
          "p=0.88",
          "",
        ].join("\n"),
      };
      for (const [rel, text] of Object.entries(files)) {
        const full = join(fx.repo, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text, "utf8");
      }

      const inputsRoot = join(fx.root, "inputs");
      const [auditDir, auditMeta] = stageInputs(fx.hub, fx.ts, "T001-7-audit-post-01", { root: inputsRoot, limit: 100_000 });
      staged.push(auditDir);

      for (const rel of Object.keys(files)) {
        const redacted = readFileSync(join(auditDir, rel), "utf8");
        expect(redacted).not.toMatch(/0\.(?:79|88|85|12|91|84)/u);
        expect(redacted).not.toContain("2.15");
      }

      // 前序 3j-jev 报告在终审回合转为无 question_id 的历史归档占位，不混入旧 scope_expansion
      const preReport = readFileSync(join(auditDir, ".agent/mailbox/tasks/T001-3j-jev/report.md"), "utf8");
      expect(preReport).toContain("历史筛查归档");
      expect(preReport).not.toContain("scope_expansion");

      // 历史轮转备份同样隐藏裸概率与旧 question_id
      const prevPostReport = readFileSync(join(auditDir, ".agent/mailbox/tasks/T001-6j-jev/report.prev.md"), "utf8");
      expect(prevPostReport).toContain("历史筛查归档");
      expect(prevPostReport).not.toContain("claims_unsupported");

      // 当前 6j-jev 主报告准确列出靶向核对项 claims_unsupported.D03 且不含裸概率
      const postReport = readFileSync(join(auditDir, ".agent/mailbox/tasks/T001-6j-jev/report.md"), "utf8");
      expect(postReport).toContain("延迟核对靶向清单");
      expect(postReport).toContain("claims_unsupported.D03");
      expect(postReport).not.toMatch(/0\.\d/u);

      // decisions.jsonl 与 CRLF summary.md / LF review-brief.md 脱敏完整且保留换行风格
      const decisions = JSON.parse(readFileSync(join(auditDir, ".agent/runs/t001-j3-gate/attempt-001/decisions.jsonl"), "utf8"));
      expect(decisions.status).toBe("redacted_for_audit");

      const summary = readFileSync(join(auditDir, ".agent/runs/t001-j3-gate/attempt-001/summary.md"), "utf8");
      expect(summary).toContain("\r\n");
      expect(summary).not.toContain("report-screen/");
      expect(summary).toContain("普通核查项保留");
      expect(summary).toContain("inputs/.agent/mailbox/tasks/T001-6j-jev/report.md");
      expect(summary).toContain("- V01 pass");

      // INPUTS.json 记录每个脱敏文件的真实 UTF-8 字节数与总和
      const manifest = JSON.parse(readFileSync(join(auditDir, "INPUTS.json"), "utf8")) as {
        files: Array<{ path: string; bytes: number }>;
      };
      let expectedTotal = 0n;
      for (const entry of manifest.files) {
        const actualBytes = readFileSync(join(auditDir, entry.path)).byteLength;
        expect(entry.bytes).toBe(actualBytes);
        expectedTotal += BigInt(actualBytes);
      }
      expect(auditMeta.get("bytes")).toBe(expectedTotal);

      // 协调人回合逐字节原样保留完整 JEV 热力数值
      const [coordDir] = stageInputs(fx.hub, fx.ts, "T001-coord-01", { root: inputsRoot, limit: 100_000 });
      staged.push(coordDir);
      for (const rel of Object.keys(files)) {
        expect(readFileSync(join(coordDir, rel))).toEqual(readFileSync(join(fx.repo, rel)));
      }
    } finally {
      for (const dir of staged) removeInputs(dir);
      fx.cleanup();
    }
  });

  test("summaryTaskLabel and turnPrompt safely fall back when task or contract_task is empty or absent", () => {
    const fx = createFixture("T001", "t001-j3-gate");
    try {
      mkdirSync(fx.hub.taskDir("T001"), { recursive: true });
      writeFileSync(join(fx.hub.taskDir("T001"), "brief.md"), "# Brief\n", "utf8");
      fx.ts.set("title", "J3 fallback");
      fx.ts.delete("contract_task");
      fx.ts.set("task", "");
      const rendered = turnPrompt(fx.hub, fx.ts, "audit-sonnet", "T001-7-audit-post", [], fx.repo);
      expect(rendered).toContain("inputs/.agent/mailbox/tasks/<T>-6j-jev/report.md");
    } finally {
      fx.cleanup();
    }
  });

  test("isHomologousAuditBinding and activeJevRebuttalIdsForAudit enforce homologous lock and heterologous unlock", () => {
    const fx = createFixture("T002", "t002-j3-bind");
    try {
      // 1. 缺省无 dispatch.config.json：严格按同源保护
      expect(isHomologousAuditBinding(fx.repo, "4-audit-pre")).toBe(true);
      expect(isHomologousAuditBinding(fx.repo, "7-audit-post")).toBe(true);
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual(["claims_unsupported.D03"]);

      // 2. 显式跨厂商/跨账号/跨 profile 异构配置：解锁（返回 []）
      const makeHeterologousConfig = () => ({
        runtimes: { q: { adapter: "quizs" } },
        profiles: {
          "p-contract": { runtime: "q", model: { provider: "deepseek", id: "deepseek-chat" }, account: "acc-deepseek" },
          "p-gate": { runtime: "q", model: { provider: "stepfun", id: "step-5" }, account: "acc-step" },
          "p-exec": { runtime: "q", model: { provider: "qwen", id: "qwen3.7-plus" }, account: "acc-qwen" },
          "p-audit": { runtime: "q", model: { provider: "anthropic", id: "claude-sonnet-4-5" }, account: "acc-claude" },
        },
        hub_roles: {
          contract: { profile: "p-contract" },
          gate: { profile: "p-gate" },
          exec: { profile: "p-exec" },
          audit: { profile: "p-audit" },
        },
        roles: {
          execution: { mode: "headless", profile: "p-exec" },
        },
      });
      writeDispatchConfig(fx.repo, makeHeterologousConfig());
      expect(isHomologousAuditBinding(fx.repo, "4-audit-pre")).toBe(false);
      expect(isHomologousAuditBinding(fx.repo, "7-audit-post")).toBe(false);
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual([]);

      // 3. 异构配置但 calibration_downgraded === true：依然强制激活反证锁
      const postRec = (fx.ts.get("jev") as PyDict).get("6j-jev") as PyDict;
      postRec.set("calibration_downgraded", true);
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual(["claims_unsupported.D03"]);
      postRec.set("calibration_downgraded", false);
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual([]);

      // 4. 共享同一订阅 account、同一 provider/model、同一 profile 或 executionRoleProfile 重叠：均判同源
      const sameAccount = makeHeterologousConfig();
      sameAccount.profiles["p-audit"].account = "acc-step";
      writeDispatchConfig(fx.repo, sameAccount);
      expect(isHomologousAuditBinding(fx.repo, "7-audit-post")).toBe(true);
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual(["claims_unsupported.D03"]);

      const sameModel = makeHeterologousConfig();
      sameModel.profiles["p-audit"].model = { provider: "qwen", id: "qwen3.7-plus" };
      writeDispatchConfig(fx.repo, sameModel);
      expect(isHomologousAuditBinding(fx.repo, "7-audit-post")).toBe(true);

      const execRoleOverlap = makeHeterologousConfig();
      execRoleOverlap.roles.execution.profile = "p-audit";
      writeDispatchConfig(fx.repo, execRoleOverlap);
      expect(isHomologousAuditBinding(fx.repo, "7-audit-post")).toBe(true);

      // 5. jev_mode === "off" 或 tier === "L1" 时始终返回 []
      fx.ts.set("jev_mode", "off");
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual([]);
      fx.ts.set("jev_mode", "advisory");
      fx.ts.set("tier", "L1");
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual([]);
      fx.ts.set("tier", "L2");

      // 6. required_rebuttal_ids 有键（即使为空数组）绝不回退扫描 answers；缺键时按阈值与码点序回退
      postRec.set("required_rebuttal_ids", []);
      postRec.set(
        "answers",
        new Map<string, PyValue>([
          ["z_high", new Map<string, PyValue>([["type", "noul"], ["noul", 0.82]])],
          ["a_sev", new Map<string, PyValue>([["type", "score"], ["score", 1.9], ["confidence", 0.65]])],
        ]),
      );
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual([]);
      postRec.delete("required_rebuttal_ids");
      expect(activeJevRebuttalIdsForAudit(fx.hub, fx.ts, "7-audit-post")).toEqual(["a_sev", "z_high"]);
    } finally {
      fx.cleanup();
    }
  });

  test("Engine.verifyDelivery & afterDelivery gate pass verdicts, allow rework, resolve Broker VFS src/ & NORMATIVE_CONTRACT lines, and archive", async () => {
    const fx = createFixture("T003", "t003-j3-engine");
    try {
      const postWorktree = join(fx.root, "post-attempt-001");
      mkdirSync(postWorktree, { recursive: true });
      writeFileSync(
        join(postWorktree, "sample.ts"),
        "export const header = 1;\nconst evidenceAnchor = 42;\nexport const footer = 3;\n",
        "utf8",
      );
      fx.ts.set("workspaces", new Map<string, PyValue>([["post-attempt-001", new Map<string, PyValue>([["path", postWorktree]])]]));
      fx.ts.set("exec", new Map<string, PyValue>([["run_dir", join(fx.root, "attempt-001")]]));

      const [mdPath, jsPath] = contractPaths(fx.hub, fx.ts);
      mkdirSync(dirname(mdPath), { recursive: true });
      writeFileSync(
        mdPath,
        [
          "# TASK: t003-j3-engine",
          "",
          "## Definition of done",
          "- D03：同源审核放行必须附带可反查的仓库原文反证并归档行号。",
          "",
          "## Repo navigation",
          "- NAV-1 `sample.ts`:L1-L2 — NON_NORMATIVE_NAV_SENTINEL_7788",
          "",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(jsPath, JSON.stringify({ definition_of_done: [{ id: "D03", evidence: ["V02"] }] }), "utf8");

      const stubRunner: EngineRunner = { run: async () => new Map() };
      const engine = new Engine(fx.hub, stubRunner, "T003", REAL_ENGINE_DEPS);
      const makeLetterFields = (verdict: "通过" | "返工", returnTo = "无", blockers = "无"): PyDict =>
        new Map<string, PyValue>([
          ["type", "交付"],
          ["结论", verdict],
          ["退回", returnTo],
          ["阻塞项", blockers],
        ]);

      // 1. 终审判 "返工"（配齐 A2 structured_blockers）无需填 jev_advisory_rebuttals 直接通过，且不归档
      const reworkOutput: PyDict = new Map<string, PyValue>([
        ["review_schema_v2", true],
        ["report", "# 终审退单\n"],
        [
          "structured_blockers",
          [
            new Map<string, PyValue>([
              ["blocker_id", "B1"],
              ["return_target", "执行端"],
              ["blocker_kind", "COUNTEREXAMPLE_TRACE"],
              ["clause_or_mutant_id", "D03"],
              ["normative_quote", "D03：同源审核放行必须附带可反查的仓库原文反证并归档行号。"],
              ["target_file", "sample.ts"],
              ["target_quote", "const evidenceAnchor = 42;"],
              ["counterexample_input", "传入空数组 jev_advisory_rebuttals=[] 并提交结论通过"],
              ["corrupted_state", "返回空问题数组，导致缺反证交付被错误放行"],
            ]),
          ],
        ],
      ]);
      const reworkFields = makeLetterFields("返工", "执行端", "B1: D03 缺少反证拦截");
      expect(await engine.verifyDelivery(fx.ts, "audit-sonnet", "7-audit-post", reworkOutput, reworkFields)).toEqual([]);
      await engine.afterDelivery(fx.ts, "7-audit-post", reworkFields, reworkOutput);
      const evidenceDir = join(fx.hub.taskDir("t003-j3-engine-7-audit-post"), "evidence");
      expect(existsSync(evidenceDir)).toBe(false);

      // 2. 终审判 "通过"（review_schema_v2: true）漏填、漏项、伪造引文或引用 ## Repo navigation 均被精准拦截并点名
      const passFields = makeLetterFields("通过");
      const missingAll = await engine.verifyDelivery(
        fx.ts,
        "audit-sonnet",
        "7-audit-post",
        new Map<string, PyValue>([["review_schema_v2", true], ["report", "# 终审通过\n"]]),
        passFields,
      );
      expect(missingAll.join("\n")).toContain("claims_unsupported.D03");

      const wrongId = await engine.verifyDelivery(
        fx.ts,
        "audit-sonnet",
        "7-audit-post",
        new Map<string, PyValue>([
          ["review_schema_v2", true],
          ["report", "# 终审通过\n"],
          ["jev_advisory_rebuttals", [makeRebuttalRow("other_question.D01")]],
        ]),
        passFields,
      );
      expect(wrongId.join("\n")).toContain("claims_unsupported.D03");

      const forgedQuote = await engine.verifyDelivery(
        fx.ts,
        "audit-sonnet",
        "7-audit-post",
        new Map<string, PyValue>([
          ["review_schema_v2", true],
          ["report", "# 终审通过\n"],
          ["jev_advisory_rebuttals", [makeRebuttalRow("claims_unsupported.D03", "sample.ts", "const nonExistentSymbol = 999;")]],
        ]),
        passFields,
      );
      expect(forgedQuote.length).toBeGreaterThan(0);

      // 引用 src/.agent/plans/*.md 中的非规范 ## Repo navigation 节同样必须被拦截
      const navBypassAttempt = await engine.verifyDelivery(
        fx.ts,
        "audit-sonnet",
        "7-audit-post",
        new Map<string, PyValue>([
          ["review_schema_v2", true],
          ["report", "# 终审通过\n"],
          [
            "jev_advisory_rebuttals",
            [makeRebuttalRow("claims_unsupported.D03", "src/.agent/plans/t003-j3-engine.v1.md", "NON_NORMATIVE_NAV_SENTINEL_7788")],
          ],
        ]),
        passFields,
      );
      expect(navBypassAttempt.length).toBeGreaterThan(0);

      // 3. 提交真实 Broker VFS src/sample.ts 引文与 NORMATIVE_CONTRACT 引文：通过核验并在 evidence/ 归档精确行号与剥除 src/ 后的路径
      const validPassOutput: PyDict = new Map<string, PyValue>([
        ["review_schema_v2", true],
        ["report", "# 终审通过\n"],
        [
          "jev_advisory_rebuttals",
          [
            makeRebuttalRow("claims_unsupported.D03", "src/sample.ts", "const evidenceAnchor = 42;"),
            makeRebuttalRow(
              "extra_contract_check",
              "inputs/.agent/plans/t003-j3-engine.v1.md",
              "D03：同源审核放行必须附带可反查的仓库原文反证并归档行号。",
            ),
          ],
        ],
      ]);
      expect(await engine.verifyDelivery(fx.ts, "audit-sonnet", "7-audit-post", validPassOutput, passFields)).toEqual([]);
      await engine.afterDelivery(fx.ts, "7-audit-post", passFields, validPassOutput);

      const archivedFiles = readdirSync(evidenceDir).filter((f) => f.startsWith("jev-rebuttals-") && f.endsWith(".json"));
      expect(archivedFiles.length).toBe(1);
      const doc = JSON.parse(readFileSync(join(evidenceDir, archivedFiles[0]!), "utf8"));
      expect(doc.schema_version).toBe("themis.jev_advisory_rebuttals.v1");
      expect(doc.stage).toBe("7-audit-post");
      expect(doc.homologous).toBe(true);
      expect(doc.required_rebuttal_ids).toEqual(["claims_unsupported.D03"]);
      expect(doc.rebuttals[0]).toMatchObject({
        question_id: "claims_unsupported.D03",
        evidence_source: "src/sample.ts",
        resolved_file: "sample.ts",
        resolved_start_line: 2,
        resolved_end_line: 2,
        line_basis: "WORKTREE_FILE",
      });
      expect(doc.rebuttals[1]).toMatchObject({
        question_id: "extra_contract_check",
        resolved_file: "NORMATIVE_CONTRACT",
        resolved_start_line: 4,
        resolved_end_line: 4,
        line_basis: "NORMATIVE_CONTRACT",
      });

      // 同秒再次归档追加 -1 后缀，绝不覆盖首份证据
      const secondRel = await archiveJevAdvisoryRebuttalsEvidence(fx.hub, fx.ts, "7-audit-post", "通过", validPassOutput);
      expect(secondRel).not.toBeNull();
      expect(readdirSync(evidenceDir).filter((f) => f.startsWith("jev-rebuttals-") && f.endsWith(".json")).length).toBe(2);
      expect(verifyJevAdvisoryRebuttals(fx.hub, fx.ts, "7-audit-post", "通过", validPassOutput)).toEqual([]);
    } finally {
      fx.cleanup();
    }
  });
});
