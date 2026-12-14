import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DispatchError, EXIT_USAGE, Repo } from "@themis/dispatcher/repo";

export const GLOBAL_CONFIG_NAME = "dispatch.config.json";
export const GLOBAL_LOCAL_NAME = "dispatch.local.json";
export const GLOBAL_AUDIT_REL = join("audit", "config.jsonl");
export const GLOBAL_UI_LOCKS_DIR = "ui-locks";
export const GLOBAL_HISTORY_DIR = "config-history";

export type MergeGlobalMode = "auto" | "prefer-global" | "prefer-repo";

export interface GlobalLayout {
  readonly configHome: string;
  readonly configPath: string;
  readonly localConfigPath: string;
  readonly auditDir: string;
  readonly auditPath: string;
  readonly historyDir: string;
  readonly uiLocksDir: string;
  readonly accountsIndexPath: string;
  readonly vaultDir: string;
}

export interface GlobalRepoLike {
  readonly root: string;
  readonly agentDir: string;
  readonly runsDir: string;
  readonly isGlobal: true;
  readonly configHome: string;
}

export type ConfigTarget =
  | {
      readonly mode: "repo";
      readonly configHome: string;
      readonly repo: Repo;
      readonly target: Repo;
    }
  | {
      readonly mode: "global";
      readonly configHome: string;
      readonly repo: null;
      readonly target: GlobalRepoLike;
    };

export interface MergeGlobalResult {
  readonly changed: boolean;
  readonly mode: MergeGlobalMode;
  readonly configPath: string;
  readonly localConfigPath: string;
  readonly mergedKeys: readonly string[];
  readonly skippedReason?: string | undefined;
}

export class GlobalStoreError extends Error {
  override readonly name = "GlobalStoreError";
  readonly code: number;
  constructor(message: string, code: number = EXIT_USAGE) {
    super(message);
    this.code = code;
  }
}

export function resolveGlobalConfigHome(env: NodeJS.ProcessEnv = process.env): string {
  const themisHome = env["THEMIS_CONFIG_HOME"]?.trim();
  if (themisHome) return resolve(themisHome);
  const xdgHome = env["XDG_CONFIG_HOME"]?.trim();
  if (xdgHome) return join(resolve(xdgHome), "themis");
  return join(homedir(), ".config", "themis");
}

export function globalLayout(configHome?: string): GlobalLayout {
  const home = configHome ? resolve(configHome) : resolveGlobalConfigHome();
  const auditDir = join(home, "audit");
  return {
    configHome: home,
    configPath: join(home, GLOBAL_CONFIG_NAME),
    localConfigPath: join(home, GLOBAL_LOCAL_NAME),
    auditDir,
    auditPath: join(auditDir, "config.jsonl"),
    historyDir: join(home, GLOBAL_HISTORY_DIR),
    uiLocksDir: join(home, GLOBAL_UI_LOCKS_DIR),
    accountsIndexPath: join(home, "accounts", "index.json"),
    vaultDir: join(home, "vault"),
  };
}

export function globalRepoLike(configHome?: string): GlobalRepoLike {
  const home = configHome ? resolve(configHome) : resolveGlobalConfigHome();
  return {
    root: home,
    agentDir: home,
    runsDir: join(home, "runs"),
    isGlobal: true,
    configHome: home,
  };
}

export function isGlobalRepo(repo: unknown): boolean {
  if (repo === null || repo === undefined) return true;
  return typeof repo === "object" && "isGlobal" in repo && (repo as { readonly isGlobal?: unknown }).isGlobal === true;
}

export function resolveConfigTarget(
  options: {
    readonly repo?: string | null | undefined;
    readonly global?: boolean | undefined;
    readonly env?: NodeJS.ProcessEnv | undefined;
  } = {},
): ConfigTarget {
  const configHome = resolveGlobalConfigHome(options.env);
  const explicitRepo = typeof options.repo === "string" && options.repo.trim().length > 0 ? options.repo : null;
  if (options.global && explicitRepo !== null) {
    throw new GlobalStoreError("--global 与 --repo 不能同时使用", EXIT_USAGE);
  }
  if (options.global) {
    return { mode: "global", configHome, repo: null, target: globalRepoLike(configHome) };
  }
  if (explicitRepo !== null) {
    try {
      const repo = Repo.discover(explicitRepo);
      return { mode: "repo", configHome, repo, target: repo };
    } catch (error) {
      if (error instanceof DispatchError) {
        throw new GlobalStoreError(`不在 Git 仓库里：${error.message}`, EXIT_USAGE);
      }
      throw error;
    }
  }
  try {
    const repo = Repo.discover(null);
    return { mode: "repo", configHome, repo, target: repo };
  } catch (error) {
    if (error instanceof DispatchError) {
      return { mode: "global", configHome, repo: null, target: globalRepoLike(configHome) };
    }
    throw error;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function readJsonRecordOrNull(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    return isPlainRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, data: Record<string, unknown>): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tmp, filePath);
}

function hasNonEmptySection(obj: Record<string, unknown>, key: string): boolean {
  const val = obj[key];
  if (val === undefined || val === null) return false;
  if (isPlainRecord(val)) {
    return Object.keys(val).some((k) => !k.startsWith("_"));
  }
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

export function hasGlobalCustomizations(configHome?: string): boolean {
  const layout = globalLayout(configHome);
  const globalCfg = readJsonRecordOrNull(layout.configPath);
  if (globalCfg !== null) {
    for (const key of Object.keys(globalCfg)) {
      if (key.startsWith("_")) continue;
      if (hasNonEmptySection(globalCfg, key)) return true;
    }
  }
  const globalLocal = readJsonRecordOrNull(layout.localConfigPath);
  if (globalLocal !== null && hasNonEmptySection(globalLocal, "runtimes")) {
    return true;
  }
  return false;
}

const OBJECT_SECTIONS = ["runtimes", "profiles", "presets", "roles", "hub_roles"] as const;

function ensureRecord(obj: Record<string, unknown>, key: string): Record<string, unknown> {
  const cur = obj[key];
  if (isPlainRecord(cur)) return cur;
  const next: Record<string, unknown> = {};
  obj[key] = next;
  return next;
}

function collectReferencedProfiles(
  rolesSection: Record<string, unknown> | null,
  hubRolesSection: Record<string, unknown> | null,
): Set<string> {
  const refs = new Set<string>();
  if (rolesSection) {
    for (const [k, v] of Object.entries(rolesSection)) {
      if (k.startsWith("_") || !isPlainRecord(v)) continue;
      if (typeof v["profile"] === "string" && v["profile"]) refs.add(v["profile"]);
    }
  }
  if (hubRolesSection) {
    for (const [k, v] of Object.entries(hubRolesSection)) {
      if (k.startsWith("_") || !isPlainRecord(v)) continue;
      if (typeof v["profile"] === "string" && v["profile"]) refs.add(v["profile"]);
      if (typeof v["fallback"] === "string" && v["fallback"]) refs.add(v["fallback"]);
    }
  }
  return refs;
}

export function mergeGlobalConfigObjects(
  repoObj: Record<string, unknown>,
  globalObj: Record<string, unknown>,
  mode: MergeGlobalMode = "auto",
): { merged: Record<string, unknown>; changed: boolean; mergedKeys: string[] } {
  const merged = cloneJson(repoObj);
  const mergedKeys = new Set<string>();

  const copySectionEntry = (
    sectionName: (typeof OBJECT_SECTIONS)[number],
    key: string,
    value: unknown,
    overwrite: boolean,
  ): void => {
    const dest = ensureRecord(merged, sectionName);
    if (!overwrite && Object.hasOwn(dest, key)) return;
    const prev = JSON.stringify(dest[key]);
    const next = JSON.stringify(value);
    if (prev !== next) {
      dest[key] = cloneJson(value);
      mergedKeys.add(`${sectionName}.${key}`);
    }
  };

  for (const sectionName of ["runtimes", "profiles", "presets"] as const) {
    const src = globalObj[sectionName];
    if (!isPlainRecord(src)) continue;
    const overwrite = mode === "prefer-global";
    for (const [k, v] of Object.entries(src)) {
      if (k.startsWith("_")) continue;
      copySectionEntry(sectionName, k, v, overwrite);
    }
  }

  // Carry over roles and hub_roles according to merge mode
  for (const sectionName of ["roles", "hub_roles"] as const) {
    const src = globalObj[sectionName];
    if (!isPlainRecord(src)) continue;
    const overwrite = mode === "prefer-global" || mode === "auto";
    for (const [k, v] of Object.entries(src)) {
      if (k.startsWith("_")) continue;
      copySectionEntry(sectionName, k, v, overwrite);
    }
  }

  // Ensure any profile (and its runtime) referenced by carried-over roles/hub_roles exists in merged
  const globalProfiles = isPlainRecord(globalObj["profiles"]) ? globalObj["profiles"] : null;
  const globalRuntimes = isPlainRecord(globalObj["runtimes"]) ? globalObj["runtimes"] : null;
  const referencedProfiles = collectReferencedProfiles(
    isPlainRecord(merged["roles"]) ? merged["roles"] : null,
    isPlainRecord(merged["hub_roles"]) ? merged["hub_roles"] : null,
  );
  if (globalProfiles) {
    for (const profileId of referencedProfiles) {
      if (!Object.hasOwn(globalProfiles, profileId)) continue;
      const destProfiles = ensureRecord(merged, "profiles");
      if (!Object.hasOwn(destProfiles, profileId) || mode === "prefer-global") {
        copySectionEntry("profiles", profileId, globalProfiles[profileId], true);
      }
      const pSpec = globalProfiles[profileId];
      if (isPlainRecord(pSpec) && typeof pSpec["runtime"] === "string" && globalRuntimes && Object.hasOwn(globalRuntimes, pSpec["runtime"])) {
        copySectionEntry("runtimes", pSpec["runtime"], globalRuntimes[pSpec["runtime"]], mode === "prefer-global");
      }
    }
  }

  // Scalar active_preset
  if (typeof globalObj["active_preset"] === "string" && globalObj["active_preset"].length > 0) {
    const shouldSetPreset =
      mode === "prefer-global" ||
      (mode === "auto" && (merged["active_preset"] === undefined || merged["active_preset"] === null || isPlainRecord(globalObj["roles"]))) ||
      (mode === "prefer-repo" && (merged["active_preset"] === undefined || merged["active_preset"] === null));
    if (shouldSetPreset && merged["active_preset"] !== globalObj["active_preset"]) {
      const presets = isPlainRecord(merged["presets"]) ? merged["presets"] : null;
      if (presets && Object.hasOwn(presets, globalObj["active_preset"])) {
        merged["active_preset"] = globalObj["active_preset"];
        mergedKeys.add("active_preset");
      }
    }
  }

  // Any other top-level keys customized in global config
  for (const [key, val] of Object.entries(globalObj)) {
    if (key.startsWith("_") || (OBJECT_SECTIONS as readonly string[]).includes(key) || key === "active_preset") {
      continue;
    }
    if (mode === "prefer-global" || !Object.hasOwn(merged, key)) {
      if (JSON.stringify(merged[key]) !== JSON.stringify(val)) {
        merged[key] = cloneJson(val);
        mergedKeys.add(key);
      }
    }
  }

  // Clean up empty newly-created sections if nothing inside
  for (const sectionName of OBJECT_SECTIONS) {
    const sec = merged[sectionName];
    if (isPlainRecord(sec) && Object.keys(sec).length === 0 && !Object.hasOwn(repoObj, sectionName)) {
      delete merged[sectionName];
    }
  }

  const changed = JSON.stringify(repoObj) !== JSON.stringify(merged);
  return { merged, changed, mergedKeys: [...mergedKeys].sort() };
}

export function mergeGlobalIntoRepo(
  repoRoot: string,
  mode: MergeGlobalMode = "auto",
  configHome?: string,
): MergeGlobalResult {
  const layout = globalLayout(configHome);
  const resolvedRoot = resolve(repoRoot);
  const repoConfigPath = join(resolvedRoot, ".agent", GLOBAL_CONFIG_NAME);
  const repoLocalPath = join(resolvedRoot, ".agent", GLOBAL_LOCAL_NAME);

  if (!hasGlobalCustomizations(layout.configHome)) {
    return {
      changed: false,
      mode,
      configPath: repoConfigPath,
      localConfigPath: repoLocalPath,
      mergedKeys: [],
      skippedReason: "global_empty_or_absent",
    };
  }

  let anyChanged = false;
  const allMergedKeys: string[] = [];

  const globalCfg = readJsonRecordOrNull(layout.configPath);
  if (globalCfg !== null) {
    const existingRepoCfg = readJsonRecordOrNull(repoConfigPath) ?? {};
    const { merged, changed, mergedKeys } = mergeGlobalConfigObjects(existingRepoCfg, globalCfg, mode);
    if (changed) {
      writeJsonAtomic(repoConfigPath, merged);
      anyChanged = true;
      allMergedKeys.push(...mergedKeys);
    }
  }

  const globalLocal = readJsonRecordOrNull(layout.localConfigPath);
  if (globalLocal !== null && isPlainRecord(globalLocal["runtimes"])) {
    const existingRepoLocal = readJsonRecordOrNull(repoLocalPath) ?? {};
    const repoRuntimes = isPlainRecord(existingRepoLocal["runtimes"]) ? cloneJson(existingRepoLocal["runtimes"]) : {};
    let localChanged = false;
    for (const [runtimeId, spec] of Object.entries(globalLocal["runtimes"])) {
      if (runtimeId.startsWith("_")) continue;
      // Preserve repo's built-in quizs runtime pointing to <repo>/scripts/quizs.exe unless prefer-global
      const shouldWrite = mode === "prefer-global" ? runtimeId !== "quizs" || !Object.hasOwn(repoRuntimes, "quizs") : !Object.hasOwn(repoRuntimes, runtimeId);
      if (shouldWrite && JSON.stringify(repoRuntimes[runtimeId]) !== JSON.stringify(spec)) {
        repoRuntimes[runtimeId] = cloneJson(spec);
        localChanged = true;
        allMergedKeys.push(`local.runtimes.${runtimeId}`);
      }
    }
    if (localChanged) {
      writeJsonAtomic(repoLocalPath, { ...existingRepoLocal, runtimes: repoRuntimes });
      anyChanged = true;
    }
  }

  return {
    changed: anyChanged,
    mode,
    configPath: repoConfigPath,
    localConfigPath: repoLocalPath,
    mergedKeys: [...new Set(allMergedKeys)].sort(),
  };
}
