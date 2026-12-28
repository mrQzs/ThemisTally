// 回合的只读输入目录（迁移第 ⑤d 片，kit_hub.py 的 worktree_root、input_sources、_input_files、stage_inputs、remove_inputs）：
// worktree 根目录下的 <仓库名>-hub-inputs/<键>，每回合复制、回合结束删除。只复制，不用硬链接或联接：工人写进去的东西回不到证据里。
// INPUTS.json 照 Path.write_text 的缺省换行，Windows 上是 CRLF；SKIPPED.md 写 LF。
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type PyDict, type PyValue, dumps } from "@themis/base/pyjson";
import { pyGet, pyItem, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { isLinkOrJunction, purePathName, purePathRelativePosix, purePathStr } from "@themis/base/pypath";
import { cmpCodePoints } from "@themis/base/pyre";
import { worktreeRoot as dispatcherWorktreeRoot } from "@themis/dispatcher/command-runner";
import { configWithBytes } from "@themis/dispatcher/kernel-config";
import { Repo } from "@themis/dispatcher/repo";
import { globPaths } from "@themis/dispatcher/instruction";
import { comparePaths } from "./audit.ts";
import { activeJevRebuttalIdsForAudit } from "./audit-forensics.ts";
import { INPUTS_DIR, INPUTS_INDEX, INPUT_FILE_LIMIT, INPUT_PRUNED_DIRS } from "./constants.ts";
import type { Hub } from "./mailbox.ts";

const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);
const READ_ONLY = 0o444;
const WRITABLE = 0o666;
const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

type AuditStage = "4-audit-pre" | "7-audit-post";
type JevStage = "3j-jev" | "6j-jev";

function jevReportPlaceholder(hub: Hub, ts: PyDict, stage: JevStage, auditStage: AuditStage, historical: boolean): string {
  if (historical) return `# JEV 历史筛查归档（${stage} · 裸概率已隐藏防锚定）\n\n- 状态：非本审核阶段待核销报告，具体概率数值已对审核端隐藏。\n`;
  let ids: string[] = [];
  try { ids = activeJevRebuttalIdsForAudit(hub, ts, auditStage); } catch { /* 损坏状态按无锁项占位，绝不复制原报告 */ }
  if (ids.length === 0) return `# JEV 辅助筛查（${stage} · 概率数值已隐藏防锚定）\n\n- 状态：已完成筛查，无高置信覆写锁项（具体概率数值已对审核端隐藏，请完全依据规范合同与工作区源码独立取证裁决）。\n`;
  const items = ids.map((id) => {
    const focus = id.slice(id.lastIndexOf(".") + 1);
    return `- \`${id}\`（靶向焦点：核对 ${focus} 是否有真实实现与通过测试证据支撑）`;
  });
  return [`# JEV 辅助筛查（${stage} · 延迟核对靶向清单，裸概率已脱敏防锚定）`, "",
    "- 状态：概率数值已隐藏；请先独立依据规范合同与工作区源码取证，并对下列靶向项逐项提交可核销的原文反证，无具体反例输入的退单会被内核拦截。",
    "- 靶向核对项：", ...items, ""].join("\n");
}

function summaryTaskLabel(ts: PyDict): string {
  const task = pyStrValue(pyGet(ts, "task", "")).trim();
  if (task) return task;
  const firstSeg = pyStrValue(pyGet(ts, "contract_task", "")).trim().split("-")[0] ?? "";
  return firstSeg || "<T>";
}

function auditSummaryRedaction(path: string, expectedJevStage: JevStage, taskLabel: string): string {
  try {
    const text = STRICT_UTF8_DECODER.decode(readFileSync(path));
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = text.split(/\r?\n/u);
    const output: string[] = [];
    let inDecision = false;
    for (const line of lines) {
      if (/^## 决策\s*$/u.test(line)) { inDecision = true; output.push(line); continue; }
      if (inDecision && /^## /u.test(line)) {
        output.push(`（JEV 裸概率数值已对审核端隐藏防锚定，靶向核对项见 inputs/.agent/mailbox/tasks/${taskLabel}-${expectedJevStage}/report.md）`);
        inDecision = false;
      }
      if (!inDecision && !line.includes("report-screen/")) output.push(line);
    }
    if (inDecision) output.push(`（JEV 裸概率数值已对审核端隐藏防锚定，靶向核对项见 inputs/.agent/mailbox/tasks/${taskLabel}-${expectedJevStage}/report.md）`);
    return output.join(eol);
  } catch {
    return "# 审核快照已脱敏\nJEV 裸概率数值已对审核端隐藏防锚定\n";
  }
}

function auditRedactedText(hub: Hub, ts: PyDict, path: string, rel: string, auditStage: AuditStage): string | null {
  const expectedJevStage: JevStage = auditStage === "4-audit-pre" ? "3j-jev" : "6j-jev";
  const jev = /(?:^|\/)tasks\/[^/]+-(3j-jev|6j-jev)\/(report[^/]*\.md)$/u.exec(rel);
  if (jev !== null) return jevReportPlaceholder(hub, ts, jev[1] as JevStage, auditStage, jev[1] !== expectedJevStage || jev[2] !== "report.md");
  if (/(?:^|\/)runs\/[^/]+\/attempt-[^/]+\/decisions\.jsonl$/u.test(rel)) return '{"status":"redacted_for_audit","note":"numeric JEV probabilities hidden during audit turn to prevent anchoring"}\n';
  if (/(?:^|\/)runs\/[^/]+\/attempt-[^/]+\/(?:summary|review-brief)\.md$/u.test(rel)) return auditSummaryRedaction(path, expectedJevStage, summaryTaskLabel(ts));
  return null;
}

/** 调度器的 worktree 根目录（配置或 PI_DISPATCH_WORKTREE_ROOT，缺省是系统临时目录下的 pi-worktrees），没有就建。 */
export function worktreeRoot(repo: string): string {
  const pdRepo = new Repo(repo);
  const root = dispatcherWorktreeRoot(pdRepo, configWithBytes(pdRepo)[0]);
  mkdirSync(root, { recursive: true });
  return root;
}

/** 复制进输入目录的主工作区路径：本主任务各阶段的信箱目录、合同的各个版本、调度器的执行证据，都照相对仓库的原样摆放。 */
export function inputSources(hub: Hub, ts: PyDict): string[] {
  const task = pyStrValue(pyItem(ts, "task"));
  const tasks = join(hub.root, "tasks");
  const sources = globPaths(tasks, [`${task}*`]).sort(comparePaths)
    .filter((path) => isDir(path) && (purePathName(path) === task || purePathName(path).startsWith(`${task}-`)));
  const contractTask = ts.get("contract_task");
  if (pyTruthy(contractTask)) {
    const name = pyStrValue(contractTask as PyValue);
    const plans = join(hub.repo, ".agent", "plans");
    sources.push(...globPaths(plans, [`${name}.v*.md`]).sort(comparePaths), ...globPaths(plans, [`${name}.v*.json`]).sort(comparePaths));
    const runs = join(hub.repo, ".agent", "runs", name);
    if (isDir(runs)) sources.push(runs);
  }
  return sources;
}

/**
 * source 下的普通文件（os.walk 自上而下：先交出这一层排好序的文件，再按列目录的次序进各个子目录），不顺着链接与联接走，也不进 INPUT_PRUNED_DIRS。
 * 链接的判断用 base 的 isLinkOrJunction（符号链接与一切重解析点；Python 的 isjunction 只认联接，别的重解析点证据目录里不会有）。
 */
function inputFiles(source: string): string[] {
  const own = lstatOrNull(source);
  if (own?.isFile()) return [source];
  const found: string[] = [];
  const walk = (folder: string): void => {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return; // os.walk 列不出的目录跳过
    }
    const dirs: string[] = [];
    const files: string[] = [];
    for (const name of names) (statOrNull(join(folder, name))?.isDirectory() ? dirs : files).push(name);
    for (const name of files.sort(cmpCodePoints)) if (!lstatOrNull(join(folder, name))?.isSymbolicLink()) found.push(join(folder, name));
    const pruned = (name: string): boolean => INPUT_PRUNED_DIRS.some(([parent, dir]) => parent === purePathName(folder) && dir === name);
    for (const name of dirs) if (!isLinkOrJunction(join(folder, name)) && !pruned(name)) walk(join(folder, name));
  };
  if (statOrNull(source)?.isDirectory()) walk(source);
  return found;
}

/**
 * 建这一回合的只读输入目录（第 88 轮）：照 inputSources 复制，文件设成只读；交回（目录，清单）。
 * options 只给契约的采样重放用：对应用例里 monkeypatch 掉的 worktree_root 与 INPUT_FILE_LIMIT（inputs_fixture）。
 */
export function stageInputs(hub: Hub, ts: PyDict, key: string, options: { readonly root?: string; readonly limit?: number } = {}): [string, PyDict] {
  const limit = options.limit ?? INPUT_FILE_LIMIT;
  const parent = join(options.root ?? worktreeRoot(hub.repo), INPUTS_DIR.replace("%s", purePathName(hub.repo)));
  // 第 89 轮：runner 被系统收掉、没走到 finally 时输入目录会留下；开新回合时清掉这个主任务留下的旧目录
  const taskLabel = pyStrValue(pyItem(ts, "task"));
  const target = join(parent, key);
  for (const stale of isDir(parent) ? globPaths(parent, [`${taskLabel}-*`]) : []) removeInputs(stale);
  removeInputs(target);
  mkdirSync(target, { recursive: true });
  const files: PyDict[] = [];
  const skipped: PyDict[] = [];
  const auditMatch = /(?:^|-)(4-audit-pre|7-audit-post)(?:-|$)/u.exec(key);
  const auditStage = auditMatch?.[1] as AuditStage | undefined;
  for (const source of inputSources(hub, ts)) {
    for (const path of inputFiles(source)) {
      const rel = purePathRelativePosix(path, hub.repo) as string;
      const size = statSync(path).size;
      if (size > limit) {
        skipped.push(new Map<string, PyValue>([["path", rel], ["bytes", BigInt(size)]]));
        continue;
      }
      const dest = join(target, ...rel.split("/"));
      mkdirSync(join(dest, ".."), { recursive: true });
      let writtenBytes = size;
      if (auditStage !== undefined) {
        let redactedText: string | null = null;
        try { redactedText = auditRedactedText(hub, ts, path, rel, auditStage); } catch { redactedText = "# 审核快照已脱敏\nJEV 裸概率数值已对审核端隐藏防锚定\n"; }
        if (redactedText !== null) {
          writeFileSync(dest, redactedText, "utf8");
          writtenBytes = Buffer.byteLength(redactedText, "utf8");
        } else copyFileSync(path, dest);
      } else copyFileSync(path, dest);
      chmodSync(dest, READ_ONLY);
      files.push(new Map<string, PyValue>([["path", rel], ["bytes", BigInt(writtenBytes)]]));
    }
  }
  const index = new Map<string, PyValue>([["files", files], ["skipped", skipped]]);
  const text = `${dumps(index, { ensureAscii: false, indent: 1 })}${LF}`;
  writeFileSync(join(target, INPUTS_INDEX), process.platform === "win32" ? text.split(LF).join(CRLF) : text);
  chmodSync(join(target, INPUTS_INDEX), READ_ONLY);
  if (skipped.length) {
    const note = [`# 没有复制进来的文件（超过 ${limit} 字节）`, "", ...skipped.map((item) => `- ${pyStrValue(item.get("path") as PyValue)}（${pyStrValue(item.get("bytes") as PyValue)} 字节）`)];
    writeFileSync(join(target, "SKIPPED.md"), `${note.join(LF)}${LF}`);
  }
  const total = files.reduce((sum, item) => sum + (item.get("bytes") as bigint), 0n);
  return [target, new Map<string, PyValue>([["dir", purePathStr(target)], ["files", BigInt(files.length)], ["bytes", total], ["skipped", skipped]])];
}

/** 删掉一个输入目录：文件是只读的，先改回可写再删（rmtree 的 onexc）。 */
export function removeInputs(path: string | null): void {
  if (path === null || !statOrNull(path)) return;
  const writable = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const child = join(dir, name);
      const info = lstatOrNull(child);
      if (info?.isDirectory()) writable(child);
      else if (info && !info.isSymbolicLink()) chmodSync(child, WRITABLE);
    }
  };
  if (lstatOrNull(path)?.isDirectory()) writable(path);
  rmSync(path, { recursive: true, force: true });
}

function isDir(path: string): boolean {
  return statOrNull(path)?.isDirectory() ?? false;
}

function statOrNull(path: string): ReturnType<typeof statSync> | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

function lstatOrNull(path: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}
