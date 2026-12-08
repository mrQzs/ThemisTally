"use strict";

// 一条命令出 Windows NSIS 安装包与 win-unpacked：拼暂存目录 → 编本机服务（片 B）→ 调 electron-builder → 查产物。
// cwd 约定是 desktop/installer（npm --prefix desktop/installer run build）：全部路径用 path 拼，不经 shell。

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const INSTALLER = __dirname.endsWith("scripts") ? path.join(__dirname, "..") : __dirname;
const REPO_ROOT = path.resolve(INSTALLER, "..", "..");
const SHELL = path.join(REPO_ROOT, "desktop", "shell");
const WEB = path.join(REPO_ROOT, "desktop", "web");
const STAGE = path.join(INSTALLER, "build", "app");
const SERVICE_DIR = path.join(INSTALLER, "build", "service");
const SERVICE_BINARIES = [
  "themis.exe",
  "quizs.exe",
  "worktree-runner.exe",
  "worktree-fs.exe",
  "broker-pipe.exe",
];
const DIST = path.join(INSTALLER, "dist");
const SETUP_EXE = path.join(DIST, `Themis Tally Setup ${shellVersion()}.exe`);
const UNPACKED_EXE = path.join(DIST, "win-unpacked", "Themis Tally.exe");

// 只拷外壳自己的文件：别的（tests/、README.md、package-lock.json、node_modules）一概不进包
const SHELL_ENTRIES = ["main.js", "preload.js", "shell-preload.js", "package.json", "src", "assets"];

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function shellVersion(shellDir = SHELL) {
  const file = path.join(shellDir, "package.json");
  try {
    const version = JSON.parse(fs.readFileSync(file, "utf8")).version;
    if (typeof version === "string" && version.length > 0) return version;
  } catch {
    // 缺文件或 JSON 不合法都走同一句版本错误。
  }
  fail(`ERROR: 读不到桌面端版本（${path.relative(INSTALLER, file)}）`);
}

function electronCacheRoot(env = process.env) {
  if (typeof env.electron_config_cache === "string" && env.electron_config_cache.length > 0) {
    return env.electron_config_cache;
  }
  if (typeof env.LOCALAPPDATA === "string" && env.LOCALAPPDATA.length > 0) {
    return path.join(env.LOCALAPPDATA, "electron", "Cache");
  }
  return path.join(os.homedir(), "AppData", "Local", "electron", "Cache");
}

function electronArtifactUrl(version) {
  return `https://github.com/electron/electron/releases/download/v${version}/${electronZipName(version)}`;
}

function electronZipName(version) {
  return `electron-v${version}-${process.platform}-${process.arch}.zip`;
}

function electronCacheZipPath(shellDir = SHELL, env = process.env) {
  const file = path.join(shellDir, "node_modules", "electron", "package.json");
  try {
    const version = JSON.parse(fs.readFileSync(file, "utf8")).version;
    if (typeof version !== "string" || version.length === 0) return "";
    const url = new URL(electronArtifactUrl(version));
    url.pathname = url.pathname.slice(0, url.pathname.lastIndexOf("/"));
    const digest = crypto.createHash("sha256").update(url.href).digest("hex");
    return path.resolve(electronCacheRoot(env), digest, electronZipName(version));
  } catch {
    return "";
  }
}

const ELECTRON_ENV_NAMES = [
  "ELECTRON_MIRROR", "ELECTRON_NIGHTLY_MIRROR", "ELECTRON_CUSTOM_DIR", "ELECTRON_CUSTOM_FILENAME",
  "ELECTRON_CUSTOM_VERSION", "force_no_cache", "electron_use_remote_checksums",
];

function cachedElectronEnv(cacheRoot) {
  const env = Object.assign({}, process.env);
  const blocked = new Set(ELECTRON_ENV_NAMES.flatMap((name) => [name, `npm_config_${name}`]).map((name) => name.toUpperCase()));
  for (const name of Object.keys(env)) {
    if (blocked.has(name.toUpperCase())) delete env[name];
  }
  env.electron_config_cache = cacheRoot;
  return env;
}

// 本机 npm 11.17 默认拦 install 脚本：`npm --prefix ../shell ci` 之后 electron/dist 可能还没落下来。
// 只有本机缓存先命中才跑 install.js；它解压缓存，不触发远程下载。
function ensureElectron(shellDir = SHELL) {
  const electron = path.join(shellDir, "node_modules", "electron", "dist", "electron.exe");
  if (fs.existsSync(electron)) return;
  const installer = path.join(shellDir, "node_modules", "electron", "install.js");
  const cachedZip = electronCacheZipPath(shellDir);
  if (!fs.existsSync(installer) || cachedZip === "" || !fs.existsSync(cachedZip)) {
    fail(`ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci（${path.relative(INSTALLER, electron)} 不在）`);
  }
  process.stdout.write(`Electron 运行时不在，先落一份（${path.relative(INSTALLER, electron)}）\n`);
  const installed = spawnSync(process.execPath, [installer], {
    cwd: path.dirname(installer), stdio: "inherit", env: cachedElectronEnv(electronCacheRoot()),
  });
  if (installed.status !== 0 || !fs.existsSync(electron)) {
    fail(`ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci（${path.relative(INSTALLER, electron)} 不在）`);
  }
}

function missingPrerequisites() {
  const web = path.join(WEB, "dist", "index.html");
  if (!fs.existsSync(web)) {
    fail(`ERROR: 找不到前端产物：先跑 npm --prefix ../web run build（${path.relative(INSTALLER, web)} 不在）`);
  }
  ensureElectron();
}

function stageApp() {
  fs.rmSync(path.join(INSTALLER, "build", "app"), { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  for (const entry of SHELL_ENTRIES) {
    fs.cpSync(path.join(SHELL, entry), path.join(STAGE, entry), { recursive: true });
  }
}

// bun 只在 PATH 上找：Windows 上要落到 bun.exe（T068 片 B：装好的应用不再要求用户机器上有 Bun）。
// npm 全局装的 bun 在 PATH 里是转发用的 bun / bun.cmd，真身在隔壁 node_modules/bun/bin/bun.exe。
function bunCandidates(dir) {
  const names = process.platform === "win32" ? ["bun.exe", "bun.cmd", "bun"] : ["bun"];
  const out = [];
  for (const name of names) {
    out.push(path.join(dir, name));
    out.push(path.join(dir, "node_modules", "bun", "bin", "bun.exe"));
  }
  return out;
}

function findBun() {
  const dirs = String(process.env.PATH || "").split(path.delimiter).filter((dir) => dir.length > 0);
  for (const dir of dirs) {
    for (const candidate of bunCandidates(dir)) {
      const isExe = process.platform === "win32" ? candidate.toLowerCase().endsWith(".exe") : true;
      if (isExe && fs.existsSync(candidate)) return candidate;
    }
  }
  return "";
}

// 片 B：把本机服务入口编成 Bun 单文件程序。两个 --no-compile-autoload-* 关掉运行时对
// .env / bunfig.toml 的自动读取（站主机器上实测支持）；BUN_BE_BUN 由外壳起它时删掉。
// 入口在 ts/ 工作区里，编译前要先把提交在案的 ts/bun.lock 落成 node_modules（不新增、不改动任何依赖）。
function ensureWorkspace(bun) {
  const modules = path.join(REPO_ROOT, "ts", "node_modules");
  if (fs.existsSync(modules)) return;
  process.stdout.write("ts/node_modules 不在，先按 ts/bun.lock 落一份（不新增、不改动任何依赖）\n");
  const installed = spawnSync(bun, ["install", "--frozen-lockfile"], { cwd: path.join(REPO_ROOT, "ts"), stdio: "inherit" });
  if (installed.status !== 0) {
    process.exit(installed.status === null ? 1 : installed.status);
  }
}

function compileService() {
  const bun = findBun();
  if (bun === "") {
    fail("ERROR: 找不到 bun：本机服务程序需要 Bun 1.4.2");
  }
  ensureWorkspace(bun);
  fs.rmSync(SERVICE_DIR, { recursive: true, force: true });
  fs.mkdirSync(SERVICE_DIR, { recursive: true });

  const nativeBuild = spawnSync(bun, [path.resolve(REPO_ROOT, "ts/tools/build-native.mjs")], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });
  if (nativeBuild.error) {
    fail(`ERROR: build-native.mjs 执行失败（${String(nativeBuild.error.message || nativeBuild.error)}）`);
  }
  if (nativeBuild.status !== 0) {
    process.exit(nativeBuild.status === null ? 1 : nativeBuild.status);
  }
  for (const name of ["worktree-runner.exe", "worktree-fs.exe", "broker-pipe.exe"]) {
    const src = path.join(REPO_ROOT, "dist", "native", name);
    if (!fs.existsSync(src)) {
      fail(`ERROR: 产物缺失：编译原生辅助程序后没有 ${path.relative(REPO_ROOT, src)}`);
    }
    fs.copyFileSync(src, path.join(SERVICE_DIR, name));
  }

  const exeBuild = spawnSync(
    bun,
    [
      path.resolve(REPO_ROOT, "ts/tools/build-executables.mjs"),
      "--out-dir",
      path.relative(REPO_ROOT, SERVICE_DIR),
      "--quiet",
    ],
    { cwd: REPO_ROOT, stdio: "inherit" },
  );
  if (exeBuild.error) {
    fail(`ERROR: build-executables.mjs 执行失败（${String(exeBuild.error.message || exeBuild.error)}）`);
  }
  if (exeBuild.status !== 0) {
    process.exit(exeBuild.status === null ? 1 : exeBuild.status);
  }

  for (const name of [...SERVICE_BINARIES, "build-meta.json"]) {
    const dst = path.join(SERVICE_DIR, name);
    if (!fs.existsSync(dst)) {
      fail(`ERROR: 产物缺失：编译服务程序后没有 ${path.relative(INSTALLER, dst)}`);
    }
  }
}

function runElectronBuilder() {
  const builderPkg = JSON.parse(
    fs.readFileSync(path.join(INSTALLER, "node_modules/electron-builder/package.json"), "utf8"),
  );
  const bin = (builderPkg.bin && builderPkg.bin["electron-builder"]) || "cli.js";
  const entry = path.join(INSTALLER, "node_modules", "electron-builder", bin);
  const argv = [
    "--win",
    "nsis",
    "--x64",
    "--publish",
    "never",
    "--config",
    path.join(INSTALLER, "electron-builder.json"),
  ];
  const result = spawnSync(process.execPath, [entry, ...argv], { cwd: INSTALLER, stdio: "inherit" });
  if (result.error) {
    fail(`ERROR: 起不了 electron-builder：${String(result.error.message || result.error)}`);
  }
  if (result.status !== 0) {
    process.exit(result.status === null ? 1 : result.status);
  }
}

function checkProducts() {
  for (const product of [SETUP_EXE, UNPACKED_EXE]) {
    if (!fs.existsSync(product) || fs.statSync(product).size === 0) {
      fail(`ERROR: 产物缺失：${path.relative(INSTALLER, product)} 不在或为空`);
    }
    process.stdout.write(`OK: ${path.relative(INSTALLER, product)}\n`);
  }
}

if (require.main === module) {
  missingPrerequisites();
  stageApp();
  compileService();
  runElectronBuilder();
  checkProducts();
}

module.exports = {
  ensureElectron,
  shellVersion,
  electronCacheRoot,
  electronArtifactUrl,
  electronZipName,
  electronCacheZipPath,
};
