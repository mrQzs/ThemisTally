import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EMBEDDED_ASSETS_BASE64, EMBEDDED_ASSETS_DIGEST, getEmbeddedAsset } from "./embedded-assets.ts";

declare const THEMIS_COMPILED: boolean | undefined;

export function isCompiledThemis(): boolean {
  return (
    (typeof THEMIS_COMPILED !== "undefined" && THEMIS_COMPILED) ||
    fileURLToPath(import.meta.url).includes("~BUN")
  );
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function hasKitAssets(root: string): boolean {
  return isFile(join(root, "scripts", "hub", "worker.md")) && isFile(join(root, "plugins", "decisions", "manifest.json"));
}

/** Source checkout root when running uncompiled TS directly; null when compiled. */
export function resolveSourceCheckoutRoot(): string | null {
  if (isCompiledThemis()) return null;
  const candidate = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
  return hasKitAssets(candidate) ? candidate : null;
}

/** Local kit root on disk (repoRoot > execPath dir/parent > cwd > source checkout); null if absent. */
export function resolveLocalKitRoot(repoRoot: string | null = null): string | null {
  const candidates: string[] = [];
  if (repoRoot) candidates.push(resolve(repoRoot));
  const exeDir = dirname(process.execPath);
  candidates.push(exeDir, dirname(exeDir), process.cwd());
  const sourceRoot = resolveSourceCheckoutRoot();
  if (sourceRoot) candidates.push(sourceRoot);
  for (const dir of candidates) {
    if (hasKitAssets(dir)) return dir;
  }
  return null;
}

/** Materializes read-only fallback embedded assets into a deterministic temp cache dir when standalone. */
export function materializeEmbeddedKitRoot(): string {
  const cacheDir = join(tmpdir(), "themis-kit-assets", EMBEDDED_ASSETS_DIGEST.slice(0, 16));
  const stampFile = join(cacheDir, ".assets-stamp");
  if (isFile(stampFile)) {
    try {
      if (readFileSync(stampFile, "utf8").trim() === EMBEDDED_ASSETS_DIGEST) return cacheDir;
    } catch {
      // rewrite below
    }
  }
  for (const [relPath, b64] of Object.entries(EMBEDDED_ASSETS_BASE64)) {
    const dest = join(cacheDir, ...relPath.split("/"));
    const data = Buffer.from(b64, "base64");
    if (isFile(dest)) {
      try {
        if (statSync(dest).size === data.byteLength) continue;
      } catch {
        // overwrite
      }
    }
    mkdirSync(dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.tmp`;
    writeFileSync(tmp, data);
    try {
      renameSync(tmp, dest);
    } catch {
      writeFileSync(dest, data);
    }
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(stampFile, `${EMBEDDED_ASSETS_DIGEST}\n`, "utf8");
  return cacheDir;
}

/** Resolves kitRoot, preferring local repo files on disk and falling back to embedded assets. */
export function resolveKitRoot(repoRoot: string | null = null): string {
  const local = resolveLocalKitRoot(repoRoot);
  if (local !== null) return local;
  return materializeEmbeddedKitRoot();
}

/** Reads an asset file, checking local disk candidates first and falling back to embedded assets. */
export function readAssetBytes(repoRoot: string | null, relPath: string): Buffer | null {
  const norm = relPath.replaceAll("\\", "/").replace(/^\/+/, "");
  const roots: string[] = [];
  if (repoRoot) roots.push(resolve(repoRoot));
  const exeDir = dirname(process.execPath);
  roots.push(exeDir, dirname(exeDir), process.cwd());
  const sourceRoot = resolveSourceCheckoutRoot();
  if (sourceRoot) roots.push(sourceRoot);
  for (const root of roots) {
    const full = join(root, ...norm.split("/"));
    if (isFile(full)) return readFileSync(full);
  }
  return getEmbeddedAsset(norm);
}
