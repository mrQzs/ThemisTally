// T105 战前门禁异议立案裁决测试
import { describe, expect, test, afterEach } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import type { V2LaunchManifest } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS, type V2ToolResultEnvelope } from "@themis/contracts/quizs/v2-tools";
import {
  extractNormativeContract,
  normativeContractSha256,
  locateNormalizedSubstring,
  assertNoCodeLeak,
  readGitBlobText,
} from "@themis/hub/normative";
import { gateClaimFingerprint, validateTriageVerdict } from "@themis/hub/triage";
import { guard, allowedMoves, stageStatusTable } from "@themis/hub/taskstate";
import { Hub } from "@themis/hub/mailbox";
import { Engine } from "@themis/hub/engine";
import { startRework, startRetry, finishExec, REAL_EXEC_DEPS } from "@themis/hub/runexec";
import { gateDisputes, gateClaims, retrySection, reworkSection } from "@themis/hub/exec";
import { turnPrompt } from "@themis/hub/prompt";
import { schemaProblems, schemaErrors } from "@themis/hub/schema";
import { bumpContractVersion } from "@themis/hub/accept";
import { loads } from "@themis/base/pyjson";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { initFileAttributes } from "@themis/base/native";
import { readDraftDeliverable } from "@themis/hub/turn";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import type { PeerIdentity } from "@themis/broker/ipc";
import { issueLaunchTicket } from "@themis/broker/ticket";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");

// Initialize Windows file operations
initFileAttributes();

// Helper functions for git operations
function initGitRepo(dir: string): void {
  spawnSync("git", ["init"], { cwd: dir, stdio: "pipe" });
  spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "pipe" });
  spawnSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "pipe" });
}

function commitFile(dir: string, path: string, content: string): string {
  writeFileSync(join(dir, path), content);
  spawnSync("git", ["add", path], { cwd: dir, stdio: "pipe" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "pipe" });
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, stdio: "pipe" });
  return result.stdout.toString().trim();
}

// ============================================================================
// D01: 规范合同提取与哈希
// ============================================================================

describe("D01: 规范合同提取与哈希", () => {
  const baseContract = `# TASK: T105

## Identity
- plan_version: 1
- base_sha: abc123
- executor: role:execution
- repository: ThemisTally
- risk_level: high

## Goal
执行门禁异议裁决。

## Non-goals
不拆分 T105。

## Scope
- 允许修改：scripts/hub/coordinator.md
`;

  test("提取规范合同：剔除 Identity 中的动态元数据", () => {
    const extracted = extractNormativeContract(baseContract);
    expect(extracted).not.toContain("plan_version: 1");
    expect(extracted).not.toContain("base_sha: abc123");
    expect(extracted).not.toContain("executor: role:execution");
    expect(extracted).toContain("repository: ThemisTally");
    expect(extracted).toContain("risk_level: high");
  });

  test("提取规范合同：剔除 Rework 动态尾节", () => {
    const withRework = baseContract + `
## Rework（返工第 1 轮，内核追加）
- 基线 abc 是 attempt-001 的候选
`;
    const extracted = extractNormativeContract(withRework);
    expect(extracted).not.toContain("Rework");
    expect(extracted).not.toContain("返工第 1 轮");
  });

  test("提取规范合同：剔除 Retry 动态尾节", () => {
    const withRetry = baseContract + `
## Retry（重派第 1 次，内核追加）
- 上一轮被截断
`;
    const extracted = extractNormativeContract(withRetry);
    expect(extracted).not.toContain("Retry");
    expect(extracted).not.toContain("重派第 1 次");
  });

  test("提取规范合同：剔除 Gate Compat 动态尾节", () => {
    const withGateCompat = baseContract + `
## Gate Compat
- 门禁兼容性说明
`;
    const extracted = extractNormativeContract(withGateCompat);
    expect(extracted).not.toContain("Gate Compat");
  });

  test("提取规范合同：剔除站主决定动态尾节", () => {
    const withOwnerDecision = baseContract + `
## 站主决定（内核附原文）
站主拍板：选 A。
`;
    const extracted = extractNormativeContract(withOwnerDecision);
    expect(extracted).not.toContain("站主决定");
    expect(extracted).not.toContain("站主拍板");
  });

  test("规范哈希：相同规范条款，不同动态元数据，哈希相同", () => {
    const v1 = baseContract;
    const v2 = baseContract
      .replace("plan_version: 1", "plan_version: 2")
      .replace("base_sha: abc123", "base_sha: def456")
      .replace("executor: role:execution", "executor: step");
    expect(normativeContractSha256(v1)).toBe(normativeContractSha256(v2));
  });

  test("规范哈希：规范条款变化，哈希变化", () => {
    const modified = baseContract.replace("执行门禁异议裁决", "执行门禁异议驳回");
    expect(normativeContractSha256(baseContract)).not.toBe(normativeContractSha256(modified));
  });

  test("规范哈希：追加动态尾节，哈希不变", () => {
    const withRework = baseContract + `
## Rework（返工第 1 轮，内核追加）
- 基线 abc 是 attempt-001 的候选
`;
    expect(normativeContractSha256(baseContract)).toBe(normativeContractSha256(withRework));
  });

  test("规范哈希：CRLF 与 LF 归一化", () => {
    const withCRLF = baseContract.replace(/\n/g, "\r\n");
    expect(normativeContractSha256(baseContract)).toBe(normativeContractSha256(withCRLF));
  });
});

// ============================================================================
// D02: 原文反查与行号定位
// ============================================================================

describe("D02: 原文反查与行号定位", () => {
  test("locateNormalizedSubstring: 精确匹配返回行号", () => {
    const text = `# TASK: T105

## Goal
执行门禁异议裁决。

## Scope
- 允许修改：scripts/hub/coordinator.md
`;
    const result = locateNormalizedSubstring(text, "执行门禁异议裁决");
    expect(result.matched).toBe(true);
    expect(result.startLine).toBe(4);
    expect(result.endLine).toBe(4);
  });

  test("locateNormalizedSubstring: 跨行匹配", () => {
    const text = `第一行
第二行 继续
第三行`;
    const result = locateNormalizedSubstring(text, "第二行 继续 第三行");
    expect(result.matched).toBe(true);
    expect(result.startLine).toBe(2);
    expect(result.endLine).toBe(3);
  });

  test("locateNormalizedSubstring: 空白折叠匹配", () => {
    const text = `第一行
  第二行    继续
第三行`;
    const result = locateNormalizedSubstring(text, "第二行 继续", 6);
    expect(result.matched).toBe(true);
    expect(result.startLine).toBe(2);
    expect(result.endLine).toBe(2);
  });

  test("locateNormalizedSubstring: 未匹配返回 null", () => {
    const text = "这是测试文本";
    const result = locateNormalizedSubstring(text, "不存在的内容");
    expect(result.matched).toBe(false);
    expect(result.startLine).toBeNull();
    expect(result.endLine).toBeNull();
  });

  test("locateNormalizedSubstring: 少于 8 字符返回 null", () => {
    const text = "这是测试文本";
    const result = locateNormalizedSubstring(text, "测试", 8);
    expect(result.matched).toBe(false);
  });

  test("assertNoCodeLeak: 合法文本返回 null", () => {
    expect(assertNoCodeLeak("adjudication_note", "合同第 10 行要求 Y，但测试 Z 断言 W")).toBeNull();
  });

  test("assertNoCodeLeak: 超过 240 码点返回错误", () => {
    const longText = "测".repeat(241);
    const result = assertNoCodeLeak("adjudication_note", longText);
    expect(result).toContain("超过 240 码点");
  });

  test("assertNoCodeLeak: 超过 3 非空行返回错误", () => {
    const text = "第一行\n第二行\n第三行\n第四行";
    const result = assertNoCodeLeak("adjudication_note", text);
    expect(result).toContain("超过 3 个非空行");
  });

  test("assertNoCodeLeak: 代码围栏返回错误", () => {
    const text = "```ts\nconst x = 1;\n```";
    const result = assertNoCodeLeak("adjudication_note", text);
    expect(result).toContain("代码围栏");
  });

  test("assertNoCodeLeak: diff 行返回错误", () => {
    const text = "+ 新增一行";
    const result = assertNoCodeLeak("adjudication_note", text);
    expect(result).toContain("diff 补丁行");
  });

  test("readGitBlobText: 读取提交中的文件", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-git-"));
    try {
      initGitRepo(tmpDir);
      writeFileSync(join(tmpDir, "test.txt"), "测试内容\n");
      spawnSync("git", ["add", "test.txt"], { cwd: tmpDir, stdio: "pipe" });
      spawnSync("git", ["commit", "-m", "initial"], { cwd: tmpDir, stdio: "pipe" });
      const commitResult = spawnSync("git", ["rev-parse", "HEAD"], { cwd: tmpDir, stdio: "pipe" });
      const commitSha = commitResult.stdout.toString().trim();
      const content = readGitBlobText(tmpDir, commitSha, "test.txt");
      expect(content).toBe("测试内容\n");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("readGitBlobText: 路径安全校验", () => {
    expect(readGitBlobText("/tmp", "abc", "")).toBeNull();
    expect(readGitBlobText("/tmp", "abc", "/absolute/path")).toBeNull();
    expect(readGitBlobText("/tmp", "abc", "../relative")).toBeNull();
    expect(readGitBlobText("/tmp", "abc", "path\\with\\backslash")).toBeNull();
  });
});

// ============================================================================
// D03: 指纹计算与裁决核验
// ============================================================================

describe("D03: 指纹计算与裁决核验", () => {
  test("gateClaimFingerprint: 计算指纹", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-fp-"));
    try {
      const hub = { repo: tmpDir } as any;
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc123"], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
        ["base_head", "def456"],
      ]) as PyDict;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n测试\n");
      const { fingerprint, normativeSha, oracleSha } = gateClaimFingerprint(hub, ts);
      expect(fingerprint).toContain(":");
      expect(normativeSha).toMatch(/^[0-9a-f]{64}$/);
      expect(oracleSha).toBe("abc123");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("gateClaimFingerprint: oracle.sha 为空时回退 base_head", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-fp2-"));
    try {
      const hub = { repo: tmpDir } as any;
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", ""], ["files", []], ["locked", false]])],
        ["base_head", "fallback123"],
      ]) as PyDict;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n");
      const { oracleSha } = gateClaimFingerprint(hub, ts);
      expect(oracleSha).toBe("fallback123");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("validateTriageVerdict: 合法裁决返回记录", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-val-"));
    try {
      const hub = { repo: tmpDir } as any;
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc"], ["files", ["tests/test.py"]], ["locked", true]])],
      ]) as PyDict;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n执行门禁异议裁决。\n");
      initGitRepo(tmpDir);
      mkdirSync(join(tmpDir, "tests"), { recursive: true });
      writeFileSync(join(tmpDir, "tests", "test.py"), "assert True\n");
      spawnSync("git", ["add", "."], { cwd: tmpDir, stdio: "pipe" });
      spawnSync("git", ["commit", "-m", "init"], { cwd: tmpDir, stdio: "pipe" });
      const commitResult = spawnSync("git", ["rev-parse", "HEAD"], { cwd: tmpDir, stdio: "pipe" });
      const commitSha = commitResult.stdout.toString().trim();
      ts.set("oracle", new Map<string, PyValue>([["sha", commitSha], ["files", ["tests/test.py"]], ["locked", true]]));
      const verdict = new Map<string, PyValue>([
        ["schema_version", "themis.triage.v1"],
        ["task_id", "T105"],
        ["decision", "REJECT_GATE_CLAIM"],
        ["normative_contract_quote", "执行门禁异议裁决"],
        ["gate_test_file", "tests/test.py"],
        ["gate_test_quote", "assert True"],
        ["adjudication_note", "合同与测试均要求驳回"],
      ]);
      const [record, error] = validateTriageVerdict(hub, ts, verdict as PyDict, "REJECT_GATE_CLAIM");
      expect(error).toBeNull();
      expect(record).not.toBeNull();
      expect(record!.get("fingerprint")).toContain(":");
      expect(record!.get("adjudicated_at")).toBeTruthy();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("validateTriageVerdict: 错误版本返回错误", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-val2-"));
    try {
      const hub = { repo: tmpDir } as any;
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc"], ["files", []], ["locked", false]])],
      ]) as PyDict;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n");
      const verdict = new Map<string, PyValue>([
        ["schema_version", "v2"],
        ["task_id", "T105"],
        ["decision", "REJECT_GATE_CLAIM"],
        ["normative_contract_quote", "测试"],
        ["gate_test_file", "test.py"],
        ["gate_test_quote", "test"],
        ["adjudication_note", "测试"],
      ]);
      const [record, error] = validateTriageVerdict(hub, ts, verdict as PyDict, "REJECT_GATE_CLAIM");
      expect(record).toBeNull();
      expect(error).toContain("schema_version");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("validateTriageVerdict: 错误决策返回错误", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-val3-"));
    try {
      const hub = { repo: tmpDir } as any;
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc"], ["files", []], ["locked", false]])],
      ]) as PyDict;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n");
      const verdict = new Map<string, PyValue>([
        ["schema_version", "themis.triage.v1"],
        ["task_id", "T105"],
        ["decision", "APPROVE_GATE_HOTFIX"],
        ["normative_contract_quote", "测试"],
        ["gate_test_file", "test.py"],
        ["gate_test_quote", "test"],
        ["adjudication_note", "测试"],
      ]);
      const [record, error] = validateTriageVerdict(hub, ts, verdict as PyDict, "REJECT_GATE_CLAIM");
      expect(record).toBeNull();
      expect(error).toContain("decision");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ============================================================================
// D04: Schema 校验
// ============================================================================

describe("D04: Schema 校验", () => {
  test("coordinator.json 满足 schemaProblems 空结果", () => {
    const schemaPath = join(process.cwd(), "..", "scripts", "hub", "schemas", "coordinator.json");
    const schemaText = readFileSync(schemaPath, "utf8");
    const schema = loads(schemaText);
    expect(schema instanceof Map).toBe(true);
    const problems = schemaProblems(schema as PyDict);
    expect(problems).toEqual([]);
  });

  test("coordinator.json 对合法裁决通过", () => {
    const schemaPath = join(process.cwd(), "..", "scripts", "hub", "schemas", "coordinator.json");
    const schemaText = readFileSync(schemaPath, "utf8");
    const schema = loads(schemaText);
    const payload = new Map<string, PyValue>([
      ["letters", []],
      ["state", "test"],
      ["triage_verdict", new Map<string, PyValue>([
        ["schema_version", "themis.triage.v1"],
        ["task_id", "T105"],
        ["decision", "REJECT_GATE_CLAIM"],
        ["normative_contract_quote", "测试引用"],
        ["gate_test_file", "tests/test.py"],
        ["gate_test_quote", "测试代码"],
        ["adjudication_note", "裁决依据"],
      ])],
    ]);
    const errors = schemaErrors(schema as PyDict, payload);
    expect(errors).toEqual([]);
  });

  test("coordinator.json 对缺字段报错", () => {
    const schemaPath = join(process.cwd(), "..", "scripts", "hub", "schemas", "coordinator.json");
    const schemaText = readFileSync(schemaPath, "utf8");
    const schema = loads(schemaText);
    const payload = new Map<string, PyValue>([
      ["letters", []],
      ["state", "test"],
      ["triage_verdict", new Map<string, PyValue>([
        ["schema_version", "themis.triage.v1"],
        ["task_id", "T105"],
      ])],
    ]);
    const errors = schemaErrors(schema as PyDict, payload);
    expect(errors.length).toBeGreaterThan(0);
  });

  test("coordinator.json 对错误枚举报错", () => {
    const schemaPath = join(process.cwd(), "..", "scripts", "hub", "schemas", "coordinator.json");
    const schemaText = readFileSync(schemaPath, "utf8");
    const schema = loads(schemaText);
    const payload = new Map<string, PyValue>([
      ["letters", []],
      ["state", "test"],
      ["triage_verdict", new Map<string, PyValue>([
        ["schema_version", "themis.triage.v1"],
        ["task_id", "T105"],
        ["decision", "INVALID_DECISION"],
        ["normative_contract_quote", "测试"],
        ["gate_test_file", "test.py"],
        ["gate_test_quote", "test"],
        ["adjudication_note", "note"],
      ])],
    ]);
    const errors = schemaErrors(schema as PyDict, payload);
    expect(errors.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// D05: Broker 静态校验与 Hub 读取
// ============================================================================

describe("D05: Broker 静态校验与 Hub 读取", () => {
  test("Broker 静态校验: 缺失 triage-verdict.json 时旧行为不变", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-broker1-"));
    try {
      mkdirSync(join(tmpDir, "draft"), { recursive: true });
      writeFileSync(join(tmpDir, "draft", "coordinator-letters.json"), JSON.stringify([]));
      writeFileSync(join(tmpDir, "draft", "state.md"), "test state");
      // readDraftDeliverable 是 Broker 读取 draft 的真实入口
      const result = readDraftDeliverable("dispatcher", join(tmpDir, "draft"), null, tmpDir);
      expect(result instanceof Map).toBe(true);
      // 缺失 triage-verdict.json 时不挂 triage_verdict 键
      expect((result as Map<string, PyValue>).has("triage_verdict")).toBe(false);
      expect((result as Map<string, PyValue>).has("letters")).toBe(true);
      expect((result as Map<string, PyValue>).has("state")).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("Broker 静态校验: 空白 triage-verdict.json 返回 null", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-broker2-"));
    try {
      mkdirSync(join(tmpDir, "draft"), { recursive: true });
      writeFileSync(join(tmpDir, "draft", "coordinator-letters.json"), JSON.stringify([]));
      writeFileSync(join(tmpDir, "draft", "state.md"), "test state");
      writeFileSync(join(tmpDir, "draft", "triage-verdict.json"), "");
      // 空白文件返回 null（交付失败）
      const result = readDraftDeliverable("dispatcher", join(tmpDir, "draft"), null, tmpDir);
      expect(result).toBeNull();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("Broker 静态校验: 非法 JSON 返回 null", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-broker3-"));
    try {
      mkdirSync(join(tmpDir, "draft"), { recursive: true });
      writeFileSync(join(tmpDir, "draft", "coordinator-letters.json"), JSON.stringify([]));
      writeFileSync(join(tmpDir, "draft", "state.md"), "test state");
      writeFileSync(join(tmpDir, "draft", "triage-verdict.json"), "{ invalid }");
      // 非法 JSON 返回 null
      const result = readDraftDeliverable("dispatcher", join(tmpDir, "draft"), null, tmpDir);
      expect(result).toBeNull();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("Broker 静态校验: 非对象返回 null", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-broker4-"));
    try {
      mkdirSync(join(tmpDir, "draft"), { recursive: true });
      writeFileSync(join(tmpDir, "draft", "coordinator-letters.json"), JSON.stringify([]));
      writeFileSync(join(tmpDir, "draft", "state.md"), "test state");
      writeFileSync(join(tmpDir, "draft", "triage-verdict.json"), JSON.stringify([1, 2, 3]));
      // 非对象返回 null
      const result = readDraftDeliverable("dispatcher", join(tmpDir, "draft"), null, tmpDir);
      expect(result).toBeNull();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("Broker 静态校验: 合法 triage_verdict 通过 readDraftDeliverable", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-broker5-"));
    try {
      mkdirSync(join(tmpDir, "draft"), { recursive: true });
      writeFileSync(join(tmpDir, "draft", "coordinator-letters.json"), JSON.stringify([]));
      writeFileSync(join(tmpDir, "draft", "state.md"), "test state");
      writeFileSync(join(tmpDir, "draft", "triage-verdict.json"), JSON.stringify({
        schema_version: "themis.triage.v1",
        task_id: "T105",
        decision: "REJECT_GATE_CLAIM",
        normative_contract_quote: "测试引用",
        gate_test_file: "tests/test.py",
        gate_test_quote: "测试代码",
        adjudication_note: "裁决依据",
      }));
      // 合法对象挂到 triage_verdict 键
      const result = readDraftDeliverable("dispatcher", join(tmpDir, "draft"), null, tmpDir);
      expect(result instanceof Map).toBe(true);
      expect((result as Map<string, PyValue>).has("triage_verdict")).toBe(true);
      const verdict = (result as Map<string, PyValue>).get("triage_verdict");
      expect(verdict instanceof Map).toBe(true);
      expect((verdict as Map<string, PyValue>).get("decision")).toBe("REJECT_GATE_CLAIM");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("readDraftDeliverable: 文件不存在时不挂 triage_verdict 键", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-rdd1-"));
    try {
      const result = readDraftDeliverable("dispatcher", tmpDir, null, tmpDir);
      expect(result instanceof Map).toBe(true);
      expect((result as Map<string, PyValue>).has("triage_verdict")).toBe(false);
      expect((result as Map<string, PyValue>).has("letters")).toBe(true);
      expect((result as Map<string, PyValue>).has("state")).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("readDraftDeliverable: 合法 triage-verdict.json 时挂 triage_verdict", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-rdd2-"));
    try {
      writeFileSync(join(tmpDir, "triage-verdict.json"), JSON.stringify({
        schema_version: "themis.triage.v1",
        task_id: "T105",
        decision: "REJECT_GATE_CLAIM",
        normative_contract_quote: "测试",
        gate_test_file: "test.py",
        gate_test_quote: "test",
        adjudication_note: "note",
      }));
      const result = readDraftDeliverable("dispatcher", tmpDir, null, tmpDir);
      expect(result instanceof Map).toBe(true);
      expect((result as Map<string, PyValue>).has("triage_verdict")).toBe(true);
      const verdict = (result as Map<string, PyValue>).get("triage_verdict");
      expect(verdict instanceof Map).toBe(true);
      expect((verdict as Map<string, PyValue>).get("decision")).toBe("REJECT_GATE_CLAIM");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("readDraftDeliverable: 非法 JSON 返回 null", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-rdd3-"));
    try {
      writeFileSync(join(tmpDir, "triage-verdict.json"), "{ invalid json }");
      const result = readDraftDeliverable("dispatcher", tmpDir, null, tmpDir);
      expect(result).toBeNull();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("readDraftDeliverable: 空白文件返回 null", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-rdd4-"));
    try {
      writeFileSync(join(tmpDir, "triage-verdict.json"), "");
      const result = readDraftDeliverable("dispatcher", tmpDir, null, tmpDir);
      expect(result).toBeNull();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("readDraftDeliverable: 非对象返回 null", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-rdd5-"));
    try {
      writeFileSync(join(tmpDir, "triage-verdict.json"), JSON.stringify([1, 2, 3]));
      const result = readDraftDeliverable("dispatcher", tmpDir, null, tmpDir);
      expect(result).toBeNull();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("Schema 对无 triage-verdict.json 的旧行为不变", () => {
    const schemaPath = join(process.cwd(), "..", "scripts", "hub", "schemas", "coordinator.json");
    const schemaText = readFileSync(schemaPath, "utf8");
    const schema = loads(schemaText);
    const payload = new Map<string, PyValue>([
      ["letters", []],
      ["state", "test"],
    ]);
    const errors = schemaErrors(schema as PyDict, payload);
    expect(errors).toEqual([]);
  });

  test("Schema 对合法 triage-verdict.json 通过校验", () => {
    const schemaPath = join(process.cwd(), "..", "scripts", "hub", "schemas", "coordinator.json");
    const schemaText = readFileSync(schemaPath, "utf8");
    const schema = loads(schemaText);
    const payload = new Map<string, PyValue>([
      ["letters", []],
      ["state", "test"],
      ["triage_verdict", new Map<string, PyValue>([
        ["schema_version", "themis.triage.v1"],
        ["task_id", "T105"],
        ["decision", "REJECT_GATE_CLAIM"],
        ["normative_contract_quote", "测试引用"],
        ["gate_test_file", "tests/test.py"],
        ["gate_test_quote", "测试代码"],
        ["adjudication_note", "裁决依据"],
      ])],
    ]);
    const errors = schemaErrors(schema as PyDict, payload);
    expect(errors).toEqual([]);
  });

  test("Schema 对非法 triage_verdict 报错", () => {
    const schemaPath = join(process.cwd(), "..", "scripts", "hub", "schemas", "coordinator.json");
    const schemaText = readFileSync(schemaPath, "utf8");
    const schema = loads(schemaText);
    const payload = new Map<string, PyValue>([
      ["letters", []],
      ["state", "test"],
      ["triage_verdict", new Map<string, PyValue>([
        ["schema_version", "themis.triage.v1"],
        ["task_id", "T105"],
        ["decision", "INVALID"],
        ["normative_contract_quote", "测试"],
        ["gate_test_file", "test.py"],
        ["gate_test_quote", "test"],
        ["adjudication_note", "note"],
      ])],
    ]);
    const errors = schemaErrors(schema as PyDict, payload);
    expect(errors.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// D06: taskstate guard 矩阵
// ============================================================================

describe("D06: taskstate guard 矩阵", () => {
  test("guard: gate_claim 为真时，无选项拦截 5-exec 返工", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([["5-exec", new Map<string, PyValue>([["status", "failed"]])]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "exec-step"],
      ["task-id", "T105-5-exec"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta);
    expect(result).toContain("draft/triage-verdict.json");
    expect(result).toContain("REJECT_GATE_CLAIM");
  });

  test("guard: gate_claim 为真时，REJECT_GATE_CLAIM 放行 5-exec", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", true], ["attempts_left", 3n]])],
      ["stages", new Map<string, PyValue>([["5-exec", new Map<string, PyValue>([["status", "failed"]])]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "exec-step"],
      ["task-id", "T105-5-exec"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta, { gateClaimDecision: "REJECT_GATE_CLAIM" });
    expect(result).toBeNull();
  });

  test("guard: gate_claim 为真时，APPROVE_GATE_HOTFIX 拦截 5-exec", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([["5-exec", new Map<string, PyValue>([["status", "failed"]])]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "exec-step"],
      ["task-id", "T105-5-exec"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta, { gateClaimDecision: "APPROVE_GATE_HOTFIX" });
    expect(result).toContain("draft/triage-verdict.json");
  });

  test("guard: gate_claim 为真时，REWIND_CONTRACT 拦截 5-exec", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([["5-exec", new Map<string, PyValue>([["status", "failed"]])]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "exec-step"],
      ["task-id", "T105-5-exec"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta, { gateClaimDecision: "REWIND_CONTRACT" });
    expect(result).toContain("draft/triage-verdict.json");
  });

  test("guard: gate_claim 为真时，APPROVE_GATE_HOTFIX 放行 3-gate-pre", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", true], ["run_dir", "/tmp/run"]])],
      ["stages", new Map<string, PyValue>([["3-gate-pre", new Map<string, PyValue>([["status", "failed"]])]])],
      ["oracle", new Map<string, PyValue>([["sha", "abc"]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "gate-sonnet"],
      ["task-id", "T105-3-gate-pre"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta, { gateClaimDecision: "APPROVE_GATE_HOTFIX" });
    expect(result).toBeNull();
  });

  test("guard: gate_claim 为真时，REJECT_GATE_CLAIM 拦截 3-gate-pre", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([["3-gate-pre", new Map<string, PyValue>([["status", "failed"]])]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "gate-sonnet"],
      ["task-id", "T105-3-gate-pre"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta, { gateClaimDecision: "REJECT_GATE_CLAIM" });
    expect(result).toContain("draft/triage-verdict.json");
  });

  test("guard: gate_claim 为真时，REWIND_CONTRACT 放行 2-contract", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([["2-contract", new Map<string, PyValue>([["status", "failed"]])]])],
      ["audit_pre", new Map<string, PyValue>([["verdict", "返工"], ["target", ["2-contract"]]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "contract-glm"],
      ["task-id", "T105-2-contract"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta, { gateClaimDecision: "REWIND_CONTRACT" });
    expect(result).toBeNull();
  });

  test("guard: gate_claim 为真时，APPROVE_GATE_HOTFIX 拦截 2-contract", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([["2-contract", new Map<string, PyValue>([["status", "failed"]])]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "contract-glm"],
      ["task-id", "T105-2-contract"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta, { gateClaimDecision: "APPROVE_GATE_HOTFIX" });
    expect(result).toContain("draft/triage-verdict.json");
  });

  test("guard: gate_claim 为假时，普通返工放行", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["exec", new Map<string, PyValue>([["gate_claim", false]])],
      ["stages", new Map<string, PyValue>([["5-exec", new Map<string, PyValue>([["status", "failed"]])]])],
    ]) as PyDict;
    const meta = new Map<string, string>([
      ["from", "womovie-c8"],
      ["to", "exec-step"],
      ["task-id", "T105-5-exec"],
      ["type", "返工"],
    ]);
    const result = guard(ts, meta);
    expect(result).toBeNull();
  });

  test("allowedMoves: gate_claim 为真时给出裁决提示", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["tier", "L2"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([
        ["1-plan", new Map<string, PyValue>([["status", "delivered"]])],
        ["2-contract", new Map<string, PyValue>([["status", "delivered"]])],
        ["3-gate-pre", new Map<string, PyValue>([["status", "delivered"]])],
        ["3j-jev", new Map<string, PyValue>([["status", "delivered"]])],
        ["4-audit-pre", new Map<string, PyValue>([["status", "delivered"]])],
        ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
        ["6-gate-post", new Map<string, PyValue>([["status", "idle"]])],
        ["6j-jev", new Map<string, PyValue>([["status", "idle"]])],
        ["7-audit-post", new Map<string, PyValue>([["status", "idle"]])],
      ])],
      ["contract", new Map<string, PyValue>([["key", "t105"], ["version", 1n], ["validated", true]])],
      ["oracle", new Map<string, PyValue>([["sha", "abc123"], ["locked", false]])],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["gate_post", new Map<string, PyValue>()],
    ]) as PyDict;
    const moves = allowedMoves(ts);
    expect(moves.some(m => m.includes("triage-verdict.json"))).toBe(true);
    expect(moves.some(m => m.includes("REJECT_GATE_CLAIM"))).toBe(true);
  });

  test("stageStatusTable: gate_claim 为真时给出裁决提示", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["tier", "L2"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([
        ["1-plan", new Map<string, PyValue>([["status", "delivered"]])],
        ["2-contract", new Map<string, PyValue>([["status", "delivered"]])],
        ["3-gate-pre", new Map<string, PyValue>([["status", "delivered"]])],
        ["3j-jev", new Map<string, PyValue>([["status", "delivered"]])],
        ["4-audit-pre", new Map<string, PyValue>([["status", "delivered"]])],
        ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
        ["6-gate-post", new Map<string, PyValue>([["status", "idle"]])],
        ["6j-jev", new Map<string, PyValue>([["status", "idle"]])],
        ["7-audit-post", new Map<string, PyValue>([["status", "idle"]])],
      ])],
      ["contract", new Map<string, PyValue>([["key", "t105"]])],
      ["oracle", new Map<string, PyValue>([["locked", false]])],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["gate_post", new Map<string, PyValue>()],
    ]) as PyDict;
    const table = stageStatusTable(ts);
    expect(table).toContain("triage-verdict.json");
    expect(table).toContain("REJECT_GATE_CLAIM");
  });
});

// ============================================================================
// D07: Engine REJECT_GATE_CLAIM 全链路
// ============================================================================

describe("D07: Engine REJECT_GATE_CLAIM 全链路", () => {
  let tmpDir: string;
  afterEach(() => {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  test("REJECT_GATE_CLAIM: 合法裁决返回 null 并投递", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "t105-engine1-"));
    const hub = new Hub(tmpDir);
    hub.ensure();
    mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
    writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n执行门禁异议裁决。\n");
    initGitRepo(tmpDir);
    mkdirSync(join(tmpDir, "tests"), { recursive: true });
    const commitSha = commitFile(tmpDir, "tests/test_gate_t105_baseline.py", "def test_pass():\n    assert True\n");
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract", new Map<string, PyValue>([["key", "t105"], ["version", 1n]])],
      ["oracle", new Map<string, PyValue>([["sha", commitSha], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
      ["base_head", commitSha],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([
        ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
      ])],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["notes", []],
    ]) as PyDict;
    const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T105", ts]])]]);
    const verdict = new Map<string, PyValue>([
      ["schema_version", "themis.triage.v1"],
      ["task_id", "T105"],
      ["decision", "REJECT_GATE_CLAIM"],
      ["normative_contract_quote", "执行门禁异议裁决"],
      ["gate_test_file", "tests/test_gate_t105_baseline.py"],
      ["gate_test_quote", "def test_pass"],
      ["adjudication_note", "合同与测试均要求驳回"],
    ]);
    const engine = new Engine(hub);
    const letter = new Map<string, PyValue>([
      ["to", "exec-step"],
      ["type", "返工"],
      ["task_id", "T105-5-exec"],
      ["in_reply_to", "none"],
      ["摘要", "驳回门禁异议"],
      ["提交", "无"],
      ["验证", "裁决已立案"],
      ["偏离", "无"],
      ["需协调人决定", "无"],
      ["证据", "无"],
      ["brief", "请重新检查门禁测试"],
    ]);
    const result = await engine.deliverCoordinatorLetter(state, letter, "womovie-c8", verdict);
    expect(result).toBeNull();
    expect((ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBe(false);
    expect(ts.has("rejected_gate_claims")).toBe(true);
    expect(ts.has("pending_gate_adjudication")).toBe(true);
    expect(((ts.get("stages") as Map<string, PyValue>).get("5-exec") as Map<string, PyValue>).get("status")).toBe("assigned");
  });

  test("REJECT_GATE_CLAIM: 缺裁决返回错误", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "t105-engine2-"));
    const hub = new Hub(tmpDir);
    hub.ensure();
    mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
    writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n执行门禁异议裁决。\n");
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract", new Map<string, PyValue>([["key", "t105"]])],
      ["oracle", new Map<string, PyValue>()],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([["5-exec", new Map<string, PyValue>([["status", "failed"]])]])],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["notes", []],
    ]) as PyDict;
    const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T105", ts]])]]);
    const engine = new Engine(hub);
    const letter = new Map<string, PyValue>([
      ["to", "exec-step"],
      ["type", "返工"],
      ["task_id", "T105-5-exec"],
      ["in_reply_to", "none"],
      ["摘要", "驳回门禁异议"],
      ["提交", "无"],
      ["验证", "裁决已立案"],
      ["偏离", "无"],
      ["需协调人决定", "无"],
      ["证据", "无"],
    ]);
    const result = await engine.deliverCoordinatorLetter(state, letter, "womovie-c8");
    expect(result).toContain("裁决");
    expect((ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBe(true);
  });
});

// ============================================================================
// D08: Engine APPROVE_GATE_HOTFIX 与 REWIND_CONTRACT
// ============================================================================

describe("D08: Engine APPROVE_GATE_HOTFIX 与 REWIND_CONTRACT", () => {
  let tmpDir: string;
  afterEach(() => {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  test("APPROVE_GATE_HOTFIX: 合法裁决保留 gate_claim", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "t105-engine3-"));
    const hub = new Hub(tmpDir);
    hub.ensure();
    mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
    writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n执行门禁异议裁决。\n");
    initGitRepo(tmpDir);
    mkdirSync(join(tmpDir, "tests"), { recursive: true });
    const commitSha = commitFile(tmpDir, "tests/test_gate_t105_baseline.py", "def test_pass():\n    assert True\n");
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract", new Map<string, PyValue>([["key", "t105"]])],
      ["oracle", new Map<string, PyValue>([["sha", commitSha], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
      ["base_head", commitSha],
      ["exec", new Map<string, PyValue>([["gate_claim", true], ["run_dir", "/tmp/run"]])],
      ["stages", new Map<string, PyValue>([["3-gate-pre", new Map<string, PyValue>([["status", "failed"]])]])],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["notes", []],
    ]) as PyDict;
    const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T105", ts]])]]);
    const verdict = new Map<string, PyValue>([
      ["schema_version", "themis.triage.v1"],
      ["task_id", "T105"],
      ["decision", "APPROVE_GATE_HOTFIX"],
      ["normative_contract_quote", "执行门禁异议裁决"],
      ["gate_test_file", "tests/test_gate_t105_baseline.py"],
      ["gate_test_quote", "def test_pass"],
      ["adjudication_note", "合同与测试均要求驳回"],
    ]);
    const engine = new Engine(hub);
    const letter = new Map<string, PyValue>([
      ["to", "gate-sonnet"],
      ["type", "返工"],
      ["task_id", "T105-3-gate-pre"],
      ["in_reply_to", "none"],
      ["摘要", "批准热修补"],
      ["提交", "无"],
      ["验证", "裁决已立案"],
      ["偏离", "无"],
      ["需协调人决定", "无"],
      ["证据", "无"],
      ["brief", "请修复门禁测试"],
    ]);
    const result = await engine.deliverCoordinatorLetter(state, letter, "womovie-c8", verdict);
    expect(result).toBeNull();
    expect((ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBe(true);
    expect(ts.has("hotfix")).toBe(true);
    expect(((ts.get("stages") as Map<string, PyValue>).get("3-gate-pre") as Map<string, PyValue>).get("status")).toBe("assigned");
  });

  test("REWIND_CONTRACT: 合法裁决清 gate_claim", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "t105-engine4-"));
    const hub = new Hub(tmpDir);
    hub.ensure();
    mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
    writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n执行门禁异议裁决。\n");
    initGitRepo(tmpDir);
    mkdirSync(join(tmpDir, "tests"), { recursive: true });
    const commitSha = commitFile(tmpDir, "tests/test_gate_t105_baseline.py", "def test_pass():\n    assert True\n");
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract_task", "t105"],
      ["contract", new Map<string, PyValue>([["key", "t105"]])],
      ["oracle", new Map<string, PyValue>([["sha", commitSha], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
      ["base_head", commitSha],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([["2-contract", new Map<string, PyValue>([["status", "failed"]])]])],
      ["audit_pre", new Map<string, PyValue>([["verdict", "返工"], ["target", ["2-contract"]]])],
      ["audit_post", new Map<string, PyValue>()],
      ["notes", []],
      ["workspaces", new Map<string, PyValue>()],
      ["reworks", new Map<string, PyValue>()],
    ]) as PyDict;
    const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T105", ts]])]]);
    const verdict = new Map<string, PyValue>([
      ["schema_version", "themis.triage.v1"],
      ["task_id", "T105"],
      ["decision", "REWIND_CONTRACT"],
      ["normative_contract_quote", "执行门禁异议裁决"],
      ["gate_test_file", "tests/test_gate_t105_baseline.py"],
      ["gate_test_quote", "def test_pass"],
      ["adjudication_note", "合同与测试均要求驳回"],
    ]);
    const engine = new Engine(hub);
    const letter = new Map<string, PyValue>([
      ["to", "contract-glm"],
      ["type", "返工"],
      ["task_id", "T105-2-contract"],
      ["in_reply_to", "none"],
      ["摘要", "退回合同"],
      ["提交", "无"],
      ["验证", "裁决已立案"],
      ["偏离", "无"],
      ["需协调人决定", "无"],
      ["证据", "无"],
      ["brief", "请修改合同"],
    ]);
    const result = await engine.deliverCoordinatorLetter(state, letter, "womovie-c8", verdict);
    expect(result).toBeNull();
    expect((ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBe(false);
    expect(((ts.get("stages") as Map<string, PyValue>).get("2-contract") as Map<string, PyValue>).get("status")).toBe("assigned");
  });
});

// ============================================================================
// D09: startRework/startRetry 横幅注入
// ============================================================================

describe("D09: startRework/startRetry 横幅注入", () => {
  let tmpDir: string;
  afterEach(() => {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  test("startRework 注入横幅并消费 pending_gate_adjudication", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "t105-rework-"));
    const hub = new Hub(tmpDir);
    hub.ensure();
    mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
    writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Identity\n- plan_version: 1\n- base_sha: abc123\n\n## Goal\n测试\n");
    initGitRepo(tmpDir);
    const commitSha = commitFile(tmpDir, "test.txt", "test");
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["contract_task", "t105"],
      ["contract", new Map<string, PyValue>([["key", "t105"], ["version", 1n], ["dispatched", true]])],
      ["oracle", new Map<string, PyValue>([["sha", commitSha]])],
      ["base_head", commitSha],
      ["exec", new Map<string, PyValue>([["run_dir", ""], ["check_exit", 0n], ["scope_violations", 0n], ["status", "NEEDS_REVIEW"]])],
      ["gate_post", new Map<string, PyValue>()],
      ["jev", new Map<string, PyValue>()],
      ["pending_gate_adjudication", new Map<string, PyValue>([
        ["contract_lines", [7, 7]],
        ["normative_contract_quote", "测试"],
        ["gate_test_file", "test.py"],
        ["gate_test_lines", [1, 1]],
        ["gate_test_quote", "test"],
        ["adjudication_note", "裁决依据"],
        ["evidence_path", ".agent/mailbox/tasks/T105/evidence/triage-20261222T002628Z.json"],
      ])],
    ]) as PyDict;
    const previous = join(tmpDir, "previous");
    mkdirSync(previous);
    writeFileSync(join(previous, "state.json"), JSON.stringify({ state: "REVISE" }));
    const deps = { ...REAL_EXEC_DEPS, runPd: async (_h: unknown, args: readonly string[]) => {
      if (args.includes("branch")) return [0, "commit=" + commitSha + "\n"] as [number, string];
      return [0, ""] as [number, string];
    }, revalidateContract: async () => [] as string[], contractRequirements: async () => [] as string[] };
    const result = await startRework(hub, ts, previous, "audit", deps);
    expect(result).toBeNull();
    // After bumpContractVersion, the contract file is t105.v2.md
    const contractText = readFileSync(join(tmpDir, ".agent", "plans", "t105.v2.md"), "utf8");
    expect(contractText).toContain("战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）");
    expect(contractText).toContain("合同正文引用：第");
    expect(contractText).toContain("门禁测试文件：");
    expect(contractText).toContain("裁决依据：");
    expect(contractText).toContain("取证路径：");
    expect(ts.has("pending_gate_adjudication")).toBe(false);
  });

  test("startRetry 注入横幅并消费 pending_gate_adjudication", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "t105-retry-"));
    const hub = new Hub(tmpDir);
    hub.ensure();
    mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
    writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Identity\n- plan_version: 1\n- base_sha: abc123\n\n## Goal\n测试\n");
    initGitRepo(tmpDir);
    const commitSha = commitFile(tmpDir, "test.txt", "test");
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["contract_task", "t105"],
      ["contract", new Map<string, PyValue>([["key", "t105"], ["version", 1n], ["dispatched", true]])],
      ["oracle", new Map<string, PyValue>([["sha", commitSha]])],
      ["base_head", commitSha],
      ["exec", new Map<string, PyValue>([["run_dir", ""], ["check_exit", 1n], ["scope_violations", 0n], ["status", "NEEDS_REVIEW"]])],
      ["gate_post", new Map<string, PyValue>()],
      ["jev", new Map<string, PyValue>()],
      ["pending_gate_adjudication", new Map<string, PyValue>([
        ["contract_lines", [7, 7]],
        ["normative_contract_quote", "测试"],
        ["gate_test_file", "test.py"],
        ["gate_test_lines", [1, 1]],
        ["gate_test_quote", "test"],
        ["adjudication_note", "裁决依据"],
        ["evidence_path", ".agent/mailbox/tasks/T105/evidence/triage-20261222T002628Z.json"],
      ])],
      ["retry_notes", []],
    ]) as PyDict;
    const deps = { ...REAL_EXEC_DEPS, runPd: async () => [0, ""] as [number, string], revalidateContract: async () => [] as string[], contractRequirements: async () => [] as string[] };
    const result = await startRetry(hub, ts, "failed", deps);
    expect(result.length).toBe(0);
    // After bumpContractVersion, the contract file is t105.v2.md
    const contractText = readFileSync(join(tmpDir, ".agent", "plans", "t105.v2.md"), "utf8");
    expect(contractText).toContain("战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）");
    expect(ts.has("pending_gate_adjudication")).toBe(false);
  });
});

// ============================================================================
// D10: finishExec gate_disputes 优先级
// ============================================================================

describe("D10: finishExec gate_disputes 优先级", () => {
  test("gateDisputes 优先于旧正则", () => {
    const report = new Map<string, PyValue>([
      ["gate_disputes", [
        new Map<string, PyValue>([
          ["test_file", "tests/test_gate_t105_baseline.py"],
          ["test_case", "test_pass"],
          ["reason", "测试断言错误"],
        ]),
      ]],
    ]);
    const disputes = gateDisputes(report);
    expect(disputes.length).toBeGreaterThan(0);
    expect(disputes[0]).toContain("tests/test_gate_t105_baseline.py");
  });

  test("gateDisputes 空数组回退旧正则", () => {
    const report = new Map<string, PyValue>([
      ["gate_disputes", []],
      ["limitations", ["门禁测试有错"]],
    ]);
    const disputes = gateDisputes(report);
    expect(disputes.length).toBe(0);
    const claims = gateClaims(report);
    expect(claims.length).toBeGreaterThan(0);
  });

  test("gateDisputes 畸形元素不崩", () => {
    const report = new Map<string, PyValue>([
      ["gate_disputes", [
        "not a map",
        123,
        null,
        new Map<string, PyValue>(),
      ]],
    ]);
    const disputes = gateDisputes(report);
    expect(Array.isArray(disputes)).toBe(true);
  });
});

// ============================================================================
// D11: 同指纹防缠讼黑名单
// ============================================================================

describe("D11: 同指纹防缠讼黑名单", () => {
  test("gateClaimFingerprint 返回一致格式", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-fp3-"));
    try {
      const hub = { repo: tmpDir } as any;
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc123"], ["files", []], ["locked", true]])],
        ["base_head", "def456"],
      ]) as PyDict;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n");
      const { fingerprint, normativeSha, oracleSha } = gateClaimFingerprint(hub, ts);
      expect(fingerprint).toBe(`${normativeSha}:${oracleSha}`);
      expect(oracleSha).toBe("abc123");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("finishExec: 门禁全绿时忽略 gate_claims", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-finish1-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n测试\n");
      const runDir = join(tmpDir, "run");
      mkdirSync(runDir, { recursive: true });
      // Write state.json
      writeFileSync(join(runDir, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }));
      // Write scope.json
      writeFileSync(join(runDir, "scope.json"), JSON.stringify({ violations: [], files: [] }));
      // Write checks.json with gate test passed and another test failed (correct directory structure)
      mkdirSync(join(runDir, "checks", "01"), { recursive: true });
      writeFileSync(join(runDir, "checks", "01", "checks.json"), JSON.stringify({
        results: [
          { id: "gate-test", argv: ["pytest", "tests/test_gate_t105_baseline.py"], status: "passed", passed: true },
          { id: "other-test", argv: ["pytest", "other_test.py"], status: "failed", passed: false }
        ]
      }));
      // Write executor-report with gate_disputes
      writeFileSync(join(runDir, "executor-report.json"), JSON.stringify({
        gate_disputes: [
          { test_file: "tests/test_gate_t105_baseline.py", reason: "测试断言错误" }
        ]
      }));
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["base_head", "abc"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc"], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
        ["exec", new Map<string, PyValue>([["run_dir", runDir]])],
      ]) as PyDict;
      // Use controlled ExecDeps with mock runPd
      const mockDeps = {
        ...REAL_EXEC_DEPS,
        runPd: async () => [1, "check failed"] as [number, string],
      };
      await finishExec(hub, ts, runDir, 1n, mockDeps);
      // Should NOT set gate_claim because gate tests passed
      expect((ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBeFalsy();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("finishExec: 同指纹抑制 gate_claim", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-finish2-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n测试\n");
      const runDir = join(tmpDir, "run");
      mkdirSync(runDir, { recursive: true });
      // Write state.json
      writeFileSync(join(runDir, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }));
      // Write scope.json
      writeFileSync(join(runDir, "scope.json"), JSON.stringify({ violations: [], files: [] }));
      // Write checks.json with gate test failed (correct directory structure)
      mkdirSync(join(runDir, "checks", "01"), { recursive: true });
      writeFileSync(join(runDir, "checks", "01", "checks.json"), JSON.stringify({
        results: [
          { id: "gate-test", argv: ["pytest", "tests/test_gate_t105_baseline.py"], status: "failed", passed: false }
        ]
      }));
      // Write executor-report with gate_disputes
      writeFileSync(join(runDir, "executor-report.json"), JSON.stringify({
        gate_disputes: [
          { test_file: "tests/test_gate_t105_baseline.py", reason: "测试断言错误" }
        ]
      }));
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["base_head", "abc"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc"], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
        ["exec", new Map<string, PyValue>([["run_dir", runDir]])],
      ]) as PyDict;
      // Compute actual fingerprint
      const hubLike = { repo: tmpDir } as any;
      const actualFingerprint = gateClaimFingerprint(hubLike, ts).fingerprint;
      // Pre-populate with matching fingerprint
      ts.set("rejected_gate_claims", [actualFingerprint]);
      // Use controlled ExecDeps with mock runPd
      const mockDeps = {
        ...REAL_EXEC_DEPS,
        runPd: async () => [1, "check failed"] as [number, string],
      };
      await finishExec(hub, ts, runDir, 1n, mockDeps);
      // Should NOT set gate_claim because fingerprint is in blacklist
      expect((ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBeFalsy();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("finishExec: 新指纹恢复 gate_claim", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-finish3-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n测试\n");
      const runDir = join(tmpDir, "run");
      mkdirSync(runDir, { recursive: true });
      // Write checks.json with gate test failed (correct directory structure)
      mkdirSync(join(runDir, "checks", "01"), { recursive: true });
      writeFileSync(join(runDir, "checks", "01", "checks.json"), JSON.stringify({
        results: [
          { argv: ["pytest", "tests/test_gate_t105_baseline.py"], status: "failed" }
        ]
      }));
      // Write executor-report with gate_disputes
      writeFileSync(join(runDir, "executor-report.json"), JSON.stringify({
        gate_disputes: [
          { test_file: "tests/test_gate_t105_baseline.py", reason: "测试断言错误" }
        ]
      }));
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["base_head", "newsha"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "newsha"], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
        ["exec", new Map<string, PyValue>([["run_dir", runDir]])],
        ["rejected_gate_claims", ["normsha:oldsha"]], // Different fingerprint
      ]) as PyDict;
      await finishExec(hub, ts, runDir, 1n);
      // Should set gate_claim because fingerprint is NOT in blacklist
      expect((ts.get("exec") as Map<string, PyValue>).get("gate_claim")).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("oracle.sha 变化后指纹变化", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-fp4-"));
    try {
      const hub = { repo: tmpDir } as any;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n");
      const ts1 = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "sha1"], ["files", []], ["locked", true]])],
      ]) as PyDict;
      const ts2 = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "sha2"], ["files", []], ["locked", true]])],
      ]) as PyDict;
      const fp1 = gateClaimFingerprint(hub, ts1).fingerprint;
      const fp2 = gateClaimFingerprint(hub, ts2).fingerprint;
      expect(fp1).not.toBe(fp2);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("合同规范正文变化后指纹变化", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-fp5-"));
    try {
      const hub = { repo: tmpDir } as any;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc"], ["files", []], ["locked", true]])],
      ]) as PyDict;
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n版本1\n");
      const fp1 = gateClaimFingerprint(hub, ts).fingerprint;
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n\n## Goal\n版本2\n");
      const fp2 = gateClaimFingerprint(hub, ts).fingerprint;
      expect(fp1).not.toBe(fp2);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("rejected_gate_claims 去重", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-fp6-"));
    try {
      const hub = { repo: tmpDir } as any;
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), "# TASK: T105\n");
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc"], ["files", []], ["locked", true]])],
        ["rejected_gate_claims", ["fp1", "fp2"]],
      ]) as PyDict;
      const fp = gateClaimFingerprint(hub, ts).fingerprint;
      // Simulate adding same fingerprint twice
      const claims = ts.get("rejected_gate_claims") as string[];
      if (!claims.includes(fp)) claims.push(fp);
      if (!claims.includes(fp)) claims.push(fp); // Try to add again
      // Should only have 3 items (fp1, fp2, fp) not 4
      expect(claims.length).toBe(3);
      expect(claims.filter(x => x === fp).length).toBe(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ============================================================================
// D12: 提示词与模板
// ============================================================================

describe("D12: 提示词与模板", () => {
  test("OUTPUT_SPECS.coordinator 包含 triage-verdict.json 说明", async () => {
    const { OUTPUT_SPECS } = await import("@themis/hub/constants");
    expect(OUTPUT_SPECS.coordinator).toContain("triage-verdict.json");
    expect(OUTPUT_SPECS.coordinator).toContain("REJECT_GATE_CLAIM");
    expect(OUTPUT_SPECS.coordinator).toContain("APPROVE_GATE_HOTFIX");
    expect(OUTPUT_SPECS.coordinator).toContain("REWIND_CONTRACT");
  });

  test("turnPrompt 在 gate_claim 为真时加入裁决说明", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-prompt-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["title", "测试任务"],
        ["status", "active"],
        ["tier", "L2"],
        ["exec", new Map<string, PyValue>([["gate_claim", true]])],
        ["stages", new Map<string, PyValue>([
          ["1-plan", new Map<string, PyValue>([["status", "delivered"]])],
          ["2-contract", new Map<string, PyValue>([["status", "delivered"]])],
          ["3-gate-pre", new Map<string, PyValue>([["status", "delivered"]])],
          ["3j-jev", new Map<string, PyValue>([["status", "delivered"]])],
          ["4-audit-pre", new Map<string, PyValue>([["status", "delivered"]])],
          ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
          ["6-gate-post", new Map<string, PyValue>([["status", "idle"]])],
          ["6j-jev", new Map<string, PyValue>([["status", "idle"]])],
          ["7-audit-post", new Map<string, PyValue>([["status", "idle"]])],
        ])],
        ["contract", new Map<string, PyValue>([["key", "t105"], ["validated", true]])],
        ["oracle", new Map<string, PyValue>([["locked", false]])],
        ["audit_pre", new Map<string, PyValue>()],
        ["audit_post", new Map<string, PyValue>()],
        ["gate_post", new Map<string, PyValue>()],
        ["notes", []],
      ]) as PyDict;
      const prompt = turnPrompt(hub, ts, "womovie-c8", "T105-5-exec", [], tmpDir);
      expect(prompt).toContain("triage-verdict.json");
      expect(prompt).toContain("REJECT_GATE_CLAIM");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("turnPrompt 在 gate_claim 为假时不加入裁决说明", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-prompt2-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["title", "测试任务"],
        ["status", "active"],
        ["tier", "L2"],
        ["exec", new Map<string, PyValue>([["gate_claim", false]])],
        ["stages", new Map<string, PyValue>([
          ["1-plan", new Map<string, PyValue>([["status", "delivered"]])],
          ["2-contract", new Map<string, PyValue>([["status", "delivered"]])],
          ["3-gate-pre", new Map<string, PyValue>([["status", "delivered"]])],
          ["3j-jev", new Map<string, PyValue>([["status", "delivered"]])],
          ["4-audit-pre", new Map<string, PyValue>([["status", "delivered"]])],
          ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
          ["6-gate-post", new Map<string, PyValue>([["status", "idle"]])],
          ["6j-jev", new Map<string, PyValue>([["status", "idle"]])],
          ["7-audit-post", new Map<string, PyValue>([["status", "idle"]])],
        ])],
        ["contract", new Map<string, PyValue>([["key", "t105"], ["validated", true]])],
        ["oracle", new Map<string, PyValue>([["locked", false]])],
        ["audit_pre", new Map<string, PyValue>()],
        ["audit_post", new Map<string, PyValue>()],
        ["gate_post", new Map<string, PyValue>()],
        ["notes", []],
      ]) as PyDict;
      const prompt = turnPrompt(hub, ts, "womovie-c8", "T105-5-exec", [], tmpDir);
      expect(prompt).not.toContain("triage-verdict.json");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("turnPrompt: gate_claim 为真时包含完整规则", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-prompt3-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["title", "测试任务"],
        ["status", "active"],
        ["tier", "L2"],
        ["exec", new Map<string, PyValue>([["gate_claim", true]])],
        ["stages", new Map<string, PyValue>([
          ["1-plan", new Map<string, PyValue>([["status", "delivered"]])],
          ["2-contract", new Map<string, PyValue>([["status", "delivered"]])],
          ["3-gate-pre", new Map<string, PyValue>([["status", "delivered"]])],
          ["3j-jev", new Map<string, PyValue>([["status", "delivered"]])],
          ["4-audit-pre", new Map<string, PyValue>([["status", "delivered"]])],
          ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
          ["6-gate-post", new Map<string, PyValue>([["status", "idle"]])],
          ["6j-jev", new Map<string, PyValue>([["status", "idle"]])],
          ["7-audit-post", new Map<string, PyValue>([["status", "idle"]])],
        ])],
        ["contract", new Map<string, PyValue>([["key", "t105"], ["validated", true]])],
        ["oracle", new Map<string, PyValue>([["locked", false]])],
        ["audit_pre", new Map<string, PyValue>()],
        ["audit_post", new Map<string, PyValue>()],
        ["gate_post", new Map<string, PyValue>()],
        ["notes", []],
      ]) as PyDict;
      const prompt = turnPrompt(hub, ts, "womovie-c8", "T105-5-exec", [], tmpDir);
      // Should contain all 7 fields
      expect(prompt).toContain("schema_version");
      expect(prompt).toContain("task_id");
      expect(prompt).toContain("decision");
      expect(prompt).toContain("normative_contract_quote");
      expect(prompt).toContain("gate_test_file");
      expect(prompt).toContain("gate_test_quote");
      expect(prompt).toContain("adjudication_note");
      // Should contain all 3 decisions
      expect(prompt).toContain("REJECT_GATE_CLAIM");
      expect(prompt).toContain("APPROVE_GATE_HOTFIX");
      expect(prompt).toContain("REWIND_CONTRACT");
      // Should contain physical limits
      expect(prompt).toContain("240");
      expect(prompt).toContain("3");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("OUTPUT_SPECS.coordinator: 包含完整字段说明", async () => {
    const { OUTPUT_SPECS } = await import("@themis/hub/constants");
    const spec = OUTPUT_SPECS.coordinator;
    // Should mention all 7 fields
    expect(spec).toContain("schema_version");
    expect(spec).toContain("task_id");
    expect(spec).toContain("decision");
    expect(spec).toContain("normative_contract_quote");
    expect(spec).toContain("gate_test_file");
    expect(spec).toContain("gate_test_quote");
    expect(spec).toContain("adjudication_note");
    // Should mention version constant
    expect(spec).toContain("themis.triage.v1");
    // Should mention all 3 decisions with target stages
    expect(spec).toContain("REJECT_GATE_CLAIM");
    expect(spec).toContain("5-exec");
    expect(spec).toContain("APPROVE_GATE_HOTFIX");
    expect(spec).toContain("3-gate-pre");
    expect(spec).toContain("REWIND_CONTRACT");
    expect(spec).toContain("2-contract");
  });
});

// ============================================================================
// B4/D13 真实模块补强套件：BrokerAdjudicator 公开 RPC、完整 3x3 矩阵、
// Engine 零副作用与取证落盘、startRework/startRetry 不变式与失败保底、
// finishExec 全分支事件与文案、提示词与模板完整性
// ============================================================================

interface DispatcherMailSendResult {
  envelope: V2ToolResultEnvelope;
  attemptStatus: string;
  receiptCount: number;
}

async function runRealDispatcherMailSend(triageVerdictContent: string | null): Promise<DispatcherMailSendResult> {
  const dir = mkdtempSync(join(tmpdir(), "t105-broker-rpc-"));
  const srcDir = join(dir, "src");
  const buildDir = join(dir, "build");
  const tmpDirPath = join(dir, "tmp");
  const draftDir = join(dir, "draft");
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(tmpDirPath, { recursive: true });
  mkdirSync(draftDir, { recursive: true });

  writeFileSync(join(draftDir, "coordinator-letters.json"), JSON.stringify([]), "utf8");
  writeFileSync(join(draftDir, "state.md"), "# 协调人断点\n", "utf8");
  if (triageVerdictContent !== null) {
    writeFileSync(join(draftDir, "triage-verdict.json"), triageVerdictContent, "utf8");
  }

  const controlDb = ControlDb.open(join(dir, ".agent", "control.db"));
  try {
    const attemptId = `att_${randomUUID()}`;
    const taskId = "task_t105_disp";
    const kernelEpoch = "epoch_t105_disp";
    const manifest: V2LaunchManifest = {
      schema_version: "2.0",
      launch_id: `lch_${randomUUID()}`,
      project_id: "proj_t105",
      task_id: taskId,
      attempt_id: attemptId,
      worker_name: "womovie-c8",
      role: "dispatcher",
      attempt_purpose: "COORDINATE",
      session_id: `sess_${taskId}`,
      phase: "EXECUTE",
      stage_revision: 1,
      state_version: 2,
      kernel_epoch: kernelEpoch,
      fence: 1,
      config_revision: 1,
      policy_sha256: sha256Prefixed("policy"),
      prompt_artifact_id: "art_prompt",
      context_artifact_ids: [],
      source_manifest_sha256: sha256Prefixed("sources"),
      role_tools: [...V2_TOOLS],
      read_roots: ["src", "build", "tmp", "draft"],
      write_rules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
      deny_rules: [],
      backend_profile: "TOOLS_ONLY",
      provider_ref: "loopback-sse",
      model_id: "loopback-v1",
      requested_thinking_level: "off",
      degradation_policy: "reject",
      limits: {
        timeout_ms: 60_000,
        command_timeout_ms: 10_000,
        memory_limit_bytes: 512 * 1024 * 1024,
        pids_limit: 32,
        max_tool_calls: 64,
        max_inference_calls: 16,
        log_limit_bytes: 1024 * 1024,
        total_log_limit_bytes: 4 * 1024 * 1024,
        context_budget_tokens: 32_000,
        output_budget_tokens: 4_096,
      },
      inbox_msg_ids: [],
      carry_source: null,
      runner_profiles: {},
    };
    const manifestSha = sha256Prefixed(canonicalJson(manifest));
    const now = utcNow();

    controlDb.db
      .prepare(
        `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
         VALUES(?, ?, 'EXECUTE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
      )
      .run(taskId, manifest.project_id, manifest.policy_sha256, now, now);
    controlDb.db
      .prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'dispatcher', ?)")
      .run(manifest.session_id, taskId, now);
    controlDb.db
      .prepare(
        `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
         VALUES(?, ?, ?, 'w_disp', 'dispatcher', 'EXECUTE', 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
      )
      .run(
        attemptId,
        taskId,
        manifest.session_id,
        kernelEpoch,
        Math.floor(performance.now() + 60_000),
        manifestSha,
        sha256Prefixed("ws0"),
        now,
      );

    const ticket = issueLaunchTicket(controlDb, {
      attemptId,
      kernelEpoch,
      grantManifestSha256: manifestSha,
    });

    const adjudicator = new BrokerAdjudicator({
      controlDb,
      repoRoot: dir,
      kernelEpoch,
      hubSchemasDir: HUB_SCHEMAS_DIR,
    });
    adjudicator.registerAttempt({
      manifest,
      launchManifestSha256: manifestSha,
      roots: { src: srcDir, build: buildDir, tmp: tmpDirPath, draft: draftDir },
      turnDeadlineMonoMs: Math.floor(performance.now() + 60_000),
      requireRoleSchemaValidation: true,
    });

    const peer: PeerIdentity = { clientPid: process.pid, processStartId: "t105-broker-test" };
    await adjudicator.handleRpc(
      "worker.bootstrap",
      {
        ticket: ticket.plaintextToken,
        pid: process.pid,
        process_start_id: "t105-broker-test",
        launch_manifest_sha256: manifestSha,
      },
      peer,
    );

    const toolResp = await adjudicator.handleRpc(
      "worker.tool",
      {
        attempt_id: attemptId,
        kernel_epoch: kernelEpoch,
        fence: 1,
        call_id: "call_mail_1",
        accepted_response_id: "resp_1",
        call_index: 0,
        operation_key: `op_${randomUUID()}`,
        tool: "mail_send",
        arguments: {
          to: "exec-step",
          in_reply_to: null,
          kind: "HANDOFF",
          disposition: "HANDOFF",
          summary: "协调人本轮交差",
          verification: "无",
          deviation: "无",
          decision_needed: "无",
          evidence_ids: [],
          candidate_manifest_sha256: null,
          commit_oid: null,
        },
      },
      peer,
    );

    const attemptRow = controlDb.getAttempt(attemptId);
    const receiptRow = controlDb.db
      .prepare("SELECT COUNT(*) AS cnt FROM receipts WHERE attempt_id = ?")
      .get(attemptId) as { cnt: number };
    return {
      envelope: toolResp.result as V2ToolResultEnvelope,
      attemptStatus: attemptRow?.status ?? "MISSING",
      receiptCount: receiptRow.cnt,
    };
  } finally {
    controlDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function readEventKinds(hub: Hub): string[] {
  const eventsPath = join(hub.root, "ledger", "events.jsonl");
  if (!existsSync(eventsPath)) return [];
  return readFileSync(eventsPath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const rec = JSON.parse(line) as { event?: string; kind?: string };
      return rec.event ?? rec.kind ?? "";
    });
}

describe("D01/D02 边界补强: Tombstone 剥离、bumpContractVersion 哈希稳定与防泄漏边界", () => {
  test("extractNormativeContract 剥离 Tombstone 且经真实 bumpContractVersion 后哈希恒定", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-norm-bump-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      const original = [
        "# TASK: t105-norm",
        "",
        "## Identity",
        "- plan_version: 1",
        "- base_sha: 1111111111111111111111111111111111111111",
        "- executor: role:execution",
        "- repository: ThemisTally",
        "",
        "## Behavior contract",
        "规范合同正文不可被动态尾节改变。",
        "",
        "## Definition of done",
        "- D01: 通过规范合同哈希测试。",
        "",
      ].join("\n");
      writeFileSync(join(tmpDir, ".agent", "plans", "t105-norm.md"), original, "utf8");
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract_task", "t105-norm"],
        ["contract", new Map<string, PyValue>([["key", "t105-norm"], ["version", 1n], ["dispatched", true]])],
      ]) as PyDict;

      const originalSha = normativeContractSha256(original);
      const problems = await bumpContractVersion(hub, ts);
      expect(problems).toEqual([]);
      const v2Text = readFileSync(join(tmpDir, ".agent", "plans", "t105-norm.v2.md"), "utf8");
      const withTails = `${v2Text}\n\n## Tombstone（作废记录）\n- 已归档\n\n## Gate Compat\n- 兼容项\n\n## 站主决定\n- 站主拍板\n`;
      expect(extractNormativeContract(withTails)).not.toContain("Tombstone");
      expect(normativeContractSha256(withTails)).toBe(originalSha);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("assertNoCodeLeak 拦截波浪围栏与 diff 行，放行含 class/function/interface 符号名的中文归因", () => {
    expect(assertNoCodeLeak("adjudication_note", "~~~\ncode\n~~~")).toContain("代码围栏");
    expect(assertNoCodeLeak("adjudication_note", "- 删除的旧代码")).toContain("diff 补丁行");
    expect(assertNoCodeLeak("adjudication_note", "@@ -10,3 +10,4 @@")).toContain("diff 补丁行");
    expect(
      assertNoCodeLeak(
        "adjudication_note",
        "与 class Engine 中 function validateTriageVerdict 及 interface TriageHub 的合同约定一致，驳回异议。",
      ),
    ).toBeNull();
  });

  test("locateNormalizedSubstring 拒绝被篡改单个标识符的伪造测试引用", () => {
    const source = "def test_gate_triage():\n    assert expected_value == actual_value\n";
    expect(locateNormalizedSubstring(source, "assert expected_value == actual_value").matched).toBe(true);
    expect(locateNormalizedSubstring(source, "assert expected_value == wrong_value").matched).toBe(false);
  });
});

describe("D05 真实 BrokerAdjudicator dispatcher terminal mail_send 校验", () => {
  const validVerdict = {
    schema_version: "themis.triage.v1",
    task_id: "T105-5-exec",
    decision: "REJECT_GATE_CLAIM",
    normative_contract_quote: "规范合同正文精确片段测试",
    gate_test_file: "tests/test_gate_t105_baseline.py",
    gate_test_quote: "def test_gate_baseline():",
    adjudication_note: "合同与基准测试一致，驳回执行端异议。",
  };

  test("缺失 draft/triage-verdict.json 时保持旧行为并原子终结", async () => {
    const res = await runRealDispatcherMailSend(null);
    expect(res.envelope.ok).toBe(true);
    expect(res.attemptStatus).toBe("FINALIZED");
    expect(res.receiptCount).toBe(1);
  });

  test("合法 draft/triage-verdict.json 通过 BrokerAdjudicator 校验并原子终结", async () => {
    const res = await runRealDispatcherMailSend(JSON.stringify(validVerdict));
    expect(res.envelope.ok).toBe(true);
    expect(res.attemptStatus).toBe("FINALIZED");
    expect(res.receiptCount).toBe(1);
  });

  test("各种畸形或违反 Schema 的 draft/triage-verdict.json 均在 mail_send 阶段被可恢复拒收", async () => {
    const invalidCases: readonly [string, string][] = [
      ["空白文件", "   \n\t  "],
      ["非法 JSON", "{ broken json"],
      ["非对象 JSON（数组）", JSON.stringify(["not", "an", "object"])],
      ["多余字段（additionalProperties: false）", JSON.stringify({ ...validVerdict, extra_field: "forbidden" })],
      ["错误 schema_version", JSON.stringify({ ...validVerdict, schema_version: "themis.triage.v2" })],
      ["非法 decision 枚举", JSON.stringify({ ...validVerdict, decision: "ALLOW_ANYTHING" })],
      ["超长字段（超过 maxLength 600）", JSON.stringify({ ...validVerdict, adjudication_note: "长".repeat(601) })],
    ];
    for (const [label, content] of invalidCases) {
      const res = await runRealDispatcherMailSend(content);
      expect(res.envelope.ok, label).toBe(false);
      expect(res.envelope.code, label).toBe("VALIDATION_REJECTED");
      expect(res.envelope.retryable, label).toBe(true);
      expect(res.envelope.error?.message.length ?? 0, label).toBeGreaterThan(0);
      expect(res.attemptStatus, label).toBe("RUNNING");
      expect(res.receiptCount, label).toBe(0);
    }
  });
});

describe("D06 补强: 完整 3x3 guard 矩阵、owner_rework 优先权与提示全覆盖", () => {
  test("guard 完整 3x3 决策矩阵（含缺省决策）精确放行对角线、拦截非对角线", () => {
    const targets: readonly [string, string, string][] = [
      ["5-exec", "exec-step", "REJECT_GATE_CLAIM"],
      ["3-gate-pre", "gate-sonnet", "APPROVE_GATE_HOTFIX"],
      ["2-contract", "contract-glm", "REWIND_CONTRACT"],
    ];
    const decisions: readonly (string | undefined)[] = [
      undefined,
      "REJECT_GATE_CLAIM",
      "APPROVE_GATE_HOTFIX",
      "REWIND_CONTRACT",
    ];
    for (const [suffix, worker, expected] of targets) {
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["status", "active"],
        ["exec", new Map<string, PyValue>([["gate_claim", true], ["attempts_left", 3n], ["run_dir", "/tmp/r"]])],
        ["oracle", new Map<string, PyValue>([["sha", "abc123"]])],
        ["stages", new Map<string, PyValue>([[suffix, new Map<string, PyValue>([["status", "failed"]])]])],
      ]) as PyDict;
      const meta = new Map<string, string>([
        ["from", "womovie-c8"],
        ["to", worker],
        ["task-id", `T105-${suffix}`],
        ["type", "返工"],
      ]);
      for (const decision of decisions) {
        const res = decision === undefined ? guard(ts, meta) : guard(ts, meta, { gateClaimDecision: decision });
        if (decision === expected) {
          expect(res, `${suffix} with ${decision}`).toBeNull();
        } else {
          expect(res, `${suffix} with ${String(decision)}`).toContain("draft/triage-verdict.json");
        }
      }
    }
  });

  test("owner_rework 匹配目标阶段时优先级高于 gate_claim 锁", () => {
    for (const [suffix, worker] of [
      ["5-exec", "exec-step"],
      ["3-gate-pre", "gate-sonnet"],
      ["2-contract", "contract-glm"],
    ] as const) {
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["status", "active"],
        ["exec", new Map<string, PyValue>([["gate_claim", true]])],
        ["owner_rework", new Map<string, PyValue>([["suffix", suffix], ["msg", "m-owner"]])],
        ["stages", new Map<string, PyValue>([[suffix, new Map<string, PyValue>([["status", "failed"]])]])],
      ]) as PyDict;
      const meta = new Map<string, string>([
        ["from", "womovie-c8"],
        ["to", worker],
        ["task-id", `T105-${suffix}`],
        ["type", "返工"],
      ]);
      expect(guard(ts, meta)).toBeNull();
    }
  });

  test("allowedMoves 与 stageStatusTable 在 gate_claim 为真时完整列出全部 3 项决策与 3 个目标阶段", () => {
    const ts = new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["tier", "L2"],
      ["exec", new Map<string, PyValue>([["gate_claim", true]])],
      ["stages", new Map<string, PyValue>([
        ["1-plan", new Map<string, PyValue>([["status", "delivered"]])],
        ["2-contract", new Map<string, PyValue>([["status", "delivered"]])],
        ["3-gate-pre", new Map<string, PyValue>([["status", "delivered"]])],
        ["3j-jev", new Map<string, PyValue>([["status", "delivered"]])],
        ["4-audit-pre", new Map<string, PyValue>([["status", "delivered"]])],
        ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
        ["6-gate-post", new Map<string, PyValue>([["status", "idle"]])],
        ["6j-jev", new Map<string, PyValue>([["status", "idle"]])],
        ["7-audit-post", new Map<string, PyValue>([["status", "idle"]])],
      ])],
      ["contract", new Map<string, PyValue>([["key", "t105"], ["version", 1n], ["validated", true]])],
      ["oracle", new Map<string, PyValue>([["sha", "abc123"], ["locked", true]])],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["gate_post", new Map<string, PyValue>()],
    ]) as PyDict;
    const movesText = allowedMoves(ts).join("\n");
    const tableText = stageStatusTable(ts);
    for (const token of [
      "draft/triage-verdict.json",
      "REJECT_GATE_CLAIM",
      "5-exec",
      "APPROVE_GATE_HOTFIX",
      "3-gate-pre",
      "REWIND_CONTRACT",
      "2-contract",
    ]) {
      expect(movesText).toContain(token);
      expect(tableText).toContain(token);
    }
  });
});

describe("D07/D08 补强: Engine 取证落盘、同秒不覆盖、黑名单去重、事件/信箱与零副作用拒收", () => {
  function setupEngineFixture(prefix: string): { tmpDir: string; hub: Hub; commitSha: string } {
    const tmpDir = mkdtempSync(join(tmpdir(), prefix));
    const hub = new Hub(tmpDir);
    hub.ensure();
    mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
    writeFileSync(
      join(tmpDir, ".agent", "plans", "t105.md"),
      [
        "# TASK: T105",
        "",
        "## Identity",
        "- plan_version: 1",
        "- base_sha: 0000000000000000000000000000000000000000",
        "",
        "## Behavior contract",
        "合同明确要求实现门禁异议裁决逻辑，不得擅自修改锁定测试。",
        "",
        "## Rework（返工第 1 轮，内核追加）",
        "- 这是动态追加的返工日志，不可被规范合同引用。",
        "",
      ].join("\n"),
      "utf8",
    );
    initGitRepo(tmpDir);
    mkdirSync(join(tmpDir, "tests"), { recursive: true });
    const commitSha = commitFile(
      tmpDir,
      "tests/test_gate_t105_baseline.py",
      "def test_gate_contract_alignment():\n    expected = 'ok'\n    assert expected == 'ok'\n",
    );
    return { tmpDir, hub, commitSha };
  }

  function makeTaskState(commitSha: string): PyDict {
    return new Map<string, PyValue>([
      ["task", "T105"],
      ["status", "active"],
      ["tier", "L2"],
      ["contract_task", "t105"],
      ["contract", new Map<string, PyValue>([["key", "t105"], ["version", 1n]])],
      ["oracle", new Map<string, PyValue>([["sha", commitSha], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
      ["base_head", commitSha],
      ["exec", new Map<string, PyValue>([["gate_claim", true], ["run_dir", "/tmp/run"], ["gate_claims", ["门禁断言与合同不符"]]])],
      ["stages", new Map<string, PyValue>([
        ["2-contract", new Map<string, PyValue>([["status", "failed"]])],
        ["3-gate-pre", new Map<string, PyValue>([["status", "failed"]])],
        ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
      ])],
      ["audit_pre", new Map<string, PyValue>()],
      ["audit_post", new Map<string, PyValue>()],
      ["notes", []],
      ["workspaces", new Map<string, PyValue>()],
      ["reworks", new Map<string, PyValue>()],
    ]) as PyDict;
  }

  function makeLetter(to: string, taskId: string, extra?: ReadonlyArray<readonly [string, PyValue]>): PyDict {
    const map = new Map<string, PyValue>([
      ["to", to],
      ["type", "返工"],
      ["task_id", taskId],
      ["in_reply_to", "none"],
      ["摘要", "门禁异议立案裁决"],
      ["提交", "无"],
      ["验证", "已核对合同与测试源码"],
      ["偏离", "无"],
      ["需协调人决定", "无"],
      ["证据", "无"],
      ["brief", "请按裁决意见推进下一轮。"],
    ]);
    if (extra) {
      for (const [k, v] of extra) map.set(k, v);
    }
    return map;
  }

  function makeVerdict(decision: string, overrides?: ReadonlyArray<readonly [string, PyValue]>): PyDict {
    const map = new Map<string, PyValue>([
      ["schema_version", "themis.triage.v1"],
      ["task_id", "T105"],
      ["decision", decision],
      ["normative_contract_quote", "合同明确要求实现门禁异议裁决逻辑"],
      ["gate_test_file", "tests/test_gate_t105_baseline.py"],
      ["gate_test_quote", "assert expected == 'ok'"],
      ["adjudication_note", "合同与基准测试语义完全一致，按裁决执行。"],
    ]);
    if (overrides) {
      for (const [k, v] of overrides) map.set(k, v);
    }
    return map;
  }

  test("REJECT_GATE_CLAIM: 证据实际落盘、同秒不覆盖、黑名单去重、pending 全字段、事件与收件箱全验证", async () => {
    const { tmpDir, hub, commitSha } = setupEngineFixture("t105-eng-rej-");
    try {
      const ts = makeTaskState(commitSha);
      const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T105", ts]])]]);
      const engine = new Engine(hub);
      const expectedFp = gateClaimFingerprint(hub, ts).fingerprint;

      const err = await engine.deliverCoordinatorLetter(
        state,
        makeLetter("exec-step", "T105-5-exec"),
        "womovie-c8",
        makeVerdict("REJECT_GATE_CLAIM"),
      );
      expect(err).toBeNull();
      expect((ts.get("exec") as PyDict).get("gate_claim")).toBe(false);
      expect(ts.get("rejected_gate_claims")).toEqual([expectedFp]);

      const pending = ts.get("pending_gate_adjudication") as PyDict;
      expect(pending instanceof Map).toBe(true);
      expect(pending.get("contract_lines")).toEqual([6, 6]);
      expect(pending.get("gate_test_lines")).toEqual([3, 3]);
      expect(pending.get("fingerprint")).toBe(expectedFp);
      const evidencePath = pending.get("evidence_path") as string;
      expect(evidencePath).toMatch(/^\.agent\/mailbox\/tasks\/T105\/evidence\/triage-[0-9T]+Z\.json$/);

      const diskFile = join(tmpDir, evidencePath);
      expect(existsSync(diskFile)).toBe(true);
      const diskJson = JSON.parse(readFileSync(diskFile, "utf8")) as Record<string, unknown>;
      expect(diskJson["decision"]).toBe("REJECT_GATE_CLAIM");
      expect(diskJson["contract_lines"]).toEqual([6, 6]);
      expect(diskJson["gate_test_lines"]).toEqual([3, 3]);
      expect(diskJson["fingerprint"]).toBe(expectedFp);
      expect(diskJson["evidence_path"]).toBe(evidencePath);

      // 再次在同指纹下驳回：黑名单去重，且同秒归档不覆盖先前文件
      (ts.get("exec") as PyDict).set("gate_claim", true);
      ((ts.get("stages") as PyDict).get("5-exec") as PyDict).set("status", "failed");
      const err2 = await engine.deliverCoordinatorLetter(
        state,
        makeLetter("exec-step", "T105-5-exec"),
        "womovie-c8",
        makeVerdict("REJECT_GATE_CLAIM"),
      );
      expect(err2).toBeNull();
      expect(ts.get("rejected_gate_claims")).toEqual([expectedFp]);
      const evidenceDir = join(hub.taskDir("T105"), "evidence");
      const files = readdirSync(evidenceDir).filter((f) => f.startsWith("triage-") && f.endsWith(".json"));
      expect(files.length).toBe(2);
      expect(existsSync(diskFile)).toBe(true);

      // 事件与收件箱均落盘
      expect(readEventKinds(hub)).toContain("gate_claim.rejected");
      const inboxFiles = readdirSync(join(hub.root, "inbox", "exec-step", "new"));
      expect(inboxFiles.length).toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("APPROVE_GATE_HOTFIX 与 REWIND_CONTRACT: 证据、状态字段、事件与收件箱全验证", async () => {
    const f1 = setupEngineFixture("t105-eng-hotfix-");
    try {
      const ts = makeTaskState(f1.commitSha);
      const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T105", ts]])]]);
      const engine = new Engine(f1.hub);
      const err = await engine.deliverCoordinatorLetter(
        state,
        makeLetter("gate-sonnet", "T105-3-gate-pre"),
        "womovie-c8",
        makeVerdict("APPROVE_GATE_HOTFIX"),
      );
      expect(err).toBeNull();
      expect((ts.get("exec") as PyDict).get("gate_claim")).toBe(true);
      expect(ts.has("rejected_gate_claims")).toBe(false);
      expect(ts.has("pending_gate_adjudication")).toBe(false);
      const hotfix = ts.get("hotfix") as PyDict;
      expect(hotfix instanceof Map).toBe(true);
      expect(hotfix.get("previous_oracle")).toBe(f1.commitSha);
      expect(hotfix.get("claims")).toEqual(["门禁断言与合同不符"]);
      const adj = hotfix.get("adjudication") as PyDict;
      expect(adj instanceof Map).toBe(true);
      expect(adj.get("gate_test_lines")).toEqual([3, 3]);
      expect(adj.get("adjudication_note")).toContain("合同与基准测试");
      expect(existsSync(join(f1.tmpDir, adj.get("evidence_path") as string))).toBe(true);
      const kinds = readEventKinds(f1.hub);
      expect(kinds).toContain("gate_claim.hotfix_approved");
      expect(kinds).toContain("hotfix.started");
      expect(readdirSync(join(f1.hub.root, "inbox", "gate-sonnet", "new")).length).toBe(1);
    } finally {
      rmSync(f1.tmpDir, { recursive: true, force: true });
    }

    const f2 = setupEngineFixture("t105-eng-rewind-");
    try {
      const ts = makeTaskState(f2.commitSha);
      const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T105", ts]])]]);
      const engine = new Engine(f2.hub);
      const err = await engine.deliverCoordinatorLetter(
        state,
        makeLetter("contract-glm", "T105-2-contract"),
        "womovie-c8",
        makeVerdict("REWIND_CONTRACT"),
      );
      expect(err).toBeNull();
      expect((ts.get("exec") as PyDict).get("gate_claim")).toBe(false);
      const evidenceDir = join(f2.hub.taskDir("T105"), "evidence");
      expect(readdirSync(evidenceDir).filter((f) => f.startsWith("triage-")).length).toBe(1);
      expect(readEventKinds(f2.hub)).toContain("gate_claim.contract_rewound");
      expect(readdirSync(join(f2.hub.root, "inbox", "contract-glm", "new")).length).toBe(1);
    } finally {
      rmSync(f2.tmpDir, { recursive: true, force: true });
    }
  });

  test("所有拒收分支（缺裁决/错决策/伪造引用/越界测试文件/缺 brief/非法 carry）零副作用", async () => {
    const cases: ReadonlyArray<{
      name: string;
      letter: PyDict;
      verdict?: PyValue | undefined;
    }> = [
      { name: "缺裁决", letter: makeLetter("exec-step", "T105-5-exec") },
      { name: "决策与目标不匹配(5-exec给APPROVE)", letter: makeLetter("exec-step", "T105-5-exec"), verdict: makeVerdict("APPROVE_GATE_HOTFIX") },
      { name: "决策与目标不匹配(3-gate-pre给REJECT)", letter: makeLetter("gate-sonnet", "T105-3-gate-pre"), verdict: makeVerdict("REJECT_GATE_CLAIM") },
      { name: "伪造合同引用（引自Rework动态尾节）", letter: makeLetter("exec-step", "T105-5-exec"), verdict: makeVerdict("REJECT_GATE_CLAIM", [["normative_contract_quote", "这是动态追加的返工日志，不可被规范合同引用"]]) },
      { name: "伪造基准测试引用", letter: makeLetter("exec-step", "T105-5-exec"), verdict: makeVerdict("REJECT_GATE_CLAIM", [["gate_test_quote", "assert completely_fabricated == 42"]]) },
      { name: "未锁定的 gate_test_file", letter: makeLetter("exec-step", "T105-5-exec"), verdict: makeVerdict("REJECT_GATE_CLAIM", [["gate_test_file", "tests/other_untracked.py"]]) },
      { name: "合法裁决但缺 brief（原子前置校验，quizs 工人 gate-sonnet）", letter: makeLetter("gate-sonnet", "T105-3-gate-pre", [["brief", ""]]), verdict: makeVerdict("APPROVE_GATE_HOTFIX") },
      { name: "合法裁决但非合同阶段带 carry（原子前置校验）", letter: makeLetter("exec-step", "T105-5-exec", [["carry", "attempt-001"], ["carry_why", "reason"]]), verdict: makeVerdict("REJECT_GATE_CLAIM") },
    ];

    for (const tc of cases) {
      const { tmpDir, hub, commitSha } = setupEngineFixture("t105-eng-noside-");
      try {
        const ts = makeTaskState(commitSha);
        const state = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T105", ts]])]]);
        const engine = new Engine(hub);
        const err = await engine.deliverCoordinatorLetter(state, tc.letter, "womovie-c8", tc.verdict);
        expect(err, tc.name).not.toBeNull();
        expect((ts.get("exec") as PyDict).get("gate_claim"), tc.name).toBe(true);
        expect(ts.has("rejected_gate_claims"), tc.name).toBe(false);
        expect(ts.has("pending_gate_adjudication"), tc.name).toBe(false);
        expect(ts.has("hotfix"), tc.name).toBe(false);
        const evidenceDir = join(hub.taskDir("T105"), "evidence");
        const evidenceCount = existsSync(evidenceDir) ? readdirSync(evidenceDir).length : 0;
        expect(evidenceCount, tc.name).toBe(0);
        const kinds = readEventKinds(hub);
        expect(kinds.some((k) => k.startsWith("gate_claim.")), tc.name).toBe(false);
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });
});

describe("D09 补强: startRework/startRetry 横幅位置、规范哈希不变、仅消费一次与失败保留", () => {
  const sampleContract = [
    "# TASK: T105",
    "",
    "## Identity",
    "- plan_version: 1",
    "- base_sha: abc123",
    "- executor: role:execution",
    "",
    "## Goal",
    "测试裁决横幅注入与规范哈希不变式。",
    "",
  ].join("\n");

  function makePendingAdjudication(): PyDict {
    return new Map<string, PyValue>([
      ["contract_lines", [9, 9]],
      ["normative_contract_quote", "测试裁决横幅注入与规范哈希不变式"],
      ["gate_test_file", "tests/test_gate_t105_baseline.py"],
      ["gate_test_lines", [10, 12]],
      ["gate_test_quote", "assert expected == 'ok'"],
      ["adjudication_note", "合同与锁定测试要求一致，驳回异议。"],
      ["evidence_path", ".agent/mailbox/tasks/T105/evidence/triage-20261223T000000Z.json"],
    ]);
  }

  test("startRework: 横幅落在 Rework 节内、规范哈希不变、第二次不再注入、校验失败时保留 pending", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-d09-rework-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), sampleContract, "utf8");
      const origNormSha = normativeContractSha256(sampleContract);
      initGitRepo(tmpDir);
      const commitSha = commitFile(tmpDir, "a.txt", "hello\n");
      const previous = join(tmpDir, "attempt-001");
      mkdirSync(previous, { recursive: true });
      writeFileSync(join(previous, "state.json"), JSON.stringify({ state: "REVISE" }), "utf8");

      // 1) revalidateContract 失败 -> setContractBase 失败 -> pending_gate_adjudication 必须保留
      const tsFail = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract_task", "t105"],
        ["contract", new Map<string, PyValue>([["key", "t105"], ["version", 1n], ["dispatched", true]])],
        ["oracle", new Map<string, PyValue>([["sha", commitSha]])],
        ["base_head", commitSha],
        ["exec", new Map<string, PyValue>([["run_dir", previous], ["check_exit", 1n], ["scope_violations", 0n], ["status", "NEEDS_REVIEW"]])],
        ["gate_post", new Map<string, PyValue>()],
        ["jev", new Map<string, PyValue>()],
        ["pending_gate_adjudication", makePendingAdjudication()],
      ]) as PyDict;
      const failDeps = {
        ...REAL_EXEC_DEPS,
        runPd: async (_h: unknown, args: readonly string[]) =>
          (args.includes("branch") ? [0, `commit=${commitSha}\n`] : [0, ""]) as [number, string],
        revalidateContract: async () => ["schema invalid"],
        contractRequirements: async () => [] as string[],
      };
      const failErr = await startRework(hub, tsFail, previous, "audit", failDeps);
      expect(failErr).toContain("schema invalid");
      expect(tsFail.has("pending_gate_adjudication")).toBe(true);

      // 2) 成功注入后：横幅位于 ## Rework 之后、规范哈希不变、消费一次后删除
      const okDeps = {
        ...failDeps,
        revalidateContract: async () => [] as string[],
      };
      const okErr = await startRework(hub, tsFail, previous, "audit", okDeps);
      expect(okErr).toBeNull();
      expect(tsFail.has("pending_gate_adjudication")).toBe(false);
      const v3Text = readFileSync(join(tmpDir, ".agent", "plans", "t105.v3.md"), "utf8");
      const reworkIdx = v3Text.indexOf("## Rework（");
      const bannerIdx = v3Text.indexOf("### 战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）");
      expect(reworkIdx).toBeGreaterThan(-1);
      expect(bannerIdx).toBeGreaterThan(reworkIdx);
      expect(v3Text).toContain("tests/test_gate_t105_baseline.py:L10-L12");
      expect(v3Text).toContain("测试裁决横幅注入与规范哈希不变式");
      expect(v3Text).toContain("assert expected == 'ok'");
      expect(normativeContractSha256(v3Text)).toBe(origNormSha);

      // 3) 再次调用 startRework：新追加的 Rework 节中不再包含横幅（只消费一次）
      const okErr2 = await startRework(hub, tsFail, previous, "audit", okDeps);
      expect(okErr2).toBeNull();
      const v4Text = readFileSync(join(tmpDir, ".agent", "plans", "t105.v4.md"), "utf8");
      const lastReworkSection = v4Text.slice(v4Text.lastIndexOf("## Rework（"));
      expect(lastReworkSection).not.toContain("战前门禁异议裁决");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("startRetry: 横幅落在 Retry 节内、规范哈希不变、仅消费一次、校验失败时保留 pending", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-d09-retry-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(join(tmpDir, ".agent", "plans", "t105.md"), sampleContract, "utf8");
      const origNormSha = normativeContractSha256(sampleContract);
      initGitRepo(tmpDir);
      const commitSha = commitFile(tmpDir, "a.txt", "hello\n");
      const failedDir = join(tmpDir, "attempt-001");
      mkdirSync(failedDir, { recursive: true });

      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["contract_task", "t105"],
        ["contract", new Map<string, PyValue>([["key", "t105"], ["version", 1n], ["dispatched", true]])],
        ["oracle", new Map<string, PyValue>([["sha", commitSha]])],
        ["base_head", commitSha],
        ["exec", new Map<string, PyValue>([["run_dir", failedDir], ["check_exit", 1n], ["scope_violations", 0n], ["status", "NEEDS_REVIEW"]])],
        ["gate_post", new Map<string, PyValue>()],
        ["jev", new Map<string, PyValue>()],
        ["retry_notes", []],
        ["pending_gate_adjudication", makePendingAdjudication()],
      ]) as PyDict;

      // 1) revalidateContract 失败 -> pending 保留
      const failProblems = await startRetry(hub, ts, failedDir, {
        ...REAL_EXEC_DEPS,
        runPd: async () => [0, ""] as [number, string],
        revalidateContract: async () => ["retry validate failed"],
        contractRequirements: async () => [] as string[],
      });
      expect(failProblems).toEqual(["retry validate failed"]);
      expect(ts.has("pending_gate_adjudication")).toBe(true);

      // 2) 成功 -> 横幅在 ## Retry 内、规范哈希不变、消费一次后删除
      (ts.get("contract") as PyDict).set("dispatched", true);
      const okProblems = await startRetry(hub, ts, failedDir, {
        ...REAL_EXEC_DEPS,
        runPd: async () => [0, ""] as [number, string],
        revalidateContract: async () => [] as string[],
        contractRequirements: async () => [] as string[],
      });
      expect(okProblems).toEqual([]);
      expect(ts.has("pending_gate_adjudication")).toBe(false);
      const v3Text = readFileSync(join(tmpDir, ".agent", "plans", "t105.v3.md"), "utf8");
      const retryIdx = v3Text.lastIndexOf("## Retry（");
      const bannerIdx = v3Text.lastIndexOf("### 战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）");
      expect(retryIdx).toBeGreaterThan(-1);
      expect(bannerIdx).toBeGreaterThan(retryIdx);
      expect(normativeContractSha256(v3Text)).toBe(origNormSha);

      // 3) 再次 startRetry -> 新追加的 Retry 节中不再包含横幅
      (ts.get("contract") as PyDict).set("dispatched", true);
      const okProblems2 = await startRetry(hub, ts, failedDir, {
        ...REAL_EXEC_DEPS,
        runPd: async () => [0, ""] as [number, string],
        revalidateContract: async () => [] as string[],
        contractRequirements: async () => [] as string[],
      });
      expect(okProblems2).toEqual([]);
      const v4Text = readFileSync(join(tmpDir, ".agent", "plans", "t105.v4.md"), "utf8");
      const lastRetrySection = v4Text.slice(v4Text.lastIndexOf("## Retry（"));
      expect(lastRetrySection).not.toContain("战前门禁异议裁决");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("D10/D11 补强: finishExec 全分支（编译失败未跑门禁、空检查、结构化优先、同指纹抑制与恢复、旧状态兼容）", () => {
  async function runFinishExecScenario(opts: {
    checks: Array<Record<string, unknown>> | null;
    report: Record<string, unknown>;
    oracleSha?: string;
    contractGoal?: string;
    rejectedGateClaims?: string[] | null;
  }): Promise<{ fields: PyDict; ts: PyDict; eventKinds: string[] }> {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-fexec-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      mkdirSync(join(tmpDir, ".agent", "plans"), { recursive: true });
      writeFileSync(
        join(tmpDir, ".agent", "plans", "t105.md"),
        `# TASK: T105\n\n## Goal\n${opts.contractGoal ?? "测试目标"}\n`,
        "utf8",
      );
      const runDir = join(tmpDir, "run");
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }), "utf8");
      writeFileSync(join(runDir, "scope.json"), JSON.stringify({ violations: [], files: [] }), "utf8");
      writeFileSync(join(runDir, "executor-report.json"), JSON.stringify(opts.report), "utf8");
      if (opts.checks !== null) {
        mkdirSync(join(runDir, "checks", "01"), { recursive: true });
        writeFileSync(join(runDir, "checks", "01", "checks.json"), JSON.stringify({ results: opts.checks }), "utf8");
      }
      const sha = opts.oracleSha ?? "oracle-sha-1";
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["base_head", sha],
        ["contract", new Map<string, PyValue>([["key", "t105"]])],
        ["oracle", new Map<string, PyValue>([["sha", sha], ["files", ["tests/test_gate_t105_baseline.py"]], ["locked", true]])],
        ["exec", new Map<string, PyValue>([["run_dir", runDir]])],
      ]) as PyDict;
      if (opts.rejectedGateClaims === null) {
        // 模拟老状态：完全不设 rejected_gate_claims
      } else if (opts.rejectedGateClaims !== undefined) {
        ts.set("rejected_gate_claims", opts.rejectedGateClaims);
      }
      const mockDeps = {
        ...REAL_EXEC_DEPS,
        runPd: async () => [1, "check failed"] as [number, string],
      };
      const fields = await finishExec(hub, ts, runDir, 1n, mockDeps);
      return { fields, ts, eventKinds: readEventKinds(hub) };
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  test("门禁全绿但其他检查失败: 忽略异议、写 exec.gate_claim_ignored 事件、验证文案与需协调人决定不含热修补", async () => {
    const { fields, ts, eventKinds } = await runFinishExecScenario({
      checks: [
        { id: "G01", argv: ["pytest", "tests/test_gate_t105_baseline.py"], status: "passed", passed: true },
        { id: "V01", argv: ["bun", "run", "typecheck"], status: "failed", passed: false },
      ],
      report: { gate_disputes: [{ test_file: "tests/test_gate_t105_baseline.py", reason: "门禁有错" }] },
      rejectedGateClaims: null,
    });
    expect((ts.get("exec") as PyDict).get("gate_claim")).toBeFalsy();
    expect(eventKinds).toContain("exec.gate_claim_ignored");
    expect(String(fields.get("验证"))).toContain("门禁基准测试未失败或未进入裁决，忽略门禁异议");
    expect(String(fields.get("需协调人决定"))).not.toContain("热修补");
  });

  test("纯编译/前置失败且门禁测试未执行: 忽略异议并记 exec.gate_claim_ignored", async () => {
    const { fields, ts, eventKinds } = await runFinishExecScenario({
      checks: [
        { id: "V01", argv: ["bun", "run", "typecheck"], status: "failed", passed: false },
      ],
      report: { limitations: ["门禁测试有错"] },
      rejectedGateClaims: null,
    });
    expect((ts.get("exec") as PyDict).get("gate_claim")).toBeFalsy();
    expect(eventKinds).toContain("exec.gate_claim_ignored");
    expect(String(fields.get("验证"))).toContain("门禁基准测试未失败或未进入裁决，忽略门禁异议");
    expect(String(fields.get("需协调人决定"))).not.toContain("热修补");
  });

  test("空检查记录（checks.json 不存在）且 checkCode != 0: 向后兼容保留 gate_claim 置位", async () => {
    const { fields, ts, eventKinds } = await runFinishExecScenario({
      checks: null,
      report: { limitations: ["门禁测试有错"] },
      rejectedGateClaims: null,
    });
    expect((ts.get("exec") as PyDict).get("gate_claim")).toBe(true);
    expect(eventKinds).toContain("exec.gate_claimed");
    expect(String(fields.get("需协调人决定"))).toContain("热修补");
  });

  test("门禁红时 structured gate_disputes 优先于旧正则，空数组则回退旧正则", async () => {
    const structured = await runFinishExecScenario({
      checks: [{ id: "G01", argv: ["pytest", "tests/test_gate_t105_baseline.py"], status: "failed", passed: false }],
      report: {
        gate_disputes: [{ test_file: "tests/test_gate_t105_baseline.py", test_case: "test_a", reason: "结构化争议原因" }],
        limitations: ["门禁测试有错：旧正则文案"],
      },
    });
    expect((structured.ts.get("exec") as PyDict).get("gate_claim")).toBe(true);
    const structuredClaims = (structured.ts.get("exec") as PyDict).get("gate_claims") as string[];
    expect(structuredClaims.some((c) => c.includes("结构化争议原因"))).toBe(true);
    expect(structuredClaims.some((c) => c.includes("旧正则文案"))).toBe(false);
    expect(structured.eventKinds).toContain("exec.gate_claimed");

    const fallback = await runFinishExecScenario({
      checks: [{ id: "G01", argv: ["pytest", "tests/test_gate_t105_baseline.py"], status: "failed", passed: false }],
      report: {
        gate_disputes: [],
        limitations: ["门禁测试有错：回退旧正则"],
      },
    });
    expect((fallback.ts.get("exec") as PyDict).get("gate_claim")).toBe(true);
    const fallbackClaims = (fallback.ts.get("exec") as PyDict).get("gate_claims") as string[];
    expect(fallbackClaims.some((c) => c.includes("回退旧正则"))).toBe(true);
  });

  test("同指纹命中黑名单触发 exec.gate_claim_suppressed 与抑制文案，修改规范合同后恢复申诉权", async () => {
    const tmpGoal = "规范合同版本A";
    const normShaA = normativeContractSha256(`# TASK: T105\n\n## Goal\n${tmpGoal}\n`);
    const fpA = `${normShaA}:oracle-sha-1`;

    const suppressed = await runFinishExecScenario({
      checks: [{ id: "G01", argv: ["pytest", "tests/test_gate_t105_baseline.py"], status: "failed", passed: false }],
      report: { gate_disputes: [{ test_file: "tests/test_gate_t105_baseline.py", reason: "重复甩锅" }] },
      oracleSha: "oracle-sha-1",
      contractGoal: tmpGoal,
      rejectedGateClaims: [fpA],
    });
    expect((suppressed.ts.get("exec") as PyDict).get("gate_claim")).toBeFalsy();
    expect(suppressed.eventKinds).toContain("exec.gate_claim_suppressed");
    expect(String(suppressed.fields.get("验证"))).toContain("同一合同与基准测试版本下的门禁异议已被裁决驳回，不再锁定执行端返工");
    expect(String(suppressed.fields.get("需协调人决定"))).not.toContain("热修补");

    // 规范合同改变 -> 指纹变化 -> 申诉权恢复
    const recovered = await runFinishExecScenario({
      checks: [{ id: "G01", argv: ["pytest", "tests/test_gate_t105_baseline.py"], status: "failed", passed: false }],
      report: { gate_disputes: [{ test_file: "tests/test_gate_t105_baseline.py", reason: "新合同下新异议" }] },
      oracleSha: "oracle-sha-1",
      contractGoal: "规范合同版本B",
      rejectedGateClaims: [fpA],
    });
    expect((recovered.ts.get("exec") as PyDict).get("gate_claim")).toBe(true);
    expect(recovered.eventKinds).toContain("exec.gate_claimed");
  });
});

describe("D12 补强: turnPrompt 与 scripts/hub/coordinator.md 全规矩核验", () => {
  test("turnPrompt 在 gate_claim 为真时含目标阶段、物理限制、锁定集合与站主优先权，scripts/hub/coordinator.md 含三选一与禁围栏/diff 细则", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "t105-d12-"));
    try {
      const hub = new Hub(tmpDir);
      hub.ensure();
      const ts = new Map<string, PyValue>([
        ["task", "T105"],
        ["title", "测试任务"],
        ["status", "active"],
        ["tier", "L2"],
        ["exec", new Map<string, PyValue>([["gate_claim", true]])],
        ["stages", new Map<string, PyValue>([
          ["1-plan", new Map<string, PyValue>([["status", "delivered"]])],
          ["2-contract", new Map<string, PyValue>([["status", "delivered"]])],
          ["3-gate-pre", new Map<string, PyValue>([["status", "delivered"]])],
          ["3j-jev", new Map<string, PyValue>([["status", "delivered"]])],
          ["4-audit-pre", new Map<string, PyValue>([["status", "delivered"]])],
          ["5-exec", new Map<string, PyValue>([["status", "failed"]])],
          ["6-gate-post", new Map<string, PyValue>([["status", "idle"]])],
          ["6j-jev", new Map<string, PyValue>([["status", "idle"]])],
          ["7-audit-post", new Map<string, PyValue>([["status", "idle"]])],
        ])],
        ["contract", new Map<string, PyValue>([["key", "t105"], ["validated", true]])],
        ["oracle", new Map<string, PyValue>([["locked", true], ["sha", "abc123"]])],
        ["audit_pre", new Map<string, PyValue>()],
        ["audit_post", new Map<string, PyValue>()],
        ["gate_post", new Map<string, PyValue>()],
        ["notes", []],
      ]) as PyDict;
      const prompt = turnPrompt(hub, ts, "womovie-c8", "T105-5-exec", [], tmpDir);
      for (const token of [
        "5-exec",
        "3-gate-pre",
        "2-contract",
        "240 码点",
        "3 非空行",
        "代码围栏",
        "diff",
        "oracle.files",
        "站主回复清 gate_claim",
      ]) {
        expect(prompt).toContain(token);
      }

      const coordMd = readFileSync(join(REPO_ROOT, "scripts", "hub", "coordinator.md"), "utf8");
      for (const token of [
        "draft/triage-verdict.json",
        "REJECT_GATE_CLAIM",
        "APPROVE_GATE_HOTFIX",
        "REWIND_CONTRACT",
        "240 码点",
        "3 非空行",
        "```",
        "~~~",
        "unified diff",
        "站主回复清",
      ]) {
        expect(coordMd).toContain(token);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
