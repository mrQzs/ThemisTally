// kit_roles._hub_reports（r3 第 240 轮，路线图 C7 的内核一半）：一个主任务的门禁与审核材料。只读信箱的 tasks/<T>/、tasks/<T>-<阶段>/
// 与 git 的 refs/themis/oracle，不读配置、state.json 与 .agent/runs，不拿锁。字段、次序与文字照 Python 逐字。
import { closeSync, lstatSync, openSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type PyOut } from "@themis/base/pyfmt";
import { PyOSError, PyUnicodeDecodeError, pyDecodeUtf8, pyDecodeUtf8Replace, pyReadBytes } from "@themis/base/pyio";
import { type PyDict, PyJsonError, type PyValue, loads } from "@themis/base/pyjson";
import { isLinkOrJunction } from "@themis/base/pypath";
import { cmpCodePoints } from "@themis/base/pyre";
import { gitChecked } from "@themis/dispatcher/repo";
import { HUB_RECIPIENTS, HUB_STAGES } from "./roles-check.ts";

const HUB_REPORTS_SCHEMA = "hub-reports.v1";
/** kit_roles.HUB_REPORT_LIMIT：report.md 与 state.md 每份最多交出的字节数。 */
const HUB_REPORT_LIMIT = 200 * 1024;
const HUB_REPORT_HISTORY_RE = /^report[.][0-9]+[.]md$/u;
const HUB_ORACLE_RE = new RegExp("^refs/themis/oracle/([^/]+)/v([0-9]{1,9})$", "u");
const HUB_EPOCH_RE = /^[0-9]{1,10}$/u;
const HUB_MUTATION_COUNTS = ["caught", "missed", "skipped", "error"] as const;
const HUB_COORDINATOR = HUB_RECIPIENTS[0] as string;

type Entry = ["file", PyDict] | ["dir", null] | null;

/** --stage：这个主任务的九个阶段的全名（kit_roles._hub_reports_stage 用它核对）。 */
export const hubReportStages = (task: string): string[] => HUB_STAGES.map(([suffix]) => `${task}-${suffix}`);

/** 信箱里这个主任务一个目录也没有时 false（kit_roles 报退出 2）。 */
export function hubReportsExist(agentDir: string, task: string): boolean {
  const tasks = join(agentDir, "mailbox", "tasks");
  return [task, ...hubReportStages(task)].some((name) => reportDir(join(tasks, name)));
}

/** kit_roles._hub_reports 的 payload：stage 是 null 时交协调人与九个阶段，给了就只交那一个阶段、coordinator 是 null。 */
export function hubReports(root: string, agentDir: string, task: string, stage: string | null): PyDict {
  const tasks = join(agentDir, "mailbox", "tasks");
  const [slug, oracles] = hubOracles(root, task);
  const stages = HUB_STAGES.map(([suffix, worker]) => [`${task}-${suffix}`, worker] as const).filter(([name]) => stage === null || stage === name);
  return new Map<string, PyValue>([
    ["schema_version", HUB_REPORTS_SCHEMA], ["task", task], ["slug", slug], ["oracles", oracles],
    ["coordinator", stage === null ? reportStage(tasks, task, HUB_COORDINATOR) : null],
    ["stages", stages.map(([name, worker]) => reportStage(tasks, name, worker))],
  ]);
}

/** kit_roles._hub_report_dir：信箱、tasks 与这一级都是普通目录（不是链接或 junction）；看不了的当作不在。 */
function reportDir(folder: string): boolean {
  const tasks = join(folder, "..");
  return [join(tasks, ".."), tasks, folder].every((level) => entryOf(level)?.[0] === "dir");
}

/** kit_roles._hub_oracles：合同族以“主任务号小写-”开头的基准测试 ref，按版本号、再按 ref 排；slug 取最后一版。 */
function hubOracles(root: string, task: string): [string | null, PyDict[]] {
  const out = gitChecked(["for-each-ref", "--format=%(refname)%00%(objectname)%00%(committerdate:unix)", "refs/themis/oracle/"], root).stdout;
  const prefix = `${task.toLowerCase()}-`;
  const found: [bigint, string, string, string, string][] = [];
  for (const line of pyDecodeUtf8Replace(out).split(String.fromCharCode(10))) {
    const parts = line.split(String.fromCharCode(0));
    const match = HUB_ORACLE_RE.exec(parts[0] ?? "");
    if (parts.length === 3 && match !== null && (match[1] as string).startsWith(prefix)) {
      found.push([BigInt(match[2] as string), parts[0] as string, match[1] as string, parts[1] as string, parts[2] as string]);
    }
  }
  found.sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : cmpCodePoints(left[1], right[1])));
  const gate = `tests/test_gate_${task.toLowerCase()}_baseline.py`;
  const oracles = found.map(([version, ref, , sha, when]) => new Map<string, PyValue>([
    ["ref", ref], ["version", version], ["commit", sha], ["committed_at", HUB_EPOCH_RE.test(when) ? utcSeconds(BigInt(when)) : null], ["gate_file", gate],
  ]));
  const last = found[found.length - 1];
  return [last === undefined ? null : last[2].slice(prefix.length), oracles];
}

/** time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(秒))。 */
function utcSeconds(seconds: bigint): string {
  return `${new Date(Number(seconds) * 1000).toISOString().slice(0, 19)}Z`;
}

/** kit_roles._hub_report_stage：目录不在时 report、state、mutation 是 null，清单是空的。 */
function reportStage(tasks: string, name: string, worker: string): PyDict {
  const folder = join(tasks, name);
  const present = reportDir(folder);
  const files = present ? reportFiles(folder) : [];
  const evidence = join(folder, "evidence");
  return new Map<string, PyValue>([
    ["stage", name], ["worker", worker], ["exists", present],
    ["report", present ? reportText(join(folder, "report.md")) : null],
    ["report_history", BigInt(files.filter((item) => HUB_REPORT_HISTORY_RE.test(item.get("name") as string)).length)],
    ["state", present ? reportText(join(folder, "state.md")) : null],
    ["files", files], ["evidence", present ? evidenceFiles(evidence) : []], ["mutation", present ? mutationSummary(evidence) : null],
  ]);
}

/** kit_roles._hub_report_text：普通文件交 text、bytes 与 truncated；超过上限的截点往前退到字符的开头（最多退 3 个字节）。 */
function reportText(path: string): PyDict | null {
  let size: bigint;
  let data: Buffer;
  try {
    const status = lstatSync(path, { bigint: true });
    if (!status.isFile()) return null;
    size = status.size;
    data = readHead(path, HUB_REPORT_LIMIT + 1);
  } catch {
    return null; // 照 Python 的 OSError：不在、看不了都是 None
  }
  const truncated = data.length > HUB_REPORT_LIMIT;
  if (truncated) {
    let cut = HUB_REPORT_LIMIT;
    while (cut > HUB_REPORT_LIMIT - 3 && (((data[cut] as number) & 0xc0) === 0x80)) cut -= 1;
    data = data.subarray(0, cut);
  }
  return new Map<string, PyValue>([["text", pyDecodeUtf8Replace(data)], ["bytes", size], ["truncated", truncated]]);
}

/** handle.read(limit)：最多读 limit 个字节（读到文件末尾为止）。 */
function readHead(path: string, limit: number): Buffer {
  const buffer = Buffer.alloc(limit);
  const handle = openSync(path, "r");
  try {
    let filled = 0;
    while (filled < limit) {
      const count = readSync(handle, buffer, filled, limit - filled, null);
      if (count === 0) break;
      filled += count;
    }
    return buffer.subarray(0, filled);
  } finally {
    closeSync(handle);
  }
}

/** kit_roles._hub_file_entry：普通文件交 bytes 与修改时刻（整秒、UTC），普通目录交 ("dir", null)；别的、不在与看不了的是 null。 */
function entryOf(path: string): Entry {
  try {
    const status = lstatSync(path, { bigint: true });
    if (status.isFile()) return ["file", new Map<string, PyValue>([["bytes", status.size], ["modified_at", utcSeconds(status.mtimeNs / 1000000000n)]])];
    if (status.isDirectory() && !isLinkOrJunction(path)) return ["dir", null];
  } catch {
    // 照 Python 的 OSError：当作没有
  }
  return null;
}

/** dict({key: value}, **rest)：key 排在最前，后面照 rest 的次序。 */
function withFirst(key: string, value: PyValue, rest: PyDict): PyDict {
  return new Map<string, PyValue>([[key, value], ...rest.entries()] as [string, PyValue][]);
}

/** kit_roles._hub_report_files：阶段目录这一级的普通文件，按名字的码点排。 */
function reportFiles(folder: string): PyDict[] {
  let names: string[];
  try {
    names = readdirSync(folder).sort(cmpCodePoints);
  } catch {
    return [];
  }
  const found: PyDict[] = [];
  for (const name of names) {
    const entry = entryOf(join(folder, name));
    if (entry !== null && entry[0] === "file") found.push(withFirst("name", name, entry[1]));
  }
  return found;
}

/** kit_roles._hub_evidence：evidence/ 下的普通文件，逐层往下（不进链接与 junction），路径用正斜杠，按路径的码点排。 */
function evidenceFiles(root: string): PyDict[] {
  const found: PyDict[] = [];
  if (entryOf(root)?.[0] !== "dir") return found;
  const pending: [string, string][] = [["", root]];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [prefix, folder] = next;
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names) {
      const entry = entryOf(join(folder, name));
      if (entry !== null && entry[0] === "dir") pending.push([`${prefix}${name}/`, join(folder, name)]);
      else if (entry !== null) found.push(withFirst("path", `${prefix}${name}`, entry[1]));
    }
  }
  return found.sort((left, right) => cmpCodePoints(left.get("path") as string, right.get("path") as string));
}

/** kit_roles._hub_mutation：evidence/ 下 mutate-* 目录按名字倒着找第一份读得出的 mutations.json，交四个条数与每条的 id、name、status。 */
function mutationSummary(root: string): PyDict | null {
  if (entryOf(root)?.[0] !== "dir") return null;
  let names: string[];
  try {
    names = readdirSync(root).filter((name) => name.startsWith("mutate-")).sort(cmpCodePoints).reverse();
  } catch {
    return null;
  }
  for (const name of names) {
    const record = mutationRecord(join(root, name));
    if (record === null) continue;
    const counts = record.get("counts");
    const results = record.get("results");
    const summary = new Map<string, PyValue>([["record", `evidence/${name}/mutations.json`]]);
    for (const key of HUB_MUTATION_COUNTS) {
      const value = counts instanceof Map ? counts.get(key) : undefined;
      summary.set(key, typeof value === "bigint" ? value : null);
    }
    summary.set("results", (Array.isArray(results) ? results : []).filter((item): item is PyDict => item instanceof Map).map((item) =>
      new Map<string, PyValue>(["id", "name", "status"].map((key) => {
        const value = item.get(key);
        return [key, typeof value === "string" ? value : null];
      }))));
    return summary;
  }
  return null;
}

function mutationRecord(folder: string): PyDict | null {
  const path = join(folder, "mutations.json");
  if (entryOf(folder)?.[0] !== "dir" || entryOf(path)?.[0] !== "file") return null;
  let data: PyValue;
  try {
    data = loads(pyDecodeUtf8(pyReadBytes(path)));
  } catch (error) {
    if (error instanceof PyOSError || error instanceof PyUnicodeDecodeError || error instanceof PyJsonError) return null;
    throw error;
  }
  return data instanceof Map ? data : null;
}

/** kit_roles._hub_reports_print：“## 主任务 slug”，一行基准测试，再一张表（协调人与各阶段）。 */
export function printHubReports(payload: PyDict, out: PyOut): void {
  const shown = (value: PyValue | undefined): string => (value === null || value === undefined ? "-" : String(value));
  const cell = (entry: PyDict, key: string): string => {
    if (entry.get("exists") !== true) return "目录不在";
    const found = entry.get(key);
    return found instanceof Map ? `${String(found.get("bytes"))} 字节${found.get("truncated") === true ? "（截断）" : ""}` : "无";
  };
  const oracles = payload.get("oracles") as PyDict[];
  out.print(`## ${shown(payload.get("task"))} ${shown(payload.get("slug"))}`);
  const versions = oracles.map((item) => `v${String(item.get("version"))} ${(item.get("commit") as string).slice(0, 10)}（${shown(item.get("committed_at"))}）`);
  const lastOracle = oracles[oracles.length - 1];
  out.print(`- 基准测试：${lastOracle === undefined ? "无" : `${versions.join("；")}；门禁文件 ${String(lastOracle.get("gate_file"))}`}`);
  out.print("| 阶段 | 工人 | 报告 | 历史报告 | 断点 | 证据文件 | 变异 |");
  out.print("|---|---|---|---|---|---|---|");
  const coordinator = payload.get("coordinator");
  for (const entry of [...(coordinator instanceof Map ? [coordinator] : []), ...(payload.get("stages") as PyDict[])]) {
    const mutation = entry.get("mutation");
    const count = (key: string): string => (mutation instanceof Map ? shown(mutation.get(key)) : "-");
    const mutated = mutation instanceof Map ? `抓住 ${count("caught")}、漏掉 ${count("missed")}、跳过 ${count("skipped")}、出错 ${count("error")}` : "-";
    out.print(`| ${String(entry.get("stage"))} | ${String(entry.get("worker"))} | ${cell(entry, "report")} | ${String(entry.get("report_history"))} | ${cell(entry, "state")} | ${(entry.get("evidence") as PyDict[]).length} | ${mutated} |`);
  }
}
