"use strict";

// 构建与校验脚本的形状核对（不构建、不联网）：一条命令能不能出包，靠的是这两个脚本的契约记号
// 都在位——前置缺失报 ERROR、产物检查打 OK:、校验失败打 FAIL:，以及全程不经 shell。

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");

const INSTALLER = path.resolve(__dirname, "..");
const BUILD_SCRIPT = path.join(INSTALLER, "scripts", "build.js");
const { electronCacheZipPath } = require(BUILD_SCRIPT);
const REPO_ROOT = path.resolve(INSTALLER, "..", "..");
const SHELL = path.join(REPO_ROOT, "desktop", "shell");

// 不经 shell 的判据：拆开写，免得这个字符串本身出现在任何源码扫描里
const SHELL_TRUE = "shell" + ": " + "true";

function readScript(name) {
  const file = path.join(INSTALLER, "scripts", name);
  assert.ok(fs.existsSync(file), `scripts/${name} 不在`);
  return fs.readFileSync(file, "utf8");
}

test("build.js：前置检查、暂存、electron-builder 调用与产物检查的记号都在", () => {
  const text = readScript("build.js");
  for (const needle of [
    "ERROR: 找不到前端产物",
    "npm --prefix ../web run build",
    "ERROR: 找不到 Electron 运行时",
    "npm --prefix ../shell ci",
    "ERROR: 找不到 bun",
    "rmSync",
    "mkdirSync",
    "cpSync",
    "../shell",
    "main.js",
    "preload.js",
    "shell-preload.js",
    "package.json",
    "src",
    "assets",
    "node_modules/electron-builder/package.json",
    "bin",
    "process.execPath",
    "--win",
    "nsis",
    "--x64",
    "--publish",
    "never",
    "--config",
    "electron-builder.json",
    "OK: ",
    "win-unpacked",
    "Themis Tally.exe",
    "Setup",
    "ERROR: 产物缺失",
    "build-native.mjs",
    "build-executables.mjs",
    "themis.exe",
    "quizs.exe",
    "worktree-runner.exe",
    "worktree-fs.exe",
    "broker-pipe.exe",
    "build-meta.json",
  ]) {
    assert.ok(text.includes(needle), `build.js 里要有 ${needle}`);
  }
  assert.ok(!text.includes(SHELL_TRUE), "build.js 不经 shell");
});

test("verify.js：产物、asar、前端资源、fuse 与原生服务校验记号都在", () => {
  const text = readScript("verify.js");
  for (const needle of [
    "OK: verify",
    "FAIL: ",
    "app.asar",
    "node_modules",
    "productName",
    "Themis Tally",
    "themistally-desktop-shell",
    "index.html",
    "woff2",
    "OFL.txt",
    "../web/dist",
    "app-update.yml",
    "electron-fuses",
    "--app",
    "runAsNode",
    "enableNodeOptionsEnvironmentVariable",
    "enableNodeCliInspectArguments",
    "onlyLoadAppFromAsar",
    "enableEmbeddedAsarIntegrityValidation",
    "electron.exe",
    "../shell/node_modules/electron/dist",
    "themis.exe",
    "quizs.exe",
    "worktree-runner.exe",
    "worktree-fs.exe",
    "broker-pipe.exe",
    "build-meta.json",
    "管理台只由桌面应用启动",
    ".env",
    "bunfig.toml",
    "BUN_BE_BUN",
    "1.4.2",
    "--version",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "listPackage",
    "extractFile",
  ]) {
    assert.ok(text.includes(needle), `verify.js 里要有 ${needle}`);
  }
  assert.ok(!text.includes("--pyargs-b64"), "verify.js 不应保留 --pyargs-b64");
  assert.ok(!text.includes(SHELL_TRUE), "verify.js 不经 shell");
});

test("暂存目录由 installer 自己的 .gitignore 忽略，根 .gitignore 不含它、原有两条 desktop 忽略还在", () => {
  const lines = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8").split("\n").map((line) => line.trim());
  for (const needle of ["desktop/**/node_modules/", "desktop/**/dist/"]) {
    assert.ok(lines.includes(needle), `根 .gitignore 要包含这一行：${needle}`);
  }
  assert.ok(!lines.includes("desktop/installer/build/"), "根 .gitignore 不包含 desktop/installer/build/（改由 desktop/installer/.gitignore 管）");
  const installerIgnores = fs.readFileSync(path.join(INSTALLER, ".gitignore"), "utf8").split("\n")
    .map((line) => line.trim()).filter((line) => line.length > 0);
  assert.deepEqual(installerIgnores, ["build/"], `desktop/installer/.gitignore 的非空行要恰好是 ["build/"]，实际是 ${JSON.stringify(installerIgnores)}`);
});

test("desktop/shell 的 scripts.test 点名单 B 新增的两个测试文件", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(SHELL, "package.json"), "utf8"));
  const script = pkg.scripts.test;
  const listed = fs.readdirSync(path.join(SHELL, "tests")).filter((name) => name.endsWith(".test.js"));
  for (const name of ["paths.test.js", "packagedservice.test.js"]) {
    assert.ok(listed.includes(name), `desktop/shell/tests/${name} 要在位`);
    assert.ok(script.includes(`tests/${name}`), `scripts.test 要列出 tests/${name}`);
  }
  const tapAt = script.indexOf("--test-reporter=tap");
  for (const name of listed) {
    assert.ok(tapAt < script.indexOf(`tests/${name}`), "--test-reporter=tap 要在文件清单之前");
  }
});

test("desktop/shell/src/paths.js 是纯函数模块：不 require electron、没有 t030 的禁词", () => {
  const text = fs.readFileSync(path.join(SHELL, "src", "paths.js"), "utf8");
  assert.ok(!/require\(\s*['"]electron['"]\s*\)/.test(text), "不得 require（electron）");
  for (const pattern of [
    /persist:/,
    new RegExp(SHELL_TRUE.replace(/\s/g, "\\s")),
    /\b(writeFile|writeFileSync|appendFile|appendFileSync|mkdir|mkdirSync|rm|rmSync|unlink|unlinkSync|rename|renameSync)\s*\(/,
    /\bfetch\s*\(/,
    /\bnet\.request\b/,
    /\bautoUpdater\b/,
    /\bcrashReporter\b/,
  ]) {
    assert.ok(!pattern.test(text), `src/paths.js 里不许出现 ${pattern}`);
  }
});

function fakeElectronShell(base, { withInstaller = true, withElectron = false } = {}) {
  const shell = path.join(base, "shell");
  const electronDir = path.join(shell, "node_modules", "electron");
  const marker = path.join(base, "installer-ran");
  fs.mkdirSync(electronDir, { recursive: true });
  fs.writeFileSync(path.join(shell, "package.json"), JSON.stringify({ version: "1.0.0" }), "utf8");
  fs.writeFileSync(path.join(electronDir, "package.json"), JSON.stringify({ version: "44.9.0" }), "utf8");
  if (withInstaller) {
    fs.writeFileSync(path.join(electronDir, "install.js"), `
const fs = require("node:fs");
const path = require("node:path");
const dir = __dirname;
fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify({
  cache: process.env.electron_config_cache,
  remaining: Object.keys(process.env).filter((name) => /mirror|custom_dir|custom_filename|custom_version|force_no_cache|remote_checksums/i.test(name)),
}));
fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
fs.writeFileSync(path.join(dir, "dist", "electron.exe"), "fake");
`, "utf8");
  }
  if (withElectron) {
    fs.mkdirSync(path.join(electronDir, "dist"), { recursive: true });
    fs.writeFileSync(path.join(electronDir, "dist", "electron.exe"), "fake");
  }
  return { shell, marker, electronDir };
}

function runEnsureElectron(shell, base, cacheRoot = base) {
  const script = `require(${JSON.stringify(BUILD_SCRIPT)}).ensureElectron(${JSON.stringify(shell)})`;
  return spawnSync(process.execPath, ["-e", script], {
    cwd: INSTALLER,
    encoding: "utf8",
    env: Object.assign({}, process.env, {
      electron_config_cache: cacheRoot,
      LOCALAPPDATA: base,
      ELECTRON_MIRROR: "https://invalid.example/",
      npm_config_electron_use_remote_checksums: "1",
    }),
  });
}

test("ensureElectron A：electron.exe 已在，直接返回且不跑 install.js", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-ensure-electron-"));
  try {
    const { shell, marker } = fakeElectronShell(base, { withElectron: true });
    assert.equal(runEnsureElectron(shell, base).status, 0);
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("ensureElectron B：缓存命中才跑 install.js，环境清掉镜像与远程校验和变量", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-ensure-electron-"));
  try {
    const { shell, marker, electronDir } = fakeElectronShell(base);
    const cache = path.join(base, "electron-cache");
    const zip = electronCacheZipPath(shell, { electron_config_cache: cache });
    assert.ok(zip.length > 0);
    fs.mkdirSync(path.dirname(zip), { recursive: true });
    fs.writeFileSync(zip, "cached");
    assert.equal(runEnsureElectron(shell, base, cache).status, 0);
    assert.equal(fs.existsSync(marker), true);
    assert.equal(fs.existsSync(path.join(electronDir, "dist", "electron.exe")), true);
    const state = JSON.parse(fs.readFileSync(marker, "utf8"));
    assert.equal(state.cache, cache);
    assert.deepEqual(state.remaining, []);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("ensureElectron C：缓存缺失时报原 ERROR，且不跑 install.js", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-ensure-electron-"));
  try {
    const { shell, marker } = fakeElectronShell(base);
    const result = runEnsureElectron(shell, base);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ERROR: 找不到 Electron 运行时/);
    assert.match(result.stderr, /npm --prefix \.\.\/shell ci/);
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("ensureElectron D：install.js 不在时报原 ERROR", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-ensure-electron-"));
  try {
    const { shell } = fakeElectronShell(base, { withInstaller: false });
    const result = runEnsureElectron(shell, base);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ERROR: 找不到 Electron 运行时/);
    assert.match(result.stderr, /npm --prefix \.\.\/shell ci/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("electronCacheZipPath E：44.9.0 的缓存目录名符合 @electron/get 布局", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-ensure-electron-"));
  try {
    const { shell } = fakeElectronShell(base);
    const zip = electronCacheZipPath(shell, { electron_config_cache: base });
    assert.equal(
      path.basename(path.dirname(zip)),
      "5ea8d8a9b31b6adae9bf3c2dbe1ac40908da7b96143379b3ba53f43037430952",
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
