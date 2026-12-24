// T109 B4：一次性基线副本的工作区感知 node_modules 只读挂载器。
// 顶层 node_modules 与 desktop/web/node_modules 单层联接；ts/node_modules 建真实外壳目录，
// 第三方包/scope/.bin 逐项联接主仓，@themis/* 强制重绑到临时副本自身的 ts/packages/*，严防串回主仓旧源码。
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface MountedDepsHandle {
  detachAll(): void;
}

function isRealDir(path: string): boolean {
  try {
    const st = lstatSync(path);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

function isDirFollow(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function isPlainFile(path: string): boolean {
  try {
    const st = lstatSync(path);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

function pathPresent(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function readPackageName(pkgDir: string): string | null {
  try {
    const parsed = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as { name?: unknown };
    return typeof parsed.name === "string" ? parsed.name : null;
  } catch {
    return null;
  }
}

function safeRemoveLink(linkPath: string): void {
  const st = lstatSync(linkPath);
  if (!st.isSymbolicLink()) {
    throw new Error(`detachAll: ${linkPath} is not a symbolic link (isDirectory=${String(st.isDirectory())}); refusing recursive delete`);
  }
  if (process.platform === "win32") {
    try {
      rmdirSync(linkPath);
    } catch {
      unlinkSync(linkPath);
    }
  } else {
    unlinkSync(linkPath);
  }
}

export function mountReadonlyNodeModules(mainRepoRoot: string, scratchWorktreeRoot: string): MountedDepsHandle {
  const mainRoot = resolve(mainRepoRoot);
  const scratchRoot = resolve(scratchWorktreeRoot);
  const sameRoot = process.platform === "win32"
    ? mainRoot.toLowerCase() === scratchRoot.toLowerCase()
    : mainRoot === scratchRoot;
  if (sameRoot) {
    throw new Error(`mountReadonlyNodeModules: scratchWorktreeRoot must not equal mainRepoRoot (${mainRoot})`);
  }
  const linkType = process.platform === "win32" ? "junction" : "dir";
  const createdLinks: string[] = [];
  const createdRealDirs: string[] = [];
  const mountedMainDirs: string[] = [];

  function createLink(target: string, linkPath: string): void {
    if (pathPresent(linkPath)) return;
    symlinkSync(target, linkPath, linkType);
    createdLinks.push(linkPath);
  }

  function rollbackOnMountError(): boolean {
    let allLinksRemoved = true;
    while (createdLinks.length > 0) {
      const linkPath = createdLinks.pop();
      if (linkPath === undefined) continue;
      try {
        if (isSymlink(linkPath)) safeRemoveLink(linkPath);
      } catch {
        // best-effort rollback; checked immediately below
      }
      if (pathPresent(linkPath)) allLinksRemoved = false;
    }
    while (createdRealDirs.length > 0) {
      const dirPath = createdRealDirs.pop();
      if (dirPath === undefined) continue;
      try {
        if (isRealDir(dirPath) && readdirSync(dirPath).length === 0) rmdirSync(dirPath);
      } catch {
        // best-effort rollback for empty shell dirs
      }
    }
    return allLinksRemoved;
  }

  try {
    const topLevels: readonly [string, string][] = [
      [join(mainRoot, "node_modules"), join(scratchRoot, "node_modules")],
      [join(mainRoot, "desktop", "web", "node_modules"), join(scratchRoot, "desktop", "web", "node_modules")],
      [join(mainRoot, "desktop", "shell", "node_modules"), join(scratchRoot, "desktop", "shell", "node_modules")],
      [join(mainRoot, "desktop", "installer", "node_modules"), join(scratchRoot, "desktop", "installer", "node_modules")],
    ];
    for (const [mainDir, scratchDir] of topLevels) {
      if (!isDirFollow(mainDir)) continue;
      if (!isDirFollow(dirname(scratchDir))) continue;
      if (pathPresent(scratchDir)) continue;
      createLink(mainDir, scratchDir);
      mountedMainDirs.push(mainDir);
    }

    const mainTsNodeModules = join(mainRoot, "ts", "node_modules");
    const scratchTs = join(scratchRoot, "ts");
    const scratchTsNodeModules = join(scratchTs, "node_modules");
    if (isDirFollow(mainTsNodeModules) && isDirFollow(scratchTs) && !pathPresent(scratchTsNodeModules)) {
      mkdirSync(scratchTsNodeModules, { recursive: true });
      createdRealDirs.push(scratchTsNodeModules);
      mountedMainDirs.push(mainTsNodeModules);

      const entries = readdirSync(mainTsNodeModules).sort();
      for (const entry of entries) {
        if (entry === "@themis") continue;
        const mainEntry = join(mainTsNodeModules, entry);
        const scratchEntry = join(scratchTsNodeModules, entry);
        if (isPlainFile(mainEntry)) continue;
        if (!isDirFollow(mainEntry)) continue;
        createLink(mainEntry, scratchEntry);
      }

      const scratchPackages = join(scratchTs, "packages");
      const workspaceLinks: [string, string][] = [];
      if (isDirFollow(scratchPackages)) {
        const pkgDirs = readdirSync(scratchPackages).sort();
        for (const pkgDir of pkgDirs) {
          const fullPkg = join(scratchPackages, pkgDir);
          if (!isDirFollow(fullPkg)) continue;
          const pkgName = readPackageName(fullPkg);
          if (!pkgName || !pkgName.startsWith("@themis/")) continue;
          const shortName = pkgName.slice("@themis/".length);
          if (!shortName || shortName === "." || shortName === ".." || shortName.includes("/") || shortName.includes("\\")) continue;
          workspaceLinks.push([fullPkg, shortName]);
        }
      }
      if (workspaceLinks.length > 0 || isDirFollow(join(mainTsNodeModules, "@themis"))) {
        const scratchThemis = join(scratchTsNodeModules, "@themis");
        mkdirSync(scratchThemis, { recursive: true });
        createdRealDirs.push(scratchThemis);
        for (const [fullPkg, shortName] of workspaceLinks) {
          createLink(fullPkg, join(scratchThemis, shortName));
        }
      }
    }
  } catch (error) {
    const rollbackClean = rollbackOnMountError();
    if (!rollbackClean) {
      const wrapped = new Error(
        `mountReadonlyNodeModules failed and rollback left active links in ${scratchRoot}; refusing worktree cleanup: ${error instanceof Error ? error.message : String(error)}`,
      ) as Error & { mountRollbackIncomplete?: boolean };
      wrapped.mountRollbackIncomplete = true;
      throw wrapped;
    }
    throw error;
  }

  let detached = false;
  return {
    detachAll(): void {
      if (detached) return;
      for (let i = createdLinks.length - 1; i >= 0; i -= 1) {
        const linkPath = createdLinks[i];
        if (linkPath === undefined) continue;
        if (!pathPresent(linkPath)) {
          createdLinks.splice(i, 1);
          continue;
        }
        if (!isSymlink(linkPath)) {
          throw new Error(`detachAll: ${linkPath} is no longer a symbolic link; refusing recursive delete`);
        }
        safeRemoveLink(linkPath);
        if (pathPresent(linkPath)) {
          throw new Error(`detachAll: failed to remove link ${linkPath}`);
        }
        createdLinks.splice(i, 1);
      }

      for (let i = createdRealDirs.length - 1; i >= 0; i -= 1) {
        const dirPath = createdRealDirs[i];
        if (dirPath === undefined) continue;
        if (!pathPresent(dirPath)) {
          createdRealDirs.splice(i, 1);
          continue;
        }
        const st = lstatSync(dirPath);
        if (!st.isDirectory() || st.isSymbolicLink()) {
          throw new Error(`detachAll: ${dirPath} is not a real directory; refusing delete`);
        }
        const remaining = readdirSync(dirPath);
        if (remaining.length > 0) {
          throw new Error(`detachAll: real directory ${dirPath} contains unexpected entries (${remaining.slice(0, 5).join(", ")}); refusing recursive delete`);
        }
        rmdirSync(dirPath);
        createdRealDirs.splice(i, 1);
      }

      for (const mainDir of mountedMainDirs) {
        if (!existsSync(mainDir) || !isDirFollow(mainDir)) {
          throw new Error(`detachAll: main repo directory missing after detach: ${mainDir}`);
        }
      }
      detached = true;
    },
  };
}
