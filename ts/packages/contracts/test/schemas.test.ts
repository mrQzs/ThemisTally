// Schema 本身：contracts/schemas/ 下的每一份、以及仓库根 schemas/ 的 plugin-*、quizs-v2-* 与 quizs-prototype-v3.*，
// 都要在 Ajv2020 的 strict 下能编译（迁移计划第 3.2 节：第一次引入 Ajv 时加这一条）。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { registerQuizsFormats } from "../src/quizs/schema.ts";
import { CONTRACT_SCHEMAS, REPO_SCHEMAS, newAjv, schemaErrors } from "./schemas.ts";

describe("契约 Schema 在 strict 下能编译", () => {
  const own = readdirSync(CONTRACT_SCHEMAS).filter((name) => name.endsWith(".schema.json"));

  it("contracts/schemas/ 的每一份", () => {
    expect(own.length).toBeGreaterThanOrEqual(4);
    for (const name of own) {
      const ajv = newAjv();
      expect(() => ajv.compile(JSON.parse(readFileSync(join(CONTRACT_SCHEMAS, name), "utf8")) as object), name).not.toThrow();
    }
  });

  it("仓库根的 plugin-*、quizs-v2-* 与 quizs-prototype-v3.* Schema", () => {
    const v3Proto = readdirSync(REPO_SCHEMAS)
      .filter((name) => /^quizs-prototype-v3\.[^.]+\.schema\.json$/u.test(name))
      .sort();
    expect(v3Proto.length).toBeGreaterThanOrEqual(6);
    for (const name of ["plugin-lock-v1.schema.json", "plugin-manifest-v1.schema.json", "quizs-v2-launch-manifest.schema.json", "quizs-v2-tools.schema.json"]) {
      const ajv = newAjv();
      expect(() => ajv.compile(JSON.parse(readFileSync(join(REPO_SCHEMAS, name), "utf8")) as object), name).not.toThrow();
    }
    for (const name of v3Proto) {
      const ajv = registerQuizsFormats(newAjv());
      expect(() => ajv.compile(JSON.parse(readFileSync(join(REPO_SCHEMAS, name), "utf8")) as object), name).not.toThrow();
    }
  });

  // 第 224 轮起每行都有 effort_requested 与 effort_effective，行样例跟着带上
  const statusRow = {
    attempt: "t/attempt-001", task_id: "t", plan_version: 1, attempt_no: 1, state: "PREPARED", started: false, exit_code: null, wall_seconds: null,
    events_ok: null, violations: null, checks: "-", check_mode: null, verdict: null, failure_class: null, human_minutes: null, tokens: null,
    cost: null, cost_status: null, effort_requested: null, effort_effective: null,
  };

  it("status-v1（第 215 轮）：carrier 可以不写、写了只认 quizs；别的键照旧不收", () => {
    const row = statusRow;
    expect(schemaErrors("status-v1", [row, { ...row, carrier: "quizs" }])).toEqual([]);
    for (const carrier of ["pi", "Quizs", "", null, 1]) expect(schemaErrors("status-v1", [{ ...row, carrier }]), JSON.stringify(carrier)).not.toEqual([]);
    expect(schemaErrors("status-v1", [{ ...row, adapter: "quizs" }])).not.toEqual([]);
  });

  it("status-v1（第 224 轮）：effort_requested 与 effort_effective 每行都要有，取值是非空字符串或 null", () => {
    expect(schemaErrors("status-v1", [statusRow, { ...statusRow, effort_requested: "max", effort_effective: "xhigh,high" }])).toEqual([]);
    for (const key of ["effort_requested", "effort_effective"] as const) {
      const { [key]: _dropped, ...without } = statusRow;
      expect(schemaErrors("status-v1", [without]), `缺 ${key}`).not.toEqual([]);
      for (const value of ["", 3, ["high"], { level: "high" }, true]) {
        expect(schemaErrors("status-v1", [{ ...statusRow, [key]: value }]), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
      }
    }
  });

  it("status-v1（第 238 轮）：assessment 可以不写、可以是 null；是对象时十个键都要有、不多收，读数四个、置信度是数或 null", () => {
    const judged = {
      mode: "shadow", seconds_since_new_event: 12, output_is_repeating: false, status: "answered", reason: null,
      readings: { progressing: 0.8, blocked: 0.125, looping: 0.05, done: 0.2 }, action: "collect", confidence: 0.71, overridden: false, alert: false,
    };
    const silent = { ...judged, status: "no_opinion", reason: "http_500", readings: null, confidence: null, action: "keep_waiting" };
    expect(schemaErrors("status-v1", [statusRow, { ...statusRow, assessment: null }, { ...statusRow, assessment: judged }, { ...statusRow, assessment: silent }])).toEqual([]);
    for (const key of Object.keys(judged)) {
      const { [key as keyof typeof judged]: _dropped, ...without } = judged;
      expect(schemaErrors("status-v1", [{ ...statusRow, assessment: without }]), `缺 ${key}`).not.toEqual([]);
    }
    for (const [key, value] of [["seconds_since_new_event", -1], ["seconds_since_new_event", 1.5], ["output_is_repeating", "否"], ["reason", 5], ["confidence", "0.7"],
      ["readings", { progressing: 0.8 }], ["readings", { ...judged.readings, extra: 1 }], ["alert", null], ["extra", 1]] as const) {
      expect(schemaErrors("status-v1", [{ ...statusRow, assessment: { ...judged, [key]: value } }]), `${key} = ${JSON.stringify(value)}`).not.toEqual([]);
    }
    expect(schemaErrors("status-v1", [{ ...statusRow, assessment: "建议 collect" }])).not.toEqual([]);
  });

  it("integrate（第 240 轮）：integration-preview-v1 的合格与不合格样例", () => {
    const sha = (digit: string): string => digit.repeat(40);
    const check = { id: "V01", required: true, status: "passed", passed: true, seconds: 1.25, log: ".agent/runs/t/attempt-001/integrations/01/V01.log", reused_from: null };
    const passed = {
      schema_version: "integration-preview.v1", attempt: "t/attempt-001", run_dir: ".agent/runs/t/attempt-001", contract: "t.v1", target: "refs/heads/master",
      base: sha("a"), head: sha("b"), merge_base: sha("a"), landing: "merge", candidate_tree: sha("c"), merged_tree: sha("d"), conflicts: [], checks_reused: null,
      checks: [check], modified_by_checks: [], unexpected_files_by_checks: [], ok: true, reasons: [], record: ".agent/runs/t/attempt-001/integrations/01/integration.json",
    };
    const conflict = { ...passed, merged_tree: null, conflicts: ["src/a.ts"], checks: [], ok: false, reasons: ["候选与当前末端 bbbbbbbbbbbb 冲突：src/a.ts"] };
    const reused = { ...passed, landing: "ff", checks_reused: { record: "checks/02", ended_at: null }, checks: [{ ...check, seconds: null, log: null, reused_from: "checks/02" }] };
    for (const good of [passed, conflict, reused, { ...passed, landing: "cherry-pick", checks: [{ ...check, status: "skipped", passed: null, seconds: null, log: null }] }]) {
      expect(schemaErrors("integration-preview-v1", good), JSON.stringify(good).slice(0, 200)).toEqual([]);
    }
    for (const bad of [{ ...passed, schema_version: "integration-preview.v2" }, { ...passed, landing: "rebase" }, { ...passed, extra: 1 },
      { ...passed, reasons: ["多余的原因"] }, { ...conflict, reasons: [] }, { ...passed, head: "HEAD" }, { ...passed, merged_tree: "" },
      { ...passed, checks: [{ ...check, log_text: "Tests 1 passed" }] }, { ...passed, checks: [{ ...check, seconds: -1 }] }, { ...passed, checks: [{ ...check, passed: "yes" }] },
      { ...passed, checks_reused: { record: "checks/02" } }, { ...passed, conflicts: "src/a.ts" }, { ...passed, ok: "true" }]) {
      expect(schemaErrors("integration-preview-v1", bad), JSON.stringify(bad).slice(0, 200)).not.toEqual([]);
    }
    for (const key of Object.keys(passed)) {
      const { [key as keyof typeof passed]: _dropped, ...without } = passed;
      expect(schemaErrors("integration-preview-v1", without), `缺 ${key}`).not.toEqual([]);
    }
    for (const key of Object.keys(check)) {
      const { [key as keyof typeof check]: _dropped, ...without } = check;
      expect(schemaErrors("integration-preview-v1", { ...passed, checks: [without] }), `检查缺 ${key}`).not.toEqual([]);
    }
  });

  it("hub-reports-v1（第 240 轮）：阶段、报告、证据与变异的形状；目录不在的阶段 report、state、mutation 是 null；多键少键都不过", () => {
    const report = { text: "# 报告", bytes: 9, truncated: false };
    const file = { name: "report.md", bytes: 9, modified_at: "2026-12-03T06:40:00Z" };
    const mutation = { record: "evidence/mutate-20261203T060102037365Z/mutations.json", caught: 2, missed: 0, skipped: 0, error: null,
      results: [{ id: "M01", name: "去掉检查", status: "caught" }, { id: "M02", name: null, status: null }] };
    const stage = {
      stage: "T072-6-gate-post", worker: "gate-sonnet", exists: true, report, report_history: 1, state: null, files: [file],
      evidence: [{ path: "mutate-20261203T060102037365Z/M01.log", bytes: 0, modified_at: "2026-12-03T06:40:00Z" }], mutation,
    };
    const absent = { ...stage, stage: "T072-6j-jev", worker: "jev-judge", exists: false, report: null, report_history: 0, state: null, files: [], evidence: [], mutation: null };
    const coordinator = { ...absent, stage: "T072", worker: "womovie-c8", exists: true, state: { ...report, truncated: true } };
    const oracle = { ref: "refs/themis/oracle/t072-x/v1", version: 1, commit: "a".repeat(40), committed_at: "2026-12-03T06:00:00Z", gate_file: "tests/test_gate_t072_baseline.py" };
    const doc = { schema_version: "hub-reports.v1", task: "T072", slug: "x", oracles: [oracle], coordinator, stages: [stage, absent] };
    expect(schemaErrors("hub-reports-v1", doc)).toEqual([]);
    expect(schemaErrors("hub-reports-v1", { ...doc, slug: null, oracles: [], coordinator: null, stages: [stage] })).toEqual([]);
    expect(schemaErrors("hub-reports-v1", { ...doc, oracles: [{ ...oracle, committed_at: null }] })).toEqual([]);
    const bad: unknown[] = [
      { ...doc, schema_version: "hub-reports.v2" }, { ...doc, task: "T72" }, { ...doc, slug: 1 }, { ...doc, extra: 1 },
      { ...doc, oracles: [{ ...oracle, version: "1" }] }, { ...doc, oracles: [{ ...oracle, extra: 1 }] },
      { ...doc, stages: [{ ...stage, report: { ...report, truncated: "否" } }] }, { ...doc, stages: [{ ...stage, report: { text: "x", bytes: 1 } }] },
      { ...doc, stages: [{ ...stage, report_history: -1 }] }, { ...doc, stages: [{ ...stage, files: [{ ...file, modified_at: "昨天" }] }] },
      { ...doc, stages: [{ ...stage, evidence: [{ name: "M01.log", bytes: 0, modified_at: "2026-12-03T06:40:00Z" }] }] },
      { ...doc, stages: [{ ...stage, mutation: { ...mutation, caught: "2" } }] }, { ...doc, stages: [{ ...stage, mutation: { ...mutation, results: [{ id: "M01" }] } }] },
      { ...doc, stages: [{ ...stage, worker: 1 }] }, { ...doc, coordinator: "womovie-c8" },
    ];
    for (const value of bad) expect(schemaErrors("hub-reports-v1", value), JSON.stringify(value).slice(0, 200)).not.toEqual([]);
    for (const key of Object.keys(doc)) {
      const { [key as keyof typeof doc]: _dropped, ...without } = doc;
      expect(schemaErrors("hub-reports-v1", without), `缺 ${key}`).not.toEqual([]);
    }
    for (const key of Object.keys(stage)) {
      const { [key as keyof typeof stage]: _dropped, ...without } = stage;
      expect(schemaErrors("hub-reports-v1", { ...doc, stages: [without] }), `阶段缺 ${key}`).not.toEqual([]);
    }
  });
});
