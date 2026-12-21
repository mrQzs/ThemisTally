"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { HOST_CHANNELS } = require("../src/ipc.js");
const { SHELL_CHANNELS } = require("../src/shellipc.js");

function runServicePreload() {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "service-preload.js"), "utf8");
  const requires = [];
  const exposes = [];
  const invokes = [];
  const syncs = [];
  const listeners = [];
  const sends = [];
  const state = { shellEnvelope: { ok: true, value: { okValue: 1 } } };
  const fakeRequire = (name) => {
    requires.push(name);
    if (name !== "electron") throw new Error("service-preload 只许 require electron，却 require 了 " + name);
    return {
      contextBridge: {
        exposeInMainWorld: (apiName, api) => exposes.push([apiName, api]),
      },
      ipcRenderer: {
        invoke: async (...args) => {
          invokes.push(args);
          return String(args[0]).startsWith("themis-shell:") ? state.shellEnvelope : { ok: true };
        },
        sendSync: (...args) => {
          syncs.push(args);
          return { theme: "dark", density: "standard" };
        },
        on: (...args) => listeners.push(args),
        send: (...args) => sends.push(args),
      },
    };
  };
  vm.runInNewContext(source, { require: fakeRequire, module: { exports: {} }, exports: {} });
  return { source, requires, exposes, invokes, syncs, listeners, sends, state };
}

test("service-preload：自包含且同时暴露 themisHost（12 项）与 themisShell（11 项）", () => {
  const p = runServicePreload();
  assert.deepEqual(p.requires, ["electron"]);
  assert.equal(p.sends.length, 0);
  assert.ok(!/ipcRenderer\s*\.\s*send\s*\(/.test(p.source), "不许有 ipcRenderer.send");
  assert.ok(!/require\(\s*['"]\./.test(p.source), "不许 require 相对路径");
  assert.ok(!/require\(\s*['"]node:/.test(p.source), "不许 require node: 模块");
  assert.deepEqual(p.exposes.map((e) => e[0]), ["themisHost", "themisShell"]);

  const hostApi = p.exposes[0][1];
  const shellApi = p.exposes[1][1];
  assert.deepEqual(Object.keys(hostApi).sort(), [
    "addRepo", "getAppearance", "listRepos", "notify", "onAppearance", "openExternal",
    "openSecretWindow", "openSettings", "reauth", "reveal", "saveTheme", "switchRepo",
  ]);
  assert.deepEqual(Object.keys(shellApi).sort(), [
    "getAppearance", "getState", "on", "openExternal", "pickKit", "pickPython",
    "pickRepo", "pickTranscriptDir", "restartService", "saveSettings", "startService",
  ]);
});

test("service-preload：themisHost 与 themisShell 通道齐全、多余实参丢弃、外壳信封正确拆包", async () => {
  const p = runServicePreload();
  const hostApi = p.exposes[0][1];
  const shellApi = p.exposes[1][1];

  for (const ch of HOST_CHANNELS) {
    assert.ok(p.source.includes(`"${ch}"`), "缺宿主通道 " + ch);
  }
  for (const ch of SHELL_CHANNELS) {
    assert.ok(p.source.includes(`"${ch}"`), "缺外壳通道 " + ch);
  }

  await hostApi.saveTheme("light", "EXTRA");
  assert.deepEqual(p.invokes[p.invokes.length - 1], ["themis-host:save-theme", "light"]);

  p.state.shellEnvelope = { ok: true, value: { settings: { theme: "dark" } } };
  assert.deepEqual(await shellApi.getState("EXTRA"), { settings: { theme: "dark" } });
  assert.deepEqual(p.invokes[p.invokes.length - 1], ["themis-shell:get-state"]);

  p.state.shellEnvelope = { ok: false, reason: "write-failed" };
  await assert.rejects(
    shellApi.saveSettings({ density: "compact" }, "EXTRA"),
    (err) => Object.prototype.toString.call(err) === "[object Error]" && err.message === "write-failed",
  );
  assert.deepEqual(p.invokes[p.invokes.length - 1], ["themis-shell:save-settings", { density: "compact" }]);
});

test("service-preload：appearance 与 service-state 订阅不透传 Electron 事件对象且退订有效", () => {
  const p = runServicePreload();
  const hostApi = p.exposes[0][1];
  const shellApi = p.exposes[1][1];
  assert.deepEqual(
    p.listeners.map(([ch]) => ch).sort(),
    ["themis-host:appearance", "themis-shell:appearance", "themis-shell:service-state"],
  );

  const hostSeen = [];
  const offHost = hostApi.onAppearance((...args) => hostSeen.push(args));
  const hostListener = p.listeners.find(([ch]) => ch === "themis-host:appearance")[1];
  hostListener({ marker: "electron-ev" }, { theme: "light", density: "compact" });
  assert.deepEqual(hostSeen, [[{ theme: "light", density: "compact" }]]);
  offHost();
  hostListener({}, { theme: "dark", density: "standard" });
  assert.equal(hostSeen.length, 1);

  const shellSeen = [];
  const offShell = shellApi.on("service-state", (...args) => shellSeen.push(args));
  const shellListener = p.listeners.find(([ch]) => ch === "themis-shell:service-state")[1];
  shellListener({ marker: "electron-ev" }, { kind: "running", repo: "r1" });
  assert.deepEqual(shellSeen, [[{ kind: "running", repo: "r1" }]]);
  offShell();
  shellListener({}, { kind: "idle" });
  assert.equal(shellSeen.length, 1);
});

test("main.js：主服务窗口挂载 service-preload.js、放行内嵌设置外壳 IPC、转发外壳事件并为对话框回退父窗口", () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  assert.ok(mainSrc.includes('"service-preload.js"'), "主服务窗口应使用 src/service-preload.js");
  assert.ok(mainSrc.includes("let serviceOrigin = null;"), "runShellPage 应跟踪当前服务 origin");
  assert.ok(mainSrc.includes("isServiceUrl(event.senderFrame.url, serviceOrigin)"), "registerShellIpc 应校验主服务窗口 origin");
  assert.ok(
    mainSrc.includes("serviceWindow.webContents.send(SHELL_APPEARANCE_EVENT, appearance)"),
    "onAppearanceChange 应同步转发 SHELL_APPEARANCE_EVENT 给主服务窗口",
  );
  assert.ok(
    mainSrc.includes("serviceWindow.webContents.send(SERVICE_STATE_CHANNEL, state)"),
    "flow.subscribe 应同步转发 SERVICE_STATE_CHANNEL 给主服务窗口",
  );
});
