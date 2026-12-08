// 内核目录与内核的 git 调用：HERE、TEMPLATE_DIR、SCHEMA_DIR 与 git()。
// 路径照 Path(__file__).resolve() 解析到真实路径（8.3 短名展开、联接跟随）：hub 从短名或联接起，写进提示词、命令行的内核路径两边照样一样。
// 模板、schema、扩展仍是 scripts/hub 下那一份，两套实现读同一份（第 1.2 节：数据与模板照原样沿用）。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PyCrash, pyReprValue } from "@themis/base/pyfmt";
import { pyDecodeUtf8Replace } from "@themis/base/pyio";
import { pyResolve } from "@themis/base/pypath";
import { pyStrip } from "@themis/base/pyre";
import { pyWinErrorMessage } from "@themis/base/supervise";
import { HubError } from "./errors.ts";

const TAB = String.fromCharCode(9);
const NUL = String.fromCharCode(0);

declare const THEMIS_COMPILED: boolean | undefined;

function resolveScriptsDir(): string {
  const envRoot = process.env["THEMIS_KIT_ROOT"];
  if (envRoot && existsSync(join(envRoot, "scripts", "hub"))) return pyResolve(join(envRoot, "scripts"));
  if (typeof THEMIS_COMPILED !== "undefined" && THEMIS_COMPILED) {
    const exeDir = dirname(process.execPath);
    if (existsSync(join(exeDir, "hub", "worker.md"))) return pyResolve(exeDir);
    if (existsSync(join(exeDir, "scripts", "hub", "worker.md"))) return pyResolve(join(exeDir, "scripts"));
    if (existsSync(join(dirname(exeDir), "scripts", "hub", "worker.md"))) return pyResolve(join(dirname(exeDir), "scripts"));
    if (existsSync(join(process.cwd(), "scripts", "hub", "worker.md"))) return pyResolve(join(process.cwd(), "scripts"));
    return join(exeDir, "scripts");
  }
  return pyResolve(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "scripts"));
}

/** kit_hub 的 HERE（scripts 目录）。编译态从 THEMIS_KIT_ROOT / exe 目录 / cwd 找，避免落在 B:/~BUN 下。 */
export const SCRIPTS_DIR = resolveScriptsDir();
/** HERE.parent：内核自己的仓库（engineering_rules 在这里读已提交的 AGENTS.md），不一定是 hub 管的仓库。 */
export const KERNEL_ROOT = dirname(SCRIPTS_DIR);
export const TEMPLATE_DIR = join(SCRIPTS_DIR, "hub");
export const SCHEMA_DIR = join(TEMPLATE_DIR, "schemas");
const HUB_SHA_SOURCE = existsSync(join(SCRIPTS_DIR, "kit_hub.py")) ? join(SCRIPTS_DIR, "kit_hub.py") : fileURLToPath(import.meta.url);
export const HUB_SHA256 = createHash("sha256").update(readFileSync(HUB_SHA_SOURCE)).digest("hex");

/** kit_hub 的 HUB_IMPL（第 ⑤ 步切换）：写这条记录的是哪一套 hub，Python 写 "python"。 */
export const HUB_IMPL = "ts";
let hubImplValue: string = HUB_IMPL;

/** runner.started、exclusive.run、owner.swept、turn.finished 与回合的 result.json 记的 hub_impl。 */
export function hubImpl(): string {
  return hubImplValue;
}

/** 只给契约的探针用：三边逐字比时照 Python 写 "python"；各边写自己的值由只跑一边的场景核。 */
export function setHubImpl(value: string): void {
  hubImplValue = value;
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * kit_hub 的 git()：参数原样（不像调度器那样加 -c core.quotepath=off，ls-tree 列出的非 ASCII 文件名照 Git 的缺省加引号转义），
 * 输出按 utf-8 加 replace 解码；check 时退出码不是 0 就抛 HubError，带 stderr 去掉两头空白后的前 400 个码点。
 */
export function git(args: readonly string[], cwd: string, check = true, timeout = 120): string {
  const done = spawnSync("git", [...args], { cwd, timeout: timeout * 1000, maxBuffer: 1024 * 1024 * 1024, windowsHide: true });
  if (done.error) {
    const code = (done.error as NodeJS.ErrnoException).code;
    if (code === "ETIMEDOUT") throw new PyCrash("TimeoutExpired", `Command '${pyReprValue(["git", ...args])}' timed out after ${timeout} seconds`); // str(TimeoutExpired)
    if (code === "ENOENT") {
      // Windows 上 cwd 不存在时 Python 抛的是 NotADirectoryError（WinError 267），不是“找不到 git”（照调度器的 repo.ts）
      if (process.platform === "win32" && !isDir(cwd)) throw new PyCrash("NotADirectoryError", pyWinErrorMessage(267)); // CreateProcess 失败，不带路径
      throw new PyCrash("FileNotFoundError", pyWinErrorMessage(2)); // CreateProcess 找不到 git，不带路径
    }
    throw done.error;
  }
  const out = pyDecodeUtf8Replace(done.stdout);
  if (check && done.status !== 0) {
    const err = [...pyStrip(pyDecodeUtf8Replace(done.stderr))].slice(0, 400).join("");
    throw new HubError(`git ${args.join(" ")} 失败：${err}`);
  }
  return out;
}

/**
 * kit_hub 的 workspace_status（迁移第 ⑤e2a 片）：git status --porcelain=v1 -z 的各项，切成（两个字符的状态，路径）。按码点切，与
 * Python 的切片一样。照抄 Python 的毛病（迁移计划第 10.1 节）：-z 时改名与复制写成“XY 新路径、NUL、旧路径”，旧路径前没有状态码，
 * 这里照样把旧路径的前两个字符当状态、第四个字符起当路径；旧路径不超过 3 个字符时整项丢掉。
 */
export function workspaceStatus(path: string): [string, string][] {
  const out = git(["status", "--porcelain=v1", "--untracked-files=all", "-z"], path);
  const entries: [string, string][] = [];
  for (const item of out.split(String.fromCharCode(0))) {
    const points = [...item];
    if (points.length > 3) entries.push([points.slice(0, 2).join(""), points.slice(3).join("")]);
  }
  return entries;
}

/** 第 229 轮：workspaceChanges 最多列出这么多个文件。 */
export const WORKSPACE_CHANGES_SHOWN = 20;

/**
 * 第 229 轮：kit_hub 的 workspace_changes。工作目录相对 HEAD 的改动（git diff --numstat，不认改名）与没跟踪的新文件，写成一句（重做撞上预算的
 * 回合时告诉工人）；skip 里的路径不算，git 报错（HubError：不是仓库、还没有提交）写“读不出”，别的照样抛出。按第一个制表符切同 str.partition。
 */
export function workspaceChanges(workspace: string, skip: ReadonlySet<string> = new Set()): string {
  let tracked: string;
  let untracked: string;
  try {
    tracked = git(["diff", "--numstat", "--no-renames", "-z", "HEAD"], workspace);
    untracked = git(["ls-files", "--others", "--exclude-standard", "-z"], workspace);
  } catch (error) {
    if (error instanceof HubError) return "读不出（git 报错）";
    throw error;
  }
  const partition = (text: string): [string, string] => {
    const at = text.indexOf(TAB);
    return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at + 1)];
  };
  const items: string[] = [];
  for (const entry of tracked.split(NUL)) {
    const [added, rest] = partition(entry);
    const [deleted, path] = partition(rest);
    if (path && !skip.has(path)) items.push(added === "-" ? `${path}（二进制）` : `${path}（+${added} -${deleted}）`);
  }
  items.push(...untracked.split(NUL).filter((path) => path && !skip.has(path)).map((path) => `${path}（新文件）`));
  if (items.length === 0) return "没有";
  const more = items.length - WORKSPACE_CHANGES_SHOWN;
  return `共 ${items.length} 个文件：${items.slice(0, WORKSPACE_CHANGES_SHOWN).join("、")}${more > 0 ? `，另有 ${more} 个没列出` : ""}`;
}
