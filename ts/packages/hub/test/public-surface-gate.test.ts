// T110 G2: 合同公开契约面（public_surface）、哨兵补丁防脑补、签名缺口自动直退及运行时回归测试
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyKey, PyValue } from "@themis/base/pyjson";
import { acceptContract, acceptGatePre, bumpContractVersion, REAL_DEPS } from "@themis/hub/accept";
import { MAX_STAGE_REWORKS, STAGE_ORDER } from "@themis/hub/constants";
import { contractPaths } from "@themis/hub/contract";
import { Engine, REAL_ENGINE_DEPS } from "@themis/hub/engine";
import { renderLetter } from "@themis/hub/letters";
import { Hub, ledgerEvents } from "@themis/hub/mailbox";
import { normativeContractSha256 } from "@themis/hub/normative";
import { positiveCheck } from "@themis/hub/positive";
import { turnPrompt } from "@themis/hub/prompt";
import { REAL_EXEC_DEPS, startTombstoneReset, type ExecDeps } from "@themis/hub/runexec";
import { runPd } from "@themis/hub/runpd";
import {
  checkStubPatchInventedExports,
  gatePreSurfaceProblems,
  renderPublicSurfaceSection,
  upsertPublicSurfaceSection,
  validateContractPublicSurface,
  validateSignatureGaps,
} from "@themis/hub/surface";
import { guard, invalidateAfter, renderRoutineBrief, routineMoves } from "@themis/hub/taskstate";
import { analyzeExecConvergence } from "@themis/hub/tombstone";
import { maybePromoteGatePreTmpPatchForTurn, promoteGatePreTmpPatch, readDraftDeliverable } from "@themis/hub/turn";

await initFileAttributes();

const tempRoots: string[] = [];
afterEach(() => {
  while (tempRoots.length > 0) {
    rmSync(tempRoots.pop()!, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

function initBaseRepo(prefix = "themis-g2-"): { root: string; base: string; hub: Hub } {
  const root = makeTempDir(prefix);
  mkdirSync(join(root, "pkg"), { recursive: true });
  writeFileSync(join(root, "pkg", "base.ts"), "export function parseConfig(value: string): string { return value; }\n", "utf8");
  writeFileSync(join(root, "pkg", "base.py"), "def parseConfig(value):\n    return value\n", "utf8");
  writeFileSync(join(root, "README.md"), "# fixture\n", "utf8");
  writeFileSync(join(root, ".gitignore"), ".agent/\n", "utf8");
  git(root, "init", "-q");
  git(root, "config", "user.email", "t110@example.invalid");
  git(root, "config", "user.name", "t110");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  const base = git(root, "rev-parse", "HEAD");
  const hub = new Hub(root);
  hub.ensure();
  return { root, base, hub };
}

function makeSurfaceItem(overrides: Record<string, PyValue> = {}): PyDict {
  const item: PyDict = new Map<string, PyValue>([
    ["surface_id", "PS-1"],
    ["kind", "EXPORT_SYMBOL"],
    ["entry_path", "pkg/base.ts"],
    ["exact_signature", "export function parseConfig(value: string): string"],
  ]);
  for (const [k, v] of Object.entries(overrides)) item.set(k, v);
  return item;
}

function validContractMarkdown(baseSha: string, taskKey = "t110", gateTest = "tests/test_gate_t110_baseline.py"): string {
  return [
    `# TASK: ${taskKey}`,
    "",
    "## Identity",
    "- plan_version: 1",
    "- repository: fixture",
    `- base_sha: ${baseSha}`,
    "- risk_level: medium",
    "- authorized_actions: local_edit, local_test",
    "- integration_actions: local_branch, merge",
    "- executor: stepfun/step-5 · thinking high",
    "",
    "## Goal",
    "Freeze public API surface and verify end-to-end validation.",
    "",
    "## Non-goals",
    "- 不改动业务无关文件。",
    "",
    "## Repository facts",
    "- `pkg/base.ts` 已导出 `parseConfig`。",
    "",
    "## Scope",
    "- allowed_modified_files: `pkg/base.ts`",
    "- allowed_new_files: `pkg/new.ts`",
    "- allowed_deleted_files: 无",
    `- forbidden_paths: \`${gateTest.replace("_baseline.py", "_*.py")}\``,
    "- dependency_changes: forbidden",
    "",
    "## Behavior contract",
    "- 冻结 parseConfig 与 nextValue 的公开契约面签名。",
    "",
    "## Steps",
    "1. 按公开契约面落地实现并通过门禁。",
    "",
    "## Validation commands",
    `- G01（必要，基线应失败）：\`python -m pytest ${gateTest} -q\` · cwd：仓库根 · 超时：600s · 期望退出码：0`,
    "",
    "## Definition of done",
    "- D01：冻结 parseConfig 的公开签名；证据：G01；目的：防止门禁私自脑补 API",
    "",
    "## Stop conditions",
    "- 任一必跑验收命令连续失败且定位不明时停止。",
    "",
    "## Budget",
    "- max_attempts_total: 4",
    "- max_wall_seconds_per_attempt: 600",
    "- max_wall_seconds_total: 2400",
    "",
    "## Forbidden",
    "- 禁止修改门禁测试文件与锁定配置。",
    "",
    "## Report back",
    "- 按合同汇报每条 DoD 证据。",
    "",
  ].join("\n");
}

describe("B8.1 & B8.2: 合同 public_surface 校验、Markdown 同步与真实 derive-json/validate", () => {
  test("acceptContract 写入 ## Public surface（排在动态尾节前），经真实 derive-json/validate 通过，且正确处理 signature_gaps", async () => {
    const { root, base, hub } = initBaseRepo("themis-g2-accept-");
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T110"],
      ["contract_task", "t110"],
      ["title", "T110 public surface"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>()],
      ["auto_signature_rewinds", 1n],
      ["signature_gaps", [new Map<string, PyValue>([["dod_id", "D01"]])]],
      ["decisions", [new Map<string, PyValue>([["msg", "m-owner"], ["text", "同意按方案实施"]])]],
    ]);
    const item1 = makeSurfaceItem();
    const item2 = makeSurfaceItem({
      surface_id: "PS-2",
      entry_path: "pkg/new.ts",
      exact_signature: "export function nextValue(): number",
    });
    const output: PyDict = new Map<string, PyValue>([
      ["contract_md", validContractMarkdown(base)],
      ["surface_policy", "FROZEN_PUBLIC_SURFACE"],
      ["public_surface", [item1, item2]],
      ["gate_compat", [new Map<string, PyValue>([
        ["file", "tests/test_gate_t105_baseline.py"],
        ["test", "test_example"],
        ["old", "old_line"],
        ["new", "new_line"],
      ])]],
    ]);

    const problems = await acceptContract(hub, ts, output, REAL_DEPS);
    expect(problems).toEqual([]);

    const mdPath = join(root, ".agent", "plans", "t110.v1.md");
    const jsonPath = join(root, ".agent", "plans", "t110.v1.json");
    expect(existsSync(mdPath)).toBe(true);
    expect(existsSync(jsonPath)).toBe(true);

    const written = readFileSync(mdPath, "utf8");
    const expectedSection = renderPublicSurfaceSection("FROZEN_PUBLIC_SURFACE", [item1, item2]);
    expect((written.match(/^## Public surface$/gm) ?? []).length).toBe(1);
    expect(written).toContain(expectedSection.trimEnd());
    // 顺序约束：## Public surface 必须位于 ## 门禁推代对照 和 ## 站主决定 之前
    const psIdx = written.indexOf("## Public surface");
    const compatIdx = written.indexOf("## 门禁推代对照");
    const decisionIdx = written.indexOf("## 站主决定");
    expect(psIdx).toBeGreaterThan(0);
    expect(compatIdx).toBeGreaterThan(psIdx);
    expect(decisionIdx).toBeGreaterThan(compatIdx);

    const contract = ts.get("contract") as PyDict;
    const ps = contract.get("public_surface") as PyDict;
    expect(ps.get("policy")).toBe("FROZEN_PUBLIC_SURFACE");
    expect((ps.get("items") as PyDict[]).length).toBe(2);
    expect(ts.has("signature_gaps")).toBe(false);
    expect(ts.get("auto_signature_rewinds")).toBe(1n);

    const [validateCode] = await runPd(hub, ["validate", "t110.v1"]);
    expect(validateCode).toBe(0);

    const hashBefore = normativeContractSha256(written);
    const modifiedSig = written.replace(
      "export function parseConfig(value: string): string",
      "export function parseConfig(value: string, strict?: boolean): string",
    );
    expect(normativeContractSha256(modifiedSig)).not.toBe(hashBefore);
    expect(normativeContractSha256(`${written}\n## Rework\n非规范尾节\n`)).toBe(hashBefore);

    // bumpContractVersion 保留 public_surface
    expect(await bumpContractVersion(hub, ts)).toEqual([]);
    const bumpedContract = ts.get("contract") as PyDict;
    expect(bumpedContract.get("public_surface")).toEqual(ps);
  });

  test("acceptContract 核验失败时保留 signature_gaps 且不动 auto_signature_rewinds", async () => {
    const { base, hub } = initBaseRepo("themis-g2-fail-");
    const gaps = [new Map<string, PyValue>([["dod_id", "D01"]])];
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T110"],
      ["contract_task", "t110"],
      ["title", "T110"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>()],
      ["auto_signature_rewinds", 1n],
      ["signature_gaps", gaps],
    ]);
    const output: PyDict = new Map<string, PyValue>([
      ["contract_md", validContractMarkdown(base)],
      ["surface_policy", "FROZEN_PUBLIC_SURFACE"],
      ["public_surface", [makeSurfaceItem()]],
    ]);
    const failingDeps = { ...REAL_DEPS, budgetProblems: () => ["预算不足"] };
    const problems = await acceptContract(hub, ts, output, failingDeps);
    expect(problems).toEqual(["预算不足"]);
    expect(ts.get("signature_gaps")).toEqual(gaps);
    expect(ts.get("auto_signature_rewinds")).toBe(1n);
  });

  test("validateContractPublicSurface 完整拒绝面与旧合同兼容", () => {
    const { base, hub } = initBaseRepo("themis-g2-val-");
    const ts: PyDict = new Map<string, PyValue>([["base_head", base], ["contract", new Map<string, PyValue>()]]);
    const cj: PyDict = new Map<string, PyValue>([
      ["scope", new Map<string, PyValue>([["allowed_modified_files", ["pkg/mod.ts"]], ["allowed_new_files", ["pkg/new.ts"]]])],
    ]);

    // 历史缺省兼容
    expect(validateContractPublicSurface(hub, ts, "", cj, new Map())).toEqual([null, []]);

    // 只给一个字段 fail-closed
    for (const partial of [
      new Map<string, PyValue>([["surface_policy", "CLI_OR_HTTP_SURFACE"]]),
      new Map<string, PyValue>([["public_surface", []]]),
    ]) {
      const [norm, errs] = validateContractPublicSurface(hub, ts, "", cj, partial);
      expect(norm).toBeNull();
      expect(errs.length).toBe(1);
      expect(errs[0]).toContain("必须同时提供");
    }

    // 各种非法声明
    const badCases: PyDict[] = [
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", []]]),
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [makeSurfaceItem(), makeSurfaceItem()]]]),
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [makeSurfaceItem({ entry_path: "outside/foo.ts" })]]]),
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [makeSurfaceItem({ exact_signature: "export function f(): void { return 1; }" })]]]),
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [makeSurfaceItem({ exact_signature: "```ts\nexport function f(): void\n```" })]]]),
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [makeSurfaceItem({ exact_signature: "a\nb\nc\nd" })]]]),
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [makeSurfaceItem({ exact_signature: "export const x = 1" })]]]),
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [makeSurfaceItem({ surface_id: " PS-1" })]]]),
      new Map<string, PyValue>([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [makeSurfaceItem({ entry_path: "../escape.ts" })]]]),
    ];
    for (const bad of badCases) {
      const [norm, errs] = validateContractPublicSurface(hub, ts, "", cj, bad);
      expect(norm).toBeNull();
      expect(errs.length).toBeGreaterThan(0);
    }

    // 箭头函数类型 => 不是赋值，合法
    const arrowOk = validateContractPublicSurface(
      hub,
      ts,
      "",
      cj,
      new Map<string, PyValue>([
        ["surface_policy", "FROZEN_PUBLIC_SURFACE"],
        ["public_surface", [makeSurfaceItem({ exact_signature: "export function mapItem(fn: (x: string) => number): number" })]],
      ]),
    );
    expect(arrowOk[1]).toEqual([]);
    expect(arrowOk[0]?.get("policy")).toBe("FROZEN_PUBLIC_SURFACE");

    // upsertPublicSurfaceSection 幂等性
    const sec = renderPublicSurfaceSection("CLI_OR_HTTP_SURFACE", []);
    const once = upsertPublicSurfaceSection("# TASK\n\n## Public surface\nstale\n\n## Goal\nok\n", sec);
    expect(upsertPublicSurfaceSection(once, sec)).toBe(once);
    expect((once.match(/^## Public surface$/gm) ?? []).length).toBe(1);
    expect(once).not.toContain("stale");
  });
});

describe("B8.3 & B8.4: positiveCheck 防脑补、acceptGatePre 拒收与完整回滚", () => {
  test("checkStubPatchInventedExports 与 positiveCheck 精准区分冻结导出、基线导出、私有辅助与测试文件", async () => {
    const { root, base, hub } = initBaseRepo("themis-g2-stub-");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    writeFileSync(join(root, ".agent", "plans", "t110.v1.md"), "## Behavior contract\n- 冻结 parseConfig。\n", "utf8");
    writeFileSync(
      join(root, ".agent", "plans", "t110.v1.json"),
      JSON.stringify({ scope: { allowed_modified_files: ["pkg/base.ts"], allowed_new_files: ["pkg/new.ts", "pkg/new.py"], forbidden_paths: [] } }),
      "utf8",
    );
    const gateWs = join(root, "gate-ws");
    git(root, "worktree", "add", "-q", "--detach", gateWs, base);
    mkdirSync(join(gateWs, "tests"), { recursive: true });
    writeFileSync(join(gateWs, "tests", "test_gate_t110_baseline.py"), "def test_s():\n    assert True\n", "utf8");

    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T110"],
      ["contract_task", "t110"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>([
        ["key", "t110.v1"],
        ["version", 1n],
        ["public_surface", new Map<string, PyValue>([["policy", "FROZEN_PUBLIC_SURFACE"], ["items", [makeSurfaceItem()]]])],
      ])],
    ]);

    const badPatch = [
      "diff --git a/pkg/new.ts b/pkg/new.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/pkg/new.ts",
      "@@ -0,0 +1,4 @@",
      "+export function parseConfig(value: string): string { return value; }",
      "+export function parseConfigInternalHelper(value: string): string { return value; }",
      "+function localPrivateHelper(): number { return 1; }",
      "+export { localPrivateHelper as inventedAlias };",
      "",
    ].join("\n");
    writeFileSync(join(gateWs, "positive.patch"), badPatch, "utf8");

    const [probs, rec] = await positiveCheck(
      hub,
      ts,
      gateWs,
      new Map<string, PyValue>([
        ["static_tests", ["tests/test_gate_t110_baseline.py::test_s"]],
        ["positive_patch_file", "positive.patch"],
      ]),
    );
    expect(rec).toBeNull();
    expect(probs.length).toBe(2);
    expect(probs[0]).toContain("parseConfigInternalHelper");
    expect(probs[1]).toContain("inventedAlias");
    expect(probs.join("\n")).not.toContain("符号 parseConfig：");

    // EXISTING_ENTRYPOINTS_ONLY 同样扫描
    (ts.get("contract") as PyDict).set(
      "public_surface",
      new Map<string, PyValue>([["policy", "EXISTING_ENTRYPOINTS_ONLY"], ["items", []]]),
    );
    expect(checkStubPatchInventedExports(hub, ts, badPatch).length).toBe(2);

    // CLI_OR_HTTP_SURFACE 与旧合同不扫描
    (ts.get("contract") as PyDict).set(
      "public_surface",
      new Map<string, PyValue>([["policy", "CLI_OR_HTTP_SURFACE"], ["items", []]]),
    );
    expect(checkStubPatchInventedExports(hub, ts, badPatch)).toEqual([]);
    (ts.get("contract") as PyDict).delete("public_surface");
    expect(checkStubPatchInventedExports(hub, ts, badPatch)).toEqual([]);
  });

  test("acceptGatePre 拒收私造导出并走 rollbackAfterCommit 完整回滚，干净补丁则通过", async () => {
    const { root, base, hub } = initBaseRepo("themis-g2-gatepre-");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    writeFileSync(
      join(root, ".agent", "plans", "t999.v1.md"),
      `# TASK: t999\n\n## Identity\n- plan_version: 1\n- base_sha: ${base}\n\n## Public surface\n\n- surface_policy: FROZEN_PUBLIC_SURFACE\n- PS-1 [EXPORT_SYMBOL] \`pkg/new.py\`：\`def parseConfig(value)\`\n`,
      "utf8",
    );
    writeFileSync(
      join(root, ".agent", "plans", "t999.v1.json"),
      JSON.stringify({
        task_id: "t999",
        plan_version: 1,
        base_sha: base,
        scope: { allowed_modified_files: ["pkg/base.py"], allowed_new_files: ["pkg/new.py"], forbidden_paths: [] },
      }),
      "utf8",
    );
    const gateWs = join(root, "gate-ws");
    git(root, "worktree", "add", "-q", "--detach", gateWs, base);
    mkdirSync(join(gateWs, "tests"), { recursive: true });
    writeFileSync(
      join(gateWs, "tests", "test_gate_t999_baseline.py"),
      "from pathlib import Path\ndef test_static():\n    assert (Path(__file__).resolve().parents[1] / 'pkg' / 'new.py').is_file()\n",
      "utf8",
    );

    const logDir = join(root, ".agent", "runs", "t999", "baseline", "01");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(join(logDir, "G01.log"), "FAILED tests/test_gate_t999_baseline.py::test_static - AssertionError\n1 failed in 0.05s\n", "utf8");
    writeFileSync(
      join(logDir, "checks.json"),
      JSON.stringify({
        results: [{
          id: "G01",
          argv: ["python", "-m", "pytest", "tests/test_gate_t999_baseline.py", "-q"],
          exit_code: 1,
          timed_out: false,
          interrupted: false,
          spawn_error: null,
          log: "01/G01.log",
        }],
      }),
      "utf8",
    );

    const psItem = makeSurfaceItem({ entry_path: "pkg/new.py", exact_signature: "def parseConfig(value)" });
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T999"],
      ["contract_task", "t999"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>([
        ["version", 1n],
        ["key", "t999.v1"],
        ["md", ".agent/plans/t999.v1.md"],
        ["json", ".agent/plans/t999.v1.json"],
        ["dispatched", true],
        ["public_surface", new Map<string, PyValue>([["policy", "FROZEN_PUBLIC_SURFACE"], ["items", [psItem]]])],
      ])],
      ["workspaces", new Map<string, PyValue>([["gate", new Map<string, PyValue>([["path", gateWs], ["commit", "prev-commit"]])]])],
      ["oracle", new Map<string, PyValue>([["prev", true]])],
    ]);
    git(root, "update-ref", "refs/themis/oracle/t999/v1", base);

    const deps = {
      ...REAL_DEPS,
      revalidateContract: async () => [],
      runPd: async (_hub: Hub, args: readonly string[]): Promise<[number, string]> =>
        args[0] === "baseline" ? [0, "基线检查记录：.agent/runs/t999/baseline/01/checks.json\n"] : [0, ""],
    };

    // 1. 前置校验拦截（无任何 commit/ref 副作用）
    const preErr = await acceptGatePre(
      hub,
      ts,
      gateWs,
      deps,
      new Map<string, PyValue>([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"]]),
    );
    expect(preErr.length).toBeGreaterThan(0);
    expect(existsSync(join(root, ".agent", "plans", "t999.v2.md"))).toBe(false);

    // 2. 私造导出补丁 -> 提交后触发完整回滚
    const badPatch = [
      "diff --git a/pkg/new.py b/pkg/new.py",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/pkg/new.py",
      "@@ -0,0 +1,4 @@",
      "+def parseConfig(value):",
      "+    return value",
      "+def inventedExport(value):",
      "+    return value",
      "",
    ].join("\n");
    writeFileSync(join(gateWs, "positive.patch"), badPatch, "utf8");
    const rejected = await acceptGatePre(
      hub,
      ts,
      gateWs,
      deps,
      new Map<string, PyValue>([
        ["static_tests", ["tests/test_gate_t999_baseline.py::test_static"]],
        ["positive_patch_file", "positive.patch"],
        ["bound_surface_ids", ["PS-1"]],
      ]),
    );
    expect(rejected.join("\n")).toContain("inventedExport");
    expect((ts.get("oracle") as PyDict).get("prev")).toBe(true);
    expect(((ts.get("workspaces") as PyDict).get("gate") as PyDict).get("commit")).toBe("prev-commit");
    expect((ts.get("contract") as PyDict).get("version")).toBe(1n);
    expect(existsSync(join(root, ".agent", "plans", "t999.v2.md"))).toBe(false);
    expect(git(gateWs, "rev-parse", "HEAD")).toBe(base);
    expect(spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/themis/oracle/t999/v2"], { cwd: root }).status).not.toBe(0);

    // 3. 替换为仅含冻结导出与私有辅助的补丁 -> 正常通过
    const goodPatch = [
      "diff --git a/pkg/new.py b/pkg/new.py",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/pkg/new.py",
      "@@ -0,0 +1,4 @@",
      "+def parseConfig(value):",
      "+    return value",
      "+def _private_helper(value):",
      "+    return value",
      "",
    ].join("\n");
    writeFileSync(join(gateWs, "positive.patch"), goodPatch, "utf8");
    const accepted = await acceptGatePre(
      hub,
      ts,
      gateWs,
      deps,
      new Map<string, PyValue>([
        ["static_tests", ["tests/test_gate_t999_baseline.py::test_static"]],
        ["positive_patch_file", "positive.patch"],
        ["bound_surface_ids", ["PS-1"]],
      ]),
    );
    expect(accepted).toEqual([]);
    expect((ts.get("oracle") as PyDict).get("locked")).toBe(true);
  });
});

describe("B8.5–B8.7: validateSignatureGaps、workerJob 阻塞分支与 Engine.route 自动直退闭环", () => {
  test("workerJob 对合法 BLOCKED_SIGNATURE_GAP（阻塞与交付）落档证据、清 oracle、投递协调人，对伪造缺口重交一次后标 failed", async () => {
    const { root, base, hub } = initBaseRepo("themis-g2-worker-");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    writeFileSync(
      join(root, ".agent", "plans", "t999.v1.md"),
      `# TASK: t999\n\n## Identity\n- plan_version: 1\n- base_sha: ${base}\n\n## Definition of done\n- D01：冻结 parseConfig 的公开签名\n`,
      "utf8",
    );
    writeFileSync(
      join(root, ".agent", "plans", "t999.v1.json"),
      JSON.stringify({ definition_of_done: [{ id: "D01", text: "冻结 parseConfig 的公开签名" }] }),
      "utf8",
    );
    const gateWs = join(root, "gate-ws");
    git(root, "worktree", "add", "-q", "--detach", gateWs, base);
    mkdirSync(hub.taskDir("T999-3-gate-pre"), { recursive: true });
    writeFileSync(join(hub.taskDir("T999-3-gate-pre"), "brief.md"), "brief", "utf8");

    const gap: PyDict = new Map<string, PyValue>([
      ["dod_id", "D01"],
      ["normative_quote", "冻结 parseConfig 的公开签名"],
      ["missing_aspect", "EXPORT_NAME"],
      ["target_path_hint", "pkg/base.ts"],
      ["gap_detail", "合同未给出可测导出函数的精确签名"],
    ]);

    for (const letterType of ["阻塞", "交付"] as const) {
      const ts: PyDict = new Map<string, PyValue>([
        ["task", "T999"],
        ["status", "active"],
        ["tier", "L2"],
        ["contract_task", "t999"],
        ["title", "T999"],
        ["base_head", base],
        ["contract", new Map<string, PyValue>([["version", 1n], ["key", "t999.v1"], ["md", ".agent/plans/t999.v1.md"]])],
        ["workspaces", new Map<string, PyValue>([["gate", new Map<string, PyValue>([["path", gateWs]])]])],
        ["stages", new Map<string, PyValue>(STAGE_ORDER.map((s) => [s, new Map<string, PyValue>([["status", s === "3-gate-pre" ? "assigned" : "idle"]])]))],
        ["reworks", new Map<string, PyValue>()],
        ["notes", []],
        ["oracle", new Map<string, PyValue>([["locked", true]])],
      ]);
      const state: PyDict = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T999", ts]])]]);
      await hub.saveState(state);

      const output: PyDict = new Map<string, PyValue>([
        ["gate_pre_status", "BLOCKED_SIGNATURE_GAP"],
        ["signature_gaps", [gap]],
        ["letter", new Map<string, PyValue>([
          ["type", letterType],
          ["in_reply_to", "none"],
          ["摘要", "发现签名缺口"],
          ["提交", "无"],
          ["验证", "已核对合同"],
          ["偏离", "无"],
          ["需协调人决定", "无"],
          ["证据", "无"],
        ])],
      ]);
      const inPath = join(hub.inbox("gate-sonnet"), `msg-${letterType}.md`);
      writeFileSync(
        inPath,
        renderLetter(
          new Map([["msg-id", `msg-${letterType}`], ["from", "womovie-c8"], ["to", "gate-sonnet"], ["task-id", "T999-3-gate-pre"], ["in-reply-to", "none"], ["type", "开工"]]),
          new Map<string, PyValue>([["摘要", "开工"]]),
        ),
        "utf8",
      );
      let verifyCalled = false;
      const runner = {
        turnLimit: null as number | null,
        async run() {
          return new Map<string, PyValue>([["turn_id", `t-${letterType}`], ["turn_dir", join(root, `t-${letterType}`)], ["violations", []], ["output", output]]);
        },
      };
      const engine = new Engine(hub, runner as never, "T999", { ...REAL_ENGINE_DEPS, rolePrompt: () => "role" });
      engine.verifyDelivery = async () => { verifyCalled = true; return ["should not run"]; };
      await engine.workerJob(state, "gate-sonnet", [inPath]);

      expect(verifyCalled).toBe(false);
      const saved = hub.loadState().tasks().get("T999") as PyDict;
      expect(saved.get("signature_gaps")).toEqual([gap]);
      expect((saved.get("oracle") as PyDict).has("locked")).toBe(false);
      const st = (saved.get("stages") as PyDict).get("3-gate-pre") as PyDict;
      expect(st.get("status")).toBe("paused");
      expect(st.get("last_letter")).toBe("阻塞");
      expect(String((st.get("fields") as PyDict).get("内核核验"))).toContain("已核实 1 处公开契约面签名缺口（signature_gaps）");
    }

    // 伪造缺口 -> 同一会话重交一次，仍失败 -> failed 且不设 signature_gaps
    const tsBad: PyDict = new Map<string, PyValue>([
      ["task", "T999"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract_task", "t999"],
      ["title", "T999"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>([["version", 1n], ["key", "t999.v1"], ["md", ".agent/plans/t999.v1.md"]])],
      ["workspaces", new Map<string, PyValue>([["gate", new Map<string, PyValue>([["path", gateWs]])]])],
      ["stages", new Map<string, PyValue>(STAGE_ORDER.map((s) => [s, new Map<string, PyValue>([["status", s === "3-gate-pre" ? "assigned" : "idle"]])]))],
      ["reworks", new Map<string, PyValue>()],
      ["notes", []],
      ["oracle", new Map<string, PyValue>()],
    ]);
    const stateBad: PyDict = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T999", tsBad]])]]);
    await hub.saveState(stateBad);
    const badGap: PyDict = new Map<PyKey, PyValue>([...gap, ["dod_id", "D99"]]);
    const badOut = new Map<string, PyValue>([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [badGap]]]);
    let runCalls = 0;
    const badRunner = {
      turnLimit: null as number | null,
      async run() {
        runCalls += 1;
        return new Map<string, PyValue>([["turn_id", `bad-${runCalls}`], ["turn_dir", join(root, `bad-${runCalls}`)], ["violations", []], ["output", badOut]]);
      },
    };
    const badIn = join(hub.inbox("gate-sonnet"), "msg-bad.md");
    writeFileSync(
      badIn,
      renderLetter(
        new Map([["msg-id", "msg-bad"], ["from", "womovie-c8"], ["to", "gate-sonnet"], ["task-id", "T999-3-gate-pre"], ["in-reply-to", "none"], ["type", "开工"]]),
        new Map<string, PyValue>([["摘要", "开工"]]),
      ),
      "utf8",
    );
    const badEngine = new Engine(hub, badRunner as never, "T999", { ...REAL_ENGINE_DEPS, rolePrompt: () => "role" });
    await badEngine.workerJob(stateBad, "gate-sonnet", [badIn]);
    expect(runCalls).toBe(2);
    const savedBad = hub.loadState().tasks().get("T999") as PyDict;
    expect(savedBad.has("signature_gaps")).toBe(false);
    const stBad = (savedBad.get("stages") as PyDict).get("3-gate-pre") as PyDict;
    expect(stBad.get("status")).toBe("failed");
    expect(stBad.get("redelivered")).toBe(true);
    expect(String((stBad.get("fields") as PyDict).get("内核核验"))).toContain("未通过");
  });

  test("Engine.route 自动直退 2-contract、busy guard 拒收不计数、第 2 次唤醒协调端、1-plan 重置", async () => {
    const { base, hub } = initBaseRepo("themis-g2-route-");
    const gap: PyDict = new Map<string, PyValue>([
      ["dod_id", "D01"],
      ["normative_quote", "冻结 parseConfig 的公开签名"],
      ["missing_aspect", "EXPORT_NAME"],
      ["target_path_hint", "pkg/base.ts"],
      ["gap_detail", "合同未给出可测导出函数的精确签名"],
    ]);
    const stages = new Map<string, PyValue>(STAGE_ORDER.map((s) => [s, new Map<string, PyValue>([["status", s === "2-contract" ? "assigned" : s === "3-gate-pre" ? "paused" : "idle"]])]));
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T999"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract_task", "t999"],
      ["base_head", base],
      ["signature_gaps", [gap]],
      ["stages", stages],
      ["reworks", new Map<string, PyValue>([["2-contract", BigInt(MAX_STAGE_REWORKS - 1)]])],
      ["notes", []],
      ["oracle", new Map<string, PyValue>()],
      ["contract", new Map<string, PyValue>()],
      ["exec", new Map<string, PyValue>()],
      ["jev", new Map<string, PyValue>()],
      ["audit_pre", new Map<string, PyValue>([["fails", 0n]])],
    ]);
    const state: PyDict = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T999", ts]])]]);
    const letter = renderLetter(
      new Map([["msg-id", "g1"], ["from", "gate-sonnet"], ["to", "womovie-c8"], ["task-id", "T999-3-gate-pre"], ["in-reply-to", "none"], ["type", "阻塞"]]),
      new Map<string, PyValue>([["摘要", "签名缺口"]]),
    );
    const engine = new Engine(hub, null, "T999", REAL_ENGINE_DEPS);

    // 2-contract 忙态时 guard 拒收，不递增计数、不记事件
    const [busyOk, busyWhy] = await engine.route(state, ts, ["g1.md"], [letter]);
    expect(busyOk).toBe(false);
    expect(busyWhy).toContain("正在进行");
    expect(ts.has("auto_signature_rewinds")).toBe(false);

    // 改为 delivered 后首次自动直退成功（即使 reworks 已达 MAX_STAGE_REWORKS - 1）
    (stages.get("2-contract") as PyDict).set("status", "delivered");
    const [ok, why] = await engine.route(state, ts, ["g1.md"], [letter]);
    expect(ok).toBe(true);
    expect(why).toBeNull();
    expect(ts.get("auto_signature_rewinds")).toBe(1n);
    expect(ledgerEvents(hub).some((e) => e instanceof Map && e.get("event") === "route.signature_gap_rewind")).toBe(true);
    const brief = readFileSync(join(hub.taskDir("T999-2-contract"), "brief.md"), "utf8");
    expect(brief).toContain("## 返工的原因：战前门禁核实发现公开契约面签名缺口");
    expect(brief).toContain("引用合同原文：冻结 parseConfig 的公开签名");

    // 同一版规划第 2 次停止代办并唤醒协调端
    const [moves2, reason2] = routineMoves([letter], ts);
    expect(moves2).toEqual([]);
    expect(reason2).toBe("战前门禁在同一版规划下第 2 次上报合同签名缺口，交协调人分诊（防 2-contract ↔ 3-gate-pre 乒乓循环）");

    // 1-plan 重交后清空两个键，再次允许首次自动直退
    invalidateAfter(ts, "1-plan");
    expect(ts.has("signature_gaps")).toBe(false);
    expect(ts.has("auto_signature_rewinds")).toBe(false);
  });
});

describe("运行时修复验证：tmp/positive.patch 安全同步与 P2 断链重置收敛窗口重置", () => {
  test("promoteGatePreTmpPatch 将 tmp/positive.patch 免转录同步到工作目录根，并拒绝符号链接/超限/BLOCKED_SIGNATURE_GAP", () => {
    const root = makeTempDir("themis-g2-promo-");
    const tmpDir = join(root, "tmp");
    const wsDir = join(root, "src");
    const draftDir = join(root, "draft");
    mkdirSync(tmpDir, { recursive: true });
    mkdirSync(wsDir, { recursive: true });
    mkdirSync(draftDir, { recursive: true });

    const patchBytes = "diff --git a/pkg/a.ts b/pkg/a.ts\n--- /dev/null\n+++ b/pkg/a.ts\n@@ -0,0 +1 @@\n+export const x = 1;\n";
    writeFileSync(join(tmpDir, "positive.patch"), patchBytes, "utf8");

    // 1. 正常同步（工作区原无文件）
    const res1 = promoteGatePreTmpPatch(tmpDir, wsDir, draftDir, { srcPatchWrittenInTurn: false });
    expect(res1.promoted).toBe(true);
    expect(readFileSync(join(wsDir, "positive.patch"), "utf8")).toBe(patchBytes);

    // 2. 本回合 fs_write 写入更新内容后不被旧 tmp 覆盖
    const newerPatch = patchBytes + "+export const y = 2;\n";
    writeFileSync(join(wsDir, "positive.patch"), newerPatch, "utf8");
    const future = new Date(Date.now() + 5000);
    utimesSync(join(wsDir, "positive.patch"), future, future);
    const res2 = promoteGatePreTmpPatch(tmpDir, wsDir, draftDir, { srcPatchWrittenInTurn: true });
    expect(res2.promoted).toBe(false);
    expect(res2.reason).toBe("src_newer");
    expect(readFileSync(join(wsDir, "positive.patch"), "utf8")).toBe(newerPatch);

    // 3. BLOCKED_SIGNATURE_GAP 不做同步
    writeFileSync(join(draftDir, "gate-pre.json"), JSON.stringify({ gate_pre_status: "BLOCKED_SIGNATURE_GAP" }), "utf8");
    const res3 = promoteGatePreTmpPatch(tmpDir, wsDir, draftDir, { srcPatchWrittenInTurn: false });
    expect(res3.promoted).toBe(false);
    expect(res3.reason).toBe("blocked_signature_gap");
    rmSync(join(draftDir, "gate-pre.json"));

    // 4. 空文件拒绝
    writeFileSync(join(tmpDir, "positive.patch"), "", "utf8");
    expect(promoteGatePreTmpPatch(tmpDir, wsDir, draftDir).reason).toBe("empty");

    // 5. 符号链接源拒绝（若当前系统允许建文件符号链接）
    const secretFile = join(root, "secret.txt");
    writeFileSync(secretFile, "SECRET", "utf8");
    rmSync(join(tmpDir, "positive.patch"));
    let symlinkCreated = false;
    try {
      symlinkSync(secretFile, join(tmpDir, "positive.patch"));
      symlinkCreated = true;
    } catch {
      // Windows 未开开发者模式时跳过 symlink 创建
    }
    if (symlinkCreated) {
      const resSym = promoteGatePreTmpPatch(tmpDir, wsDir, draftDir, { srcPatchWrittenInTurn: false });
      expect(resSym.promoted).toBe(false);
      expect(resSym.reason).toBe("source_symlink");
    }
  });

  test("ORACLE_RESET_WITH_TOMBSTONE 重置收敛统计窗口：重置后首轮 attempt 不再被旧 attempt 拖入强制二次清零", async () => {
    const { root, base, hub } = initBaseRepo("themis-p2-window-");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    const planMd = validContractMarkdown(base, "t110");
    writeFileSync(join(root, ".agent", "plans", "t110.v1.md"), planMd, "utf8");
    writeFileSync(join(root, ".agent", "plans", "t110.v3.md"), planMd.replace("- plan_version: 1", "- plan_version: 3"), "utf8");

    const runsDir = join(root, ".agent", "runs", "t110");
    const writeAttempt = (name: string, planVer: number, results: Array<Record<string, unknown>>, patch: string) => {
      const dir = join(runsDir, name);
      mkdirSync(join(dir, "checks", "01"), { recursive: true });
      writeFileSync(join(dir, "meta.json"), JSON.stringify({ plan_version: planVer }), "utf8");
      writeFileSync(join(dir, "state.json"), JSON.stringify({ state: "REVISE" }), "utf8");
      writeFileSync(join(dir, "checks", "01", "checks.json"), JSON.stringify({ results }), "utf8");
      writeFileSync(join(dir, "scope.json"), JSON.stringify({ violations: [] }), "utf8");
      writeFileSync(join(dir, "candidate.patch"), patch, "utf8");
      return dir;
    };

    writeAttempt("attempt-001", 1, [{ id: "G01", status: "failed" }, { id: "V01", status: "failed" }], "+a\n");
    writeAttempt("attempt-002", 2, [{ id: "G01", status: "failed" }, { id: "V01", status: "passed" }], "+ab\n");
    const a3Dir = writeAttempt("attempt-003", 3, [{ id: "G01", status: "failed" }, { id: "V01", status: "passed" }], "+abc\n");

    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T110"],
      ["contract_task", "t110"],
      ["status", "active"],
      ["tier", "L2"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>([
        ["version", 3n],
        ["written_version", 1n],
        ["key", "t110.v3"],
        ["md", ".agent/plans/t110.v3.md"],
        ["json", ".agent/plans/t110.v3.json"],
        ["dispatched", true],
      ])],
      ["oracle", new Map<string, PyValue>([["sha", base], ["files", ["tests/test_gate_t110_baseline.py"]]])],
      ["exec", new Map<string, PyValue>([["run_dir", a3Dir], ["check_ok", false], ["attempts_left", 7n]])],
      ["rework_chain", [new Map<string, PyValue>([["from", "attempt-002"], ["commit", base], ["contract", "t110.v3"]])]],
      ["pending_tombstone", new Map<string, PyValue>([
        ["schema_version", "themis.tombstone.v1"],
        ["task_id", "T110"],
        ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
        ["falsified_approaches", [new Map<string, PyValue>([
          ["attempt", "attempt-003"], ["failed_check_id", "G01"], ["what_was_tried", "旧尝试超时"], ["evidence_quote", "failed"],
        ])]],
        ["overlooked_repo_anchors", []],
      ])],
      ["stages", new Map<string, PyValue>(STAGE_ORDER.map((s) => [s, new Map<string, PyValue>([["status", s === "5-exec" ? "failed" : "delivered"]])]))],
      ["audit_post", new Map<string, PyValue>()],
    ]);

    // 重置前：统计到 3 轮失败
    expect(analyzeExecConvergence(hub, ts).failedCheckAttempts).toBe(3);

    const fakeExecDeps: ExecDeps = {
      ...REAL_EXEC_DEPS,
      revalidateContract: async () => [],
      runPd: async () => [0, ""],
    };
    const err = await startTombstoneReset(hub, ts, fakeExecDeps);
    expect(err).toBeNull();
    expect(ts.has("tombstone_reset")).toBe(true);

    // 重置后新跑首轮 attempt-004（v4），即使 V01 也未通过，也不应与重置前的 attempt-003 比较成回归或 >=2 次失败！
    const a4Dir = writeAttempt("attempt-004", 4, [{ id: "G01", status: "failed" }, { id: "V01", status: "failed" }], "+fresh1\n");
    (ts.get("exec") as PyDict).set("run_dir", a4Dir);
    const convAfterReset = analyzeExecConvergence(hub, ts);
    expect(convAfterReset.failedCheckAttempts).toBe(1);
    expect(convAfterReset.hasRegression).toBe(false);
    expect(convAfterReset.identicalToPrevious).toBe(false);
    // 普通返工应直接放行，无需再交 draft/tombstone.json
    const guardErr = guard(
      ts,
      new Map([["type", "返工"], ["to", "exec-step"], ["task-id", "T110-5-exec"]]),
      { repo: root },
    );
    expect(guardErr).toBeNull();

    // 若重置后继续第 2 轮 attempt-005（v5）仍失败，此时新窗口内累计 2 轮，门槛重新生效
    const a5Dir = writeAttempt("attempt-005", 5, [{ id: "G01", status: "failed" }, { id: "V01", status: "failed" }], "+fresh2\n");
    (ts.get("exec") as PyDict).set("run_dir", a5Dir);
    expect(analyzeExecConvergence(hub, ts).failedCheckAttempts).toBe(2);
    const guardErr2 = guard(
      ts,
      new Map([["type", "返工"], ["to", "exec-step"], ["task-id", "T110-5-exec"]]),
      { repo: root },
    );
    expect(guardErr2).toContain("draft/tombstone.json");
  });

  test("对抗自审回归：签名缺口重交成功记 delivery.retried ok=true、gate-pre 正常交付清陈旧 signature_gaps、提问信不误触发自动直退", async () => {
    const { root, base, hub } = initBaseRepo("themis-g2-adv-");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    writeFileSync(
      join(root, ".agent", "plans", "t998.v1.md"),
      `# TASK: t998\n\n## Identity\n- plan_version: 1\n- base_sha: ${base}\n\n## Definition of done\n- D01：冻结 parseConfig 的公开签名\n`,
      "utf8",
    );
    writeFileSync(
      join(root, ".agent", "plans", "t998.v1.json"),
      JSON.stringify({ task_id: "t998", plan_version: 1, base_sha: base, definition_of_done: [{ id: "D01", text: "冻结 parseConfig 的公开签名" }] }),
      "utf8",
    );
    const gateWs = join(root, "gate-ws");
    git(root, "worktree", "add", "-q", "--detach", gateWs, base);
    mkdirSync(hub.taskDir("T998-3-gate-pre"), { recursive: true });
    writeFileSync(join(hub.taskDir("T998-3-gate-pre"), "brief.md"), "brief", "utf8");

    const validGap: PyDict = new Map<string, PyValue>([
      ["dod_id", "D01"],
      ["normative_quote", "冻结 parseConfig 的公开签名"],
      ["missing_aspect", "EXPORT_NAME"],
      ["target_path_hint", "pkg/base.ts"],
      ["gap_detail", "合同尚未给出可测函数的完整公开签名"],
    ]);
    const badGap: PyDict = new Map<PyKey, PyValue>([...validGap, ["dod_id", "D99"]]);

    // 1. 提问信不得被 routineMoves 误触发自动直退 2-contract
    const qLetter = renderLetter(
      new Map([["msg-id", "q1"], ["from", "gate-sonnet"], ["to", "womovie-c8"], ["task-id", "T998-3-gate-pre"], ["in-reply-to", "none"], ["type", "提问"]]),
      new Map<string, PyValue>([["摘要", "提问"], ["提交", "无"], ["验证", "无"], ["偏离", "无"], ["需协调人决定", "无"], ["下游须知", "无"], ["证据", "无"]]),
    );
    const [qMoves, qReason] = routineMoves([qLetter], new Map<string, PyValue>([["signature_gaps", [validGap]]]));
    expect(qMoves).toEqual([]);
    expect(qReason).toContain("提问");

    // 2. 第 1 次 BLOCKED_SIGNATURE_GAP 伪造 -> redeliver -> 第 2 次合法 -> delivery.retried 记 ok=true
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T998"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract_task", "t998"],
      ["title", "T998"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>([["version", 1n], ["key", "t998.v1"], ["md", ".agent/plans/t998.v1.md"], ["json", ".agent/plans/t998.v1.json"]])],
      ["workspaces", new Map<string, PyValue>([["gate", new Map<string, PyValue>([["path", gateWs]])]])],
      ["stages", new Map<string, PyValue>(STAGE_ORDER.map((s) => [s, new Map<string, PyValue>([["status", s === "3-gate-pre" ? "assigned" : "idle"]])]))],
      ["reworks", new Map<string, PyValue>()],
      ["notes", []],
      ["oracle", new Map<string, PyValue>()],
    ]);
    const state: PyDict = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T998", ts]])]]);
    await hub.saveState(state);
    let calls = 0;
    const retryRunner = {
      turnLimit: null as number | null,
      async run() {
        calls += 1;
        const out = new Map<string, PyValue>([
          ["gate_pre_status", "BLOCKED_SIGNATURE_GAP"],
          ["signature_gaps", [calls === 1 ? badGap : validGap]],
        ]);
        return new Map<string, PyValue>([["turn_id", `retry-${calls}`], ["turn_dir", join(root, `retry-${calls}`)], ["violations", []], ["output", out]]);
      },
    };
    const in1 = join(hub.inbox("gate-sonnet"), "m-retry.md");
    writeFileSync(
      in1,
      renderLetter(
        new Map([["msg-id", "m-retry"], ["from", "womovie-c8"], ["to", "gate-sonnet"], ["task-id", "T998-3-gate-pre"], ["in-reply-to", "none"], ["type", "开工"]]),
        new Map<string, PyValue>([["摘要", "开工"]]),
      ),
      "utf8",
    );
    const engine = new Engine(hub, retryRunner as never, "T998", { ...REAL_ENGINE_DEPS, rolePrompt: () => "role" });
    await engine.workerJob(state, "gate-sonnet", [in1]);
    expect(calls).toBe(2);
    const retriedEvents = ledgerEvents(hub).filter((e): e is PyDict => e instanceof Map && e.get("event") === "delivery.retried");
    expect(retriedEvents.length).toBe(1);
    expect(retriedEvents[0]?.get("ok")).toBe(true);
    expect((hub.loadState().tasks().get("T998") as PyDict).has("signature_gaps")).toBe(true);

    // 3. 若协调端手动重派 3-gate-pre 并正常交付通过，陈旧 signature_gaps 必须被清除
    const okOut = new Map<string, PyValue>([
      ["letter", new Map<string, PyValue>([
        ["type", "交付"], ["in_reply_to", "m-ok"], ["摘要", "正常交付"], ["提交", "无"], ["验证", "通过"],
        ["偏离", "无"], ["需协调人决定", "无"], ["下游须知", "无"], ["证据", "无"],
      ])],
      ["report", "ok"],
      ["state", "ok"],
    ]);
    const okRunner = {
      turnLimit: null as number | null,
      async run() {
        return new Map<string, PyValue>([["turn_id", "ok-1"], ["turn_dir", join(root, "ok-1")], ["violations", []], ["output", okOut]]);
      },
    };
    const in2 = join(hub.inbox("gate-sonnet"), "m-ok.md");
    writeFileSync(
      in2,
      renderLetter(
        new Map([["msg-id", "m-ok"], ["from", "womovie-c8"], ["to", "gate-sonnet"], ["task-id", "T998-3-gate-pre"], ["in-reply-to", "none"], ["type", "返工"]]),
        new Map<string, PyValue>([["摘要", "重跑"]]),
      ),
      "utf8",
    );
    const okEngine = new Engine(hub, okRunner as never, "T998", { ...REAL_ENGINE_DEPS, rolePrompt: () => "role" });
    okEngine.verifyDelivery = async () => [];
    await okEngine.workerJob(hub.loadState(), "gate-sonnet", [in2]);
    expect((hub.loadState().tasks().get("T998") as PyDict).has("signature_gaps")).toBe(false);
  });

  test("对抗自审回归 #2：围栏代码块隔离、多行/现代 TS 导出扫描、严格 B3.3 非 DoD 泄露、空规范正文 fail-closed 与提问不误触缺口分支", async () => {
    const { root, base, hub } = initBaseRepo("themis-g2-adv2-");
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });

    // 1. 围栏代码块内的 ## Public surface 绝不能被 upsertPublicSurfaceSection 破坏，也不得骗过 gatePreSurfaceProblems
    const mdWithFence = [
      "# TASK: t997",
      "",
      "## Behavior contract",
      "示例格式如下：",
      "```markdown",
      "## Public surface",
      "- PS-99 [EXPORT_SYMBOL] `pkg/fake.ts`：`export function fake(): void`",
      "```",
      "- 真实行为条款：必须保留这一行，且导出 `parseConfig`。",
      "",
      "## Definition of done",
      "- D01：此处顺口提到 proseOnlySymbol 也不得放行未冻结导出",
      "",
      "## Rework",
      "```markdown",
      "## Public surface",
      "- PS-88 [EXPORT_SYMBOL] `pkg/rework.ts`：`export function reworkFake(): void`",
      "```",
      "- PS-88 [EXPORT_SYMBOL] `pkg/rework.ts`：`export function reworkFake(): void`",
      "",
    ].join("\n");
    const realSection = renderPublicSurfaceSection("FROZEN_PUBLIC_SURFACE", [makeSurfaceItem()]);
    const upserted = upsertPublicSurfaceSection(mdWithFence, realSection);
    expect(upserted).toContain("- 真实行为条款：必须保留这一行，且导出 `parseConfig`。");
    expect(upserted).toContain("```markdown\n## Public surface");
    expect(upsertPublicSurfaceSection(upserted, realSection)).toBe(upserted);

    writeFileSync(join(root, ".agent", "plans", "t997.v1.md"), mdWithFence, "utf8");
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T997"],
      ["contract_task", "t997"],
      ["base_head", base],
      ["contract", new Map<string, PyValue>([
        ["version", 1n],
        ["key", "t997.v1"],
        ["md", ".agent/plans/t997.v1.md"],
        ["public_surface", new Map<string, PyValue>([["policy", "FROZEN_PUBLIC_SURFACE"], ["items", [makeSurfaceItem()]]])],
      ])],
    ]);
    // 围栏里的 PS-99 与动态尾节 ## Rework 里的 PS-88 均不能通过 bound_surface_ids 校验
    expect(gatePreSurfaceProblems(hub, ts, new Map<string, PyValue>([["bound_surface_ids", ["PS-99"]]])).join("\n")).toContain("PS-99");
    expect(gatePreSurfaceProblems(hub, ts, new Map<string, PyValue>([["bound_surface_ids", ["PS-88"]]])).join("\n")).toContain("PS-88");

    // 2. 有 ## Behavior contract 时，严格遵守 B3.3：仅出现在 ## Definition of done 的词不得放行未冻结导出
    const dodLeakPatch = [
      "diff --git a/pkg/new.ts b/pkg/new.ts",
      "--- /dev/null",
      "+++ b/pkg/new.ts",
      "@@ -0,0 +1,2 @@",
      "+export function parseConfig(value: string): string { return value; }",
      "+export function proseOnlySymbol(): void {}",
      "",
    ].join("\n");
    const dodViolations = checkStubPatchInventedExports(hub, ts, dodLeakPatch);
    expect(dodViolations.length).toBe(1);
    expect(dodViolations[0]).toContain("proseOnlySymbol");

    // 3. 多行 export { ... }、上下文追加 export { ... }、export default function/class、function*、const enum、abstract class、declare、export * as ns
    // 先在基线提交一个含多行 export { baseMultiline } 的文件，验证基线多行导出不误报
    writeFileSync(join(root, "pkg", "multi.ts"), "const baseMultiline = 1;\nexport {\n  baseMultiline,\n};\n", "utf8");
    git(root, "add", "pkg/multi.ts");
    git(root, "commit", "-q", "-m", "add multi.ts");
    const base2 = git(root, "rev-parse", "HEAD");
    ts.set("base_head", base2);

    const modernPatch = [
      "diff --git a/pkg/multi.ts b/pkg/multi.ts",
      "--- a/pkg/multi.ts",
      "+++ b/pkg/multi.ts",
      "@@ -1,4 +1,6 @@",
      " const baseMultiline = 1;",
      "+const extra = 2;",
      " export {",
      "   baseMultiline,",
      "+  extra as inventedInExistingList,",
      " };",
      "diff --git a/pkg/new.ts b/pkg/new.ts",
      "--- /dev/null",
      "+++ b/pkg/new.ts",
      "@@ -0,0 +1,12 @@",
      "+export {",
      "+  localA as inventedMultiA, // inline comment",
      "+  type InventedMultiType,",
      "+};",
      "+export default function inventedDefaultFn(): void {}",
      "+export default class InventedDefaultClass {}",
      "+export function* inventedGen(): Generator<number> { yield 1; }",
      "+export const enum InventedConstEnum { A = 1 }",
      "+export abstract class InventedAbstract {}",
      "+export declare function inventedDeclare(): void;",
      "+export * as inventedNs from './base';",
      "",
    ].join("\n");
    const modernViolations = checkStubPatchInventedExports(hub, ts, modernPatch);
    const joinedModern = modernViolations.join("\n");
    for (const sym of [
      "inventedInExistingList",
      "inventedMultiA",
      "InventedMultiType",
      "inventedDefaultFn",
      "InventedDefaultClass",
      "inventedGen",
      "InventedConstEnum",
      "InventedAbstract",
      "inventedDeclare",
      "inventedNs",
    ]) {
      expect(joinedModern).toContain(sym);
    }
    expect(joinedModern).not.toContain("baseMultiline");

    // 4. 合同 .md 存在但规范正文为空（全为动态尾节）时 validateSignatureGaps 必须 fail-closed，且拒绝空白/尾斜杠 target_path_hint
    writeFileSync(join(root, ".agent", "plans", "t996.v1.md"), "## Rework\n只有动态尾节的内容文本\n", "utf8");
    writeFileSync(join(root, ".agent", "plans", "t996.v1.json"), JSON.stringify({ definition_of_done: [{ id: "D01", text: "ok" }] }), "utf8");
    const tsEmptyNorm: PyDict = new Map<string, PyValue>([
      ["task", "T996"],
      ["contract_task", "t996"],
      ["base_head", base2],
      ["contract", new Map<string, PyValue>([["version", 1n], ["key", "t996.v1"], ["md", ".agent/plans/t996.v1.md"], ["json", ".agent/plans/t996.v1.json"]])],
    ]);
    const [emptyRes, emptyErrs] = validateSignatureGaps(
      hub,
      tsEmptyNorm,
      new Map<string, PyValue>([
        ["gate_pre_status", "BLOCKED_SIGNATURE_GAP"],
        ["signature_gaps", [new Map<string, PyValue>([
          ["dod_id", "D01"],
          ["normative_quote", "只有动态尾节的内容文本"],
          ["missing_aspect", "EXPORT_NAME"],
          ["target_path_hint", "   "],
          ["gap_detail", "合同缺少可测导出函数的公开签名"],
        ])]],
      ]),
    );
    expect(emptyRes).toBeNull();
    expect(emptyErrs.some((e) => e.includes("normative_quote 不是规范合同正文的原文子串"))).toBe(true);
    expect(emptyErrs.some((e) => e.includes("target_path_hint"))).toBe(true);

    // 5. workerJob 收到 3-gate-pre 的「提问」信时即使带 BLOCKED_SIGNATURE_GAP 也不得误清 oracle 或写 signature_gaps
    const gateWs = join(root, "gate-ws-q");
    git(root, "worktree", "add", "-q", "--detach", gateWs, base2);
    mkdirSync(hub.taskDir("T997-3-gate-pre"), { recursive: true });
    writeFileSync(join(hub.taskDir("T997-3-gate-pre"), "brief.md"), "brief", "utf8");
    const tsQ: PyDict = new Map<string, PyValue>([
      ["task", "T997"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract_task", "t997"],
      ["title", "T997"],
      ["base_head", base2],
      ["contract", new Map<string, PyValue>([["version", 1n], ["key", "t997.v1"], ["md", ".agent/plans/t997.v1.md"]])],
      ["workspaces", new Map<string, PyValue>([["gate", new Map<string, PyValue>([["path", gateWs]])]])],
      ["stages", new Map<string, PyValue>(STAGE_ORDER.map((s) => [s, new Map<string, PyValue>([["status", s === "3-gate-pre" ? "assigned" : "idle"]])]))],
      ["reworks", new Map<string, PyValue>()],
      ["notes", []],
      ["oracle", new Map<string, PyValue>([["locked", true]])],
    ]);
    const stateQ: PyDict = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T997", tsQ]])]]);
    await hub.saveState(stateQ);
    const qOut = new Map<string, PyValue>([
      ["gate_pre_status", "BLOCKED_SIGNATURE_GAP"],
      ["signature_gaps", [new Map<string, PyValue>([
        ["dod_id", "D01"],
        ["normative_quote", "必须保留这一行，且导出"],
        ["missing_aspect", "EXPORT_NAME"],
        ["target_path_hint", "pkg/base.ts"],
        ["gap_detail", "需要站主拍板该行为细节"],
      ])]],
      ["letter", new Map<string, PyValue>([
        ["type", "提问"], ["in_reply_to", "m-q"], ["摘要", "请站主拍板"], ["提交", "无"], ["验证", "无"],
        ["偏离", "无"], ["需协调人决定", "需要站主拍板"], ["下游须知", "无"], ["证据", "无"],
      ])],
      ["report", "question"],
      ["state", "question"],
    ]);
    const qIn = join(hub.inbox("gate-sonnet"), "m-q.md");
    writeFileSync(
      qIn,
      renderLetter(
        new Map([["msg-id", "m-q"], ["from", "womovie-c8"], ["to", "gate-sonnet"], ["task-id", "T997-3-gate-pre"], ["in-reply-to", "none"], ["type", "开工"]]),
        new Map<string, PyValue>([["摘要", "开工"]]),
      ),
      "utf8",
    );
    const qEngine = new Engine(hub, {
      turnLimit: null,
      async run() {
        return new Map<string, PyValue>([["turn_id", "q-1"], ["turn_dir", join(root, "q-1")], ["violations", []], ["output", qOut]]);
      },
    } as never, "T997", { ...REAL_ENGINE_DEPS, rolePrompt: () => "role" });
    await qEngine.workerJob(stateQ, "gate-sonnet", [qIn]);
    const savedQ = hub.loadState().tasks().get("T997") as PyDict;
    expect(savedQ.has("signature_gaps")).toBe(false);
    expect((savedQ.get("oracle") as PyDict).get("locked")).toBe(true);
    expect(((savedQ.get("stages") as PyDict).get("3-gate-pre") as PyDict).get("last_letter")).toBe("提问");

    // 6. promoteGatePreTmpPatch 与 maybePromoteGatePreTmpPatchForTurn 拒绝显式非 positive.patch 与非 DELIVERED disposition
    const pRoot = makeTempDir("themis-g2-promo-guard-");
    const pTmp = join(pRoot, "tmp");
    const pWs = join(pRoot, "src");
    const pDraft = join(pRoot, "draft");
    mkdirSync(pTmp, { recursive: true });
    mkdirSync(pWs, { recursive: true });
    mkdirSync(pDraft, { recursive: true });
    writeFileSync(join(pTmp, "positive.patch"), "diff --git a/x b/x\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+x\n", "utf8");
    writeFileSync(join(pDraft, "gate-pre.json"), JSON.stringify({ positive_patch_file: null }), "utf8");
    expect(promoteGatePreTmpPatch(pTmp, pWs, pDraft).reason).toBe("different_patch_file");
    rmSync(join(pDraft, "gate-pre.json"));
    expect(
      maybePromoteGatePreTmpPatchForTurn(
        pTmp,
        pWs,
        pDraft,
        { disposition: "BLOCKED", body_json: JSON.stringify({ kind: "DELIVERY", disposition: "BLOCKED" }) },
        [],
      ).reason,
    ).toBe("non_delivery_disposition");
    expect(existsSync(join(pWs, "positive.patch"))).toBe(false);

    // 7. startTombstoneReset 在 runsDir 存在高于 exec.run_dir 的旧 attempt 时按更高序号截断收敛窗口
    const { root: rRoot, base: rBase, hub: rHub } = initBaseRepo("themis-p2-higher-");
    mkdirSync(join(rRoot, ".agent", "plans"), { recursive: true });
    const rPlanMd = validContractMarkdown(rBase, "t110");
    writeFileSync(join(rRoot, ".agent", "plans", "t110.v1.md"), rPlanMd, "utf8");
    writeFileSync(join(rRoot, ".agent", "plans", "t110.v2.md"), rPlanMd.replace("- plan_version: 1", "- plan_version: 2"), "utf8");
    const rRuns = join(rRoot, ".agent", "runs", "t110");
    const mkAtt = (name: string, ver: number, status: string) => {
      const d = join(rRuns, name);
      mkdirSync(join(d, "checks", "01"), { recursive: true });
      writeFileSync(join(d, "meta.json"), JSON.stringify({ plan_version: ver }), "utf8");
      writeFileSync(join(d, "state.json"), JSON.stringify({ state: "REVISE" }), "utf8");
      writeFileSync(join(d, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "G01", status }] }), "utf8");
      writeFileSync(join(d, "scope.json"), JSON.stringify({ violations: [] }), "utf8");
      writeFileSync(join(d, "candidate.patch"), `+${name}\n`, "utf8");
      return d;
    };
    const a1 = mkAtt("attempt-001", 1, "failed");
    mkAtt("attempt-002", 2, "failed");
    const rTs: PyDict = new Map<string, PyValue>([
      ["task", "T110"],
      ["contract_task", "t110"],
      ["base_head", rBase],
      ["contract", new Map<string, PyValue>([
        ["version", 2], // 数值而非 bigint，验证兼容
        ["written_version", 1n],
        ["key", "t110.v2"],
        ["md", ".agent/plans/t110.v2.md"],
        ["json", ".agent/plans/t110.v2.json"],
        ["dispatched", false],
      ])],
      ["oracle", new Map<string, PyValue>([["sha", rBase], ["files", ["tests/test_gate_t110_baseline.py"]]])],
      ["exec", new Map<string, PyValue>([["run_dir", a1], ["check_ok", false]])],
      ["pending_tombstone", new Map<string, PyValue>([
        ["schema_version", "themis.tombstone.v1"],
        ["task_id", "T110"],
        ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
        ["falsified_approaches", []],
        ["overlooked_repo_anchors", []],
      ])],
    ]);
    const rErr = await startTombstoneReset(rHub, rTs, { ...REAL_EXEC_DEPS, revalidateContract: async () => [], runPd: async () => [0, ""] });
    expect(rErr).toBeNull();
    const resetRec = rTs.get("tombstone_reset") as PyDict;
    expect(resetRec.get("after_attempt")).toBe("attempt-002");
    expect(resetRec.get("version")).toBe(2n);
    // 重置前 attempt-002 即使 plan_version=2 也被排除，新窗口为 0
    expect(analyzeExecConvergence(rHub, rTs).failedCheckAttempts).toBe(0);
  });
});
