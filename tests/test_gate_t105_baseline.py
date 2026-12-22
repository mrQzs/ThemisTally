"""T105 战前黑盒门禁：规范取证、三选一裁决与同指纹防缠讼。

当前基线尚无 normative/triage 模块与裁决旁路协议；所有新模块都在 Bun 探针内导入，
本文件模块级仅使用标准库。D01–D12 的黑盒行为由真实 Hub/Engine 探针验证。
"""

import json
import re
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
HUB = TS / "packages" / "hub"
SCHEMA_REL = "scripts/hub/schemas/coordinator.json"
DECISIONS = ("REJECT_GATE_CLAIM", "APPROVE_GATE_HOTFIX", "REWIND_CONTRACT")


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def run_bun_probe(tmp_path, source):
    # 从 ts workspace 的 cwd 执行 eval，Bun 才能沿目录解析已安装的 @themis/* 包。
    # bun test --eval 在该版本会等待 stdin；这里只复用 expect，不替换被测实现。
    source = source.replace(
        'import { afterEach, describe, expect, test } from "bun:test";',
        'import { expect } from "bun:test";\n'
        'const cases: Array<[string, () => void | Promise<void>]> = [];\n'
        'const cleanups: Array<() => void> = [];\n'
        'function test(name: string, fn: () => void | Promise<void>) { cases.push([name, fn]); }\n'
        'function describe(_name: string, fn: () => void) { fn(); }\n'
        'function afterEach(fn: () => void) { ((globalThis as any).__t105Cleanups ??= []).push(fn); }',
    ).replace(
        'import { expect, test } from "bun:test";',
        'import { expect } from "bun:test";\n'
        'const cases: Array<[string, () => void | Promise<void>]> = [];\n'
        'function test(name: string, fn: () => void | Promise<void>) { cases.push([name, fn]); }',
    )
    source += '''
let failed = false;
(globalThis as any).__t105Cleanups ??= [];
for (const [name, fn] of cases) {
  try { await fn(); console.log("PASS", name); }
  catch (error) { failed = true; console.error("FAIL", name, error); }
  finally { for (const cleanup of ((globalThis as any).__t105Cleanups ?? []).splice(0)) cleanup(); }
}
if (failed || cases.length === 0) process.exit(1);
'''
    result = subprocess.run(
        ["bun", "--eval", source], cwd=TS, capture_output=True, text=True, encoding="utf-8", timeout=240,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_state_machine_and_static_input_protocol(tmp_path):
    """D05–D12：真实 guard、Engine、Hub、执行终结与协调端输入协议。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Engine } from "@themis/hub/engine";
import { Hub } from "@themis/hub/mailbox";
import { finishExec, REAL_EXEC_DEPS, startRework } from "@themis/hub/runexec";
import { type ExecDeps } from "@themis/hub/runexec";
import { normativeContractSha256 } from "@themis/hub/normative";
import { readDraftDeliverable } from "@themis/hub/turn";
const repos: string[] = [];
afterEach(() => { while (repos.length) rmSync(repos.pop()!, { recursive: true, force: true }); });
function repo() { const dir = mkdtempSync(join(tmpdir(), "t105-engine-")); repos.push(dir); return dir; }
function git(root: string, ...args: string[]) { return Bun.spawnSync(["git", ...args], { cwd: root }).stdout.toString().trim(); }
function fixture() {
  const root = repo();
  const hub = new Hub(root); hub.ensure();
  const contract = "# TASK: t105\n\n## Identity\n- plan_version: 1\n- base_sha: `abc`\n- repository: ThemisTally\n\n## Goal\n执行门禁异议裁决。\n";
  const contractFile = join(root, ".agent", "plans", "t105.md");
  mkdirSync(join(root, ".agent", "plans"), { recursive: true }); writeFileSync(contractFile, contract);
  mkdirSync(join(root, "tests"), { recursive: true }); writeFileSync(join(root, "tests", "test_gate_t105_baseline.py"), "assert fingerprint == expected\n");
  git(root, "init", "-q"); git(root, "add", "tests/test_gate_t105_baseline.py");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "lock");
  const sha = git(root, "rev-parse", "HEAD");
  const mk = (status: string) => new Map<string, PyValue>([["status", status]]);
  const ts = new Map<string, PyValue>([
    ["task", "T105"], ["title", "triage"], ["status", "active"], ["tier", "L2"], ["gate_post_mode", "contract_checks"],
    ["contract_task", "t105"], ["contract", new Map([["key", "t105"], ["version", 1n], ["dispatched", false], ["validated", true]])],
    ["stages", new Map([["1-plan", mk("delivered")], ["2-contract", mk("delivered")], ["3-gate-pre", mk("delivered")], ["4-audit-pre", mk("delivered")], ["5-exec", mk("failed")], ["6-gate-post", mk("idle")], ["7-audit-post", mk("idle")]])],
    ["exec", new Map([["gate_claim", true], ["gate_claims", ["执行端说门禁测试有错"]], ["run_dir", join(root, ".agent", "runs", "t105", "attempt-001")], ["attempts_left", 3n]])],
    ["oracle", new Map([["sha", sha], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])], ["base_head", sha], ["notes", []],
  ]);
  const state = new Map<string, PyValue>([["tasks", new Map([["T105", ts]])]]);
  const verdict = new Map<string, PyValue>([["schema_version", "themis.triage.v1"], ["task_id", "T105"], ["decision", "REJECT_GATE_CLAIM"], ["normative_contract_quote", "执行门禁异议裁决。"], ["gate_test_file", "tests/test_gate_t105_baseline.py"], ["gate_test_quote", "assert fingerprint == expected"], ["adjudication_note", "合同与测试均要求驳回"]]);
  const letter = (suffix: string, to: string) => new Map<string, PyValue>([["to", to], ["type", "返工"], ["task_id", `T105-${suffix}`], ["in_reply_to", "none"], ["摘要", "按裁决返工"], ["提交", "无"], ["验证", "已核对"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"], ["brief", "请按裁决返工。"]]);
  return { root, hub, ts, state, verdict, letter, contractFile };
}
function events(hub: Hub): any[] { return existsSync(hub.ledger()) ? readFileSync(hub.ledger(), "utf8").trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []; }

describe("guard and coordinator static input", () => {
  test("three decisions only open their target", async () => {
    const f = fixture();
    for (const [suffix, to, decision] of [["5-exec", "exec-step", "REJECT_GATE_CLAIM"], ["3-gate-pre", "gate-sonnet", "APPROVE_GATE_HOTFIX"], ["2-contract", "contract-glm", "REWIND_CONTRACT"]]) {
      const f = fixture(); const engine = new Engine(f.hub);
      expect(await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to))).toContain("draft/triage-verdict.json");
      expect((f.ts.get("stages") as Map<string, PyValue>).get(suffix)!.get("status")).not.toBe("assigned");
      const bad = await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to), "womovie-c8", new Map(f.verdict).set("decision", decision === "REJECT_GATE_CLAIM" ? "REWIND_CONTRACT" : "REJECT_GATE_CLAIM"));
      expect(bad).toContain("裁决");
      const ok = await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to), "womovie-c8", new Map(f.verdict).set("decision", decision));
      expect(ok).toBeNull();
      expect((f.ts.get("stages") as Map<string, PyValue>).get(suffix)!.get("status")).toBe("assigned");
      expect(events(f.hub).some(e => e.event === "letter.rejected")).toBe(true);
    }
  });
  test("bad citations leave no side effects", async () => {
    const f = fixture(); const engine = new Engine(f.hub); await f.hub.saveState(f.state);
    const before = JSON.stringify([...f.ts]);
    const reason = await engine.deliverCoordinatorLetter(f.state, f.letter("5-exec", "exec-step"), "womovie-c8", new Map(f.verdict).set("normative_contract_quote", "引用不存在的合同原文内容"));
    expect(reason).toContain("normative_contract_quote");
    expect(JSON.stringify([...f.ts])).toBe(before);
    expect(existsSync(join(f.hub.taskDir("T105"), "evidence"))).toBe(false);
    expect(events(f.hub).some(e => e.event === "letter.rejected")).toBe(true);
  });
  test("rejection archives, deduplicates and never covers same-second evidence", async () => {
    const f = fixture(); const engine = new Engine(f.hub);
    expect(await engine.deliverCoordinatorLetter(f.state, f.letter("5-exec", "exec-step"), "womovie-c8", f.verdict)).toBeNull();
    const pending = f.ts.get("pending_gate_adjudication") as Map<string, PyValue>;
    expect(f.ts.get("rejected_gate_claims")).toEqual([pending.get("fingerprint")]);
    expect((f.ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBe(false);
    expect(readFileSync(join(f.root, pending.get("evidence_path") as string), "utf8")).toContain("REJECT_GATE_CLAIM");
    expect(events(f.hub).some(e => e.event === "gate_claim.rejected")).toBe(true);
    const first = pending.get("evidence_path");
    f.ts.set("pending_gate_adjudication", new Map());
    (f.ts.get("stages") as Map<string, PyValue>).get("5-exec")!.set("status", "failed");
    (f.ts.get("exec") as Map<string, PyValue>).set("gate_claim", true);
    expect(await engine.deliverCoordinatorLetter(f.state, f.letter("5-exec", "exec-step"), "womovie-c8", f.verdict)).toBeNull();
    expect(f.ts.get("rejected_gate_claims")).toEqual([(f.ts.get("pending_gate_adjudication") as Map<string, PyValue>).get("fingerprint")]);
    expect((f.ts.get("pending_gate_adjudication") as Map<string, PyValue>).get("evidence_path")).not.toBe(first);
  });
  test("hotfix approval retains claim; rewind clears without blacklist", async () => {
    const f = fixture(); const engine = new Engine(f.hub);
    expect(await engine.deliverCoordinatorLetter(f.state, f.letter("3-gate-pre", "gate-sonnet"), "womovie-c8", new Map(f.verdict).set("decision", "APPROVE_GATE_HOTFIX"))).toBeNull();
    const hotfix = f.ts.get("hotfix") as Map<string, PyValue>;
    expect((f.ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBe(true);
    expect(hotfix.get("previous_oracle")).toBe(f.ts.get("base_head"));
    expect(hotfix.get("adjudication")).toBeTruthy();
    expect(f.ts.has("rejected_gate_claims")).toBe(false);
    expect(events(f.hub).some(e => e.event === "gate_claim.hotfix_approved")).toBe(true);
    const g = fixture();
    expect(await new Engine(g.hub).deliverCoordinatorLetter(g.state, g.letter("2-contract", "contract-glm"), "womovie-c8", new Map(g.verdict).set("decision", "REWIND_CONTRACT"))).toBeNull();
    expect((g.ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBe(false);
    expect(g.ts.has("rejected_gate_claims")).toBe(false);
    expect(g.ts.has("pending_gate_adjudication")).toBe(false);
    expect(events(g.hub).some(e => e.event === "gate_claim.contract_rewound")).toBe(true);
  });
});

test("finishExec ignores invalid blame and suppresses same fingerprint", async () => {
  const f = fixture(); const run = (f.ts.get("exec") as Map<string, PyValue>).get("run_dir") as string;
  mkdirSync(join(run, "checks", "01"), { recursive: true });
  writeFileSync(join(run, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }));
  writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: [], files: [] }));
  writeFileSync(join(run, "executor-report.json"), JSON.stringify({ executor_status: "completed", dod: [], gate_disputes: [{ test_file: "tests/test_gate_t105_baseline.py", reason: "门禁测试有错" }] }));
  const gate = ["python", "-m", "pytest", "tests/test_gate_t105_baseline.py", "-q"];
  const deps = { ...REAL_EXEC_DEPS, runPd: async (_hub: Hub, args: string[]) => args[0] === "check" ? [1, "FAILED"] : [0, ""] };
  writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "G01", argv: gate, status: "passed", passed: true }, { id: "V01", argv: ["bun", "run", "typecheck"], status: "failed" }] }));
  const fields = await finishExec(f.hub, f.ts, run, 0n, deps);
  expect((f.ts.get("exec") as Map<string, PyValue>).get("gate_claim")).not.toBe(true);
  expect(fields.get("验证")).toContain("门禁基准测试未失败或未进入裁决，忽略门禁异议");
  expect(events(f.hub).some(e => e.event === "exec.gate_claim_ignored")).toBe(true);
  writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "G01", argv: gate, status: "failed" }] }));
  f.ts.set("rejected_gate_claims", [`${normativeContractSha256(readFileSync(f.contractFile, "utf8"))}:${(f.ts.get("oracle") as Map<string, PyValue>).get("sha")}`]);
  const suppressed = await finishExec(f.hub, f.ts, run, 0n, deps);
  expect((f.ts.get("exec") as Map<string, PyValue>).get("gate_claim")).not.toBe(true);
  expect(suppressed.get("验证")).toContain("同一合同与基准测试版本下的门禁异议已被裁决驳回，不再锁定执行端返工");
  expect(events(f.hub).some(e => e.event === "exec.gate_claim_suppressed")).toBe(true);
});

test("pending banner stays in dynamic section and is consumed once", async () => {
  const f = fixture(); const failed = (f.ts.get("exec") as Map<string, PyValue>).get("run_dir") as string;
  mkdirSync(failed, { recursive: true });
  const before = normativeContractSha256(readFileSync(f.contractFile, "utf8"));
  f.ts.set("pending_gate_adjudication", new Map([["contract_lines", [5, 5]], ["gate_test_file", "tests/test_gate_t105_baseline.py"], ["gate_test_lines", [1, 1]], ["adjudication_note", "合同与测试均要求驳回"], ["evidence_path", ".agent/mailbox/tasks/T105/evidence/triage-example.json"]]));
  writeFileSync(join(failed, "state.json"), JSON.stringify({ state: "REVISE" }));
  writeFileSync(join(failed, "meta.json"), JSON.stringify({ base_sha: f.ts.get("base_head") }));
  const deps: ExecDeps = { ...REAL_EXEC_DEPS,
    runPd: async (_hub: Hub, args: string[]) => args[0] === "branch" ? [0, `commit=${f.ts.get("base_head")}`] : [0, ""],
    revalidateContract: async () => [] };
  expect(await startRework(f.hub, f.ts, failed, "audit", deps)).toBeNull();
  const key = (f.ts.get("contract") as Map<string, PyValue>).get("key") as string;
  const injected = readFileSync(join(f.root, ".agent", "plans", `${key}.md`), "utf8");
  expect(injected).toContain("### 战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）");
  expect(injected).toContain("tests/test_gate_t105_baseline.py:L1-L1");
  expect(normativeContractSha256(injected)).toBe(before);
  expect(f.ts.has("pending_gate_adjudication")).toBe(false);
});
''')


def test_schema_triage_verdict_closed_shape():
    """D04：可选裁决对象、7 字段、三枚举、长度和 11 关键字子集。"""
    schema = json.loads(read_rel(SCHEMA_REL))
    assert schema["required"] == ["letters", "state"]
    assert schema["additionalProperties"] is False
    assert "triage_verdict" in schema["properties"]
    verdict = schema["properties"]["triage_verdict"]
    assert verdict["type"] == "object"
    assert verdict["additionalProperties"] is False
    fields = verdict["properties"]
    assert set(verdict["required"]) == {
        "schema_version", "task_id", "decision", "normative_contract_quote",
        "gate_test_file", "gate_test_quote", "adjudication_note",
    }
    assert set(fields) == set(verdict["required"])
    assert fields["schema_version"]["const"] == "themis.triage.v1"
    assert fields["decision"]["enum"] == list(DECISIONS)
    limits = {"task_id": 128, "normative_contract_quote": 2000, "gate_test_file": 260,
              "gate_test_quote": 2000, "adjudication_note": 600}
    for key, limit in limits.items():
        assert fields[key]["type"] == "string"
        assert fields[key]["minLength"] == 1
        assert fields[key]["maxLength"] == limit
    allowed = {"type", "properties", "required", "additionalProperties", "enum", "const", "items",
               "minLength", "maxLength", "pattern", "description"}

    def check_keywords(node):
        if isinstance(node, dict):
            assert set(node) <= allowed
            for value in node.get("properties", {}).values():
                check_keywords(value)
            if "items" in node:
                check_keywords(node["items"])

    check_keywords(verdict)
    package = json.loads(read_rel("ts/packages/hub/package.json"))
    assert package["exports"].get("./normative") == "./src/normative.ts"
    assert package["exports"].get("./triage") == "./src/triage.ts"


def test_normative_and_triage_behavior(tmp_path):
    """D01–D03：真实纯函数，覆盖规范哈希、原文行号、防泄漏与指纹。"""
    run_bun_probe(tmp_path, r'''
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractNormativeContract, normativeContractSha256, locateNormalizedSubstring, assertNoCodeLeak, readGitBlobText } from "@themis/hub/normative";
import { gateClaimFingerprint, validateTriageVerdict } from "@themis/hub/triage";

test("normative extraction and original line mapping", () => {
  const base = "# TASK: t105\n\n## Identity\n- plan_version: 1\n* base_sha: `abc`\n- executor: role:execution\n- repository: ThemisTally\n\n## Goal\n执行门禁异议裁决。\n";
  const altered = base.replace("plan_version: 1", "plan_version: 2").replace("base_sha: `abc`", "base_sha: `def`")
    + "## Rework（返工第 1 轮，内核追加）\n动态日志\n## Gate Compat\n兼容\n## 站主决定（内核附原文）\n站主\n## Tombstone\n旧版\n";
  expect(extractNormativeContract(base)).toBe("# TASK: t105\n\n## Identity\n- repository: ThemisTally\n\n## Goal\n执行门禁异议裁决。");
  expect(normativeContractSha256(base)).toBe(normativeContractSha256(altered));
  expect(normativeContractSha256(base)).toMatch(/^[0-9a-f]{64}$/);
  expect(normativeContractSha256(base)).toBe(createHash("sha256").update(extractNormativeContract(base)).digest("hex"));
  expect(normativeContractSha256(base)).not.toBe(normativeContractSha256(altered.replace("执行门禁异议裁决", "执行门禁异议驳回")));
  expect(extractNormativeContract(altered.replace(/\n/g, "\r\n"))).toBe(extractNormativeContract(base));
  const text = "## Goal\r\n第一行\r\n    执行   门禁\r\n异议裁决。\r\n";
  expect(locateNormalizedSubstring(text, "执行 门禁\n异议裁决。")).toEqual({ matched: true, startLine: 3, endLine: 4 });
  expect(locateNormalizedSubstring(text, "短句")).toEqual({ matched: false, startLine: null, endLine: null });
  expect(locateNormalizedSubstring(text, "门禁异议裁决不存在").matched).toBe(false);
  expect(locateNormalizedSubstring(text, "😀😀😀😀😀😀😀😀").matched).toBe(false);
});

test("code leak boundaries", () => {
  expect(assertNoCodeLeak("adjudication_note", "与 `class Engine` 职责冲突")).toBeNull();
  for (const bad of ["```ts\nconst x = 1\n```", "~~~diff\n-x\n~~~", "+ 补一行", "- 删一行", "@@ -1 +1 @@", "😀".repeat(241)]) {
    expect(assertNoCodeLeak("adjudication_note", bad)).toContain("adjudication_note");
  }
  expect(assertNoCodeLeak("adjudication_note", "一\n二\n三\n四")).toContain("adjudication_note");
});

test("fingerprint and verdict use real contract and locked test text", () => {
  const repo = mkdtempSync(join(tmpdir(), "t105-triage-"));
  mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
  const contract = "# TASK: t105\n\n## Identity\n- repository: ThemisTally\n\n## Goal\n执行门禁异议裁决。\n";
  writeFileSync(join(repo, ".agent", "plans", "t105.md"), contract);
  const quote = "执行门禁异议裁决。";
  const testQuote = "assert fingerprint == expected";
  writeFileSync(join(repo, "locked.py"), "# test\nassert fingerprint == expected\n");
  const sha = Bun.spawnSync(["git", "init", "-q"], { cwd: repo }).exitCode;
  expect(sha).toBe(0);
  Bun.spawnSync(["git", "add", "locked.py"], { cwd: repo });
  Bun.spawnSync(["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "lock"], { cwd: repo });
  const oracle = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: repo }).stdout.toString().trim();
  const ts = new Map([
    ["task", "T105"], ["contract", new Map([["key", "t105"]])],
    ["oracle", new Map([["sha", oracle], ["files", ["locked.py"]], ["locked", true]])],
    ["base_head", "fallback"],
  ]);
  const contractPaths = () => [join(repo, ".agent", "plans", "t105.md")];
  const hub = { repo, contractPaths };
  expect(gateClaimFingerprint(hub, ts)).toEqual({ fingerprint: `${normativeContractSha256(contract)}:${oracle}`, normativeSha: normativeContractSha256(contract), oracleSha: oracle });
  const verdict = new Map<string, PyValue>([["schema_version", "themis.triage.v1"], ["task_id", "T105"], ["decision", "REJECT_GATE_CLAIM"], ["normative_contract_quote", quote], ["gate_test_file", "locked.py"], ["gate_test_quote", testQuote], ["adjudication_note", "规范合同与测试均要求驳回"]]);
  const [record, reason] = validateTriageVerdict(hub, ts, verdict, "REJECT_GATE_CLAIM");
  expect(reason).toBeNull();
  expect(record!.get("contract_lines")).toEqual([7, 7]);
  expect(record!.get("gate_test_lines")).toEqual([2, 2]);
  expect(record!.get("fingerprint")).toBe(`${normativeContractSha256(contract)}:${oracle}`);
  expect(typeof record!.get("adjudicated_at")).toBe("string");
  for (const changed of [{ decision: "APPROVE_GATE_HOTFIX" }, { schema_version: "v2" }, { normative_contract_quote: "Rework 动态日志" }, { gate_test_quote: "assert fingerprint == changed" }, { gate_test_file: "other.py" }, { adjudication_note: "```\nbad\n```" }]) {
    const [bad, why] = validateTriageVerdict(hub, ts, new Map([...verdict, ...Object.entries(changed)]) as Map<string, PyValue>, "REJECT_GATE_CLAIM");
    expect(bad).toBeNull();
    expect(typeof why).toBe("string");
  }
  const [missing, why] = validateTriageVerdict(hub, ts, null, "REJECT_GATE_CLAIM");
  expect(missing).toBeNull();
  expect(why).toContain("裁决");
});

test("git blob safety", () => {
  const repo = mkdtempSync(join(tmpdir(), "t105-blob-"));
  writeFileSync(join(repo, "ok.txt"), "hello\n");
  Bun.spawnSync(["git", "init", "-q"], { cwd: repo });
  Bun.spawnSync(["git", "add", "ok.txt"], { cwd: repo });
  Bun.spawnSync(["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "lock"], { cwd: repo });
  const sha = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: repo }).stdout.toString().trim();
  expect(readGitBlobText(repo, sha, "ok.txt")).toBe("hello\n");
  for (const bad of ["", "/ok.txt", "C:/ok.txt", "C:\\ok.txt", "a\\b", "../ok.txt", "a/../ok.txt", "a\u0000b"]) expect(readGitBlobText(repo, sha, bad)).toBeNull();
  expect(readGitBlobText(repo, "0".repeat(40), "ok.txt")).toBeNull();
  expect(readGitBlobText(repo, sha, "missing.txt")).toBeNull();
});
''')
