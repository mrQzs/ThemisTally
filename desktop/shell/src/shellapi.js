"use strict";

const { applyPatch, addRepo, addTranscriptDir, appearanceOf, selectRepo: selectRepoSettings } = require("./settings.js");
const { checkRepo, probeThemis, probeQuizs, detectThemisRuntime } = require("./detect.js");
const { isExternalUrl } = require("./hostcheck.js");
// 起服务的命令形状只此一处：外壳页与带参数那条路用同一个 serviceCommand；打包态走 packagedServiceCommand
const { serviceCommand, packagedServiceCommand, serviceEnv } = require("./service.js");

const HOMEPAGE = "https://github.com/mrQzs/ThemisTally";

function copyEntry(entry) {
  return Object.assign({}, entry);
}

// 写盘前的副本：写失败了内存里还是补丁前的值
function cloneSettings(source) {
  return {
    version: source.version,
    repos: source.repos.map(copyEntry),
    currentRepo: source.currentRepo,
    transcriptDirs: source.transcriptDirs.map(copyEntry),
    theme: source.theme,
    density: source.density,
    pythonPath: source.pythonPath,
    kitPath: source.kitPath,
  };
}

function createShellApi(options) {
  const opts = options || {};
  const store = opts.store;
  const chooseDirectory = typeof opts.chooseDirectory === "function" ? opts.chooseDirectory : async () => null;
  const chooseFile = typeof opts.chooseFile === "function" ? opts.chooseFile : async () => null;
  const confirmExternal =
    typeof opts.confirmExternal === "function" ? opts.confirmExternal : async () => false;
  const openExternalUrl = typeof opts.openExternal === "function" ? opts.openExternal : async () => {};
  const appVersion = typeof opts.appVersion === "string" ? opts.appVersion : "";
  const homepage = typeof opts.homepage === "string" ? opts.homepage : HOMEPAGE;
  const probe = Object.assign({}, { probeThemis, probeQuizs, detectThemisRuntime }, opts.probe || {});
  const service = opts.service || null;
  const assets = typeof opts.assets === "string" ? opts.assets : "";
  const serviceExe = typeof opts.serviceExe === "string" ? opts.serviceExe : "";
  const onAppearanceChange = typeof opts.onAppearanceChange === "function" ? opts.onAppearanceChange : null;
  const onRepoOps = typeof opts.onRepoOps === "function" ? opts.onRepoOps : null;
  const onboardRepo = typeof opts.onboardRepo === "function" ? opts.onboardRepo : null;

  let settings = opts.initialSettings !== undefined ? cloneSettings(opts.initialSettings) : null;
  let cache = null;

  function current() {
    if (settings === null) settings = store.load().settings;
    return settings;
  }

  function dropCache() {
    cache = null;
  }

  // pythonPath 与 kitPath 只留在设置文件里，不出现在 state 里
  function settingsView(source) {
    return {
      repos: source.repos.map(copyEntry),
      currentRepo: source.currentRepo,
      transcriptDirs: source.transcriptDirs.map(copyEntry),
      theme: source.theme,
      density: source.density,
    };
  }

  function currentEntry(source) {
    if (source.currentRepo === null || source.currentRepo === undefined) return null;
    return source.repos.find((entry) => entry.id === source.currentRepo) || null;
  }

  function repoCheck(source) {
    const entry = currentEntry(source);
    if (entry === null) return null;
    return checkRepo(entry.path);
  }

  async function runtimeInfo(source) {
    if (cache !== null && cache.python !== undefined && cache.kit !== undefined) {
      return { python: cache.python, kit: cache.kit };
    }
    const customRuntime = typeof source.pythonPath === "string" ? source.pythonPath : "";
    const externalKit = typeof source.kitPath === "string" ? source.kitPath : "";
    const entry = currentEntry(source);
    const detected = await probe.detectThemisRuntime({
      serviceExe,
      kitPath: externalKit,
      repoPath: entry === null ? "" : entry.path,
      runtimePath: customRuntime,
      probeThemis: probe.probeThemis,
      probeQuizs: probe.probeQuizs,
    });
    const rt = detected && detected.runtime ? detected.runtime : null;
    const th = detected && detected.themis ? detected.themis : null;
    const python =
      rt && rt.status === "ok"
        ? {
            status: "ok",
            source: customRuntime.length > 0 ? "custom" : "auto",
            path: rt.path || "",
            version: rt.version || "",
          }
        : {
            status: "missing",
            source: customRuntime.length > 0 ? "custom" : "auto",
            path: "",
            version: "",
          };
    const kit =
      th && th.status === "ok"
        ? {
            status: "ok",
            source: externalKit.length > 0 ? "external" : "repo",
            path: th.path || "",
            version: th.version || "",
          }
        : {
            status: "missing",
            source: externalKit.length > 0 ? "external" : "repo",
            path: "",
            version: "",
          };
    cache = { python, kit };
    return { python, kit };
  }

  function serviceState() {
    if (service === null || typeof service.state !== "function") return { kind: "idle" };
    const state = service.state();
    return state === null || state === undefined ? { kind: "idle" } : state;
  }

  async function stateView() {
    const source = current();
    const { python, kit } = await runtimeInfo(source);
    return {
      app: { version: appVersion, homepage },
      settings: settingsView(source),
      currentRepoCheck: repoCheck(source),
      python,
      kit,
      service: serviceState(),
    };
  }

  async function persist(next) {
    try {
      store.save(next);
    } catch {
      return { ok: false, reason: "write-failed" };
    }
    settings = next;
    return { ok: true };
  }

  async function getState() {
    return { ok: true, value: await stateView() };
  }

  function cancelled() {
    return { ok: true, value: { kind: "cancelled" } };
  }

  function rejected(problem, chosen) {
    return { ok: true, value: { kind: "rejected", problem, path: chosen } };
  }

  async function saved(chosen, id) {
    const value = id === undefined ? { kind: "saved", path: chosen } : { kind: "saved", path: chosen, id };
    value.state = await stateView();
    return { ok: true, value };
  }

  async function pickRepo() {
    const chosen = await chooseDirectory({ title: "选择仓库" });
    if (chosen === null || chosen === undefined) return cancelled();
    let check = checkRepo(chosen);
    if (check === "no-agent" && onboardRepo !== null) {
      const outcome = await onboardRepo(chosen);
      if (outcome && outcome.cancelled === true) return cancelled();
      check = checkRepo(chosen);
    }
    if (check !== "ok") return rejected(check, chosen);
    const prevCurrent = current().currentRepo;
    const added = addRepo(current(), chosen);
    const written = await persist(added.settings);
    if (!written.ok) return written;
    if (prevCurrent !== added.settings.currentRepo) dropCache();
    return saved(chosen, added.id);
  }

  async function pickPython() {
    dropCache();
    const chosen = await chooseFile({ title: "选择运行时（quizs / bun）" });
    if (chosen === null || chosen === undefined) return cancelled();
    const result = await probe.probeQuizs([chosen]);
    if (!result || !result.ok) return rejected("python-unusable", chosen);
    const next = cloneSettings(current());
    next.pythonPath = chosen;
    const written = await persist(next);
    if (!written.ok) return written;
    return saved(chosen);
  }

  async function pickKit() {
    dropCache();
    const chosen = await chooseDirectory({ title: "选择 ThemisTally 目录" });
    if (chosen === null || chosen === undefined) return cancelled();
    const source = current();
    const detected = await probe.detectThemisRuntime({
      kitPath: chosen,
      runtimePath: typeof source.pythonPath === "string" ? source.pythonPath : "",
      probeThemis: probe.probeThemis,
      probeQuizs: probe.probeQuizs,
    });
    if (!detected || !detected.themis || detected.themis.status !== "ok") {
      return rejected("kit-unusable", chosen);
    }
    const next = cloneSettings(source);
    next.kitPath = chosen;
    const written = await persist(next);
    if (!written.ok) return written;
    return saved(chosen);
  }

  async function pickTranscriptDir() {
    const chosen = await chooseDirectory({ title: "选择会话记录目录" });
    if (chosen === null || chosen === undefined) return cancelled();
    const added = addTranscriptDir(current(), chosen);
    const written = await persist(added.settings);
    if (!written.ok) return written;
    return saved(chosen, added.id);
  }

  async function saveSettings(patch) {
    const source = current();
    const applied = applyPatch(source, patch);
    if (!applied.ok) return { ok: false, reason: applied.reason };
    dropCache();
    const written = await persist(applied.settings);
    if (!written.ok) return written;
    if (
      onAppearanceChange !== null &&
      (applied.settings.theme !== source.theme || applied.settings.density !== source.density)
    ) {
      try {
        onAppearanceChange(appearanceOf(applied.settings));
      } catch {
        // 广播回调自己抛错：吞掉，saveSettings 照常回 {ok:true,value}
      }
    }
    return { ok: true, value: await stateView() };
  }

  async function openExternal(url) {
    if (!isExternalUrl(url)) return { ok: false, reason: "bad-url" };
    let confirmed;
    try {
      confirmed = await confirmExternal(url);
    } catch {
      return { ok: false, reason: "internal" };
    }
    if (!confirmed) return { ok: false, reason: "cancelled" };
    try {
      await openExternalUrl(url);
    } catch {
      return { ok: false, reason: "open-failed" };
    }
    return { ok: true, value: null };
  }

  async function startService(repoId) {
    const isGlobal = repoId === "__global__";
    const source = current();
    const entry = isGlobal
      ? { id: "__global__", path: "__global__", name: "全局配置模式" }
      : (source.repos.find((item) => item.id === repoId) || null);
    if (entry === null) return { ok: false, reason: "unknown-repo" };
    if (!isGlobal && onboardRepo !== null && checkRepo(entry.path) === "no-agent") {
      await onboardRepo(entry.path);
      dropCache();
    }
    const state = serviceState();
    if (state.kind === "starting" || state.kind === "running") {
      if (state.repo === entry.id) return { ok: true, value: null };
      return { ok: false, reason: "busy" };
    }
    if (service === null || assets.length === 0) return { ok: false, reason: "no-service" };
    const startAndSync = async (command) => {
      const started = await service.start({ repo: entry.id, command, env: serviceEnv(process.env) });
      if (started && started.ok === true && !isGlobal && entry.id !== current().currentRepo) {
        const applied = selectRepoSettings(current(), entry.id, Date.now());
        if (applied.ok) {
          dropCache();
          await persist(applied.settings);
        }
      }
      return started;
    };
    const transcripts = source.transcriptDirs.map((item) => item.path);
    if (serviceExe.length > 0) {
      const command = packagedServiceCommand({
        exe: serviceExe,
        repo: entry.path,
        assets,
        transcripts,
      });
      return startAndSync(command);
    }
    const external = typeof source.kitPath === "string" ? source.kitPath : "";
    const customRuntime = typeof source.pythonPath === "string" ? source.pythonPath : "";
    const detected = await probe.detectThemisRuntime({
      kitPath: external,
      repoPath: isGlobal ? "" : entry.path,
      runtimePath: customRuntime,
      probeThemis: probe.probeThemis,
      probeQuizs: probe.probeQuizs,
    });
    if (
      !detected ||
      !detected.themis ||
      detected.themis.status !== "ok" ||
      !Array.isArray(detected.themis.command) ||
      detected.themis.command.length === 0
    ) {
      return { ok: false, reason: "kit-missing" };
    }
    const command = serviceCommand({
      exe: detected.themis.command,
      repo: entry.path,
      assets,
      transcripts,
    });
    return startAndSync(command);
  }

  async function restartService() {
    const state = serviceState();
    if (state.kind === "exited") return startService(state.repo);
    if (state.kind === "starting" || state.kind === "running") return { ok: true, value: null };
    return { ok: false, reason: "no-previous" };
  }

  function on(event, listener) {
    if (event !== "service-state" || typeof listener !== "function") return () => {};
    if (service === null || typeof service.subscribe !== "function") return () => {};
    return service.subscribe((state) => {
      listener(state);
    });
  }

  function listRepos(runningId) {
    const source = current();
    const running = typeof runningId === "string" ? runningId : null;
    return source.repos.map((entry) => ({ id: entry.id, name: entry.name, current: entry.id === running }));
  }

  async function selectRepo(id, runningId, at) {
    if (typeof id !== "string" || id.length === 0) return { ok: false, reason: "bad-args" };
    const source = current();
    if (id === "__global__") {
      if (runningId === "__global__") return { ok: false, reason: "current-repo" };
      const next = cloneSettings(source);
      next.currentRepo = null;
      dropCache();
      const written = await persist(next);
      if (!written.ok) return { ok: false, reason: "write-failed" };
      return { ok: true };
    }
    if (!source.repos.some((entry) => entry.id === id)) return { ok: false, reason: "unknown-repo" };
    if (id === runningId) return { ok: false, reason: "current-repo" };
    const at2 = Number.isFinite(at) ? at : Date.now();
    const applied = selectRepoSettings(source, id, at2);
    if (!applied.ok) return { ok: false, reason: "unknown-repo" };
    dropCache();
    const written = await persist(applied.settings);
    if (!written.ok) return { ok: false, reason: "write-failed" };
    return { ok: true };
  }

  if (onRepoOps !== null) onRepoOps({ listRepos, selectRepo });

  return {
    getState,
    pickRepo,
    pickPython,
    pickKit,
    pickTranscriptDir,
    saveSettings,
    startService,
    restartService,
    openExternal,
    on,
  };
}

async function completeGlobalAddRepo(options) {
  const opts = options || {};
  const pickValue = opts.pickValue;
  const recentOnboardedPaths = opts.recentOnboardedPaths;
  const resolveThemisCommand = opts.resolveThemisCommand;
  const hasKitInstall = opts.hasKitInstall;
  const runMerge = opts.runMerge;
  const showError = typeof opts.showError === "function" ? opts.showError : async () => {};
  const rollbackCurrentRepo = typeof opts.rollbackCurrentRepo === "function" ? opts.rollbackCurrentRepo : async () => {};
  const switchRepoEntry = typeof opts.switchRepoEntry === "function" ? opts.switchRepoEntry : async () => {};

  const targetPath = pickValue && typeof pickValue.path === "string" ? pickValue.path : "";
  const alreadyOnboarded = Boolean(
    targetPath && recentOnboardedPaths && typeof recentOnboardedPaths.has === "function" && recentOnboardedPaths.has(targetPath),
  );

  if (targetPath && !alreadyOnboarded) {
    const cmd = typeof resolveThemisCommand === "function" ? await resolveThemisCommand() : null;
    if (!cmd || !Array.isArray(cmd) || cmd.length === 0) {
      await rollbackCurrentRepo(pickValue.id);
      await showError({
        title: "自动接入失败",
        message: "找不到可用的 themis 可执行程序，无法自动初始化仓库。",
      });
      return { ok: false, reason: "write-failed" };
    }
    const subcmd = typeof hasKitInstall === "function" && hasKitInstall(targetPath) ? "update" : "install";
    const res = await runMerge(cmd, subcmd, targetPath);
    if (!res || res.error !== undefined || res.timedOut || res.code !== 0) {
      const detail = res
        ? String(res.stderr || res.stdout || res.error || (res.timedOut ? "执行超时" : `退出码 ${res.code}`)).trim().slice(0, 800)
        : "未知错误";
      await rollbackCurrentRepo(pickValue.id);
      await showError({
        title: "自动接入失败",
        message: "自动配置仓库时遇到问题",
        detail,
      });
      return { ok: false, reason: "write-failed" };
    }
  }

  if (targetPath && recentOnboardedPaths && typeof recentOnboardedPaths.delete === "function") {
    recentOnboardedPaths.delete(targetPath);
  }
  await switchRepoEntry(pickValue.id);
  return pickValue;
}

module.exports = { createShellApi, completeGlobalAddRepo };
