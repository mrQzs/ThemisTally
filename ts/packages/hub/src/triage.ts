// 同指纹与立案核验（T105 P1a）：gateClaimFingerprint 与 validateTriageVerdict。
import { existsSync, readFileSync } from "node:fs";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { pyGet, pyItem, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { loads } from "@themis/base/pyjson";
import { utcNow } from "@themis/base/clock";
import { purePathStr } from "@themis/base/pypath";
import { contractPaths } from "./contract.ts";
import { gatePattern } from "./taskstate.ts";
import {
  assertNoCodeLeak,
  extractNormativeContract,
  locateNormalizedSubstring,
  normativeContractSha256,
  readGitBlobText,
} from "./normative.ts";

export type TriageDecision = "REJECT_GATE_CLAIM" | "APPROVE_GATE_HOTFIX" | "REWIND_CONTRACT";

/** Hub 接口子集：只需要 repo 与读取文件的能力。 */
export interface TriageHub {
  readonly repo: string;
}

/** 读取合同 Markdown 文本（读不到按空串）。 */
function readContractMd(hub: TriageHub, ts: PyDict): string {
  try {
    const [mdPath] = contractPaths(hub as never, ts);
    if (!existsSync(mdPath)) return "";
    return readFileSync(mdPath, "utf8");
  } catch {
    return "";
  }
}

/** 获取 oracle sha（回退 base_head）。 */
function getOracleSha(ts: PyDict): string {
  const oracleSha = pyGet(pyItem(ts, "oracle"), "sha");
  if (typeof oracleSha === "string" && oracleSha.length > 0) return oracleSha;
  const baseHead = pyGet(ts, "base_head");
  if (typeof baseHead === "string" && baseHead.length > 0) return baseHead;
  return "";
}

/**
 * 计算同指纹：normativeSha:oracleSha。
 * 写入黑名单、查询黑名单、finishExec 抑制与 validateTriageVerdict 必须全部复用这一个函数。
 */
export function gateClaimFingerprint(hub: TriageHub, ts: PyDict): { fingerprint: string; normativeSha: string; oracleSha: string } {
  const contractMd = readContractMd(hub, ts);
  const normativeSha = normativeContractSha256(contractMd);
  const oracleSha = getOracleSha(ts);
  const fingerprint = `${normativeSha}:${oracleSha}`;
  return { fingerprint, normativeSha, oracleSha };
}

/** 判断值是否为 Map（PyDict）。 */
function isMap(value: PyValue): value is PyDict {
  return value instanceof Map;
}

/** 检查 gate_test_file 是否在锁定集合内。 */
function isGateFileInLockedSet(ts: PyDict, gateTestFile: string): boolean {
  const oracleFiles = pyGet(pyItem(ts, "oracle"), "files");
  if (Array.isArray(oracleFiles)) {
    for (const item of oracleFiles) {
      if (typeof item === "string" && item === gateTestFile) return true;
    }
  }
  const pattern = gatePattern(ts);
  const prefix = pattern.replace(/\*.py$/, "");
  if (gateTestFile.startsWith(prefix) && gateTestFile.endsWith(".py")) {
    const middle = gateTestFile.slice(prefix.length, gateTestFile.length - 3);
    if (!middle.includes("/")) return true;
  }
  return false;
}

/**
 * 校验裁决记录。返回 [规范化记录 | null, 错误原因 | null]。
 */
export function validateTriageVerdict(
  hub: TriageHub,
  ts: PyDict,
  verdict: PyValue,
  expectedDecision: TriageDecision,
): [PyDict | null, string | null] {
  const fail = (reason: string): [null, string] => [null, reason];

  if (!isMap(verdict)) return fail("裁决不是对象（缺 draft/triage-verdict.json 或格式错误）");
  if (verdict.get("schema_version") !== "themis.triage.v1") {
    return fail("裁决的 schema_version 不是 themis.triage.v1");
  }
  const decision = verdict.get("decision");
  if (decision !== expectedDecision) {
    return fail(`裁决的 decision（${String(decision)}）与目标阶段期望的 ${expectedDecision} 不符`);
  }

  const contractMd = readContractMd(hub, ts);
  const normativeBody = extractNormativeContract(contractMd);
  const contractQuote = verdict.get("normative_contract_quote");
  if (typeof contractQuote !== "string") {
    return fail("裁决缺少 normative_contract_quote 字段");
  }
  const contractLocate = locateNormalizedSubstring(normativeBody, contractQuote, 8);
  if (!contractLocate.matched) {
    return fail("triage-verdict.json 的 normative_contract_quote 不是当前规范合同正文的精确原文子串（请用 fs_read 核对合同正文，勿引用动态追加的 Rework/Retry 日志或自行改写字词）");
  }

  const gateTestFile = verdict.get("gate_test_file");
  if (typeof gateTestFile !== "string") {
    return fail("裁决缺少 gate_test_file 字段");
  }
  if (!isGateFileInLockedSet(ts, gateTestFile)) {
    return fail(`裁决的 gate_test_file（${gateTestFile}）不在当前锁定的门禁测试集合内`);
  }

  const commitSha = getOracleSha(ts);
  if (!commitSha) {
    return fail("没有可用的 oracle.sha 或 base_head 来读取锁定提交树");
  }
  const testSource = readGitBlobText(hub.repo, commitSha, gateTestFile);
  if (testSource === null) {
    return fail(`无法从锁定提交树 ${commitSha.slice(0, 10)} 中读取 ${gateTestFile}`);
  }

  const gateTestQuote = verdict.get("gate_test_quote");
  if (typeof gateTestQuote !== "string") {
    return fail("裁决缺少 gate_test_quote 字段");
  }
  const testLocate = locateNormalizedSubstring(testSource, gateTestQuote, 8);
  if (!testLocate.matched) {
    return fail(`裁决的 gate_test_quote 不是锁定提交树中 ${gateTestFile} 原文的精确子串（或不足 8 个归一化码点）`);
  }

  const note = verdict.get("adjudication_note");
  if (typeof note !== "string") {
    return fail("裁决缺少 adjudication_note 字段");
  }
  const leakErr = assertNoCodeLeak("adjudication_note", note, 240, 3);
  if (leakErr !== null) return fail(leakErr);

  const { fingerprint, normativeSha, oracleSha } = gateClaimFingerprint(hub, ts);
  const taskId = pyStrValue(pyItem(ts, "task"));

  const record = new Map<string, PyValue>([
    ["schema_version", "themis.triage.v1"],
    ["task_id", taskId],
    ["decision", decision],
    ["normative_contract_quote", contractQuote],
    ["contract_lines", [contractLocate.startLine, contractLocate.endLine]],
    ["gate_test_file", gateTestFile],
    ["gate_test_quote", gateTestQuote],
    ["gate_test_lines", [testLocate.startLine, testLocate.endLine]],
    ["adjudication_note", note],
    ["normative_contract_sha256", normativeSha],
    ["oracle_sha", oracleSha],
    ["fingerprint", fingerprint],
    ["adjudicated_at", utcNow()],
  ]);

  return [record, null];
}
