"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { packagedServiceCommand, serviceEnv, serviceCommand } = require("../src/service.js");
const { createShellApi } = require("../src/shellapi.js");
const { createSettingsStore, DEFAULT_SETTINGS } = require("../src/settings.js");
const { createServiceFlow } = require("../src/serviceflow.js");

const EXE = "C:\\Program Files\\Themis Tally\\resources\\service\\themis-ui.exe";
const PYTHON = "C:\\Users\\u\\py\\python.exe";
const KIT = "C:\\fake kit";
const ASSETS = "C:\\Program Files\\Themis Tally\\resources\\web";

function decode(command) {
  assert.equal(command.length, 3);
  assert.equal(command[0], EXE);
  assert.equal(command[1], "--pyargs-b64");
  return JSON.parse(Buffer.from(command[2], "base64").toString("utf8"));
}

test("packagedServiceCommand：pyargs 恰好 8 个键、键序与取值照合同", () => {
  const decoded = decode(
    packagedServiceCommand({ exe: EXE, python: PYTHON, kernel: path.join(KIT, "scripts", "pi_dispatch.py"), repo: "C:\\repos\\demo repo", assets: ASSETS, transcripts: ["C:\\t1", "C:\\t two"] }),
  );
  assert.deepEqual(Object.keys(decoded), ["command", "repo", "desktop", "assets", "transcript", "idle_timeout", "python", "kernel"]);
  assert.deepEqual(decoded.command, ["ui"]);
  assert.equal(decoded.repo, "C:\\repos\\demo repo");
  assert.equal(decoded.desktop, true);
  assert.equal(decoded.assets, ASSETS);
  assert.deepEqual(decoded.transcript, ["C:\\t1", "C:\\t two"]);
  assert.equal(decoded.idle_timeout, null);
  assert.equal(decoded.python, PYTHON);
  assert.equal(decoded.kernel, path.join(KIT, "scripts", "pi_dispatch.py"));
});

test("packagedServiceCommand：transcripts 未给 → transcript 是 []", () => {
  const decoded = decode(packagedServiceCommand({ exe: EXE, python: PYTHON, kernel: path.join(KIT, "scripts", "pi_dispatch.py"), repo: "r", assets: ASSETS }));
  assert.deepEqual(decoded.transcript, []);
  assert.equal(decoded.idle_timeout, null);
  assert.equal(decoded.desktop, true);
});

test("serviceEnv：六个运行时注入变量按大写比较换名，THEMIS_PARENT_NAMES 记原名", () => {
  const out = serviceEnv({
    BUN_OPTIONS: "--preload x",
    NODE_OPTIONS: "--enable-source-maps",
    NODE_PATH: "np",
    BUN_INSPECT: "brk",
    BUN_INSPECT_CONNECT_TO: "ws://x",
    BUN_INSPECT_NOTIFY: "n",
    node_path: "lower",
    PATH_LIKE_KEEP: "keep-me",
  });
  assert.ok(!("BUN_OPTIONS" in out));
  assert.equal(out["THEMIS_PARENT_BUN_OPTIONS"], "--preload x");
  assert.ok(!("NODE_OPTIONS" in out));
  assert.equal(out["THEMIS_PARENT_NODE_OPTIONS"], "--enable-source-maps");
  assert.ok(!("NODE_PATH" in out));
  assert.equal(out["THEMIS_PARENT_NODE_PATH"], "np");
  assert.ok(!("BUN_INSPECT" in out));
  assert.equal(out["THEMIS_PARENT_BUN_INSPECT"], "brk");
  assert.ok(!("BUN_INSPECT_CONNECT_TO" in out));
  assert.equal(out["THEMIS_PARENT_BUN_INSPECT_CONNECT_TO"], "ws://x");
  assert.ok(!("BUN_INSPECT_NOTIFY" in out));
  assert.equal(out["THEMIS_PARENT_BUN_INSPECT_NOTIFY"], "n");
  assert.ok(!("node_path" in out));
  assert.equal(out["THEMIS_PARENT_node_path"], "lower");
  assert.equal(out.PATH_LIKE_KEEP, "keep-me");
  assert.deepEqual(String(out.THEMIS_PARENT_NAMES).split(",").sort(), [
    "BUN_INSPECT", "BUN_INSPECT_CONNECT_TO", "BUN_INSPECT_NOTIFY", "BUN_OPTIONS", "NODE_OPTIONS", "NODE_PATH", "node_path",
  ].sort());
});

test("serviceEnv：没有可换名的变量 → 不设 THEMIS_PARENT_NAMES", () => {
  const out = serviceEnv({ A: "1", B: "2" });
  assert.ok(!("THEMIS_PARENT_NAMES" in out));
  assert.equal(out.A, "1");
});

test("serviceEnv：删掉 BUN_BE_BUN；Windows 上设 NoDefaultCurrentDirectoryInExePath", () => {
  const out = serviceEnv({ BUN_BE_BUN: "1", KEEP: "k" });
  assert.ok(!("BUN_BE_BUN" in out));
  assert.equal(out.KEEP, "k");
  if (process.platform === "win32") {
    assert.equal(out.NoDefaultCurrentDirectoryInExePath, "1");
  } else {
    assert.ok(!("NoDefaultCurrentDirectoryInExePath" in out));
  }
});

test("serviceEnv 不改传入的环境对象本身", () => {
  const source = { BUN_BE_BUN: "1", BUN_OPTIONS: "x" };
  const out = serviceEnv(source);
  assert.equal(source.BUN_BE_BUN, "1");
  assert.equal(source.BUN_OPTIONS, "x");
  assert.ok(!("BUN_BE_BUN" in out));
});

test("开发态的命令形状没变：serviceCommand 仍是 Python 起 pi_dispatch.py", () => {
  const command = serviceCommand({ python: [PYTHON], kit: KIT, repo: "C:\\repos\\demo repo", assets: ASSETS, transcripts: ["C:\\t1"] });
  assert.deepEqual(command, [
    PYTHON,
    path.join(KIT, "scripts", "pi_dispatch.py"),
    "--repo", "C:\\repos\\demo repo",
    "ui",
    "--desktop",
    "--assets", ASSETS,
    "--transcript", "C:\\t1",
  ]);
});

// ---- shellapi 的接线：注入 serviceExe 前后交给控制器的命令与 env ----

const ASSETS_ROOT = "/assets/root";

function shellApiHarness(serviceExe) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t068-api-")));
  // userData 与仓库目录都让被测代码自己建（settings.save 自己 mkdir）；起服务不查仓库目录在不在
  const userData = path.join(base, "userData");
  const repoDir = path.join(base, "demo repo");
  const logs = path.join(base, "logs");
  const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  settings.repos = [{ id: "beta", name: "demo repo", path: repoDir, lastOpened: null }];
  settings.currentRepo = "beta";
  settings.transcriptDirs = [{ id: "dir", path: logs }];
  settings.kitPath = KIT;
  const store = createSettingsStore({ dir: userData });
  store.save(settings);
  const starts = [];
  const ctl = {
    start(arg) {
      starts.push(arg);
      return Promise.resolve({ ok: true, value: null });
    },
    stop() { return Promise.resolve({ exited: true, code: 0, signal: null }); },
    abort() { return Promise.resolve(); },
    state: () => ({ kind: "idle" }),
    subscribe: () => () => {},
  };
  const probe = {
    async probePython() { return { ok: true, version: "3.12.9", path: PYTHON }; },
    async probeKit() { return { ok: true, version: "2.12.0" }; },
    async detectPython() { return { status: "ok", source: "auto", path: PYTHON, version: "3.13.1" }; },
    async detectKit() { return { status: "missing", source: "repo", path: "", version: "" }; },
  };
  const api = createShellApi({
    store,
    service: ctl,
    assets: ASSETS_ROOT,
    chooseDirectory: async () => null,
    chooseFile: async () => null,
    confirmExternal: async () => true,
    openExternal: async () => {},
    appVersion: "9.9.9",
    probe,
    serviceExe,
  });
  return { api, starts, repoDir, logs };
}

test("未注入 serviceExe：命令与 serviceCommand 的输出逐字相同，env 就是 process.env", async () => {
  const h = shellApiHarness(undefined);
  assert.deepEqual(await h.api.startService("beta"), { ok: true, value: null });
  assert.equal(h.starts.length, 1);
  const arg = h.starts[0];
  assert.equal(arg.repo, "beta");
  assert.deepEqual(
    arg.command,
    serviceCommand({ python: [PYTHON], kit: KIT, repo: h.repoDir, assets: ASSETS_ROOT, transcripts: [h.logs] }),
  );
  assert.equal(arg.env, process.env);
});

test("注入 serviceExe：命令是 [exe, --pyargs-b64, pyargs]，env 经 serviceEnv", async () => {
  const h = shellApiHarness(EXE);
  assert.deepEqual(await h.api.startService("beta"), { ok: true, value: null });
  const arg = h.starts[0];
  const decoded = decode(arg.command);
  assert.equal(decoded.repo, h.repoDir);
  assert.equal(decoded.assets, ASSETS_ROOT);
  assert.deepEqual(decoded.transcript, [h.logs]);
  assert.equal(decoded.kernel, path.join(KIT, "scripts", "pi_dispatch.py"));
  assert.notEqual(arg.env, process.env);
  assert.ok(!("BUN_BE_BUN" in arg.env));
});

test("serviceExe 空串 = 没注入：仍走 serviceCommand 那条路", async () => {
  const h = shellApiHarness("");
  assert.deepEqual(await h.api.startService("beta"), { ok: true, value: null });
  const arg = h.starts[0];
  assert.equal(arg.command[0], PYTHON);
  assert.equal(arg.env, process.env);
});

test("注入 serviceExe 但程序不在：走既有的 start-failed，不新增错误码", async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t068-missing-")));
  const userData = path.join(base, "userData");
  const repoDir = path.join(base, "repo");
  const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  settings.repos = [{ id: "beta", name: "repo", path: repoDir, lastOpened: null }];
  settings.currentRepo = "beta";
  settings.kitPath = KIT;
  const store = createSettingsStore({ dir: userData });
  store.save(settings);
  const flow = createServiceFlow({});
  const api = createShellApi({
    store,
    service: flow,
    assets: ASSETS_ROOT,
    chooseDirectory: async () => null,
    chooseFile: async () => null,
    confirmExternal: async () => true,
    openExternal: async () => {},
    appVersion: "9.9.9",
    probe: {
      async probePython() { return { ok: true, version: "3.12.9", path: PYTHON }; },
      async probeKit() { return { ok: true, version: "2.12.0" }; },
      async detectPython() { return { status: "ok", source: "auto", path: PYTHON, version: "3.13.1" }; },
      async detectKit() { return { status: "missing", source: "repo", path: "", version: "" }; },
    },
    serviceExe: path.join(base, "no-such-dir", "themis-ui.exe"),
  });
  const envelope = await api.startService("beta");
  assert.deepEqual(envelope, { ok: false, reason: "start-failed" });
  assert.deepEqual(flow.state().kind, "exited");
});
