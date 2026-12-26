// C3: check-guards 单调性核验与静态防呆预检测试（单元 + 真实 Hub 集成接线）
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import {
  staticCheckCommandProblems,
  parseTestRunnerCounts,
  collectBaselinePassCounts,
  verifyFreshCheckTestCounts,
} from "../src/check-guards.ts";
import { Hub } from "../src/mailbox.ts";
import { contractRequirements } from "../src/contract.ts";
import { acceptGatePre, REAL_DEPS } from "../src/accept.ts";
import { finishExec, startRework, startRetry, REAL_EXEC_DEPS } from "../src/runexec.ts";

function gitRun(args: string[], cwd: string): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function cleanupDir(dir: string): void {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

function putFile(root: string, rel: string, text: string): void {
  const p = join(root, ...rel.split("/"));
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text, "utf8");
}

function mkCheck(entries: [string, PyValue][]): PyDict {
  return new Map<string, PyValue>(entries);
}

function mkContract(entries: [string, PyValue][]): PyDict {
  return new Map<string, PyValue>(entries);
}

describe("C3 staticCheckCommandProblems", () => {
  test("B2.2 Windows reserved device names blocked including shell redirection", () => {
    for (const token of ["nul", "aux", "com1", "lpt9", "nul.txt", "data/nul", "C:\\tmp\\con", "echo hi > nul"]) {
      const c: PyDict = mkContract([["checks", [mkCheck([["id", "G01"], ["argv", ["python", "-m", "pytest", token]]])]]]);
      const p = staticCheckCommandProblems(c);
      expect(p.length).toBeGreaterThan(0);
      expect(p[0]).toContain("Windows 保留设备名");
    }
  });

  test("B2.2 allowed identifiers pass", () => {
    for (const token of ["/dev/null", "console.test.ts", "null", "config", "tsconfig.json", "com10", "lpt10"]) {
      const c: PyDict = mkContract([["checks", [mkCheck([["id", "G01"], ["argv", ["python", "-m", "pytest", token]]])]]]);
      expect(staticCheckCommandProblems(c).length).toBe(0);
    }
  });

  test("B2.1 host paths and env vars blocked and fallback section[i] id works", () => {
    for (const token of ["C:\\Users\\alice", "C:/Users/alice", "/home/bob", "/Users/alice/repo", "$HOME", "%USERPROFILE%", "%APPDATA%"]) {
      const c: PyDict = mkContract([["setup", [mkCheck([["argv", ["python", "-m", "pytest", token]]])]]]);
      const p = staticCheckCommandProblems(c);
      expect(p.length).toBeGreaterThan(0);
      expect(p[0]).toContain("setup[0]");
      expect(p[0]).toContain("硬编码宿主机路径或环境变量展开");
    }
  });

  test("B2.4 overly broad output_must_match blocked", () => {
    for (const pattern of ["0 fail", "\\d+ pass", "(?s).*"]) {
      const c: PyDict = mkContract([["checks", [mkCheck([["id", "G01"], ["argv", ["python", "-m", "pytest"]], ["output_must_match", [pattern]]])]]]);
      const p = staticCheckCommandProblems(c);
      expect(p.length).toBeGreaterThan(0);
      expect(p[0]).toContain("过于宽泛");
    }
  });

  test("B2.4 strict patterns allowed", () => {
    for (const pattern of ["[1-9]\\d* pass", "[1-9]\\d* passed", "(?s)(?=.*[1-9]\\d* pass)(?=.*\\b0 fail\\b)"]) {
      const c: PyDict = mkContract([["checks", [mkCheck([["id", "G01"], ["argv", ["python", "-m", "pytest"]], ["output_must_match", [pattern]]])]]]);
      expect(staticCheckCommandProblems(c).length).toBe(0);
    }
  });

  test("B2.4 invalid regex returns static problem", () => {
    for (const pattern of ["(", "["]) {
      const c: PyDict = mkContract([["checks", [mkCheck([["id", "G01"], ["argv", ["python", "-m", "pytest"]], ["output_must_match", [pattern]]])]]]);
      const p = staticCheckCommandProblems(c);
      expect(p.length).toBeGreaterThan(0);
      expect(p[0]).toContain("G01");
      expect(p[0]).toContain("无法编译");
    }
  });

  test("B2.5 orphan test file blocked when not covered", () => {
    const c: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["ts/packages/hub/test/orphan.test.ts"]]])],
      ["checks", [mkCheck([["id", "G01"], ["argv", ["python", "-m", "pytest", "tests/test_other.py"]]])]],
    ]);
    const p = staticCheckCommandProblems(c);
    expect(p.length).toBeGreaterThan(0);
    expect(p[0]).toContain("没有被任何必要");
  });

  test("B2.5 orphan covered by cwd + bun test with path or npx vitest run", () => {
    const c1: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["ts/packages/hub/test/orphan.test.ts"]]])],
      ["checks", [mkCheck([["id", "G01"], ["argv", ["bun", "test", "--max-concurrency", "4", "--timeout", "30000", "packages/hub/test"]], ["cwd", "ts"]])]],
    ]);
    expect(staticCheckCommandProblems(c1).length).toBe(0);
    const c2: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["ts/packages/hub/test/orphan.test.ts"]]])],
      ["checks", [mkCheck([["id", "G02"], ["argv", ["npx", "vitest", "run"]], ["cwd", "ts"]])]],
    ]);
    expect(staticCheckCommandProblems(c2).length).toBe(0);
  });

  test("B2.5 value options not treated as paths", () => {
    const c: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["ts/packages/hub/test/orphan.test.ts"]]])],
      ["checks", [mkCheck([["id", "G01"], ["argv", ["bun", "test", "--max-concurrency", "4", "--timeout", "30000"]], ["cwd", "ts"]])]],
    ]);
    expect(staticCheckCommandProblems(c).length).toBe(0);
  });

  test("B2.5 pytest nodeid :: stripped", () => {
    const c: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["tests/test_guard_x.py"]]])],
      ["checks", [mkCheck([["id", "G01"], ["argv", ["python", "-m", "pytest", "tests/test_guard_x.py::test_a"]]])]],
    ]);
    expect(staticCheckCommandProblems(c).length).toBe(0);
  });

  test("B2.5 required: false does not cover", () => {
    const c: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["ts/packages/hub/test/orphan.test.ts"]]])],
      ["checks", [mkCheck([["id", "G01"], ["argv", ["bun", "test"]], ["cwd", "ts"], ["required", false]])]],
    ]);
    expect(staticCheckCommandProblems(c).length).toBeGreaterThan(0);
  });

  test("B2.5 bare runner covers cwd tree while -k / -t narrowing filter without path does not", () => {
    const c1: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["ts/packages/hub/test/orphan.test.ts"]]])],
      ["checks", [mkCheck([["id", "G01"], ["argv", ["bun", "test", "--max-concurrency", "4"]], ["cwd", "ts"]])]],
    ]);
    expect(staticCheckCommandProblems(c1).length).toBe(0);
    const c2: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["ts/packages/hub/test/orphan.test.ts"]]])],
      ["checks", [mkCheck([["id", "G01"], ["argv", ["bun", "run", "test"]], ["cwd", "ts"]])]],
    ]);
    expect(staticCheckCommandProblems(c2).length).toBe(0);
    const c3: PyDict = mkContract([
      ["scope", new Map<string, PyValue>([["allowed_new_files", ["tests/test_guard_x.py"]]])],
      ["checks", [mkCheck([["id", "G01"], ["argv", ["python", "-m", "pytest", "-k", "tests/test_guard_x.py", "-q"]]])]],
    ]);
    expect(staticCheckCommandProblems(c3).some((x) => x.includes("tests/test_guard_x.py"))).toBe(true);
  });

  test("non-Map returns []", () => {
    expect(staticCheckCommandProblems(null).length).toBe(0);
    expect(staticCheckCommandProblems("str").length).toBe(0);
  });
});

describe("C3 parseTestRunnerCounts", () => {
  test("pytest default, -q, and >=60s duration format", () => {
    const c1 = parseTestRunnerCounts(["python", "-m", "pytest"], "=== 7 passed, 1 skipped in 0.12s ===");
    expect(c1).not.toBeNull();
    expect(c1!.passed).toBe(7);
    expect(c1!.skipped).toBe(1);
    const c2 = parseTestRunnerCounts(["python", "-m", "pytest", "-q"], "3 failed, 5 passed, 1 skipped in 5.41s");
    expect(c2!.passed).toBe(5);
    expect(c2!.failed).toBe(3);
    const c3 = parseTestRunnerCounts(["python", "-m", "pytest", "-q"], "=== 68 passed in 64.12s (0:01:04) ===");
    expect(c3!.passed).toBe(68);
  });

  test("pytest empty", () => {
    expect(parseTestRunnerCounts(["python", "-m", "pytest"], "collected 0 items")!.zeroCollected).toBe(true);
    expect(parseTestRunnerCounts(["python", "-m", "pytest"], "no tests ran")!.zeroCollected).toBe(true);
  });

  test("bun pass/fail/skip/todo", () => {
    const c = parseTestRunnerCounts(["bun", "test"], "  5 pass\n  2 fail\n  1 skip\n  1 todo\n");
    expect(c!.passed).toBe(5);
    expect(c!.failed).toBe(2);
    expect(c!.skipped).toBe(2);
  });

  test("bun empty", () => {
    expect(parseTestRunnerCounts(["bun", "test"], "0 test files")!.zeroCollected).toBe(true);
    expect(parseTestRunnerCounts(["bun", "test"], "Ran 0 tests")!.zeroCollected).toBe(true);
    expect(parseTestRunnerCounts(["bun", "test"], "matched 0 tests")!.zeroCollected).toBe(true);
  });

  test("vitest summaries", () => {
    expect(parseTestRunnerCounts(["vitest"], "Tests  7 passed (7)")!.passed).toBe(7);
    expect(parseTestRunnerCounts(["vitest"], "Tests  1 failed | 6 passed (7)")!.failed).toBe(1);
    expect(parseTestRunnerCounts(["vitest"], "Tests  1 failed | 5 passed | 1 skipped (7)")!.skipped).toBe(1);
  });

  test("vitest empty", () => {
    expect(parseTestRunnerCounts(["vitest"], "No test files found")!.zeroCollected).toBe(true);
  });

  test("node spec and TAP", () => {
    const c1 = parseTestRunnerCounts(["node", "--test"], "ℹ pass 5\nℹ fail 1\nℹ skipped 2");
    expect(c1!.passed).toBe(5);
    expect(c1!.failed).toBe(1);
    expect(c1!.skipped).toBe(2);
    const c2 = parseTestRunnerCounts(["node", "--test"], "# pass 3\n# fail 0\n# skipped 1");
    expect(c2!.passed).toBe(3);
    expect(c2!.skipped).toBe(1);
  });

  test("node empty", () => {
    expect(parseTestRunnerCounts(["node", "--test"], "# tests 0")!.zeroCollected).toBe(true);
    expect(parseTestRunnerCounts(["node", "--test"], "ℹ tests 0")!.zeroCollected).toBe(true);
  });

  test("ANSI stripped", () => {
    const esc = String.fromCharCode(27);
    const c = parseTestRunnerCounts(["python", "-m", "pytest"], `${esc}[32m7 passed${esc}[0m, 1 skipped in 0.12s`);
    expect(c!.passed).toBe(7);
  });

  test("non-test runners null", () => {
    expect(parseTestRunnerCounts(["bun", "run", "typecheck"], "7 passed")).toBeNull();
    expect(parseTestRunnerCounts(["tsc", "--noEmit"], "7 passed")).toBeNull();
  });

  test("unrecognized null", () => {
    expect(parseTestRunnerCounts(["python", "-m", "pytest"], "random")).toBeNull();
    expect(parseTestRunnerCounts(["python", "-m", "pytest"], "")).toBeNull();
    expect(parseTestRunnerCounts(["python", "-m", "pytest"], "   ")).toBeNull();
  });
});

describe("C3 collectBaselinePassCounts", () => {
  test("missing checks.json returns empty", () => {
    const c: PyDict = mkContract([["checks", [mkCheck([["id", "G01"], ["expect_on_base", "pass"]])]]]);
    expect(collectBaselinePassCounts(c, "/nonexistent/checks.json").size).toBe(0);
  });

  test("dual log path: grandparent and sibling", () => {
    const tmpDir = makeTempDir("c3-bl-");
    try {
      const blDir = join(tmpDir, "baseline", "01");
      mkdirSync(blDir, { recursive: true });
      writeFileSync(join(blDir, "R01.log"), "7 passed, 1 skipped in 0.12s");
      writeFileSync(join(blDir, "R02.log"), "9 passed in 0.12s");
      const checksPath = join(blDir, "checks.json");
      writeFileSync(checksPath, JSON.stringify({
        results: [
          { id: "R01", argv: ["python", "-m", "pytest"], status: "passed", log: "01/R01.log" },
          { id: "R02", argv: ["python", "-m", "pytest"], status: "passed", log: "R02.log" },
        ],
      }));
      const contract: PyDict = mkContract([["checks", [
        mkCheck([["id", "R01"], ["expect_on_base", "pass"], ["argv", ["python", "-m", "pytest"]]]),
        mkCheck([["id", "R02"], ["expect_on_base", "pass"], ["argv", ["python", "-m", "pytest"]]]),
      ]]]);
      const counts = collectBaselinePassCounts(contract, checksPath);
      expect(counts.size).toBe(2);
      const r1 = counts.get("R01") as PyDict;
      expect(r1.get("passed")).toBe(7n);
      expect(r1.get("skipped")).toBe(1n);
      expect(typeof r1.get("passed")).toBe("bigint");
      const r2 = counts.get("R02") as PyDict;
      expect(r2.get("passed")).toBe(9n);
    } finally { cleanupDir(tmpDir); }
  });

  test("log missing or failed status or expect_on_base != pass skips", () => {
    const tmpDir = makeTempDir("c3-bl-");
    try {
      const blDir = join(tmpDir, "baseline", "01");
      mkdirSync(blDir, { recursive: true });
      writeFileSync(join(blDir, "R01.log"), "7 passed in 0.12s");
      writeFileSync(join(blDir, "R02.log"), "5 passed in 0.10s");
      const checksPath = join(blDir, "checks.json");
      writeFileSync(checksPath, JSON.stringify({
        results: [
          { id: "R01", argv: ["python", "-m", "pytest"], status: "failed", log: "01/R01.log" },
          { id: "R02", argv: ["python", "-m", "pytest"], status: "passed", log: "01/R02.log" },
          { id: "R03", argv: ["python", "-m", "pytest"], status: "passed", log: "01/R03.log" },
        ],
      }));
      const contract: PyDict = mkContract([["checks", [
        mkCheck([["id", "R01"], ["expect_on_base", "pass"], ["argv", ["python", "-m", "pytest"]]]),
        mkCheck([["id", "R02"], ["expect_on_base", "fail"], ["argv", ["python", "-m", "pytest"]]]),
        mkCheck([["id", "R03"], ["expect_on_base", "pass"], ["argv", ["python", "-m", "pytest"]]]),
      ]]]);
      expect(collectBaselinePassCounts(contract, checksPath).size).toBe(0);
    } finally { cleanupDir(tmpDir); }
  });
});

describe("C3 verifyFreshCheckTestCounts", () => {
  test("missing checks dir or missing log (mock safe) returns []", () => {
    expect(verifyFreshCheckTestCounts("/nonexistent", mkContract([["checks", []]]), new Map()).length).toBe(0);
    const tmpDir = makeTempDir("c3-fr-");
    try {
      const d = join(tmpDir, "checks", "01");
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "checks.json"), JSON.stringify({ results: [{ id: "G01", argv: ["python", "-m", "pytest"] }] }));
      const c: PyDict = mkContract([["checks", [mkCheck([["id", "G01"], ["required", true], ["argv", ["python", "-m", "pytest"]]])]]]);
      expect(verifyFreshCheckTestCounts(tmpDir, c, new Map()).length).toBe(0);
    } finally { cleanupDir(tmpDir); }
  });

  test("L1: 0 pass / collected 0 items / No test files found triggers rule A", () => {
    for (const [argv, log] of [
      [["bun", "test"], "0 pass\n0 fail"],
      [["python", "-m", "pytest"], "collected 0 items"],
      [["vitest", "run"], "No test files found"],
    ] as const) {
      const tmpDir = makeTempDir("c3-fr-");
      try {
        const d = join(tmpDir, "checks", "01");
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, "checks.json"), JSON.stringify({ results: [{ id: "G01", argv, log: "01/G01.log" }] }));
        writeFileSync(join(d, "G01.log"), log);
        const c: PyDict = mkContract([["checks", [mkCheck([["id", "G01"], ["required", true], ["argv", [...argv]]])]]]);
        const p = verifyFreshCheckTestCounts(tmpDir, c, new Map());
        expect(p.length).toBe(1);
        expect(p[0]).toContain("G01");
        expect(p[0]).toContain("空跑假绿");
      } finally { cleanupDir(tmpDir); }
    }
  });

  test("L2: baseline 42/0 vs 41/0, 42/1, and 45/0 + numeric round 10 > 09", () => {
    const tmpDir = makeTempDir("c3-fr-");
    try {
      const baseline: PyDict = new Map<string, PyValue>([["R01", new Map<string, PyValue>([["passed", 42n], ["skipped", 0n]])]]);
      const c: PyDict = mkContract([["checks", [mkCheck([["id", "R01"], ["required", true], ["expect_on_base", "pass"], ["argv", ["python", "-m", "pytest"]]])]]]);
      mkdirSync(join(tmpDir, "checks", "01"), { recursive: true });
      writeFileSync(join(tmpDir, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "R01", argv: ["python", "-m", "pytest"], log: "01/R01.log" }] }));
      writeFileSync(join(tmpDir, "checks", "01", "R01.log"), "41 passed in 0.12s");
      expect(verifyFreshCheckTestCounts(tmpDir, c, baseline)[0]).toContain("基线 passed=42, skipped=0，当前候选 passed=41, skipped=0");

      writeFileSync(join(tmpDir, "checks", "01", "R01.log"), "42 passed, 1 skipped in 0.12s");
      expect(verifyFreshCheckTestCounts(tmpDir, c, baseline)[0]).toContain("基线 passed=42, skipped=0，当前候选 passed=42, skipped=1");

      mkdirSync(join(tmpDir, "checks", "09"), { recursive: true });
      writeFileSync(join(tmpDir, "checks", "09", "checks.json"), JSON.stringify({ results: [{ id: "R01", argv: ["python", "-m", "pytest"], log: "09/R01.log" }] }));
      writeFileSync(join(tmpDir, "checks", "09", "R01.log"), "41 passed in 0.12s");
      mkdirSync(join(tmpDir, "checks", "10"), { recursive: true });
      writeFileSync(join(tmpDir, "checks", "10", "checks.json"), JSON.stringify({ results: [{ id: "R01", argv: ["python", "-m", "pytest"], log: "10/R01.log" }] }));
      writeFileSync(join(tmpDir, "checks", "10", "R01.log"), "45 passed in 0.12s");
      expect(verifyFreshCheckTestCounts(tmpDir, c, baseline)).toEqual([]);
    } finally { cleanupDir(tmpDir); }
  });
});

describe("C3 Hub kernel integration (contractRequirements, acceptGatePre, finishExec, startRetry, startRework)", () => {
  function createHubRepoFixture(): { root: string; hub: Hub; gate: string; ts: PyDict; base: string } {
    const root = makeTempDir("c3-hub-int-");
    gitRun(["init", "-q"], root);
    gitRun(["config", "user.email", "c3@example.invalid"], root);
    gitRun(["config", "user.name", "c3"], root);
    putFile(root, "pkg/existing.py", "MARKER = 1\n");
    putFile(root, "tests/conftest.py", `import sys\nsys.path.insert(0, ${JSON.stringify(join(root, "scripts/hub"))})\n`);
    gitRun(["add", "pkg/existing.py", "tests/conftest.py"], root);
    gitRun(["commit", "-q", "-m", "base"], root);
    const base = gitRun(["rev-parse", "HEAD"], root);
    const hub = new Hub(root);
    hub.ensure();
    const gate = join(root, "gate-ws");
    gitRun(["worktree", "add", "-q", "--detach", gate, base], root);
    const contract: PyDict = new Map<string, PyValue>([
      ["version", 1n],
      ["key", "t114.v1"],
      ["dispatched", false],
    ]);
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T114"],
      ["contract_task", "t114"],
      ["base_head", base],
      ["contract", contract],
      ["workspaces", new Map<string, PyValue>([["gate", new Map<string, PyValue>([["path", gate]])]])],
    ]);
    putFile(root, ".agent/plans/t114.v1.md", `# TASK: t114\n\n## Identity\n- plan_version: 1\n- base_sha: ${base}\n`);
    putFile(root, "scripts/hub/gate_probe.py", readFileSync(join(process.cwd(), "..", "scripts", "hub", "gate_probe.py"), "utf8"));
    return { root, hub, gate, ts, base };
  }

  test("contractRequirements surfaces staticCheckCommandProblems and passes clean contract", () => {
    const f = createHubRepoFixture();
    try {
      putFile(f.root, ".agent/plans/t114.v1.json", JSON.stringify({
        task_id: "t114",
        plan_version: 1,
        base_sha: f.base,
        executor: { role: "execution" },
        authorization: { integration: ["local_branch", "merge"] },
        scope: { allowed_new_files: [], forbidden_paths: ["tests/test_gate_t114_*.py"] },
        checks: [
          { id: "G01", argv: ["python", "-m", "pytest", "tests/test_gate_t114_baseline.py", "-q"], required: true, expect_on_base: "fail" },
          { id: "BAD", argv: ["python", "-m", "pytest", "data/nul"], required: true },
        ],
      }));
      const badProblems = contractRequirements(f.hub, f.ts);
      expect(badProblems.some((x) => x.includes("BAD") && x.includes("Windows 保留设备名"))).toBe(true);

      putFile(f.root, ".agent/plans/t114.v1.json", JSON.stringify({
        task_id: "t114",
        plan_version: 1,
        base_sha: f.base,
        executor: { role: "execution" },
        authorization: { integration: ["local_branch", "merge"] },
        scope: { allowed_new_files: [], forbidden_paths: ["tests/test_gate_t114_*.py"] },
        checks: [
          { id: "G01", argv: ["python", "-m", "pytest", "tests/test_gate_t114_baseline.py", "-q"], required: true, expect_on_base: "fail" },
        ],
      }));
      expect(contractRequirements(f.hub, f.ts)).toEqual([]);
    } finally {
      cleanupDir(f.root);
    }
  });

  test("acceptGatePre records oracle.baseline_test_counts with bigint entries and omits when empty", async () => {
    const f = createHubRepoFixture();
    try {
      putFile(f.gate, "tests/test_gate_t114_baseline.py", "def test_dynamic_x():\n    assert False\n");
      putFile(f.root, ".agent/plans/t114.v1.json", JSON.stringify({
        task_id: "t114",
        plan_version: 1,
        base_sha: f.base,
        scope: { allowed_new_files: [], forbidden_paths: ["tests/test_gate_t114_baseline.py"] },
        checks: [
          { id: "G01", argv: ["python", "-m", "pytest", "tests/test_gate_t114_baseline.py", "-q"], required: true, expect_on_base: "fail" },
          { id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], expect_on_base: "pass" },
        ],
      }));
      const baseDir = join(f.root, ".agent/runs/t114/baseline/01");
      mkdirSync(baseDir, { recursive: true });
      writeFileSync(join(baseDir, "G01.log"), "FAILED tests/test_gate_t114_baseline.py::test_dynamic_x - AssertionError: x\n1 failed in 0.01s\n");
      writeFileSync(join(baseDir, "R01.log"), "42 passed, 2 skipped in 0.10s\n");
      writeFileSync(join(baseDir, "checks.json"), JSON.stringify({
        results: [
          { id: "G01", argv: ["python", "-m", "pytest", "tests/test_gate_t114_baseline.py", "-q"], status: "failed", exit_code: 1, log: "01/G01.log" },
          { id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], status: "passed", log: "01/R01.log" },
        ],
      }));
      const deps = {
        ...REAL_DEPS,
        revalidateContract: async () => [],
        runPd: async (_hub: Hub, args: readonly string[]): Promise<[number, string]> =>
          args[0] === "baseline" ? [0, `基线检查记录：${join(baseDir, "checks.json")}\n`] : [0, ""],
      };
      const problems = await acceptGatePre(f.hub, f.ts, f.gate, deps, null);
      expect(problems).toEqual([]);
      const oracle = f.ts.get("oracle") as PyDict;
      expect(oracle.get("locked")).toBe(true);
      const counts = oracle.get("baseline_test_counts") as PyDict;
      expect(counts instanceof Map).toBe(true);
      const r01 = counts.get("R01") as PyDict;
      expect(r01.get("passed")).toBe(42n);
      expect(r01.get("skipped")).toBe(2n);
    } finally {
      cleanupDir(f.root);
    }
  });

  test("finishExec blocks empty/regressed counts and propagates to startRetry & startRework", async () => {
    const f = createHubRepoFixture();
    try {
      const checkItem = { id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], expect_on_base: "pass" };
      const cJson = {
        task_id: "t114",
        plan_version: 1,
        base_sha: f.base,
        scope: { allowed_new_files: [], forbidden_paths: ["tests/test_gate_t114_baseline.py"] },
        checks: [checkItem],
      };
      putFile(f.root, ".agent/plans/t114.v1.json", JSON.stringify(cJson));
      const runDir = join(f.root, ".agent/runs/t114/attempt-001");
      mkdirSync(join(runDir, "checks/01"), { recursive: true });
      writeFileSync(join(runDir, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }));
      writeFileSync(join(runDir, "scope.json"), JSON.stringify({ violations: [], files: [] }));
      writeFileSync(join(runDir, "executor-report.json"), JSON.stringify({ executor_status: "completed", dod: [] }));
      writeFileSync(join(runDir, "meta.json"), JSON.stringify({ base_sha: f.base }));
      writeFileSync(join(runDir, "contract.json"), JSON.stringify(cJson));
      writeFileSync(join(runDir, "checks/01/checks.json"), JSON.stringify({
        results: [{ id: "R01", argv: checkItem.argv, status: "passed", log: "01/R01.log" }],
      }));
      writeFileSync(join(runDir, "checks/01/R01.log"), "41 passed, 0 skipped in 0.10s\n");
      f.ts.set("oracle", new Map<string, PyValue>([
        ["sha", f.base],
        ["baseline_test_counts", new Map<string, PyValue>([["R01", new Map<string, PyValue>([["passed", 42n], ["skipped", 0n]])]])],
      ]));
      const deps = {
        ...REAL_EXEC_DEPS,
        runPd: async (_hub: Hub, args: readonly string[]): Promise<[number, string]> =>
          args[0] === "check" ? [0, "fresh ok"] : args[0] === "branch" ? [0, `commit=${f.base}`] : [0, ""],
        revalidateContract: async () => [],
      };
      const fields = await finishExec(f.hub, f.ts, runDir, 0n, deps);
      const exec = f.ts.get("exec") as PyDict;
      expect(exec.get("check_ok")).toBe(false);
      const cmp = exec.get("count_monotonicity_problems") as string[];
      expect(cmp.length).toBe(1);
      expect(cmp[0]).toContain("基线 passed=42, skipped=0，当前候选 passed=41, skipped=0");
      expect(String(fields.get("验证"))).toContain(cmp[0]!);
      expect(String(exec.get("check_tail"))).toContain(cmp[0]!);

      // Propagates to startRetry
      (f.ts.get("contract") as PyDict).set("dispatched", true);
      expect(await startRetry(f.hub, f.ts, runDir, deps)).toEqual([]);
      const retryKey = String((f.ts.get("contract") as PyDict).get("key"));
      const retryMd = readFileSync(join(f.root, ".agent/plans", `${retryKey}.md`), "utf8");
      expect(retryMd).toContain("### 用例计数核验失败（内核）");
      expect(retryMd).toContain(cmp[0]!);

      // Propagates to startRework
      (f.ts.get("contract") as PyDict).set("dispatched", true);
      writeFileSync(join(runDir, "state.json"), JSON.stringify({ state: "REVISE" }));
      expect(await startRework(f.hub, f.ts, runDir, "failed", deps)).toBeNull();
      const reworkKey = String((f.ts.get("contract") as PyDict).get("key"));
      const reworkMd = readFileSync(join(f.root, ".agent/plans", `${reworkKey}.md`), "utf8");
      expect(reworkMd).toContain("### 用例计数核验失败（内核）");
      expect(reworkMd).toContain(cmp[0]!);

      // checkCode !== 0 does not write count_monotonicity_problems
      const failDeps = {
        ...deps,
        runPd: async (_hub: Hub, args: readonly string[]): Promise<[number, string]> =>
          args[0] === "check" ? [1, "fresh failed"] : [0, ""],
      };
      await finishExec(f.hub, f.ts, runDir, 0n, failDeps);
      expect((f.ts.get("exec") as PyDict).has("count_monotonicity_problems")).toBe(false);
    } finally {
      cleanupDir(f.root);
    }
  });
});

describe("C3 export surface and hygiene", () => {
  test("package.json exports ./check-guards", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "packages", "hub", "package.json"), "utf8"));
    expect(pkg.exports["./check-guards"]).toBe("./src/check-guards.ts");
    expect(pkg.exports["./fanout"]).toBeDefined();
    expect(pkg.exports["./navigation"]).toBeDefined();
  });

  test("worker.md contract block has C3 tokens and legacy tokens", () => {
    const block = readFileSync(join(process.cwd(), "..", "scripts", "hub", "worker.md"), "utf8")
      .split("<!-- 角色:contract -->")[1]!
      .split("<!-- /角色 -->")[0]!;
    for (const tok of [
      "Validation commands", "output_must_match", "[1-9]\\d* pass", "[1-9]\\d* passed",
      "0 用例空跑", "check-guards", "baseline_test_counts", "count_monotonicity_problems", "skip",
      "public_surface", "## Repo navigation", "fanout_waivers", "PRESERVE_MUTATION_SPEC_ANCHORS", "AUTO-MUT-",
    ]) {
      expect(block).toContain(tok);
    }
  });

  test("check-guards.ts has no child_process", () => {
    const content = readFileSync(join(process.cwd(), "packages", "hub", "src", "check-guards.ts"), "utf8");
    expect(content).not.toContain("child_process");
    expect(content).not.toContain("spawn");
    expect(content).not.toContain("exec(");
    expect(content).not.toContain("execSync");
  });
});
