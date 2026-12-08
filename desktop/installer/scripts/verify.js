"use strict";

// 打包产物的验收：产物在不在、内容对不对、fuse 状态对不对、片 B 的服务程序跑不跑得起来。
// cwd 约定是 desktop/installer（npm --prefix desktop/installer run verify）；全部路径用 path 拼，不经 shell。
// 任一项不成立打一行 FAIL: 并非 0 退出；全过打 OK: verify。

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { listPackage, extractFile } = require("@electron/asar");

const INSTALLER = __dirname.endsWith("scripts") ? path.join(__dirname, "..") : __dirname;
const REPO_ROOT = path.resolve(INSTALLER, "..", "..");
const SHELL = path.join(REPO_ROOT, "desktop", "shell");
const SHELL_VERSION = JSON.parse(fs.readFileSync(path.join(SHELL, "package.json"), "utf8")).version;
const DIST = path.join(INSTALLER, "dist");
const UNPACKED = path.join(DIST, "win-unpacked");
const RESOURCES = path.join(UNPACKED, "resources");
const APP_EXE = path.join(UNPACKED, "Themis Tally.exe");
const ASAR = path.join(RESOURCES, "app.asar");
const SETUP_EXE = path.join(DIST, `Themis Tally Setup ${SHELL_VERSION}.exe`);
const SERVICE_DIR = path.join(RESOURCES, "service");
const THEMIS_EXE = path.join(SERVICE_DIR, "themis.exe");
const QUIZS_EXE = path.join(SERVICE_DIR, "quizs.exe");
const SERVICE_BINARIES = [
  "themis.exe",
  "quizs.exe",
  "worktree-runner.exe",
  "worktree-fs.exe",
  "broker-pipe.exe",
];
const BUILD_META = path.join(INSTALLER, "build", "service", "build-meta.json");
const WEB_RESOURCES = path.join(RESOURCES, "web");
const WEB_DIST = path.resolve(INSTALLER, "../web/dist");
// 开发态那份 Electron（desktop/shell 的本地运行时）：../shell/node_modules/electron/dist/electron.exe
const DEV_ELECTRON = path.resolve(REPO_ROOT, "desktop/shell/node_modules/electron/dist/electron.exe");
const FUSES_BIN = path.join(INSTALLER, "node_modules", "@electron", "fuses", "dist", "bin.js");

// 外壳自己的文件：asar 里只允许有这些，别的 node_modules 一概不许进来
const SHELL_OWN_FILES = ["main.js", "preload.js", "shell-preload.js", "package.json"];
const SHELL_OWN_DIRS = ["src/", "assets/"];

// 五项 fuse 的设计状态（打包后的 exe 与开发态 electron.exe 各一套）
const FUSE_STATES = {
  runAsNode: "Disabled",
  enableNodeOptionsEnvironmentVariable: "Disabled",
  enableNodeCliInspectArguments: "Disabled",
  onlyLoadAppFromAsar: "Enabled",
  enableEmbeddedAsarIntegrityValidation: "Enabled",
};
const DEV_FUSE_STATES = {
  runAsNode: "Enabled",
  enableNodeOptionsEnvironmentVariable: "Enabled",
  enableNodeCliInspectArguments: "Enabled",
  onlyLoadAppFromAsar: "Disabled",
  enableEmbeddedAsarIntegrityValidation: "Disabled",
};

function fail(message) {
  process.stdout.write(`FAIL: ${message}\n`);
  process.exit(1);
}

function nonEmpty(file, label) {
  if (!fs.existsSync(file)) fail(`${label} 不在：${path.relative(INSTALLER, file)}`);
  if (fs.statSync(file).size === 0) fail(`${label} 是空文件：${path.relative(INSTALLER, file)}`);
}

function walk(root) {
  const out = [];
  const queue = [root];
  while (queue.length > 0) {
    const dir = queue.shift();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
        continue;
      }
      out.push({ rel: path.relative(root, full).split(path.sep).join("/"), full });
    }
  }
  return out;
}

function checkProducts() {
  for (const [file, label] of [
    [APP_EXE, "win-unpacked/Themis Tally.exe"],
    [ASAR, "win-unpacked/resources/app.asar"],
    [SETUP_EXE, `Themis Tally Setup ${SHELL_VERSION}.exe`],
  ]) {
    nonEmpty(file, label);
  }
}

function checkAsar() {
  // listPackage 给的是以分隔符开头的相对路径（Windows 上是 "\\main.js"）：去掉开头的分隔符再比
  const entries = listPackage(ASAR).map((entry) => String(entry).split(path.sep).join("/").replace(/^\/+/, ""));
  for (const name of SHELL_OWN_FILES) {
    if (!entries.includes(name)) fail(`app.asar 里没有 ${name}`);
  }
  for (const dir of SHELL_OWN_DIRS) {
    if (!entries.some((entry) => entry.startsWith(dir))) fail(`app.asar 里没有 ${dir} 下的文件`);
  }
  for (const icon of ["assets/icon-16.png", "assets/icon-32.png", "assets/icon-256.png"]) {
    if (!entries.includes(icon)) fail(`app.asar 里没有 ${icon}`);
  }
  for (const entry of entries) {
    if (entry.includes("node_modules")) fail(`app.asar 里带进了 node_modules 条目：${entry}`);
    if (entry === "tests" || entry.startsWith("tests/")) fail(`app.asar 里带进了 tests/：${entry}`);
    if (entry === "README.md") fail("app.asar 里带进了 README.md");
    if (entry === "package-lock.json") fail("app.asar 里带进了 package-lock.json");
  }
  const pkg = JSON.parse(extractFile(ASAR, "package.json").toString("utf8"));
  if (pkg.name !== "themistally-desktop-shell") fail(`asar 内 package.json 的 name 是 ${pkg.name}`);
  if (pkg.productName !== "Themis Tally") fail(`asar 内 package.json 的 productName 是 ${pkg.productName}`);
  if (entries.includes("src/python.js")) fail("app.asar 里残留了已删除的 src/python.js");
  for (const entry of entries) {
    if (!entry.endsWith(".js")) continue;
    const text = extractFile(ASAR, entry).toString("utf8");
    for (const forbidden of ["--pyargs" + "-b64", "pi_dispatch" + ".py", "python" + ".js", "themis-ui" + ".exe"]) {
      if (text.includes(forbidden)) {
        fail(`app.asar/${entry} 残留了禁用词 ${forbidden}`);
      }
    }
  }
}

function checkWeb() {
  nonEmpty(path.join(WEB_RESOURCES, "index.html"), "resources/web/index.html");
  const files = walk(WEB_RESOURCES);
  const woff2 = files.filter((file) => file.rel.endsWith(".woff2"));
  if (woff2.length !== 2) fail(`resources/web 下要有恰好两个 .woff2，实际 ${woff2.length} 个`);
  if (!files.some((file) => file.rel === "licenses/OFL.txt")) fail("resources/web 下没有 licenses/OFL.txt");
  const shipped = files.map((file) => file.rel).sort();
  const source = walk(WEB_DIST).map((file) => file.rel).sort();
  if (shipped.join("\n") !== source.join("\n")) {
    fail(`resources/web 与 desktop/web/dist 的文件清单不同：\n  包里：${shipped.join(", ")}\n  源：${source.join(", ")}`);
  }
  for (const rel of shipped) {
    const a = fs.readFileSync(path.join(WEB_RESOURCES, rel));
    const b = fs.readFileSync(path.join(WEB_DIST, rel));
    if (a.equals(b) === false) fail(`resources/web/${rel} 与 desktop/web/dist/${rel} 字节不同`);
  }
}

function checkNoUpdateFile() {
  if (fs.existsSync(path.join(RESOURCES, "app-update.yml"))) fail("resources 下有 app-update.yml（自动更新要缺省关闭）");
  for (const file of walk(RESOURCES)) {
    if (path.basename(file.rel) === "app-update.yml") fail(`resources 下出现 app-update.yml：${file.rel}`);
  }
}

function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\[[0-9;]*m/g, "");
}

// 逐项判 fuse 状态：不看命令退出码，按输出的字面措辞断言（electron-fuses read --app <exe>）
function fuseStates(exe) {
  const result = spawnSync(process.execPath, [FUSES_BIN, "read", "--app", exe], { encoding: "utf8" });
  if (result.status !== 0) fail(`electron-fuses read 失败（退出码 ${result.status}）：${exe}`);
  const states = {};
  for (const line of stripAnsi(`${result.stdout}\n${result.stderr}`).split("\n")) {
    const m = /^\s+(\S+)\s+is\s+(Enabled|Disabled|Inherited|Removed)\s*$/.exec(line);
    if (m !== null) states[m[1].toUpperCase()] = m[2];
  }
  return states;
}

function checkFuses(exe, expected, label) {
  const states = fuseStates(exe);
  for (const name of Object.keys(expected)) {
    const got = states[name.toUpperCase()];
    if (got === undefined) fail(`${label} 读不到 fuse ${name}`);
    if (got !== expected[name]) fail(`${label} 的 ${name} 是 ${got}，应为 ${expected[name]}`);
  }
}

function runThemis(args, options) {
  return spawnSync(THEMIS_EXE, args, Object.assign({ encoding: "utf8", env: cleanEnv() }, options || {}));
}

function checkServiceProgram() {
  for (const bin of SERVICE_BINARIES) {
    nonEmpty(path.join(SERVICE_DIR, bin), `resources/service/${bin}`);
  }
  nonEmpty(BUILD_META, "build/service/build-meta.json");
  nonEmpty(path.join(SERVICE_DIR, "build-meta.json"), "resources/service/build-meta.json");
  const meta = JSON.parse(fs.readFileSync(BUILD_META, "utf8"));
  const targets = Array.isArray(meta.targets) ? meta.targets : [];
  if (targets.length < 2) fail(`build-meta.json targets 数量不足：${targets.length}`);
  for (const target of targets) {
    const argv = Array.isArray(target.argv) ? target.argv : [];
    for (const flag of [
      "--compile",
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      "--no-compile-autoload-tsconfig",
      "--no-compile-autoload-package-json",
    ]) {
      if (!argv.includes(flag)) fail(`${target.name} 编译 argv 里没有 ${flag}`);
    }
  }
}

// 不带 --desktop：退出码 2 且 stderr 是那句用法错误（服务不会真的起来）
function checkDesktopGuard() {
  const result = runThemis(["ui", "--repo", REPO_ROOT, "--assets", WEB_DIST]);
  if (result.status !== 2) fail(`不带 --desktop 起服务程序，退出码是 ${result.status}，应为 2`);
  if (String(result.stderr).includes("管理台只由桌面应用启动") === false) {
    fail(`stderr 里没有「管理台只由桌面应用启动」：${JSON.stringify(result.stderr)}`);
  }
}

// 编译 argv 里的开关要真的生效：运行时所在的目录放了 .env 与 bunfig.toml（preload 会写标记文件）也不许被读
function checkAutoloadOff() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t068-autoload-"));
  const marker = path.join(base, "marker.txt");
  try {
    fs.writeFileSync(path.join(base, ".env"), "THEMIS_MARK=1\n", "utf8");
    fs.writeFileSync(path.join(base, "bunfig.toml"), '[run]\npreload = "./preload.ts"\n', "utf8");
    fs.writeFileSync(
      path.join(base, "preload.ts"),
      'import { appendFileSync } from "node:fs";\nappendFileSync("./marker.txt", "loaded");\n',
      "utf8",
    );
    const result = runThemis(["ui", "--repo", REPO_ROOT, "--assets", WEB_DIST], { cwd: base });
    if (result.status !== 2) fail(`临时目录里跑服务程序，退出码是 ${result.status}，应为 2`);
    if (String(result.stderr).includes("管理台只由桌面应用启动") === false) {
      fail(`临时目录里 stderr 里没有「管理台只由桌面应用启动」：${JSON.stringify(result.stderr)}`);
    }
    if (fs.existsSync(marker)) fail("bunfig.toml 的 preload 被加载了（.env / bunfig.toml 的自动读取没关掉）");
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

// BUN_BE_BUN 会让编出的程序表现成 bun CLI：外壳起它之前必须删掉（serviceEnv 负责）
function checkBunBeBun() {
  for (const [label, exe, prefix] of [
    ["themis.exe", THEMIS_EXE, "themis "],
    ["quizs.exe", QUIZS_EXE, "quizs "],
  ]) {
    const withIt = spawnSync(exe, ["--version"], {
      encoding: "utf8",
      env: Object.assign({}, process.env, { BUN_BE_BUN: "1" }),
    });
    if (String(withIt.stdout).includes("1.4.2") === false) {
      fail(`${label} 带 BUN_BE_BUN=1 跑 --version 没有打印 1.4.2：${JSON.stringify(withIt.stdout)}`);
    }
    const without = spawnSync(exe, ["--version"], { encoding: "utf8", env: cleanEnv() });
    if (without.status !== 0) fail(`${label} --version 退出码 ${without.status}: ${without.stderr}`);
    if (String(without.stdout).includes("1.4.2")) {
      fail(`${label} 不带 BUN_BE_BUN 跑 --version 也打印了 1.4.2：${JSON.stringify(without.stdout)}`);
    }
    if (!String(without.stdout).startsWith(prefix)) {
      fail(`${label} --version 输出应以 ${prefix} 开头：${JSON.stringify(without.stdout)}`);
    }
  }
  const providers = spawnSync(QUIZS_EXE, ["providers", "list"], { encoding: "utf8", env: cleanEnv() });
  if (providers.status !== 0) {
    fail(`quizs.exe providers list 失败：${providers.status} ${providers.stderr}`);
  }
  const doctor = spawnSync(QUIZS_EXE, ["doctor"], { encoding: "utf8", env: cleanEnv() });
  if (doctor.status !== 0) {
    fail(`quizs.exe doctor 失败：${doctor.status} ${doctor.stderr}`);
  }
}

function checkUiHandshake() {
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), "t068-ui-"));
  try {
    const initRes = spawnSync("git", ["init", tempRepo], { encoding: "utf8", env: cleanEnv() });
    if (initRes.status !== 0) {
      fail(`git init ${tempRepo} 失败：${initRes.stderr}`);
    }
    fs.mkdirSync(path.join(tempRepo, ".agent"));
    const res = spawnSync(
      THEMIS_EXE,
      ["ui", "--repo", tempRepo, "--desktop", "--assets", WEB_RESOURCES],
      { cwd: tempRepo, input: "", encoding: "utf8", env: cleanEnv(), timeout: 15000 },
    );
    if (res.status !== 0) {
      fail(`packaged themis.exe ui handshake 退出码 ${res.status}：${res.stderr}`);
    }
    const line = String(res.stdout).trim().split(/\r?\n/)[0] || "";
    const parsed = JSON.parse(line);
    if (parsed.themis_ui !== 1) {
      fail(`packaged themis.exe ui handshake 缺少 themis_ui=1：${line}`);
    }
  } finally {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  }
}

// 起服务前删掉 BUN_BE_BUN（照 serviceEnv）
function cleanEnv() {
  const env = Object.assign({}, process.env);
  delete env.BUN_BE_BUN;
  return env;
}

checkProducts();
checkAsar();
checkWeb();
checkNoUpdateFile();
checkFuses(APP_EXE, FUSE_STATES, "打包后的 Themis Tally.exe");
checkFuses(DEV_ELECTRON, DEV_FUSE_STATES, "开发态 electron.exe");
checkServiceProgram();
checkDesktopGuard();
checkAutoloadOff();
checkBunBeBun();
checkUiHandshake();
process.stdout.write("OK: verify\n");
