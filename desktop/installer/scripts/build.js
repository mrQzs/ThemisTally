"use strict";

// 一条命令出 Windows NSIS 安装包与 win-unpacked：拼暂存目录 → 编本机服务（片 B）→ 调 electron-builder → 查产物。
// cwd 约定是 desktop/installer（npm --prefix desktop/installer run build）：全部路径用 path 拼，不经 shell。

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const INSTALLER = __dirname.endsWith("scripts") ? path.join(__dirname, "..") : __dirname;
const REPO_ROOT = path.resolve(INSTALLER, "..", "..");
const SHELL = path.join(REPO_ROOT, "desktop", "shell");
const WEB = path.join(REPO_ROOT, "desktop", "web");
const STAGE = path.join(INSTALLER, "build", "app");
const SERVICE_DIR = path.join(INSTALLER, "build", "service");
const SERVICE_EXE = path.join(SERVICE_DIR, "themis-ui.exe");
const DIST = path.join(INSTALLER, "dist");
const SETUP_EXE = path.join(DIST, "Themis Tally Setup 0.0.0.exe");
const UNPACKED_EXE = path.join(DIST, "win-unpacked", "Themis Tally.exe");

// 只拷外壳自己的文件：别的（tests/、README.md、package-lock.json、node_modules）一概不进包
const SHELL_ENTRIES = ["main.js", "preload.js", "shell-preload.js", "package.json", "src", "assets"];

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

// 本机 npm 11.17 默认拦 install 脚本：`npm --prefix ../shell ci` 之后 electron/dist 可能还没落下来。
// 这时候跑 electron 包自带的 install.js（用本机 Electron 缓存，不另下运行时）；还不成再按合同报 ERROR。
function ensureElectron() {
  const electron = path.join(SHELL, "node_modules", "electron", "dist", "electron.exe");
  if (fs.existsSync(electron)) return;
  const installer = path.join(SHELL, "node_modules", "electron", "install.js");
  if (!fs.existsSync(installer)) {
    fail(`ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci（${path.relative(INSTALLER, electron)} 不在）`);
  }
  process.stdout.write(`Electron 运行时不在，先落一份（${path.relative(INSTALLER, electron)}）\n`);
  const installed = spawnSync(process.execPath, [installer], { cwd: path.dirname(installer), stdio: "inherit" });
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
    fail("ERROR: 找不到 bun：片 B 需要 Bun 1.4.2");
  }
  ensureWorkspace(bun);
  fs.rmSync(SERVICE_DIR, { recursive: true, force: true });
  fs.mkdirSync(SERVICE_DIR, { recursive: true });
  const argv = [
    "build",
    "--compile",
    path.resolve(REPO_ROOT, "ts/packages/cli/src/main.ts"),
    "--outfile",
    SERVICE_EXE,
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
  ];
  const result = spawnSync(bun, argv, { cwd: REPO_ROOT, stdio: "inherit" });
  if (result.error) {
    fail(`ERROR: 找不到 bun：片 B 需要 Bun 1.4.2（${String(result.error.message || result.error)}）`);
  }
  if (result.status !== 0) {
    process.exit(result.status === null ? 1 : result.status);
  }
  if (!fs.existsSync(SERVICE_EXE)) {
    fail(`ERROR: 产物缺失：编译服务程序后没有 ${path.relative(INSTALLER, SERVICE_EXE)}`);
  }
  // 记下这次编译用的完整 argv：verify 断两个 --no-compile-autoload-* 开关确实在
  fs.writeFileSync(
    path.join(SERVICE_DIR, "build-meta.json"),
    `${JSON.stringify({ bun, argv, outfile: SERVICE_EXE }, null, 2)}\n`,
    "utf8",
  );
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

missingPrerequisites();
stageApp();
compileService();
runElectronBuilder();
checkProducts();
