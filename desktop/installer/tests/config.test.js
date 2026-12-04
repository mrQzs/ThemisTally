"use strict";

// electron-builder.json 与两份 package.json 的静态核对（不构建、不联网）：配置是打包结果的唯一来源，
// 这里逐项钉住合同写死的取值，改动配置先改这里。

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const INSTALLER = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(INSTALLER, "..", "..");
const SHELL = path.join(REPO_ROOT, "desktop", "shell");

function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(INSTALLER, rel), "utf8"));
}

const BUILDER_DEPS = {
  "electron-builder": "26.18.0",
  "@electron/fuses": "1.8.0",
  "@electron/asar": "3.4.1",
};

test("electron-builder.json：键集合与逐项取值照合同", () => {
  const cfg = loadJson("electron-builder.json");
  assert.deepEqual(Object.keys(cfg).sort(), [
    "appId", "asar", "directories", "electronDist", "electronFuses", "electronVersion",
    "extraMetadata", "extraResources", "files", "npmRebuild", "productName", "publish", "win",
  ]);
  assert.equal(cfg.appId, "com.themistally.desktop");
  assert.equal(cfg.productName, "Themis Tally", "productName 带空格（站主拍板）");
  assert.deepEqual(cfg.extraMetadata, { productName: "Themis Tally" }, "userData 取 asar 内 package.json 的 productName");
  assert.equal(cfg.asar, true);
  assert.equal(cfg.npmRebuild, false);
  assert.equal(cfg.publish, null, "publish: null + --publish never：不装 electron-updater");
  assert.equal(cfg.electronVersion, "44.9.0");
  assert.equal(cfg.electronDist, "../shell/node_modules/electron/dist", "复用 desktop/shell 的本地 Electron");
  assert.deepEqual(cfg.directories, { app: "build/app", output: "dist" });
  assert.deepEqual(cfg.files, ["**/*", "!node_modules/**/*", "!tests/**", "!README.md", "!package-lock.json"]);
  assert.deepEqual(cfg.extraResources, [
    { from: "../web/dist", to: "web" },
    { from: "build/service/themis-ui.exe", to: "service/themis-ui.exe" },
  ]);
  assert.deepEqual(cfg.win, {
    target: [{ target: "nsis", arch: ["x64"] }],
    icon: "../shell/assets/icon-256.png",
  });
});

test("electron-builder.json：electronFuses 只设合同那五项", () => {
  const fuses = loadJson("electron-builder.json").electronFuses;
  assert.deepEqual(Object.keys(fuses).sort(), [
    "enableEmbeddedAsarIntegrityValidation", "enableNodeCliInspectArguments",
    "enableNodeOptionsEnvironmentVariable", "onlyLoadAppFromAsar", "runAsNode",
  ]);
  assert.equal(fuses.runAsNode, false);
  assert.equal(fuses.enableNodeOptionsEnvironmentVariable, false);
  assert.equal(fuses.enableNodeCliInspectArguments, false);
  assert.equal(fuses.onlyLoadAppFromAsar, true);
  assert.equal(fuses.enableEmbeddedAsarIntegrityValidation, true);
});

test("installer 的 package.json：三个构建依赖写死，scripts 三条照合同", () => {
  const pkg = loadJson("package.json");
  assert.equal(pkg.private, true);
  assert.equal(pkg.version, "1.0.0");
  assert.equal(pkg.type, "commonjs");
  assert.deepEqual(pkg.devDependencies, BUILDER_DEPS);
  assert.deepEqual(pkg.dependencies, undefined);
  assert.equal(pkg.scripts.test, "node --test --test-reporter=tap tests/config.test.js tests/packaging.test.js");
  assert.equal(pkg.scripts.build, "node scripts/build.js");
  assert.equal(pkg.scripts.verify, "node scripts/verify.js");
});

test("installer 的 package-lock.json：三个依赖与 package.json 一致", () => {
  const lock = loadJson("package-lock.json");
  const root = lock.packages[""];
  assert.deepEqual(root.devDependencies, BUILDER_DEPS);
  for (const [name, version] of Object.entries(BUILDER_DEPS)) {
    assert.equal(lock.packages[`node_modules/${name}`].version, version, `${name} 要钉在 ${version}`);
  }
});

test("desktop/shell 的依赖没动：devDependencies 仍是 electron 44.9.0", () => {
  const shell = JSON.parse(fs.readFileSync(path.join(SHELL, "package.json"), "utf8"));
  assert.deepEqual(shell.devDependencies, { electron: "44.9.0" });
  const lock = JSON.parse(fs.readFileSync(path.join(SHELL, "package-lock.json"), "utf8"));
  assert.equal(lock.packages[""].devDependencies.electron, "44.9.0");
  assert.equal(lock.packages["node_modules/electron"].version, "44.9.0");
});

test("installer 的 scripts.test 点名 tests/ 下每一个 *.test.js，tap 报告在前", () => {
  const script = loadJson("package.json").scripts.test;
  const listed = fs.readdirSync(path.join(INSTALLER, "tests")).filter((name) => name.endsWith(".test.js"));
  assert.ok(listed.length > 0);
  const tapAt = script.indexOf("--test-reporter=tap");
  assert.notEqual(tapAt, -1);
  for (const name of listed) {
    const at = script.indexOf(`tests/${name}`);
    assert.notEqual(at, -1, `scripts.test 要列出 tests/${name}`);
    assert.ok(tapAt < at, "--test-reporter=tap 要在文件清单之前");
  }
});

test("installer 与 shell 的两包两 lock 版本都是 1.0.0", () => {
  for (const dir of [INSTALLER, SHELL]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const lock = JSON.parse(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8"));
    assert.equal(pkg.version, "1.0.0", `${dir}/package.json`);
    assert.equal(lock.version, "1.0.0", `${dir}/package-lock.json 顶层`);
    assert.equal(lock.packages[""].version, "1.0.0", `${dir}/package-lock.json packages[""]`);
  }
});
