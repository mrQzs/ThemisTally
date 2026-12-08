"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { serviceCommand, packagedServiceCommand, serviceEnv } = require("../src/service.js");
const { createSettingsStore, DEFAULT_SETTINGS } = require("../src/settings.js");
const { createShellApi } = require("../src/shellapi.js");

const bases = [];
test.after(() => {
  for (const dir of bases) fs.rmSync(dir, { recursive: true, force: true });
});

function mkBase() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t068b-")));
  bases.push(dir);
  return dir;
}

test("packagedServiceCommand：直接拼 themis.exe ui 参数（无 --pyargs-b64）", () => {
  const exe = "C:\\Program Files\\Themis Tally\\resources\\service\\themis.exe";
  const argv = packagedServiceCommand({
    exe,
    repo: "C:\\repos\\demo repo",
    assets: "C:\\Program Files\\Themis Tally\\resources\\web",
    transcripts: ["C:\\logs\\a & b", "C:\\logs\\c"],
  });
  assert.deepEqual(argv, [
    exe,
    "ui",
    "--repo",
    "C:\\repos\\demo repo",
    "--desktop",
    "--assets",
    "C:\\Program Files\\Themis Tally\\resources\\web",
    "--transcript",
    "C:\\logs\\a & b",
    "--transcript",
    "C:\\logs\\c",
  ]);
  assert.ok(!argv.includes("--pyargs-b64"));
});

test("packagedServiceCommand：transcripts 未给时不带 --transcript", () => {
  const exe = "C:\\svc\\themis.exe";
  assert.deepEqual(
    packagedServiceCommand({
      exe,
      repo: "C:\\r",
      assets: "C:\\a",
    }),
    [exe, "ui", "--repo", "C:\\r", "--desktop", "--assets", "C:\\a"],
  );
});

test("serviceEnv：六个运行时注入变量按大写比较换名，THEMIS_PARENT_NAMES 记原名", () => {
  const src = {
    PATH: "C:\\bin",
    BUN_OPTIONS: "--preload a.js",
    node_options: "--max-old-space-size=512",
    Node_Path: "C:\\node_modules",
    bun_inspect: "127.0.0.1:0",
    BUN_INSPECT_CONNECT_TO: "ws://x",
    bun_inspect_notify: "1",
    KEEP_ME: "yes",
  };
  const env = serviceEnv(src);
  assert.equal(env.KEEP_ME, "yes");
  assert.equal(env.BUN_OPTIONS, undefined);
  assert.equal(env.node_options, undefined);
  assert.equal(env.Node_Path, undefined);
  assert.equal(env.bun_inspect, undefined);
  assert.equal(env.BUN_INSPECT_CONNECT_TO, undefined);
  assert.equal(env.bun_inspect_notify, undefined);
  assert.equal(env.THEMIS_PARENT_BUN_OPTIONS, "--preload a.js");
  assert.equal(env.THEMIS_PARENT_node_options, "--max-old-space-size=512");
  assert.equal(env.THEMIS_PARENT_Node_Path, "C:\\node_modules");
  assert.equal(env.THEMIS_PARENT_bun_inspect, "127.0.0.1:0");
  assert.equal(env.THEMIS_PARENT_BUN_INSPECT_CONNECT_TO, "ws://x");
  assert.equal(env.THEMIS_PARENT_bun_inspect_notify, "1");
  assert.deepEqual(env.THEMIS_PARENT_NAMES.split(",").sort(), [
    "BUN_INSPECT_CONNECT_TO",
    "BUN_OPTIONS",
    "Node_Path",
    "bun_inspect",
    "bun_inspect_notify",
    "node_options",
  ]);
});

test("serviceEnv：没有可换名的变量 → 不设 THEMIS_PARENT_NAMES", () => {
  const env = serviceEnv({ PATH: "C:\\bin", HOME: "C:\\Users\\u" });
  assert.equal(env.THEMIS_PARENT_NAMES, undefined);
});

test("serviceEnv：删掉 BUN_BE_BUN；Windows 上设 NoDefaultCurrentDirectoryInExePath", () => {
  const env = serviceEnv({ BUN_BE_BUN: "1", KEEP: "v" });
  assert.equal("BUN_BE_BUN" in env, false);
  assert.equal(env.KEEP, "v");
  if (process.platform === "win32") {
    assert.equal(env.NoDefaultCurrentDirectoryInExePath, "1");
  }
});

test("serviceEnv 不改传入的环境对象本身", () => {
  const orig = { BUN_OPTIONS: "--x", BUN_BE_BUN: "1", KEEP: "1" };
  const snap = Object.assign({}, orig);
  serviceEnv(orig);
  assert.deepEqual(orig, snap);
});

test("开发态命令形状：serviceCommand 直接生成 themis ui CLI 参数", () => {
  assert.deepEqual(
    serviceCommand({
      exe: ["C:\\bun\\bun.exe", "C:\\repo\\ts\\packages\\cli\\src\\main.ts"],
      repo: "C:\\repos\\demo repo",
      assets: "C:\\Program Files\\Themis Tally\\resources\\web",
      transcripts: ["C:\\t1"],
    }),
    [
      "C:\\bun\\bun.exe",
      "C:\\repo\\ts\\packages\\cli\\src\\main.ts",
      "ui",
      "--repo",
      "C:\\repos\\demo repo",
      "--desktop",
      "--assets",
      "C:\\Program Files\\Themis Tally\\resources\\web",
      "--transcript",
      "C:\\t1",
    ],
  );
});

function makeShellHarness(serviceExe) {
  const dir = mkBase();
  const userData = path.join(dir, "userData");
  const repo = path.join(dir, "repo");
  const logs = path.join(dir, "logs");
  fs.mkdirSync(userData);
  fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
  fs.mkdirSync(path.join(repo, ".agent"), { recursive: true });
  fs.mkdirSync(logs);
  const store = createSettingsStore({ dir: userData });
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  s.repos = [{ id: "r1", name: "repo", path: repo, lastOpened: null }];
  s.currentRepo = "r1";
  s.transcriptDirs = [{ id: "d1", path: logs }];
  store.save(s);

  const devExe = path.join(repo, "scripts", "themis.exe");
  const starts = [];
  const ctl = {
    starts,
    state: () => ({ kind: "idle" }),
    start: async (arg) => {
      starts.push(arg);
      return { ok: true, value: null };
    },
    stop: async () => ({ exited: true, code: 0, signal: null }),
    abort: async () => {},
    subscribe: () => () => {},
  };
  const api = createShellApi({
    store,
    service: ctl,
    assets: "C:\\Program Files\\Themis Tally\\resources\\web",
    serviceExe,
    probe: {
      probeThemis: async () => ({ ok: true, version: "2.12.0", path: devExe, command: [devExe] }),
      probeQuizs: async () => ({ ok: true, version: "3.0.0", path: "quizs.exe", command: ["quizs.exe"] }),
      detectThemisRuntime: async () => ({
        themis: { status: "ok", source: "repo", path: devExe, version: "2.12.0", command: [devExe] },
        runtime: { status: "ok", source: "auto", path: "quizs.exe", version: "3.0.0", command: ["quizs.exe"] },
      }),
    },
  });
  return { api, starts, repo, logs, devExe };
}

test("未注入 serviceExe：命令与 serviceCommand 一致，env 经 serviceEnv 清理", async () => {
  const h = makeShellHarness(undefined);
  const r = await h.api.startService("r1");
  assert.deepEqual(r, { ok: true, value: null });
  assert.equal(h.starts.length, 1);
  assert.deepEqual(
    h.starts[0].command,
    serviceCommand({
      exe: [h.devExe],
      repo: h.repo,
      assets: "C:\\Program Files\\Themis Tally\\resources\\web",
      transcripts: [h.logs],
    }),
  );
});

test("注入 serviceExe：命令直接起 serviceExe ui（无 --pyargs-b64），env 经 serviceEnv", async () => {
  const exe = "C:\\Program Files\\Themis Tally\\resources\\service\\themis.exe";
  const h = makeShellHarness(exe);
  const prevBun = process.env.BUN_OPTIONS;
  const prevBe = process.env.BUN_BE_BUN;
  process.env.BUN_OPTIONS = "--leak";
  process.env.BUN_BE_BUN = "1";
  try {
    const r = await h.api.startService("r1");
    assert.deepEqual(r, { ok: true, value: null });
    assert.equal(h.starts.length, 1);
    const { command, env } = h.starts[0];
    assert.deepEqual(
      command,
      packagedServiceCommand({
        exe,
        repo: h.repo,
        assets: "C:\\Program Files\\Themis Tally\\resources\\web",
        transcripts: [h.logs],
      }),
    );
    assert.equal(env.BUN_OPTIONS, undefined);
    assert.equal(env.THEMIS_PARENT_BUN_OPTIONS, "--leak");
    assert.equal("BUN_BE_BUN" in env, false);
  } finally {
    if (prevBun === undefined) delete process.env.BUN_OPTIONS;
    else process.env.BUN_OPTIONS = prevBun;
    if (prevBe === undefined) delete process.env.BUN_BE_BUN;
    else process.env.BUN_BE_BUN = prevBe;
  }
});

test("serviceExe 空串 = 没注入：仍走 serviceCommand 那条路", async () => {
  const h = makeShellHarness("");
  const r = await h.api.startService("r1");
  assert.deepEqual(r, { ok: true, value: null });
  assert.deepEqual(
    h.starts[0].command,
    serviceCommand({
      exe: [h.devExe],
      repo: h.repo,
      assets: "C:\\Program Files\\Themis Tally\\resources\\web",
      transcripts: [h.logs],
    }),
  );
});
