import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, writeSync, constants as fsConstants } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { publishNew } from "@themis/base/publish";
import { PyOut } from "@themis/base/pyfmt";
import { loads } from "@themis/base/pyjson";
import { firstLinkComponent, isLinkOrJunction } from "@themis/base/pypath";
import { secretLikePaths } from "@themis/base/secrets";
import { TOOL_VERSION } from "@themis/dispatcher/prepare";
import { hasGlobalCustomizations, mergeGlobalIntoRepo, type MergeGlobalMode } from "@themis/config/global-store";
import { Hub } from "@themis/hub/mailbox";
import { readAssetBytes, resolveLocalKitRoot } from "./assets.ts";
import { EMBEDDED_ASSETS_BASE64, listEmbeddedAssets } from "./embedded-assets.ts";

const STATUSES = ["ADD", "SAME", "UPDATE", "KEEP", "CONFLICT", "APPEND", "MANUAL", "REMOVED"] as const;
type Status = (typeof STATUSES)[number];

const RECORD = ".agent/kit-install.json";
const RECORD_TYPE = "code-kit-install";
const SCHEMA_VERSION = 1;
const AGENTS_NAME = "AGENTS.md";
const CONFIG_NAME = ".agent/dispatch.config.json";
const LOCAL_CONFIG_NAME = ".agent/dispatch.local.json";
const CONFIG_EXAMPLE = ".agent/dispatch.config.example.json";
const BACKUP_DIR = ".agent/kit-backup";
const APPEND_HEADER = "# Code-Kit（themis install 追加）";
const AGENTS_APPEND_HEADER = "# Themis Tally 协作规则（themis install 自动补齐）";
const LIVE_FILE_NAMES = ["plan.json", "profile.json", "qualification.json"] as const;
const TMP_SUFFIX = ".kit-install.tmp";

const EXIT_OK = 0;
const EXIT_UNRESOLVED = 1;
const EXIT_USAGE = 2;

const EXECUTABLE_NAMES = process.platform === "win32"
  ? ["themis.exe", "quizs.exe", "worktree-runner.exe", "worktree-fs.exe", "broker-pipe.exe"]
  : ["themis", "quizs", "worktree-runner", "worktree-fs", "broker-pipe"];

export class InstallError extends Error {
  override readonly name = "InstallError";
  constructor(message: string) {
    super(message);
  }
}

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function normCase(p: string): string {
  const r = resolve(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function lexists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function gitToplevel(dir: string): string | null {
  const done = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", windowsHide: true });
  if (done.error || done.status !== 0) return null;
  const out = (done.stdout ?? "").trim();
  return out ? resolve(out) : null;
}

function gitHead(dir: string): string | null {
  const done = spawnSync("git", ["-C", dir, "rev-parse", "--verify", "HEAD"], { encoding: "utf8", windowsHide: true });
  if (done.error || done.status !== 0) return null;
  const out = (done.stdout ?? "").trim();
  return out || null;
}

function writeBytesAtomic(targetPath: string, data: Buffer): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmp = join(dirname(targetPath), `${targetPath.split(/[\\/]/).pop()}${TMP_SUFFIX}`);
  const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0);
  const fd = openSync(tmp, flags, 0o755);
  try {
    let offset = 0;
    while (offset < data.byteLength) {
      const n = writeSync(fd, data, offset, data.byteLength - offset);
      offset += n;
    }
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, targetPath);
}

function collectDiskDir(root: string, base: string): string[] {
  const absBase = join(root, ...base.split("/"));
  if (!isDir(absBase)) return [];
  const level = firstLinkComponent(root, base);
  if (level !== null) throw new InstallError(`kit 的 ${level} 是符号链接或 junction`);
  const found: string[] = [];
  const walk = (dir: string, relDir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name === "__pycache__" || entry.name.endsWith(".pyc")) continue;
      const abs = join(dir, entry.name);
      const rel = `${relDir}/${entry.name}`;
      if (isLinkOrJunction(abs)) throw new InstallError(`kit 的 ${rel} 是符号链接或 junction`);
      if (entry.isDirectory()) walk(abs, rel);
      else if (entry.isFile()) found.push(rel);
    }
  };
  walk(absBase, base);
  return found.sort();
}

function resolveExecutableBytes(exeName: string, localKitRoot: string | null): Buffer {
  const exeDir = dirname(process.execPath);
  const candidates: string[] = [
    join(exeDir, exeName),
    join(exeDir, "service", exeName),
    join(exeDir, "native", exeName),
  ];
  if (localKitRoot) {
    candidates.push(
      join(localKitRoot, "dist", exeName),
      join(localKitRoot, "dist", "native", exeName),
      join(localKitRoot, "scripts", exeName),
      join(localKitRoot, "desktop", "installer", "build", "service", exeName),
    );
  }
  for (const candidate of candidates) {
    if (isFile(candidate) && !isLinkOrJunction(candidate)) {
      return readFileSync(candidate);
    }
  }
  throw new InstallError(`kit 缺少可执行文件：${exeName}（先运行 build-native.mjs / build-executables.mjs）`);
}

function collectPayload(localKitRoot: string | null): Map<string, Buffer> {
  const files = new Map<string, Buffer>();

  // 1. Compiled native & TS executables -> scripts/<name>
  for (const exeName of EXECUTABLE_NAMES) {
    files.set(`scripts/${exeName}`, resolveExecutableBytes(exeName, localKitRoot));
  }

  // 2. Thin POSIX wrapper scripts/dispatch-pi.sh
  const wrapper = readAssetBytes(localKitRoot, "scripts/dispatch-pi.sh");
  if (!wrapper) throw new InstallError("kit 缺少发放文件：scripts/dispatch-pi.sh");
  files.set("scripts/dispatch-pi.sh", wrapper);

  // 3. Hub assets (scripts/hub/*), decisions plugin (plugins/decisions/**) and 4 skills (.agents/.claude)
  for (const prefix of ["scripts/hub", "plugins/decisions", ".agents/skills", ".claude/skills"]) {
    const diskList = localKitRoot ? collectDiskDir(localKitRoot, prefix) : [];
    const relList = diskList.length > 0 ? diskList : listEmbeddedAssets(prefix);
    if (relList.length === 0) throw new InstallError(`kit 缺少发放目录：${prefix}`);
    for (const rel of relList) {
      const bytes = localKitRoot && isFile(join(localKitRoot, ...rel.split("/")))
        ? readFileSync(join(localKitRoot, ...rel.split("/")))
        : Buffer.from(EMBEDDED_ASSETS_BASE64[rel] ?? "", "base64");
      files.set(rel, bytes);
    }
  }

  // 4. Config example
  const example = readAssetBytes(localKitRoot, CONFIG_EXAMPLE);
  if (example) files.set(CONFIG_EXAMPLE, example);

  return new Map([...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function checkTargetPath(target: string, rel: string, want: "file" | "dir"): void {
  const parts = rel.split("/").filter(Boolean);
  let current = target;
  for (let i = 0; i < parts.length; i += 1) {
    current = join(current, parts[i] as string);
    const level = parts.slice(0, i + 1).join("/");
    if (isLinkOrJunction(current)) {
      throw new InstallError(`目标里的 ${rel} 是符号链接或 junction（${level}）`);
    }
    if (!lexists(current)) continue;
    if (i === parts.length - 1) {
      if (want === "file" && !isFile(current)) throw new InstallError(`目标里的 ${rel} 已存在且不是普通文件`);
      if (want === "dir" && !isDir(current)) throw new InstallError(`目标里的 ${rel} 已存在且不是目录`);
    } else if (!isDir(current)) {
      throw new InstallError(`目标里的 ${rel} 的上级 ${level} 已存在且不是目录`);
    }
  }
}

interface InstallRecord {
  record_type: string;
  schema_version: number;
  installed_at?: string;
  files: Record<string, string>;
}

function loadRecord(recordPath: string): InstallRecord {
  let raw: string;
  try {
    raw = readFileSync(recordPath, "utf8");
  } catch (err) {
    throw new InstallError(`安装记录 ${RECORD} 读不出来：${(err as Error).message}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new InstallError(`安装记录 ${RECORD} 不是 JSON：${(err as Error).message}`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new InstallError(`安装记录 ${RECORD} 不是 JSON 对象`);
  }
  const obj = data as Record<string, unknown>;
  if (obj["record_type"] !== RECORD_TYPE) {
    throw new InstallError(`安装记录 ${RECORD} 的 record_type 不是 ${RECORD_TYPE}`);
  }
  if (!obj["files"] || typeof obj["files"] !== "object" || Array.isArray(obj["files"])) {
    throw new InstallError(`安装记录 ${RECORD} 的 files 不是对象`);
  }
  return obj as unknown as InstallRecord;
}

function utcCompactNow(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

function utcIsoNow(): string {
  return new Date().toISOString().replace(/\.\d+Z$/, "Z");
}

function extractKitAgentSections(kitText: string): { heading: string; title: string; block: string }[] {
  const lines = kitText.replace(/\r\n/g, "\n").split("\n");
  const sections: { heading: string; title: string; block: string }[] = [];
  let current: { heading: string; title: string; lines: string[] } | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("## ")) {
      if (current) {
        sections.push({ heading: current.heading, title: current.title, block: current.lines.join("\n").trimEnd() });
      }
      current = { heading: trimmed, title: trimmed.slice(3).trim(), lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) {
    sections.push({ heading: current.heading, title: current.title, block: current.lines.join("\n").trimEnd() });
  }
  return sections;
}

function seedNonSecretLiveRoutes(target: string, localKitRoot: string | null): string[] {
  const seeded: string[] = [];
  const exeDir = dirname(process.execPath);
  const candidateRoots = [
    localKitRoot ? join(localKitRoot, ".agent", "mailbox", "quizs-live") : "",
    join(exeDir, "..", ".agent", "mailbox", "quizs-live"),
    join(exeDir, "..", "..", ".agent", "mailbox", "quizs-live"),
  ].filter(Boolean);
  const srcRoot = candidateRoots.find((dir) => isDir(dir) && !isLinkOrJunction(dir));
  if (!srcRoot) return seeded;
  const dstRoot = join(target, ".agent", "mailbox", "quizs-live");
  if (normCase(srcRoot) === normCase(dstRoot)) return seeded;
  for (const entry of readdirSync(srcRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const srcProviderDir = join(srcRoot, entry.name);
    if (isLinkOrJunction(srcProviderDir)) continue;
    const dstProviderDir = join(dstRoot, entry.name);
    if (LIVE_FILE_NAMES.every((f) => isFile(join(dstProviderDir, f)))) continue;
    if (!LIVE_FILE_NAMES.every((f) => isFile(join(srcProviderDir, f)) && !isLinkOrJunction(join(srcProviderDir, f)))) continue;
    const blobs: [string, Buffer][] = [];
    let safe = true;
    for (const fileName of LIVE_FILE_NAMES) {
      try {
        const raw = readFileSync(join(srcProviderDir, fileName));
        const parsed = loads(raw.toString("utf8"));
        if (secretLikePaths(parsed).length > 0) {
          safe = false;
          break;
        }
        blobs.push([fileName, raw]);
      } catch {
        safe = false;
        break;
      }
    }
    if (!safe) continue;
    for (const [fileName, raw] of blobs) {
      const dstFile = join(dstProviderDir, fileName);
      if (!existsSync(dstFile)) writeBytesAtomic(dstFile, raw);
    }
    seeded.push(entry.name);
  }
  return seeded.sort();
}

export interface InstallOptions {
  readonly mergeGlobal?: MergeGlobalMode | undefined;
  readonly syncGlobal?: boolean | undefined;
  readonly configHome?: string | undefined;
}

export function runInstallCommand(
  command: "check" | "install" | "update",
  targetArg: string,
  force: boolean,
  out: PyOut = new PyOut(),
  options: InstallOptions = {},
): number {
  try {
    return executeInstall(command, targetArg, force, out, options);
  } catch (err) {
    if (err instanceof InstallError) {
      out.printErr(`ERROR: ${err.message}`);
      return EXIT_USAGE;
    }
    out.printErr(`ERROR: 读写失败：${err instanceof Error ? err.message : String(err)}`);
    return EXIT_USAGE;
  }
}

function executeInstall(
  command: "check" | "install" | "update",
  targetArg: string,
  force: boolean,
  out: PyOut,
  options: InstallOptions = {},
): number {
  if (command === "check" && force) {
    throw new InstallError("check 是只读的，不接受 --force");
  }
  if (!isDir(targetArg)) {
    throw new InstallError(`目标不存在或不是目录：${targetArg}`);
  }
  const target = resolve(targetArg);
  const localKitRoot = resolveLocalKitRoot(null);
  if (localKitRoot && normCase(target) === normCase(localKitRoot)) {
    throw new InstallError(`目标就是 kit 根目录本身：${target}（从 kit 目录直接运行不需要安装）`);
  }
  const toplevel = gitToplevel(target);
  if (toplevel === null || normCase(toplevel) !== normCase(target)) {
    throw new InstallError(`目标不是 Git 工作区的根目录：${targetArg}`);
  }

  const payload = collectPayload(localKitRoot);
  const relList = [...payload.keys()];

  const ruleSnippets: readonly (readonly [string, string])[] = [
    [".gitignore", "gitignore.append.txt"],
    [".gitattributes", "gitattributes.append.txt"],
  ];

  for (const rel of [...relList, AGENTS_NAME, CONFIG_NAME, LOCAL_CONFIG_NAME, ...ruleSnippets.map(([n]) => n)]) {
    checkTargetPath(target, rel, "file");
  }
  checkTargetPath(target, RECORD, "file");
  checkTargetPath(target, BACKUP_DIR, "dir");

  const writable = command === "install" || command === "update";
  if (writable) {
    for (const rel of [...relList, AGENTS_NAME, CONFIG_NAME, LOCAL_CONFIG_NAME, RECORD, ...ruleSnippets.map(([n]) => n)]) {
      const tmp = join(target, ...`${rel}${TMP_SUFFIX}`.split("/"));
      if (lexists(tmp)) {
        throw new InstallError(`目标里已有 ${rel}${TMP_SUFFIX}（链接、目录或上次中断留下的文件）：临时文件名被占用，核对后删掉再运行`);
      }
    }
  }

  const recordPath = join(target, ...RECORD.split("/"));
  const record = isFile(recordPath) ? loadRecord(recordPath) : null;
  if (command === "install" && record !== null) {
    if (options.syncGlobal) {
      const mergeMode = options.mergeGlobal ?? "auto";
      const merged = mergeGlobalIntoRepo(target, mergeMode, options.configHome);
      const status: Status = merged.changed ? "UPDATE" : "SAME";
      const detail = merged.changed
        ? `同步全局配置（mode=${mergeMode}，键：${merged.mergedKeys.join("、")}）`
        : `全局配置已是最新（mode=${mergeMode}）`;
      out.print(`${status} ${CONFIG_NAME}  ${detail}`);
      out.print(
        JSON.stringify({
          command: "sync-global",
          target,
          merge_global: mergeMode,
          changed: merged.changed,
          merged_keys: merged.mergedKeys,
        }),
      );
      return EXIT_OK;
    }
    throw new InstallError(`目标已有安装记录 ${RECORD}：改用 update（加 --force 才会覆盖本地改过的文件）`);
  }
  if (command === "update" && record === null) {
    throw new InstallError(`目标没有安装记录 ${RECORD}：先运行 install`);
  }

  const oldFiles: Record<string, string> = record ? { ...record.files } : {};
  const rows: [Status, string, string | null][] = [];
  const writes: [string, Buffer][] = [];
  const newFiles: Record<string, string> = {};
  const unresolved: string[] = [];
  let backupRel: string | null = null;

  const ensureBackupDir = (): string => {
    if (backupRel === null) {
      const stamp = utcCompactNow();
      let candidate = `${BACKUP_DIR}/${stamp}`;
      let idx = 2;
      while (lexists(join(target, ...candidate.split("/")))) {
        candidate = `${BACKUP_DIR}/${stamp}-${idx}`;
        idx += 1;
      }
      backupRel = candidate;
    }
    return backupRel;
  };

  for (const rel of relList) {
    const data = payload.get(rel) as Buffer;
    const dest = join(target, ...rel.split("/"));
    const known = oldFiles[rel];
    if (!existsSync(dest)) {
      rows.push(["ADD", rel, null]);
      if (writable) writes.push([rel, data]);
      newFiles[rel] = sha256(data);
      continue;
    }
    const current = readFileSync(dest);
    if (current.equals(data)) {
      rows.push(["SAME", rel, null]);
      newFiles[rel] = sha256(data);
    } else if (known !== undefined && sha256(current) === known) {
      rows.push(["UPDATE", rel, null]);
      if (writable) writes.push([rel, data]);
      newFiles[rel] = sha256(data);
    } else if (force && writable) {
      const folder = ensureBackupDir();
      writes.push([`${folder}/${rel}`, current]);
      writes.push([rel, data]);
      newFiles[rel] = sha256(data);
      rows.push(["UPDATE", rel, `--force：原文件备份到 ${folder}/${rel}`]);
    } else if (known === undefined) {
      rows.push(["CONFLICT", rel, null]);
      unresolved.push(rel);
    } else {
      rows.push(["KEEP", rel, null]);
      newFiles[rel] = known;
      unresolved.push(rel);
    }
  }

  const kitAgents = readAssetBytes(localKitRoot, AGENTS_NAME);
  if (kitAgents) {
    const targetAgents = join(target, AGENTS_NAME);
    if (!existsSync(targetAgents)) {
      rows.push(["ADD", AGENTS_NAME, null]);
      if (writable) writes.push([AGENTS_NAME, kitAgents]);
    } else {
      const sections = extractKitAgentSections(kitAgents.toString("utf8"));
      const existingRaw = readFileSync(targetAgents, "utf8");
      const mine = new Set(existingRaw.split(/\r?\n/).map((l) => l.trim()));
      const missing = sections.filter((s) => !mine.has(s.heading));
      if (missing.length > 0) {
        rows.push(["APPEND", AGENTS_NAME, `补上 kit 章节：${missing.map((s) => s.title).join("、")}`]);
        let combined = existingRaw;
        if (combined.length > 0 && !combined.endsWith("\n")) combined += "\n";
        if (combined.length > 0) combined += "\n";
        combined += `${AGENTS_APPEND_HEADER}\n\n${missing.map((s) => s.block).join("\n\n")}\n`;
        if (writable) writes.push([AGENTS_NAME, Buffer.from(combined, "utf8")]);
      } else {
        rows.push(["SAME", AGENTS_NAME, null]);
      }
    }
  }

  for (const [name, snippetRel] of ruleSnippets) {
    const snippetBytes = readAssetBytes(localKitRoot, snippetRel);
    if (!snippetBytes) continue;
    const rules: string[] = [];
    for (const line of snippetBytes.toString("utf8").split(/\r?\n/)) {
      const r = line.trim();
      if (r && !r.startsWith("#") && !rules.includes(r)) rules.push(r);
    }
    const targetRulePath = join(target, name);
    const original = existsSync(targetRulePath) ? readFileSync(targetRulePath) : Buffer.alloc(0);
    const mine = new Set(original.toString("utf8").split(/\r?\n/).map((l) => l.trim()));
    const missing = rules.filter((r) => !mine.has(r));
    if (missing.length === 0) {
      rows.push(["SAME", name, null]);
      continue;
    }
    rows.push(["APPEND", name, `补上 ${missing.join("、")}`]);
    let combined = original.toString("utf8");
    if (combined.length > 0 && !combined.endsWith("\n")) combined += "\n";
    if (combined.length > 0) combined += "\n";
    combined += `${APPEND_HEADER}\n${missing.map((r) => `${r}\n`).join("")}`;
    if (writable) writes.push([name, Buffer.from(combined, "utf8")]);
  }

  const targetConfigPath = join(target, ...CONFIG_NAME.split("/"));
  const exampleBytes = payload.get(CONFIG_EXAMPLE);
  if (!existsSync(targetConfigPath) && exampleBytes) {
    rows.push(["ADD", CONFIG_NAME, null]);
    if (writable) writes.push([CONFIG_NAME, exampleBytes]);
  }

  const targetLocalConfigPath = join(target, ...LOCAL_CONFIG_NAME.split("/"));
  const quizsBinName = process.platform === "win32" ? "quizs.exe" : "quizs";
  if (!existsSync(targetLocalConfigPath)) {
    const localObj = {
      runtimes: {
        quizs: {
          command: [join(target, "scripts", quizsBinName)],
        },
      },
    };
    rows.push(["ADD", LOCAL_CONFIG_NAME, "自动绑定内置 quizs 运行时"]);
    if (writable) {
      writes.push([LOCAL_CONFIG_NAME, Buffer.from(`${JSON.stringify(localObj, null, 2)}\n`, "utf8")]);
    }
  }

  for (const oldRel of Object.keys(oldFiles).sort()) {
    if (!payload.has(oldRel)) {
      rows.push(["REMOVED", oldRel, "kit 已不再发放，没有删除"]);
    }
  }

  const kitCommit = localKitRoot ? gitHead(localKitRoot) : null;
  let kitDirty: boolean | null = null;
  if (localKitRoot && kitCommit) {
    const diff = spawnSync("git", ["-C", localKitRoot, "diff", "--quiet", "HEAD"], { windowsHide: true });
    kitDirty = diff.status !== 0;
  }

  if (writable) {
    for (const [rel, data] of writes) {
      const dest = join(target, ...rel.split("/"));
      if (rel === CONFIG_NAME || rel === LOCAL_CONFIG_NAME) {
        mkdirSync(dirname(dest), { recursive: true });
        if (!publishNew(dest, data)) {
          const idx = rows.findIndex(([st, r]) => st === "ADD" && r === rel);
          if (idx >= 0) rows[idx] = ["KEEP", rel, "写入时已存在，未覆盖"];
        }
        continue;
      }
      writeBytesAtomic(dest, data);
    }
    const hub = new Hub(target);
    hub.ensure();
    mkdirSync(join(target, ".agent", "broker"), { recursive: true });
    seedNonSecretLiveRoutes(target, localKitRoot);
    const shouldMergeGlobal =
      (command === "install" && (hasGlobalCustomizations(options.configHome) || options.syncGlobal)) ||
      (command === "update" && (options.mergeGlobal !== undefined || options.syncGlobal));
    if (shouldMergeGlobal && hasGlobalCustomizations(options.configHome)) {
      const mergeMode = options.mergeGlobal ?? "auto";
      const merged = mergeGlobalIntoRepo(target, mergeMode, options.configHome);
      if (merged.changed) {
        rows.push(["UPDATE", CONFIG_NAME, `合并全局配置（mode=${mergeMode}，${merged.mergedKeys.join("、")}）`]);
      }
    }
    const now = utcIsoNow();
    const installedAt = record && typeof record.installed_at === "string" && record.installed_at ? record.installed_at : now;
    const sortedFiles: Record<string, string> = {};
    for (const k of Object.keys(newFiles).sort()) sortedFiles[k] = newFiles[k] as string;
    const recordOut = {
      record_type: RECORD_TYPE,
      schema_version: SCHEMA_VERSION,
      kit_version: TOOL_VERSION,
      kit_commit: kitCommit,
      kit_dirty: kitDirty,
      installed_at: installedAt,
      updated_at: now,
      files: sortedFiles,
    };
    writeBytesAtomic(recordPath, Buffer.from(`${JSON.stringify(recordOut, null, 2)}\n`, "utf8"));
  }

  const counts: Record<Status, number> = {
    ADD: 0, SAME: 0, UPDATE: 0, KEEP: 0, CONFLICT: 0, APPEND: 0, MANUAL: 0, REMOVED: 0,
  };
  for (const [status] of rows) counts[status] += 1;

  const summary = {
    command,
    target,
    kit_root: localKitRoot ?? "embedded",
    kit_version: TOOL_VERSION,
    kit_commit: kitCommit,
    counts,
    unresolved,
    backup: backupRel,
    record: writable ? RECORD : (record !== null ? RECORD : null),
  };

  for (const [status, rel, detail] of rows) {
    out.print(`${status} ${rel}${detail ? `  ${detail}` : ""}`);
  }
  out.print(JSON.stringify(summary));
  return unresolved.length > 0 ? EXIT_UNRESOLVED : EXIT_OK;
}
