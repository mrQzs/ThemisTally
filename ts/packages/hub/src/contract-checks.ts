// 合同检查执行器（叶子模块，从 runexec.ts 拆出以消除 runexec <-> gatepost 循环导入）：
// attemptContract、runContractChecks、checkLabel、checksLog。
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readText } from "@themis/base/fsutil";
import { pyCaught } from "@themis/base/pyexc";
import { pyFloatOf, pyGet, pyItem, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyReadTextReplace } from "@themis/base/pyio";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { purePathStr, pyResolve } from "@themis/base/pypath";
import { runCommandItem } from "@themis/dispatcher/command-runner";
import { normalizeContract } from "@themis/dispatcher/contract";
import { configWithBytes } from "@themis/dispatcher/kernel-config";
import { childEnv } from "@themis/dispatcher/process-env";
import { Repo } from "@themis/dispatcher/repo";
import { DECISIONS_KEY_ENV, THEMIS_DECISIONS_KEY_ENV } from "./constants.ts";
import type { Hub } from "./mailbox.ts";

const LF = String.fromCharCode(10);
const or = (value: PyValue, fallback: PyValue): PyValue => (pyTruthy(value) ? value : fallback);

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * kit_hub.attempt_contract（第 232 轮）：attempt 冻结的合同（run_dir/contract.json，integrate 跑的就是它；补齐缺省值同调度器的 load_attempt）。
 * 读不出来、不是对象，或者 setup、checks 不是列表，都交回 null。
 */
export function attemptContract(runDir: string): PyDict | null {
  let data: PyValue;
  try {
    data = loads(readText(purePathStr(runDir, "contract.json")) || "null");
  } catch (error) {
    if (!pyCaught(error, ["ValueError"])) throw error;
    return null;
  }
  if (!(data instanceof Map)) return null;
  const contract = normalizeContract(data);
  return Array.isArray(contract.get("setup")) && Array.isArray(contract.get("checks")) ? contract : null;
}

/**
 * kit_hub.run_contract_checks（第 232 轮）：在 path 里照 integrate 的做法先跑合同的 setup（有一条没过就停，检查都不跑），再逐条跑检查。判定照
 * 调度器的 runCommandItem（argv、cwd、各自的 timeout_seconds、expected_exit_code、输出模式）；环境同调度器给检查的 childEnv（同一份配置），再去掉
 * 决策 API 的 key。日志先写进临时目录（runCommandItem 要独占新建），读完就删。交回每一条的编号、种类（setup、check）、结果、原因与日志全文。
 */
export async function runContractChecks(
  hub: Hub,
  path: string,
  setup: readonly PyValue[],
  checks: readonly PyValue[],
  onItem?: (kind: "setup" | "check", record: PyDict, results: PyDict[]) => PyDict[] | null,
): Promise<PyDict[]> {
  const config = configWithBytes(new Repo(hub.repo))[0];
  const [env] = childEnv(config);
  for (const name of [...env.keys()]) {
    const upper = name.toUpperCase();
    if (upper === DECISIONS_KEY_ENV || upper === THEMIS_DECISIONS_KEY_ENV) env.delete(name);
  }
  const grace = pyFloatOf(pyGet(config, "kill_grace_seconds", 15n));
  const results: PyDict[] = [];
  const dir = mkdtempSync(join(tmpdir(), "themis-checks-"));
  try {
    for (const [kind, items] of [["setup", setup], ["check", checks]] as const) {
      const outDir = join(dir, kind);
      mkdirSync(outDir);
      for (const item of items) {
        const record = await runCommandItem(item as PyDict, pyResolve(path), env, outDir, grace);
        const log = join(outDir, `${pyStrValue(pyItem(item, "id"))}.log`);
        const entry = new Map<string, PyValue>([
          ["id", pyStrValue(pyItem(item, "id"))], ["kind", kind], ["status", pyItem(record, "status")], ["passed", pyTruthy(pyItem(record, "passed"))],
          ["reason", or(pyGet(record, "reason"), "")], ["log", isFile(log) ? pyReadTextReplace(log) : ""],
        ]);
        results.push(entry);
        if (onItem) {
          const stopped = onItem(kind, entry, results);
          if (stopped !== null) return stopped;
        } else if (kind === "setup" && !pyTruthy(pyItem(entry, "passed"))) {
          return results;
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return results;
}

/** 一条合同检查的称呼：setup 的带上“setup ”（第 232 轮）。 */
export const checkLabel = (item: PyValue): string => `${pyItem(item, "kind") === "setup" ? "setup " : ""}${pyStrValue(pyItem(item, "id"))}`;

/** 合同检查的日志全文（第 232 轮）：每条一个标题行，接着日志原文。 */
export function checksLog(results: readonly PyValue[]): string {
  return results.map((item) => {
    const reason = pyItem(item, "reason");
    return `--- ${checkLabel(item)}：${pyStrValue(pyItem(item, "status"))}${pyTruthy(reason) ? `（${pyStrValue(reason)}）` : ""} ---${LF}${pyStrValue(pyItem(item, "log"))}`;
  }).join(LF);
}
