// T109 G1 综合单元与集成测试：防串库挂载（B4）、kernelPytestEnv（B6）、gate-pre 草稿提取（B5）、
// acceptGatePre 战前双验闭环与提交后回退（B7）、运行时 gate 提示词与一审正例展示（B8）。
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { initFileAttributes } from "@themis/base/native";
import { acceptGatePre, type ContractDeps, REAL_DEPS } from "../src/accept.ts";
import { SCRIPTS_DIR } from "../src/kernel.ts";
import { Hub } from "../src/mailbox.ts";
import {
  POSITIVE_DYNAMIC_ALL_PASSED,
  POSITIVE_PATCH_FILE,
  type PositiveDeps,
  detectBaselineShortCircuits,
  detectBaselineUsageError,
  dynamicPositiveProblems,
  parseCollectedNodes,
  parsePatchPaths,
  patchScopeProblems,
  positiveCheck,
  positiveExempt,
  validateGatePreFields,
} from "../src/positive.ts";
import { mountReadonlyNodeModules } from "../src/positive-mounts.ts";
import { turnPrompt } from "../src/prompt.ts";
import { kernelPytestEnv } from "../src/runpd.ts";
import { readDraftDeliverable } from "../src/turn.ts";
import { REAL_GATE_POST_DEPS } from "../src/gatepost.ts";

await initFileAttributes();

const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function gitRun(args: string[], cwd: string): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed (${String(res.status)}): ${res.stdout}${res.stderr}`);
  }
  return res.stdout.trim();
}

describe("B4 mountReadonlyNodeModules: anti-cross-workspace rebinding and zero-penetration detach", () => {
  test("rebinds @themis/* to scratch packages, reuses third-party packages, and preserves main repo SHA-256", () => {
    const root = makeTempDir("t109-mount-");
    const main = join(root, "main");
    const scratch = join(root, "scratch");

    for (const [base, value] of [[main, 1], [scratch, 2]] as const) {
      const pkg = join(base, "ts", "packages", "foo");
      mkdirSync(join(pkg, "src"), { recursive: true });
      writeFileSync(
        join(pkg, "package.json"),
        JSON.stringify({ name: "@themis/foo", exports: { "./src/x.ts": "./src/x.ts" } }),
        "utf8",
      );
      writeFileSync(join(pkg, "src", "x.ts"), `export const v = ${value};\n`, "utf8");
    }

    mkdirSync(join(main, "ts", "node_modules", "@themis"), { recursive: true });
    const linkType = process.platform === "win32" ? "junction" : "dir";
    symlinkSync(join(main, "ts", "packages", "foo"), join(main, "ts", "node_modules", "@themis", "foo"), linkType);

    mkdirSync(join(main, "ts", "node_modules", "thirdparty"), { recursive: true });
    writeFileSync(join(main, "ts", "node_modules", "thirdparty", "package.json"), JSON.stringify({ name: "thirdparty", main: "index.js" }), "utf8");
    writeFileSync(join(main, "ts", "node_modules", "thirdparty", "index.js"), "module.exports = 42;\n", "utf8");
    writeFileSync(join(main, "ts", "node_modules", ".themis-installed"), "stamp\n", "utf8");

    mkdirSync(join(main, "desktop", "web", "node_modules", "dummy"), { recursive: true });
    writeFileSync(join(main, "desktop", "web", "node_modules", "dummy", "ok.txt"), "web-ok", "utf8");
    mkdirSync(join(scratch, "desktop", "web"), { recursive: true });

    const mainSrcHash = sha256(join(main, "ts", "packages", "foo", "src", "x.ts"));
    const mainThirdHash = sha256(join(main, "ts", "node_modules", "thirdparty", "index.js"));
    const mainWebHash = sha256(join(main, "desktop", "web", "node_modules", "dummy", "ok.txt"));

    const handle = mountReadonlyNodeModules(main, scratch);
    expect(existsSync(join(scratch, "ts", "node_modules", ".themis-installed"))).toBe(false);
    expect(lstatSync(join(scratch, "ts", "node_modules", "@themis", "foo")).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(scratch, "desktop", "web", "node_modules")).isSymbolicLink()).toBe(true);

    const evalRes = spawnSync(
      "bun",
      [
        "--eval",
        'import { v } from "@themis/foo/src/x.ts"; import tp from "thirdparty"; console.log(JSON.stringify({ v, tp }));',
      ],
      { cwd: join(scratch, "ts"), encoding: "utf8", windowsHide: true },
    );
    expect(evalRes.status).toBe(0);
    expect(JSON.parse(evalRes.stdout.trim())).toEqual({ v: 2, tp: 42 });

    handle.detachAll();
    handle.detachAll(); // idempotent
    expect(existsSync(join(scratch, "ts", "node_modules"))).toBe(false);
    expect(existsSync(join(scratch, "desktop", "web", "node_modules"))).toBe(false);

    rmSync(scratch, { recursive: true, force: true });
    expect(sha256(join(main, "ts", "packages", "foo", "src", "x.ts"))).toBe(mainSrcHash);
    expect(sha256(join(main, "ts", "node_modules", "thirdparty", "index.js"))).toBe(mainThirdHash);
    expect(sha256(join(main, "desktop", "web", "node_modules", "dummy", "ok.txt"))).toBe(mainWebHash);
  });

  test("refuses recursive delete when a mounted link is replaced by a real directory or shell dir has unexpected entries", () => {
    const root = makeTempDir("t109-mount-refuse-");
    const main = join(root, "main");
    const scratch = join(root, "scratch");
    mkdirSync(join(main, "ts", "node_modules", "thirdparty"), { recursive: true });
    writeFileSync(join(main, "ts", "node_modules", "thirdparty", "keep.txt"), "intact", "utf8");
    mkdirSync(join(scratch, "ts"), { recursive: true });

    const handle = mountReadonlyNodeModules(main, scratch);
    const link = join(scratch, "ts", "node_modules", "thirdparty");
    rmSync(link);
    mkdirSync(link);
    writeFileSync(join(link, "keep.txt"), "real-dir-data", "utf8");

    expect(() => handle.detachAll()).toThrow(/not a symbolic link|no longer a symbolic link/u);
    expect(readFileSync(join(link, "keep.txt"), "utf8")).toBe("real-dir-data");
    expect(readFileSync(join(main, "ts", "node_modules", "thirdparty", "keep.txt"), "utf8")).toBe("intact");

    // Non-empty shell dir test
    const scratch2 = join(root, "scratch2");
    mkdirSync(join(scratch2, "ts"), { recursive: true });
    const handle2 = mountReadonlyNodeModules(main, scratch2);
    writeFileSync(join(scratch2, "ts", "node_modules", "unexpected.txt"), "stay", "utf8");
    expect(() => handle2.detachAll()).toThrow(/unexpected entries/u);
    expect(readFileSync(join(scratch2, "ts", "node_modules", "unexpected.txt"), "utf8")).toBe("stay");
  });
});

describe("B6 kernelPytestEnv and B5 readDraftDeliverable", () => {
  test("kernelPytestEnv prepends SCRIPTS_DIR/hub to PYTHONPATH, sets TT_FRONTEND_TESTS=1 and optional THEMIS_WORKTREE_ROOT", () => {
    const prev = process.env["PYTHONPATH"];
    try {
      process.env["PYTHONPATH"] = "existing_entry";
      const env1 = kernelPytestEnv();
      const hubScripts = join(SCRIPTS_DIR, "hub");
      expect(env1.get("PYTHONDONTWRITEBYTECODE")).toBe("1");
      expect(env1.get("TT_FRONTEND_TESTS")).toBe("1");
      expect(env1.get("PYTHONPATH")).toBe(`${hubScripts}${delimiter}existing_entry`);
      expect(env1.has("THEMIS_WORKTREE_ROOT")).toBe(false);

      const env2 = kernelPytestEnv("/tmp/pt", "/wt/root");
      expect(env2.get("PYTEST_DEBUG_TEMPROOT")).toBe("/tmp/pt");
      expect(env2.get("THEMIS_WORKTREE_ROOT")).toBe("/wt/root");
    } finally {
      if (prev === undefined) delete process.env["PYTHONPATH"];
      else process.env["PYTHONPATH"] = prev;
    }
  });

  test("readDraftDeliverable extracts dynamic_tests and auto-discovers positive.patch even when static_tests is empty", () => {
    const root = makeTempDir("t109-turn-");
    const draft = join(root, "draft");
    const ws = join(root, "ws");
    mkdirSync(draft, { recursive: true });
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(draft, "report.md"), "# report\n", "utf8");
    writeFileSync(join(draft, "state.md"), "# state\n", "utf8");
    writeFileSync(
      join(draft, "gate-pre.json"),
      JSON.stringify({ static_tests: [], dynamic_tests: ["tests/test_gate_t109_baseline.py::test_dyn"] }),
      "utf8",
    );
    writeFileSync(join(ws, POSITIVE_PATCH_FILE), "diff --git a/x.py b/x.py\n", "utf8");

    const out = readDraftDeliverable("gate-pre", draft, JSON.stringify({ summary: "ok", kind: "DELIVERY" }), ws);
    expect(out).toBeInstanceOf(Map);
    const outMap = out as PyDict;
    expect(outMap.get("static_tests")).toEqual([]);
    expect(outMap.get("dynamic_tests")).toEqual(["tests/test_gate_t109_baseline.py::test_dyn"]);
    expect(outMap.get("positive_patch_file")).toBe("positive.patch");

    // Empty / invalid draft/gate-pre.json must fail closed (return null)
    writeFileSync(join(draft, "gate-pre.json"), "   \n", "utf8");
    expect(readDraftDeliverable("gate-pre", draft, JSON.stringify({ summary: "ok", kind: "DELIVERY" }), ws)).toBeNull();
    writeFileSync(join(draft, "gate-pre.json"), "{bad", "utf8");
    expect(readDraftDeliverable("gate-pre", draft, JSON.stringify({ summary: "ok", kind: "DELIVERY" }), ws)).toBeNull();

    // Malformed field types are preserved so Hub validation rejects them rather than silently falling back
    writeFileSync(join(draft, "gate-pre.json"), JSON.stringify({ static_tests: [], dynamic_tests: "not-array" }), "utf8");
    const badTypes = readDraftDeliverable("gate-pre", draft, JSON.stringify({ summary: "ok", kind: "DELIVERY" }), ws) as PyDict;
    expect(badTypes.get("dynamic_tests")).toBe("not-array");
  });
});

describe("B7 acceptGatePre sentinel double-verification and rollback", () => {
  interface FixtureRepo {
    readonly repo: string;
    readonly wtRoot: string;
    readonly gateWs: string;
    readonly hub: Hub;
    readonly ts: PyDict;
    readonly baseHead: string;
    readonly expected: string;
  }

  function setupFixture(allowedMod: string[], allowedNew: string[], forbidden: string[] = []): FixtureRepo {
    const container = makeTempDir("t109-accept-");
    const repo = join(container, "repo");
    const wtRoot = join(container, "wt-root");
    mkdirSync(repo, { recursive: true });
    mkdirSync(wtRoot, { recursive: true });
    gitRun(["init", "-q"], repo);
    gitRun(["config", "user.email", "test@example.com"], repo);
    gitRun(["config", "user.name", "Test User"], repo);

    mkdirSync(join(repo, "pkg"), { recursive: true });
    writeFileSync(join(repo, "pkg", "existing.py"), "MARKER = 'old'\n", "utf8");
    mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
    writeFileSync(
      join(repo, ".agent", "plans", "t999-demo.v1.md"),
      "# TASK: t999-demo\n\n## Identity\n- plan_version: 1\n- base_sha: INIT\n",
      "utf8",
    );
    gitRun(["add", "pkg/existing.py"], repo);
    gitRun(["commit", "-q", "-m", "initial"], repo);
    const baseHead = gitRun(["rev-parse", "HEAD"], repo);

    // Update contract md & json with real baseHead and scope
    writeFileSync(
      join(repo, ".agent", "plans", "t999-demo.v1.md"),
      `# TASK: t999-demo\n\n## Identity\n- plan_version: 1\n- base_sha: ${baseHead}\n`,
      "utf8",
    );
    writeFileSync(
      join(repo, ".agent", "plans", "t999-demo.v1.json"),
      JSON.stringify(
        {
          task_id: "t999-demo",
          plan_version: 1,
          base_sha: baseHead,
          scope: {
            allowed_modified_files: allowedMod,
            allowed_new_files: allowedNew,
            forbidden_paths: forbidden,
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const hub = new Hub(repo);
    hub.ensure();
    const gateWs = join(wtRoot, "gate-ws");
    gitRun(["worktree", "add", "-q", "--detach", gateWs, baseHead], repo);

    const expected = "tests/test_gate_t999_baseline.py";
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T999"],
      ["contract_task", "t999-demo"],
      ["base_head", baseHead],
      [
        "contract",
        new Map<string, PyValue>([
          ["version", 1n],
          ["key", "t999-demo.v1"],
          ["md", ".agent/plans/t999-demo.v1.md"],
          ["json", ".agent/plans/t999-demo.v1.json"],
          ["dispatched", false],
        ]),
      ],
      ["workspaces", new Map<string, PyValue>([["gate", new Map<string, PyValue>([["path", gateWs]])]])],
    ]);

    return { repo, wtRoot, gateWs, hub, ts, baseHead, expected };
  }

  function fakeBaselineDeps(fx: FixtureRepo, baselinePytestLog: string, exitCode = 1): ContractDeps {
    const baselineDir = join(fx.repo, ".agent", "runs", "t999-demo", "baseline", "01");
    mkdirSync(baselineDir, { recursive: true });
    const logRel = "01/G01.log";
    writeFileSync(join(baselineDir, "G01.log"), baselinePytestLog, "utf8");
    const checksPath = join(baselineDir, "checks.json");
    writeFileSync(
      checksPath,
      JSON.stringify({
        results: [
          {
            id: "G01",
            argv: ["python", "-m", "pytest", fx.expected, "-q"],
            exit_code: exitCode,
            timed_out: false,
            interrupted: false,
            spawn_error: null,
            log: logRel,
          },
        ],
      }),
      "utf8",
    );
    return {
      ...REAL_DEPS,
      revalidateContract: async () => [],
      runPd: async (_hub, args) => {
        if (args[0] === "baseline") {
          return [0, "基线检查记录：.agent/runs/t999-demo/baseline/01/checks.json\n"];
        }
        return [0, ""];
      },
    };
  }

  function realPositiveDeps(wtRoot: string): PositiveDeps {
    return {
      ...REAL_GATE_POST_DEPS,
      worktreeRoot: async () => wtRoot,
    };
  }

  test("rejects baseline short-circuit without positive.patch even when static_tests is empty and rolls back oracle/worktree", async () => {
    const fx = setupFixture(["pkg/existing.py"], ["pkg/new_mod.py"]);
    mkdirSync(join(fx.gateWs, "tests"), { recursive: true });
    writeFileSync(
      join(fx.gateWs, fx.expected),
      [
        "def test_dyn():",
        "    import pkg.new_mod",
        "    assert pkg.new_mod.compute() == 42",
        "",
      ].join("\n"),
      "utf8",
    );

    const shortLog = [
      "=========================== short test summary info ===========================",
      `FAILED ${fx.expected}::test_dyn - ModuleNotFoundError: No module named 'pkg.new_mod'`,
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");

    const output: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_dyn`]],
    ]);

    const problems = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, shortLog), output, realPositiveDeps(fx.wtRoot));
    expect(problems.length).toBe(1);
    expect(problems[0]).toContain("短路");
    expect(problems[0]).toContain("positive.patch");

    // Verify full rollback
    expect(fx.ts.has("oracle")).toBe(false);
    expect(gitRun(["rev-parse", "HEAD"], fx.gateWs)).toBe(fx.baseHead);
    expect(existsSync(join(fx.gateWs, fx.expected))).toBe(true);
    const refCheck = spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/themis/oracle/t999-demo/v1"], {
      cwd: fx.repo,
      encoding: "utf8",
      windowsHide: true,
    });
    expect(refCheck.status).not.toBe(0);
    expect(readFileSync(join(fx.repo, ".agent", "plans", "t999-demo.v1.md"), "utf8")).toContain(`- base_sha: ${fx.baseHead}`);
  });

  test("rejects positive.patch touching files outside contract scope or inside tests/", async () => {
    const fx = setupFixture(["pkg/existing.py"], ["pkg/new_mod.py"], ["pkg/forbidden.py"]);
    mkdirSync(join(fx.gateWs, "tests"), { recursive: true });
    writeFileSync(
      join(fx.gateWs, fx.expected),
      "def test_dyn():\n    import pkg.new_mod\n    assert pkg.new_mod.compute() == 42\n",
      "utf8",
    );
    writeFileSync(
      join(fx.gateWs, POSITIVE_PATCH_FILE),
      [
        "diff --git a/pkg/out_of_scope.py b/pkg/out_of_scope.py",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/pkg/out_of_scope.py",
        "@@ -0,0 +1 @@",
        "+X = 1",
        "",
      ].join("\n"),
      "utf8",
    );

    const shortLog = [
      "=========================== short test summary info ===========================",
      `FAILED ${fx.expected}::test_dyn - GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] missing`,
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    const output: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_dyn`]],
      ["positive_patch_file", "positive.patch"],
    ]);

    const problems = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, shortLog), output, realPositiveDeps(fx.wtRoot));
    expect(problems.length).toBe(1);
    expect(problems[0]).toContain("Scope");
    expect(problems[0]).toContain("pkg/out_of_scope.py");
    expect(gitRun(["rev-parse", "HEAD"], fx.gateWs)).toBe(fx.baseHead);
  });

  test("rejects hollow dynamic test that passes under sentinel stub and rejects dynamic probe still short-circuiting", async () => {
    const fx = setupFixture(["pkg/existing.py"], ["pkg/new_mod.py"]);
    mkdirSync(join(fx.gateWs, "tests"), { recursive: true });

    // Case A: hollow dynamic test that passes on stub
    writeFileSync(
      join(fx.gateWs, fx.expected),
      "def test_hollow():\n    import pkg.new_mod\n    assert callable(pkg.new_mod.compute)\n",
      "utf8",
    );
    writeFileSync(
      join(fx.gateWs, POSITIVE_PATCH_FILE),
      [
        "diff --git a/pkg/new_mod.py b/pkg/new_mod.py",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/pkg/new_mod.py",
        "@@ -0,0 +1,2 @@",
        "+def compute():",
        "+    return -999",
        "",
      ].join("\n"),
      "utf8",
    );
    const shortLog = [
      "=========================== short test summary info ===========================",
      `FAILED ${fx.expected}::test_hollow - ModuleNotFoundError: No module named 'pkg.new_mod'`,
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    const outHollow: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_hollow`]],
      ["positive_patch_file", "positive.patch"],
    ]);
    const pHollow = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, shortLog), outHollow, realPositiveDeps(fx.wtRoot));
    expect(pHollow).toEqual([POSITIVE_DYNAMIC_ALL_PASSED]);
    expect(gitRun(["rev-parse", "HEAD"], fx.gateWs)).toBe(fx.baseHead);

    // Case B: stub still missing symbol -> AttributeError short-circuit
    writeFileSync(
      join(fx.gateWs, fx.expected),
      "def test_still_short():\n    import pkg.new_mod\n    assert pkg.new_mod.missing_fn() == 42\n",
      "utf8",
    );
    const outStillShort: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_still_short`]],
      ["positive_patch_file", "positive.patch"],
    ]);
    const shortLog2 = [
      "=========================== short test summary info ===========================",
      `FAILED ${fx.expected}::test_still_short - ModuleNotFoundError: No module named 'pkg.new_mod'`,
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    const pStillShort = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, shortLog2), outStillShort, realPositiveDeps(fx.wtRoot));
    expect(pStillShort.length).toBe(1);
    expect(pStillShort[0]).toContain("AttributeError");
    expect(gitRun(["rev-parse", "HEAD"], fx.gateWs)).toBe(fx.baseHead);
  });

  test("accepts valid static+dynamic sentinel patch, locks oracle with ONLY baseline test file, and preserves legacy compatibility", async () => {
    const fx = setupFixture(["pkg/existing.py"], ["pkg/new_mod.py"]);
    mkdirSync(join(fx.gateWs, "tests"), { recursive: true });
    writeFileSync(
      join(fx.gateWs, fx.expected),
      [
        "from pathlib import Path",
        "ROOT = Path(__file__).resolve().parents[1]",
        "def test_static_marker():",
        "    assert 'NEW_MARKER' in (ROOT / 'pkg' / 'existing.py').read_text(encoding='utf-8')",
        "def test_dynamic_compute():",
        "    import pkg.new_mod",
        "    assert pkg.new_mod.compute() == 42, '[THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__'",
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(fx.gateWs, POSITIVE_PATCH_FILE),
      [
        "diff --git a/pkg/existing.py b/pkg/existing.py",
        "--- a/pkg/existing.py",
        "+++ b/pkg/existing.py",
        "@@ -1 +1 @@",
        "-MARKER = 'old'",
        "+MARKER = 'NEW_MARKER'",
        "diff --git a/pkg/new_mod.py b/pkg/new_mod.py",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/pkg/new_mod.py",
        "@@ -0,0 +1,2 @@",
        "+def compute():",
        "+    return -999",
        "",
      ].join("\n"),
      "utf8",
    );

    const baselineLog = [
      "=========================== short test summary info ===========================",
      `FAILED ${fx.expected}::test_static_marker - AssertionError: assert 'NEW_MARKER' in ...`,
      `FAILED ${fx.expected}::test_dynamic_compute - ModuleNotFoundError: No module named 'pkg.new_mod'`,
      "============================== 2 failed in 0.05s ==============================",
    ].join("\n");
    const output: PyDict = new Map<string, PyValue>([
      ["static_tests", [`${fx.expected}::test_static_marker`]],
      ["dynamic_tests", [`${fx.expected}::test_dynamic_compute`]],
      ["positive_patch_file", "positive.patch"],
    ]);

    const problems = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, baselineLog), output, realPositiveDeps(fx.wtRoot));
    expect(problems).toEqual([]);
    const oracle = fx.ts.get("oracle") as PyDict;
    expect(oracle.get("locked")).toBe(true);
    expect(fx.ts.get("positive_gate")).toBe(true);
    const positive = oracle.get("positive") as PyDict;
    expect(positive.get("tests")).toEqual([`${fx.expected}::test_static_marker`]);
    expect(positive.get("dynamic_tests")).toEqual([`${fx.expected}::test_dynamic_compute`]);
    expect(typeof positive.get("patch")).toBe("string");
    expect(typeof positive.get("log")).toBe("string");
    expect(typeof positive.get("dynamic_log")).toBe("string");

    // Oracle commit MUST contain ONLY the single baseline test file
    const sha = String(oracle.get("sha"));
    const committedFiles = gitRun(["show", "--name-only", "--pretty=", sha], fx.repo).split(/\r?\n/u).filter(Boolean);
    expect(committedFiles).toEqual([fx.expected]);
  });

  test("rejects mismatched node partition, marker_present ban, and preserves output=null and positiveExempt", async () => {
    const fx = setupFixture(["pkg/existing.py"], ["pkg/new_mod.py"]);
    mkdirSync(join(fx.gateWs, "tests"), { recursive: true });
    writeFileSync(
      join(fx.gateWs, fx.expected),
      "def test_a():\n    assert False\ndef test_b():\n    assert False\n",
      "utf8",
    );

    // Missing test_b from union
    const badPartition: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_a`]],
    ]);
    const p1 = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, ""), badPartition, realPositiveDeps(fx.wtRoot));
    expect(p1.length).toBe(1);
    expect(p1[0]).toContain("test_b");

    // marker_present ban
    writeFileSync(
      join(fx.gateWs, fx.expected),
      "def marker_" + "present():\n    return False\ndef test_a():\n    assert False\n",
      "utf8",
    );
    const outBan: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_a`]],
    ]);
    const p2 = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, ""), outBan, realPositiveDeps(fx.wtRoot));
    expect(p2.length).toBe(1);
    expect(p2[0]).toContain("marker_present");

    // Direct positiveCheck + positiveExempt backward compatibility
    gitRun(["update-ref", "refs/themis/oracle/t999-demo/v0", fx.baseHead], fx.repo);
    expect(positiveExempt(fx.hub, fx.ts)).toBe(true);
    const [exemptProblems, exemptRecord] = await positiveCheck(fx.hub, fx.ts, fx.gateWs, new Map());
    expect(exemptProblems).toEqual([]);
    expect(exemptRecord).toBeNull();
  });

  test("helper parsers handle parameterized nodes, patch paths, short-circuit, and usage errors", () => {
    const collected = parseCollectedNodes(
      "tests/test_gate_t109_baseline.py::test_p[a-1]\ntests/test_gate_t109_baseline.py::test_p[b-2]\n\n2 tests collected in 0.01s\n",
      "tests/test_gate_t109_baseline.py",
    );
    expect(collected).toEqual([
      "tests/test_gate_t109_baseline.py::test_p[a-1]",
      "tests/test_gate_t109_baseline.py::test_p[b-2]",
    ]);

    expect(parsePatchPaths("diff --git a/../evil.ts b/../evil.ts\n").error).not.toBeNull();
    expect(parsePatchPaths("diff --git a/ts/packages/hub/src/a.ts b/ts/packages/hub/src/a.ts\n").paths).toEqual(["ts/packages/hub/src/a.ts"]);

    // Hunk body lines starting with `--- ` / `+++ ` must NOT be parsed as file paths
    const diffWithHunkDashes = [
      "diff --git a/pkg/foo.ts b/pkg/foo.ts",
      "--- a/pkg/foo.ts",
      "+++ b/pkg/foo.ts",
      "@@ -1,3 +1,3 @@",
      " const a = 1;",
      "--- old divider line",
      "+++ new divider line",
      " const b = 2;",
      "",
    ].join("\n");
    expect(parsePatchPaths(diffWithHunkDashes)).toEqual({ paths: ["pkg/foo.ts"], error: null });

    // Symlink creation mode 120000 must be rejected
    const symlinkPatch = [
      "diff --git a/pkg/link b/pkg/link",
      "new file mode 120000",
      "--- /dev/null",
      "+++ b/pkg/link",
      "@@ -0,0 +1 @@",
      "+/etc/passwd",
      "",
    ].join("\n");
    expect(parsePatchPaths(symlinkPatch).error).toContain("120000");

    // Usage error detection: real GateProbeUsageError caught, static AssertionError quoting the name NOT false-flagged
    const usage = detectBaselineUsageError("FAILED x - GateProbeUsageError: [THEMIS:PROBE_" + "USAGE_ERROR] bad bun:test");
    expect(usage).not.toBeNull();
    const staticUsageAssert = [
      "=========================== short test summary info ===========================",
      "FAILED tests/test_gate_t109_baseline.py::test_static_sentinel_protocol_surface - AssertionError: GateProbeUsageError",
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    expect(detectBaselineUsageError(staticUsageAssert)).toBeNull();

    // Static test AssertionError quoting [THEMIS:SHORT_CIRCUIT] must NOT trigger dynamic short-circuit
    const staticShortTag = [
      "=========================== short test summary info ===========================",
      "FAILED tests/test_gate_t109_baseline.py::test_static - AssertionError: [THEMIS:SHORT_CIRCUIT]",
      "FAILED tests/test_gate_t109_baseline.py::test_dyn - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__ 1 != 2",
      "============================== 2 failed in 0.05s ==============================",
    ].join("\n");
    expect(detectBaselineShortCircuits(staticShortTag, ["tests/test_gate_t109_baseline.py::test_dyn"]).shortCircuited).toBe(false);

    const staticOnlyFail = [
      "=========================== short test summary info ===========================",
      "FAILED tests/test_gate_t999_baseline.py::test_static - AssertionError: 文件不存在",
      "FAILED tests/test_gate_t999_baseline.py::test_dyn - AssertionError: assert 1 == 2",
    ].join("\n");
    expect(detectBaselineShortCircuits(staticOnlyFail, ["tests/test_gate_t999_baseline.py::test_dyn"]).shortCircuited).toBe(false);

    // Behavioral AssertionError containing "not found" in message must NOT be misclassified as file-existence short-circuit
    const behavioralNotFound = [
      "=========================== short test summary info ===========================",
      "FAILED tests/test_gate_t999_baseline.py::test_api - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__ expected ok, got user not found",
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    expect(detectBaselineShortCircuits(behavioralNotFound, ["tests/test_gate_t999_baseline.py::test_api"]).shortCircuited).toBe(false);

    // Bare `assert path.is_file()` in pytest -q output and class-based `TestGrp.test_cls_import` must be detected
    const bareIsFile = [
      "F",
      "================================== FAILURES ===================================",
      "_______________________________ test_bare_isfile ______________________________",
      "    def test_bare_isfile():",
      ">       assert Path('missing.txt').is_file()",
      "E       AssertionError: assert False",
      "E        +  where False = is_file()",
      "1 failed in 0.05s",
    ].join("\n");
    expect(detectBaselineShortCircuits(bareIsFile, ["tests/test_gate_t999_baseline.py::test_bare_isfile"]).shortCircuited).toBe(true);

    const clsImport = [
      "F",
      "================================== FAILURES ===================================",
      "___________________________ TestGrp.test_cls_import ___________________________",
      "    def test_cls_import(self):",
      ">       import nonexistent_mod",
      "E       ModuleNotFoundError: No module named 'nonexistent_mod'",
      "1 failed in 0.05s",
    ].join("\n");
    expect(detectBaselineShortCircuits(clsImport, ["tests/test_gate_t999_baseline.py::TestGrp::test_cls_import"]).shortCircuited).toBe(true);

    // dynamicPositiveProblems: behavioral AssertionError mentioning TypeError passes; file-existence short-circuit rejected
    const dynTmp = makeTempDir("t109-dyn-cls-");
    const okBehavioralLog = join(dynTmp, "ok.log");
    writeFileSync(
      okBehavioralLog,
      [
        "=========================== short test summary info ===========================",
        "FAILED tests/test_gate_t999_baseline.py::test_err - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__ expected TypeError message, got '__STUB__'",
        "============================== 1 failed in 0.05s ==============================",
      ].join("\n"),
      "utf8",
    );
    expect(dynamicPositiveProblems({ exit_code: 1, timed_out: false }, okBehavioralLog, dynTmp)).toEqual([]);

    const fileMissLog = join(dynTmp, "filemiss.log");
    writeFileSync(
      fileMissLog,
      [
        "=========================== short test summary info ===========================",
        "FAILED tests/test_gate_t999_baseline.py::test_missing - AssertionError: pkg/new_mod.py 不存在",
        "============================== 1 failed in 0.05s ==============================",
      ].join("\n"),
      "utf8",
    );
    const fileMissProblems = dynamicPositiveProblems({ exit_code: 1, timed_out: false }, fileMissLog, dynTmp);
    expect(fileMissProblems.length).toBe(1);
    expect(fileMissProblems[0]).toContain("文件存在性前置断言");
  });

  test("hotfix rollback cleans up bumped contract v(N+1) files and restores ts.contract to vN on post-baseline failure", async () => {
    const fx = setupFixture(["pkg/existing.py"], ["pkg/new_mod.py"]);
    (fx.ts.get("contract") as PyDict).set("dispatched", true);
    mkdirSync(join(fx.gateWs, "tests"), { recursive: true });
    writeFileSync(
      join(fx.gateWs, fx.expected),
      "def test_dyn():\n    import pkg.new_mod\n    assert pkg.new_mod.compute() == 42\n",
      "utf8",
    );
    const shortLog = [
      "=========================== short test summary info ===========================",
      `FAILED ${fx.expected}::test_dyn - ModuleNotFoundError: No module named 'pkg.new_mod'`,
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    const output: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_dyn`]],
    ]);

    const problems = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, shortLog), output, realPositiveDeps(fx.wtRoot));
    expect(problems.length).toBe(1);
    expect(problems[0]).toContain("positive.patch");
    expect((fx.ts.get("contract") as PyDict).get("version")).toBe(1n);
    expect((fx.ts.get("contract") as PyDict).get("key")).toBe("t999-demo.v1");
    expect(existsSync(join(fx.repo, ".agent", "plans", "t999-demo.v2.md"))).toBe(false);
    expect(existsSync(join(fx.repo, ".agent", "plans", "t999-demo.v2.json"))).toBe(false);
    expect(gitRun(["rev-parse", "HEAD"], fx.gateWs)).toBe(fx.baseHead);
  });

  test("validateGatePreFields supports parameterized function-name prefixes and catches prefix/instance overlap", () => {
    const fx = setupFixture(["pkg/existing.py"], ["pkg/new_mod.py"]);
    const collected = [`${fx.expected}::test_p[a]`, `${fx.expected}::test_p[b]`];
    const okOut: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_p`]],
    ]);
    const ok = validateGatePreFields(fx.hub, fx.ts, fx.gateWs, fx.expected, okOut, collected);
    expect(ok.problems).toEqual([]);

    const overlapOut: PyDict = new Map<string, PyValue>([
      ["static_tests", [`${fx.expected}::test_p[a]`]],
      ["dynamic_tests", [`${fx.expected}::test_p`]],
    ]);
    // Write a dummy positive.patch because static_tests is non-empty
    writeFileSync(join(fx.gateWs, POSITIVE_PATCH_FILE), "diff --git a/pkg/existing.py b/pkg/existing.py\n", "utf8");
    overlapOut.set("positive_patch_file", POSITIVE_PATCH_FILE);
    const bad = validateGatePreFields(fx.hub, fx.ts, fx.gateWs, fx.expected, overlapOut, collected);
    expect(bad.problems.length).toBe(1);
    expect(bad.problems[0]).toContain("互斥");
  });

  test("hardened parsePatchPaths blocks -p1 prefix bypass, symlink retargeting, binary smuggling, and preserves spaces/rename paths", () => {
    // -p1 prefix-stripping bypass (`+++ ts/tests/evil.py` would write `tests/evil.py` under `git apply`)
    const bypass = [
      "--- /dev/null",
      "+++ ts/tests/evil.py",
      "@@ -0,0 +1 @@",
      "+bad",
      "",
    ].join("\n");
    expect(parsePatchPaths(bypass).error).not.toBeNull();

    // Existing symlink retargeting (`index <oid>..<oid> 120000`)
    const retarget = [
      "diff --git a/pkg/link b/pkg/link",
      "index 1111111..2222222 120000",
      "--- a/pkg/link",
      "+++ b/pkg/link",
      "@@ -1 +1 @@",
      "-old",
      "+/etc/passwd",
      "",
    ].join("\n");
    expect(parsePatchPaths(retarget).error).toContain("120000");

    // Filenames with spaces in unquoted diff --git
    const withSpaces = [
      "diff --git a/docs/my dir/spec file.md b/docs/my dir/spec file.md",
      "--- a/docs/my dir/spec file.md",
      "+++ b/docs/my dir/spec file.md",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "",
    ].join("\n");
    expect(parsePatchPaths(withSpaces)).toEqual({ paths: ["docs/my dir/spec file.md"], error: null });

    // rename from / rename to must NOT strip a real leading `a/` or `b/` directory segment
    const renameInADir = [
      "diff --git a/a/foo.ts b/b/bar.ts",
      "similarity index 100%",
      "rename from a/foo.ts",
      "rename to b/bar.ts",
      "",
    ].join("\n");
    expect(parsePatchPaths(renameInADir)).toEqual({ paths: ["a/foo.ts", "b/bar.ts"], error: null });

    // GIT binary patch must NOT allow hiding a subsequent `+++ b/tests/evil.py`
    const binSmuggle = [
      "diff --git a/pkg/ok.bin b/pkg/ok.bin",
      "GIT binary patch",
      "literal 2",
      "JcmZQz0000300001",
      "",
      "--- /dev/null",
      "+++ b/tests/evil.py",
      "@@ -0,0 +1 @@",
      "+bad",
      "",
    ].join("\n");
    expect(parsePatchPaths(binSmuggle)).toEqual({ paths: ["pkg/ok.bin", "tests/evil.py"], error: null });
  });

  test("multiline AssertionError continuation lines quoting TypeError or GateProbeUsageError are not misclassified", () => {
    const dynTmp = makeTempDir("t109-multiline-assert-");
    const logFile = join(dynTmp, "multiline.log");
    const multilineLog = [
      "================================== FAILURES ===================================",
      "_______________________________ test_dyn_multi ________________________________",
      "    def test_dyn_multi():",
      ">       run_bun_probe(SRC)",
      "E       AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__",
      "E       TypeError: stderr diagnostic line inside behavioral assertion message",
      "E       GateProbeUsageError: quoted expected error class name in assertion diff",
      "=========================== short test summary info ===========================",
      "FAILED tests/test_gate_t999_baseline.py::test_dyn_multi - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__",
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    writeFileSync(logFile, multilineLog, "utf8");

    expect(detectBaselineUsageError(multilineLog)).toBeNull();
    expect(detectBaselineShortCircuits(multilineLog, ["tests/test_gate_t999_baseline.py::test_dyn_multi"]).shortCircuited).toBe(false);
    expect(dynamicPositiveProblems({ exit_code: 1, timed_out: false }, logFile, dynTmp)).toEqual([]);
  });

  test("mountReadonlyNodeModules ignores malformed @themis/.. package names safely and refuses self-mount", () => {
    const root = makeTempDir("t109-mount-dotdot-");
    const main = join(root, "main");
    const scratch = join(root, "scratch");
    mkdirSync(join(main, "ts", "node_modules", "@themis"), { recursive: true });
    mkdirSync(join(scratch, "ts", "packages", "evil"), { recursive: true });
    writeFileSync(join(scratch, "ts", "packages", "evil", "package.json"), JSON.stringify({ name: "@themis/.." }), "utf8");

    expect(() => mountReadonlyNodeModules(main, main)).toThrow(/must not equal mainRepoRoot/u);

    const handle = mountReadonlyNodeModules(main, scratch);
    try {
      expect(existsSync(join(scratch, "ts", "node_modules", "@themis"))).toBe(true);
    } finally {
      handle.detachAll();
    }
    expect(existsSync(join(scratch, "ts", "node_modules"))).toBe(false);
  });

  test("mounts brand-new @themis/* package created by positive.patch and blocks node_modules/Tests/ symlink/gitlink scope escapes", async () => {
    // 1. New @themis/brandnew package added by positive.patch must be mounted before dynamic probe runs
    const fx = setupFixture([], ["ts/packages/brandnew/**"]);
    mkdirSync(join(fx.repo, "ts", "packages", "existing", "src"), { recursive: true });
    mkdirSync(join(fx.repo, "ts", "node_modules", "@themis"), { recursive: true });
    writeFileSync(join(fx.repo, "ts", "packages", "existing", "package.json"), JSON.stringify({ name: "@themis/existing" }), "utf8");
    writeFileSync(join(fx.repo, "ts", "packages", "existing", "src", "index.ts"), "export const x = 1;\n", "utf8");
    const linkType = process.platform === "win32" ? "junction" : "dir";
    symlinkSync(join(fx.repo, "ts", "packages", "existing"), join(fx.repo, "ts", "node_modules", "@themis", "existing"), linkType);

    mkdirSync(join(fx.gateWs, "tests"), { recursive: true });
    writeFileSync(
      join(fx.gateWs, fx.expected),
      [
        "from gate_probe import run_bun_probe",
        "def test_brandnew():",
        '    run_bun_probe(\'import assert from "node:assert/strict"; import { val } from "@themis/brandnew/src/index.ts"; assert.equal(val(), 42);\')',
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(fx.gateWs, POSITIVE_PATCH_FILE),
      [
        "diff --git a/ts/packages/brandnew/package.json b/ts/packages/brandnew/package.json",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/ts/packages/brandnew/package.json",
        "@@ -0,0 +1 @@",
        '+{"name":"@themis/brandnew","exports":{"./src/index.ts":"./src/index.ts"}}',
        "diff --git a/ts/packages/brandnew/src/index.ts b/ts/packages/brandnew/src/index.ts",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/ts/packages/brandnew/src/index.ts",
        "@@ -0,0 +1 @@",
        "+export function val() { return -999; }",
        "",
      ].join("\n"),
      "utf8",
    );
    const shortLog = [
      "=========================== short test summary info ===========================",
      `FAILED ${fx.expected}::test_brandnew - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] missing`,
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    const outNewPkg: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_brandnew`]],
      ["positive_patch_file", "positive.patch"],
    ]);
    const newPkgProblems = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, shortLog), outNewPkg, realPositiveDeps(fx.wtRoot));
    expect(newPkgProblems).toEqual([]);

    // 2. node_modules and uppercase Tests/ are always forbidden even if contract glob would match them
    const fxScope = setupFixture([], ["desktop/web/**", "Tests/**"]);
    mkdirSync(join(fxScope.repo, "desktop", "web", "node_modules"), { recursive: true });
    const nmPatch = join(fxScope.gateWs, POSITIVE_PATCH_FILE);
    writeFileSync(
      nmPatch,
      "diff --git a/desktop/web/node_modules/pwned.txt b/desktop/web/node_modules/pwned.txt\nnew file mode 100644\n--- /dev/null\n+++ b/desktop/web/node_modules/pwned.txt\n@@ -0,0 +1 @@\n+bad\n",
      "utf8",
    );
    const nmProblems = patchScopeProblems(fxScope.hub, fxScope.ts, nmPatch);
    expect(nmProblems.length).toBe(1);
    expect(nmProblems[0]).toContain("node_modules");

    writeFileSync(
      nmPatch,
      "diff --git a/Tests/evil.py b/Tests/evil.py\nnew file mode 100644\n--- /dev/null\n+++ b/Tests/evil.py\n@@ -0,0 +1 @@\n+x=1\n",
      "utf8",
    );
    const testsProblems = patchScopeProblems(fxScope.hub, fxScope.ts, nmPatch);
    expect(testsProblems.length).toBe(1);
    expect(testsProblems[0]).toContain("tests/");

    // old mode 120000 and gitlink 160000 rejected
    expect(parsePatchPaths("diff --git a/pkg/l b/pkg/l\nold mode 120000\nnew mode 100644\n").error).toContain("120000");
    expect(parsePatchPaths("diff --git a/pkg/sub b/pkg/sub\nnew file mode 160000\n").error).toContain("120000");
  });

  test("detachAll failure during positiveRun skips git worktree remove, preserves main repo, and rolls back acceptGatePre state", async () => {
    const fx = setupFixture(["pkg/existing.py"], []);
    mkdirSync(join(fx.repo, "ts", "node_modules", "thirdparty"), { recursive: true });
    writeFileSync(join(fx.repo, "ts", "node_modules", "thirdparty", "keep.txt"), "must-stay", "utf8");
    mkdirSync(join(fx.repo, "ts"), { recursive: true });
    writeFileSync(join(fx.repo, "ts", "keep.ts"), "export const k = 1;\n", "utf8");
    gitRun(["add", "ts/keep.ts"], fx.repo);
    gitRun(["commit", "-q", "-m", "add ts dir"], fx.repo);
    const newBase = gitRun(["rev-parse", "HEAD"], fx.repo);
    fx.ts.set("base_head", newBase);
    writeFileSync(join(fx.repo, ".agent", "plans", "t999-demo.v1.md"), `# TASK: t999-demo\n\n## Identity\n- plan_version: 1\n- base_sha: ${newBase}\n`, "utf8");
    gitRun(["checkout", "-q", "--detach", newBase], fx.gateWs);

    mkdirSync(join(fx.gateWs, "tests"), { recursive: true });
    writeFileSync(join(fx.gateWs, fx.expected), "def test_dyn():\n    assert False\n", "utf8");
    writeFileSync(
      join(fx.gateWs, POSITIVE_PATCH_FILE),
      "diff --git a/pkg/existing.py b/pkg/existing.py\n--- a/pkg/existing.py\n+++ b/pkg/existing.py\n@@ -1 +1 @@\n-MARKER = 'old'\n+MARKER = 'new'\n",
      "utf8",
    );
    const shortLog = [
      "=========================== short test summary info ===========================",
      `FAILED ${fx.expected}::test_dyn - ModuleNotFoundError: missing`,
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");

    let observedScratch = "";
    const sabotagingPositiveDeps: PositiveDeps = {
      ...realPositiveDeps(fx.wtRoot),
      runSupervised: async (_argv, opts) => {
        observedScratch = String(opts.cwd);
        const link = join(observedScratch, "ts", "node_modules", "thirdparty");
        rmSync(link);
        mkdirSync(link);
        writeFileSync(join(link, "keep.txt"), "replaced-dir", "utf8");
        writeFileSync(opts.stdout.path, "", "utf8");
        return {
          exit_code: 1,
          timed_out: false,
          interrupted: false,
          spawn_error: null,
          wall_seconds: 0.01,
          stray_processes: null,
          kill_method: null,
          pid: null,
          ctrl_break: null,
          ctrl_break_winerror: null,
        };
      },
    };

    const output: PyDict = new Map<string, PyValue>([
      ["static_tests", []],
      ["dynamic_tests", [`${fx.expected}::test_dyn`]],
      ["positive_patch_file", "positive.patch"],
    ]);

    let threw = false;
    try {
      await acceptGatePre(fx.hub, fx.ts, fx.gateWs, fakeBaselineDeps(fx, shortLog), output, sabotagingPositiveDeps);
    } catch (err) {
      threw = /no longer a symbolic link/u.test(String(err));
    }
    expect(threw).toBe(true);
    // withScratch MUST NOT have removed the worktree after detachAll threw
    expect(observedScratch).not.toBe("");
    expect(existsSync(observedScratch)).toBe(true);
    expect(readFileSync(join(fx.repo, "ts", "node_modules", "thirdparty", "keep.txt"), "utf8")).toBe("must-stay");
    // acceptGatePre MUST have rolled back oracle, ref, contract base_sha, and gate workspace HEAD
    expect(fx.ts.has("oracle")).toBe(false);
    expect(gitRun(["rev-parse", "HEAD"], fx.gateWs)).toBe(newBase);
    const refCheck = spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/themis/oracle/t999-demo/v1"], {
      cwd: fx.repo,
      encoding: "utf8",
      windowsHide: true,
    });
    expect(refCheck.status).not.toBe(0);
    // Prune scratch worktree manually after verifying it was preserved
    spawnSync("git", ["worktree", "remove", "--force", observedScratch], { cwd: fx.repo, stdio: "ignore", windowsHide: true });
  });

  test("detects os.path.exists / os.path.isfile short-circuits in pytest output", () => {
    const osExistsLog = [
      "================================== FAILURES ===================================",
      "_______________________________ test_os_exists ________________________________",
      "tests/test_gate_t999_baseline.py:3: in test_os_exists",
      "    assert os.path.exists('missing.py')",
      "E   AssertionError: assert False",
      "E    +  where False = <built-in function _path_exists>('missing.py')",
      "=========================== short test summary info ===========================",
      "FAILED tests/test_gate_t999_baseline.py::test_os_exists - AssertionError: assert False",
      "============================== 1 failed in 0.05s ==============================",
    ].join("\n");
    expect(detectBaselineShortCircuits(osExistsLog, ["tests/test_gate_t999_baseline.py::test_os_exists"]).shortCircuited).toBe(true);

    const tmp = makeTempDir("t109-os-exists-");
    const logPath = join(tmp, "dyn.log");
    writeFileSync(logPath, osExistsLog, "utf8");
    const probs = dynamicPositiveProblems({ exit_code: 1, timed_out: false }, logPath, tmp);
    expect(probs.length).toBe(1);
    expect(probs[0]).toContain("短路");
  });
});

describe("B8 prompt wiring for gate-pre and audit-pre", () => {
  test("audit-pre prompt displays dynamic_tests without claiming static_tests is empty when dynamic_tests is present", () => {
    const root = makeTempDir("t109-prompt-audit-");
    const hub = new Hub(root);
    hub.ensure();
    mkdirSync(hub.taskDir("T109"), { recursive: true });
    mkdirSync(hub.taskDir("T109-4-audit-pre"), { recursive: true });
    writeFileSync(join(hub.taskDir("T109"), "brief.md"), "# Brief\n", "utf8");
    writeFileSync(join(hub.taskDir("T109-4-audit-pre"), "brief.md"), "# Audit\n", "utf8");

    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T109"],
      ["title", "G1"],
      ["base_head", "HEAD"],
      ["contract_task", "t109"],
      ["contract", new Map<string, PyValue>([["version", 1n]])],
      ["stages", new Map()],
      [
        "oracle",
        new Map<string, PyValue>([
          [
            "positive",
            new Map<string, PyValue>([
              ["tests", []],
              ["dynamic_tests", ["tests/test_gate_t109_baseline.py::test_dyn"]],
              ["patch", ".agent/mailbox/tasks/T109-3-gate-pre/evidence/positive-1.patch"],
              ["dynamic_log", ".agent/mailbox/tasks/T109-3-gate-pre/evidence/positive-dynamic-1.log"],
            ]),
          ],
        ]),
      ],
      ["gate_pre", new Map()],
      ["gate_post", new Map()],
      ["notes", []],
      ["audit_pre", new Map()],
      ["audit_post", new Map()],
      ["exec", new Map()],
      ["reworks", new Map()],
      ["audit_history", []],
    ]);

    const prompt = turnPrompt(hub, ts, "audit-sonnet", "T109-4-audit-pre", [], root);
    expect(prompt).toContain("tests/test_gate_t109_baseline.py::test_dyn");
    expect(prompt).toContain("positive-dynamic-1.log");
    expect(prompt).not.toContain("static_tests 是空的");
  });
});
