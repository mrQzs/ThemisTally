import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/mailbox.ts";
import { activeJevRebuttalIdsForAudit, archiveJevAdvisoryRebuttalsEvidence, isHomologousAuditBinding, verifyJevAdvisoryRebuttals } from "../src/audit-forensics.ts";
import { stageInputs } from "../src/inputs.ts";
import type { PyDict, PyValue } from "@themis/base/pyjson";

function fixture(): { root: string; repo: string; hub: Hub; ts: PyDict } {
  const root = mkdtempSync(join(tmpdir(), "jev-j3-"));
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  const hub = new Hub(repo);
  const ts: PyDict = new Map<string, PyValue>([
    ["task", "T120"], ["contract_task", "t120-gate"], ["tier", "L2"], ["jev_mode", "advisory"], ["input_sources", []],
    ["contract", new Map<string, PyValue>([["key", "t120-gate"], ["sha256", "abc"]])],
    ["oracle", new Map<string, PyValue>([["sha", ""]])],
    ["jev", new Map<string, PyValue>([["3j-jev", new Map<string, PyValue>([["status", "answered"], ["required_rebuttal_ids", ["claims_unsupported.D03"]]])]])],
  ]);
  return { root, repo, hub, ts };
}
const row = (): PyDict => new Map<string, PyValue>([
  ["question_id", "claims_unsupported.D03"], ["evidence_source", "sample.ts"], ["evidence_quote", "const evidenceAnchor = 42;"], ["rebuttal_note", "真实源码已实现该约束并通过测试"],
]);

describe("J3", () => {
  test("empty bindings fail closed and required key never falls back", () => {
    const { root, repo, hub, ts } = fixture();
    try {
      expect(isHomologousAuditBinding(repo, "4-audit-pre")).toBe(true);
      expect(activeJevRebuttalIdsForAudit(hub, ts, "4-audit-pre")).toEqual(["claims_unsupported.D03"]);
      const rec = ts.get("jev") as Map<string, PyValue>;
      const stage = rec.get("3j-jev") as PyDict;
      stage.set("required_rebuttal_ids", []);
      stage.set("answers", new Map<string, PyValue>([["fallback", new Map<string, PyValue>([["type", "noul"], ["noul", 0.9]])]]));
      expect(activeJevRebuttalIdsForAudit(hub, ts, "4-audit-pre")).toEqual([]);
      stage.delete("required_rebuttal_ids");
      expect(activeJevRebuttalIdsForAudit(hub, ts, "4-audit-pre")).toEqual(["fallback"]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  test("snapshot redacts all channels and preserves coordinator bytes", () => {
    const { root, repo, hub, ts } = fixture();
    try {
      const files: Record<string, string> = {
        ".agent/mailbox/tasks/T120-3j-jev/report.md": "# JEV\nclaims_unsupported.D03 p=0.91\n",
        ".agent/mailbox/tasks/T120-6j-jev/report.md": "# final p=0.95\n",
        ".agent/runs/t120-gate/attempt-001/decisions.jsonl": "{\"p\":0.88}\n",
        ".agent/runs/t120-gate/attempt-001/summary.md": "# 摘要\n## 决策\nreport-screen/x p=0.88\n保留\n## 其他\n正文\n",
      };
      for (const [rel, text] of Object.entries(files)) { mkdirSync(join(repo, rel, ".."), { recursive: true }); writeFileSync(join(repo, rel), text); }
      ts.set("input_sources", [join(repo, ".agent")] as unknown as PyValue);
      const [audit] = stageInputs(hub, ts, "T120-4-audit-pre", { root: join(root, "inputs"), limit: 10000 });
      expect(readFileSync(join(audit, ".agent/mailbox/tasks/T120-3j-jev/report.md"), "utf8")).toContain("延迟核对靶向清单");
      expect(readFileSync(join(audit, ".agent/mailbox/tasks/T120-6j-jev/report.md"), "utf8")).toContain("历史筛查归档");
      expect(readFileSync(join(audit, ".agent/runs/t120-gate/attempt-001/decisions.jsonl"), "utf8")).toContain("redacted_for_audit");
      const summary = readFileSync(join(audit, ".agent/runs/t120-gate/attempt-001/summary.md"), "utf8");
      expect(summary).not.toContain("report-screen/"); expect(summary).toContain("T120-3j-jev/report.md");
      const [coordinator] = stageInputs(hub, ts, "T120-coordinator", { root: join(root, "inputs"), limit: 10000 });
      expect(readFileSync(join(coordinator, ".agent/mailbox/tasks/T120-3j-jev/report.md"))).toEqual(readFileSync(join(repo, ".agent/mailbox/tasks/T120-3j-jev/report.md")));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  test("coverage, truthful quote and same-second archive", async () => {
    const { root, repo, hub, ts } = fixture();
    try {
      const work = join(root, "work"); mkdirSync(work); writeFileSync(join(work, "sample.ts"), "line one\nconst evidenceAnchor = 42;\nline three\n");
      ts.set("workspaces", new Map([["post-attempt-001", new Map([["path", work]])]]));
      ts.set("exec", new Map([["run_dir", join(root, "attempt-001")]]));
      ts.set("jev", new Map<string, PyValue>([["6j-jev", new Map<string, PyValue>([["status", "answered"], ["required_rebuttal_ids", ["claims_unsupported.D03"]]])]]));
      const output = new Map<string, PyValue>([["jev_advisory_rebuttals", [row()]]]);
      expect(verifyJevAdvisoryRebuttals(hub, ts, "7-audit-post", "返工", new Map())).toEqual([]);
      const v2Missing = new Map<string, PyValue>([["review_schema_v2", true]]);
      expect(verifyJevAdvisoryRebuttals(hub, ts, "7-audit-post", "通过", v2Missing).join("\n")).toContain("claims_unsupported.D03");
      expect(verifyJevAdvisoryRebuttals(hub, ts, "7-audit-post", "通过", output)).toEqual([]);
      const first = await archiveJevAdvisoryRebuttalsEvidence(hub, ts, "7-audit-post", "通过", output);
      const second = await archiveJevAdvisoryRebuttalsEvidence(hub, ts, "7-audit-post", "通过", output);
      expect(first).not.toBeNull(); expect(second).not.toBe(first);
      expect(JSON.parse(readFileSync(join(repo, first!), "utf8")).rebuttals[0].resolved_start_line).toBe(2);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
