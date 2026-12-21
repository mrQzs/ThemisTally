"use strict";

// 主服务窗口的整合 preload（内嵌设置页，不再另弹独立设置窗口）：
// sandbox 下只能 require electron，不能拆成多个文件，也不能 require 相对路径或 node: 模块。
// 同时暴露 window.themisHost（服务窗口宿主能力）与 window.themisShell（外壳设置能力，供内嵌「设置」页直接读写设置）。
const { contextBridge, ipcRenderer } = require("electron");

const hostAppearanceSubscriptions = new Set();
ipcRenderer.on("themis-host:appearance", (_event, appearance) => {
  for (const listener of [...hostAppearanceSubscriptions]) listener(appearance);
});

const shellServiceSubscriptions = new Set();
ipcRenderer.on("themis-shell:service-state", (_event, state) => {
  for (const listener of [...shellServiceSubscriptions]) listener(state);
});

const shellAppearanceSubscriptions = new Set();
ipcRenderer.on("themis-shell:appearance", (_event, appearance) => {
  for (const listener of [...shellAppearanceSubscriptions]) listener(appearance);
});

function callShell(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args).then((envelope) => {
    if (envelope && envelope.ok === true) return envelope.value;
    throw new Error(envelope && envelope.reason ? envelope.reason : "internal");
  });
}

contextBridge.exposeInMainWorld("themisHost", {
  reauth: () => ipcRenderer.invoke("themis-host:reauth"),
  openSecretWindow: (url, jobId) => ipcRenderer.invoke("themis-host:open-secret-window", url, jobId),
  openExternal: (url) => ipcRenderer.invoke("themis-host:open-external", url),
  reveal: (relPath) => ipcRenderer.invoke("themis-host:reveal", relPath),
  notify: (kind) => ipcRenderer.invoke("themis-host:notify", kind),
  openSettings: () => ipcRenderer.invoke("themis-host:open-settings"),
  saveTheme: (pref) => ipcRenderer.invoke("themis-host:save-theme", pref),
  listRepos: () => ipcRenderer.invoke("themis-host:list-repos"),
  switchRepo: (id) => ipcRenderer.invoke("themis-host:switch-repo", id),
  addRepo: () => ipcRenderer.invoke("themis-host:add-repo"),
  getAppearance: () => ipcRenderer.sendSync("themis-host:get-appearance"),
  onAppearance: (listener) => {
    hostAppearanceSubscriptions.add(listener);
    return () => {
      hostAppearanceSubscriptions.delete(listener);
    };
  },
});

contextBridge.exposeInMainWorld("themisShell", {
  getState: () => callShell("themis-shell:get-state"),
  pickRepo: () => callShell("themis-shell:pick-repo"),
  pickPython: () => callShell("themis-shell:pick-python"),
  pickKit: () => callShell("themis-shell:pick-kit"),
  pickTranscriptDir: () => callShell("themis-shell:pick-transcript-dir"),
  saveSettings: (patch) => callShell("themis-shell:save-settings", patch),
  startService: (repo) => callShell("themis-shell:start-service", repo),
  restartService: () => callShell("themis-shell:restart-service"),
  openExternal: (url) => callShell("themis-shell:open-external", url),
  getAppearance: () => ipcRenderer.sendSync("themis-shell:get-appearance"),
  on: (event, listener) => {
    if (typeof listener !== "function") return () => {};
    if (event === "service-state") {
      shellServiceSubscriptions.add(listener);
      return () => {
        shellServiceSubscriptions.delete(listener);
      };
    }
    if (event === "appearance") {
      shellAppearanceSubscriptions.add(listener);
      return () => {
        shellAppearanceSubscriptions.delete(listener);
      };
    }
    return () => {};
  },
});
