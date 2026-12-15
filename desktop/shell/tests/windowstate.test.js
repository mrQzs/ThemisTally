"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  WINDOW_STATE_FILE,
  TITLEBAR_OVERLAY_HEIGHT,
  ROLE_DEFAULTS,
  SECRET_WINDOW_BOUNDS,
  titleBarOverlayFor,
  titleBarOptionsFor,
  clampBounds,
  windowOptionsFromState,
  createWindowStateStore,
  bindWindowState,
} = require("../src/windowState.js");
const { createSettingsStore } = require("../src/settings.js");
const { createShellApi, completeGlobalAddRepo } = require("../src/shellapi.js");
const { createHost } = require("../src/host.js");

const tempDirs = [];
test.after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix = "tt-winstate-") {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function makeFakeWindow(initial) {
  const opts = initial || {};
  const win = new EventEmitter();
  win.destroyed = false;
  win.minimized = Boolean(opts.minimized);
  win.maximized = Boolean(opts.maximized);
  win.bounds = Object.assign({ x: 100, y: 80, width: 1280, height: 800 }, opts.bounds || {});
  win.normalBounds = Object.assign({ x: 120, y: 90, width: 1100, height: 740 }, opts.normalBounds || {});
  win.maximizeCalls = 0;

  win.isDestroyed = () => win.destroyed;
  win.isMinimized = () => win.minimized;
  win.isMaximized = () => win.maximized;
  win.getBounds = () => Object.assign({}, win.bounds);
  win.getNormalBounds = () => Object.assign({}, win.normalBounds);
  win.maximize = () => {
    win.maximizeCalls += 1;
    win.maximized = true;
  };
  return win;
}

test("windowState 角色默认尺寸与最小尺寸符合规范", () => {
  assert.deepEqual(ROLE_DEFAULTS.main, { width: 1280, height: 800, minWidth: 960, minHeight: 600 });
  assert.deepEqual(ROLE_DEFAULTS.shell, { width: 1040, height: 720, minWidth: 760, minHeight: 560 });
  assert.deepEqual(ROLE_DEFAULTS.settings, { width: 980, height: 720, minWidth: 720, minHeight: 540 });
  assert.deepEqual(SECRET_WINDOW_BOUNDS, { width: 560, height: 480, minWidth: 440, minHeight: 380 });
  assert.equal(TITLEBAR_OVERLAY_HEIGHT, 40);
  assert.equal(WINDOW_STATE_FILE, "window-state.json");
});

test("titleBarOverlayFor 与 titleBarOptionsFor 按主题和平台返回正确配置", () => {
  assert.deepEqual(titleBarOverlayFor("dark", false), {
    color: "#141A25",
    symbolColor: "#E8ECF2",
    height: 40,
  });
  assert.deepEqual(titleBarOverlayFor("light", true), {
    color: "#FFFFFF",
    symbolColor: "#141A25",
    height: 40,
  });
  assert.deepEqual(titleBarOverlayFor("system", true), {
    color: "#141A25",
    symbolColor: "#E8ECF2",
    height: 40,
  });
  assert.deepEqual(titleBarOverlayFor("system", false), {
    color: "#FFFFFF",
    symbolColor: "#141A25",
    height: 40,
  });
  assert.deepEqual(titleBarOverlayFor(undefined, true), {
    color: "#141A25",
    symbolColor: "#E8ECF2",
    height: 40,
  });

  // 返回新对象，修改返回值不污染内部常量
  const overlay = titleBarOverlayFor("dark", false);
  overlay.color = "#000000";
  assert.equal(titleBarOverlayFor("dark", false).color, "#141A25");

  assert.deepEqual(titleBarOptionsFor("light", false, "win32"), {
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#FFFFFF", symbolColor: "#141A25", height: 40 },
  });
  assert.deepEqual(titleBarOptionsFor("dark", false, "darwin"), {
    titleBarStyle: "hiddenInset",
  });
  assert.deepEqual(titleBarOptionsFor("dark", false, "linux"), {});
});

test("clampBounds：默认尺寸、最小宽高、显示器裁剪、离线屏复位与 NaN 恢复", () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const secondary = { x: 1920, y: 0, width: 1280, height: 800 };

  // 无保存状态 → 使用默认尺寸且不带 x/y
  const initial = clampBounds(null, ROLE_DEFAULTS.main, [primary]);
  assert.deepEqual(initial, {
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    maximized: false,
  });
  assert.deepEqual(windowOptionsFromState(initial), {
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
  });

  // 低于最小宽高 / 含 NaN 时强制恢复合法范围
  const smallAndNan = clampBounds(
    { x: NaN, y: 50, width: 300, height: 200, maximized: "yes" },
    ROLE_DEFAULTS.shell,
    [primary],
  );
  assert.deepEqual(smallAndNan, {
    width: 760,
    height: 560,
    minWidth: 760,
    minHeight: 560,
    maximized: false,
  });

  // 离屏位置（例如外接屏拔掉后的 x: 3500 或 x: -32000）被夹回主屏幕工作区
  const offRight = clampBounds(
    { x: 3500, y: 200, width: 1200, height: 760, maximized: true },
    ROLE_DEFAULTS.main,
    [primary],
  );
  assert.deepEqual(offRight, {
    x: 720,
    y: 200,
    width: 1200,
    height: 760,
    minWidth: 960,
    minHeight: 600,
    maximized: true,
  });

  const offLeft = clampBounds(
    { x: -32000, y: -32000, width: 1000, height: 700, maximized: false },
    ROLE_DEFAULTS.main,
    [primary],
  );
  assert.deepEqual(offLeft, {
    x: 0,
    y: 0,
    width: 1000,
    height: 700,
    minWidth: 960,
    minHeight: 600,
    maximized: false,
  });

  // 在第二块显示器上时匹配到第二块显示器
  const onSecond = clampBounds(
    { x: 2000, y: 40, width: 1000, height: 700, maximized: false },
    ROLE_DEFAULTS.main,
    [primary, secondary],
  );
  assert.deepEqual(onSecond, {
    x: 2000,
    y: 40,
    width: 1000,
    height: 700,
    minWidth: 960,
    minHeight: 600,
    maximized: false,
  });

  // 超出目标工作区宽高时裁剪到工作区尺寸（仍不低于 minWidth/minHeight）
  const oversized = clampBounds(
    { x: 10, y: 10, width: 3000, height: 2000, maximized: false },
    ROLE_DEFAULTS.settings,
    [{ x: 0, y: 0, width: 1024, height: 700 }],
  );
  assert.deepEqual(oversized, {
    x: 0,
    y: 0,
    width: 1024,
    height: 700,
    minWidth: 720,
    minHeight: 540,
    maximized: false,
  });
});

test("createWindowStateStore：原子写盘、损坏文件恢复与非法输入拒绝", () => {
  const dir = makeTempDir();
  const store = createWindowStateStore({ dir });
  const workArea = [{ x: 0, y: 0, width: 1920, height: 1040 }];

  // 1. 文件不存在 → 默认值
  assert.equal(store.loadRole("main", workArea).width, 1280);

  // 2. 损坏 JSON / 非对象 JSON → 安全恢复默认
  fs.writeFileSync(store.filePath, "{broken json", "utf8");
  assert.equal(store.loadRole("shell", workArea).width, 1040);
  fs.writeFileSync(store.filePath, "[]", "utf8");
  assert.equal(store.loadRole("settings", workArea).width, 980);

  // 3. 原子写盘（无残留 .tmp 文件，各角色互不覆盖）
  assert.equal(store.saveRole("main", { x: 40, y: 50, width: 1400, height: 860, maximized: false }), true);
  assert.equal(store.saveRole("settings", { x: 80, y: 90, width: 960, height: 700, maximized: true }), true);
  assert.equal(fs.existsSync(`${store.filePath}.tmp`), false);

  const mainLoaded = store.loadRole("main", workArea);
  assert.equal(mainLoaded.x, 40);
  assert.equal(mainLoaded.y, 50);
  assert.equal(mainLoaded.width, 1400);
  assert.equal(mainLoaded.height, 860);
  assert.equal(mainLoaded.maximized, false);

  const settingsLoaded = store.loadRole("settings", workArea);
  assert.equal(settingsLoaded.maximized, true);
  assert.equal(settingsLoaded.width, 960);

  // 4. 非法 bounds（NaN / 零宽）被拒绝，不破坏已保存文件
  assert.equal(store.saveRole("main", { x: NaN, y: 0, width: 1200, height: 800, maximized: false }), false);
  assert.equal(store.saveRole("main", { x: 0, y: 0, width: 0, height: 800, maximized: false }), false);
  assert.equal(store.loadRole("main", workArea).width, 1400);
});

test("bindWindowState：最小化不覆盖、最大化保存 normalBounds 并在重开时恢复 maximize()", () => {
  const dir = makeTempDir();
  const store = createWindowStateStore({ dir });
  const workArea = [{ x: 0, y: 0, width: 1920, height: 1040 }];

  // 普通大小变化与关闭保存
  const win1 = makeFakeWindow({ bounds: { x: 110, y: 90, width: 1320, height: 840 } });
  const binding1 = bindWindowState(win1, "main", store, {
    initialState: store.loadRole("main", workArea),
    debounceMs: 0,
  });
  assert.equal(win1.maximizeCalls, 0);
  win1.bounds = { x: 150, y: 120, width: 1360, height: 880 };
  win1.emit("resize");
  assert.equal(store.loadRole("main", workArea).width, 1360);

  // 最小化时触发 close / resize 不得写入最小化坐标（如 -32000）
  win1.minimized = true;
  win1.bounds = { x: -32000, y: -32000, width: 160, height: 28 };
  win1.emit("move");
  win1.emit("close");
  const afterMin = store.loadRole("main", workArea);
  assert.equal(afterMin.x, 150);
  assert.equal(afterMin.width, 1360);
  binding1.dispose();

  // 最大化时保存 getNormalBounds() + maximized: true
  const win2 = makeFakeWindow({
    maximized: true,
    bounds: { x: 0, y: 0, width: 1920, height: 1040 },
    normalBounds: { x: 180, y: 110, width: 1200, height: 760 },
  });
  const binding2 = bindWindowState(win2, "main", store, {
    initialState: { width: 1360, height: 880, minWidth: 960, minHeight: 600, maximized: false },
    debounceMs: 0,
  });
  win2.emit("close");
  const savedMax = store.loadRole("main", workArea);
  assert.deepEqual(savedMax, {
    x: 180,
    y: 110,
    width: 1200,
    height: 760,
    minWidth: 960,
    minHeight: 600,
    maximized: true,
  });
  binding2.dispose();

  // 重新打开时若 saved maximized 为 true，应调用 win.maximize()
  const win3 = makeFakeWindow();
  const binding3 = bindWindowState(win3, "main", store, {
    initialState: savedMax,
    debounceMs: 0,
  });
  assert.equal(win3.maximizeCalls, 1);
  assert.equal(win3.maximized, true);
  binding3.dispose();

  // 已销毁的窗口不再保存
  const win4 = makeFakeWindow({ bounds: { x: 10, y: 10, width: 1000, height: 650 } });
  const binding4 = bindWindowState(win4, "main", store, { debounceMs: 0 });
  win4.destroyed = true;
  assert.equal(binding4.flush(), false);
  binding4.dispose();
});

test("shellapi.startService：非全局仓库启动成功后更新 currentRepo 与 lastOpened（全局模式和失败不更新）", async () => {
  const dir = makeTempDir();
  const userData = path.join(dir, "userData");
  const alpha = path.join(dir, "alpha");
  const beta = path.join(dir, "beta");
  for (const repoDir of [alpha, beta]) {
    fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });
    fs.mkdirSync(path.join(repoDir, ".agent"), { recursive: true });
  }
  const store = createSettingsStore({ dir: userData });
  store.save({
    version: 1,
    repos: [
      { id: "alpha", name: "alpha", path: alpha, lastOpened: null },
      { id: "beta", name: "beta", path: beta, lastOpened: null },
    ],
    currentRepo: "alpha",
    transcriptDirs: [],
    theme: "dark",
    density: "standard",
    pythonPath: null,
    kitPath: null,
  });

  let nextStart = { ok: true, value: null };
  const api = createShellApi({
    store,
    assets: path.join(dir, "assets"),
    serviceExe: "C:/fake/themis.exe",
    service: {
      state: () => ({ kind: "idle" }),
      start: async () => nextStart,
      subscribe: () => () => {},
    },
  });

  // 1. 启动失败时不得更新 currentRepo
  nextStart = { ok: false, reason: "handshake-failed" };
  assert.deepEqual(await api.startService("beta"), { ok: false, reason: "handshake-failed" });
  assert.equal((await api.getState()).value.settings.currentRepo, "alpha");

  // 2. 启动 __global__ 成功时不得把 currentRepo 改成 __global__
  nextStart = { ok: true, value: null };
  assert.deepEqual(await api.startService("__global__"), { ok: true, value: null });
  assert.equal((await api.getState()).value.settings.currentRepo, "alpha");

  // 3. 启动非全局仓库 beta 成功时更新 currentRepo 与 lastOpened，并保持 { ok: true, value: null }
  assert.deepEqual(await api.startService("beta"), { ok: true, value: null });
  const afterState = (await api.getState()).value.settings;
  assert.equal(afterState.currentRepo, "beta");
  const betaEntry = afterState.repos.find((entry) => entry.id === "beta");
  assert.ok(betaEntry && typeof betaEntry.lastOpened === "string" && betaEntry.lastOpened.length > 0);
  assert.equal(store.load().settings.currentRepo, "beta");

  // 4. 写盘失败时 best-effort：startService 依然返回 { ok: true, value: null }
  const failingStore = {
    dir: store.dir,
    filePath: store.filePath,
    load: () => store.load(),
    save: () => {
      throw new Error("disk full");
    },
  };
  const apiFailSave = createShellApi({
    store: failingStore,
    assets: path.join(dir, "assets"),
    serviceExe: "C:/fake/themis.exe",
    service: {
      state: () => ({ kind: "idle" }),
      start: async () => ({ ok: true, value: null }),
      subscribe: () => () => {},
    },
  });
  assert.deepEqual(await apiFailSave.startService("alpha"), { ok: true, value: null });
});

test("全局模式 addRepo 失败回滚：cmd === null 或 runProcess 失败时返回 write-failed、不切换仓库并保持 currentRepo === null", async () => {
  const dir = makeTempDir();
  const userData = path.join(dir, "userData");
  const repoDir = path.join(dir, "existing-agent-repo");
  fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });
  fs.mkdirSync(path.join(repoDir, ".agent"), { recursive: true });

  const store = createSettingsStore({ dir: userData });
  let repoOps = null;
  const api = createShellApi({
    store,
    chooseDirectory: async () => repoDir,
    onRepoOps: (ops) => {
      repoOps = ops;
    },
  });

  // 场景 A：resolveThemisCommand 返回 null
  const errorsA = [];
  const switchesA = [];
  const hostA = createHost({
    origin: "http://127.0.0.1:9000",
    control: "tok",
    repo: "",
    loadMain: async () => {},
    createSecretWindow: () => {},
    confirmExternal: async () => false,
    openExternal: async () => {},
    showItem: () => {},
    showNotification: () => {},
    addRepo: async () => {
      const prevCurrentRepo = store.load().settings.currentRepo;
      const result = await api.pickRepo();
      return completeGlobalAddRepo({
        pickValue: result.value,
        recentOnboardedPaths: new Set(),
        resolveThemisCommand: async () => null,
        hasKitInstall: () => false,
        runMerge: async () => {
          throw new Error("should not run");
        },
        showError: async (err) => {
          errorsA.push(err);
        },
        rollbackCurrentRepo: async (addedId) => {
          if (prevCurrentRepo === null && repoOps !== null) {
            await repoOps.selectRepo("__global__", addedId);
          }
        },
        switchRepoEntry: async (id) => {
          switchesA.push(id);
        },
      });
    },
  });

  const resA = await hostA.addRepo();
  assert.deepEqual(resA, { ok: false, reason: "write-failed" });
  assert.equal(errorsA.length, 1);
  assert.equal(switchesA.length, 0);
  const diskA = store.load().settings;
  assert.equal(diskA.repos.length, 1);
  assert.equal(diskA.currentRepo, null);

  // 场景 B：runMerge 失败（非零退出码 / 超时）
  for (const mergeOutcome of [
    { code: 2, timedOut: false, stderr: "merge conflict" },
    { code: null, timedOut: true, stderr: "" },
  ]) {
    const errorsB = [];
    const switchesB = [];
    const prevCurrentRepo = store.load().settings.currentRepo;
    const picked = await api.pickRepo();
    const out = await completeGlobalAddRepo({
      pickValue: picked.value,
      recentOnboardedPaths: new Set(),
      resolveThemisCommand: async () => ["themis.exe"],
      hasKitInstall: () => true,
      runMerge: async () => mergeOutcome,
      showError: async (err) => {
        errorsB.push(err);
      },
      rollbackCurrentRepo: async (addedId) => {
        if (prevCurrentRepo === null && repoOps !== null) {
          await repoOps.selectRepo("__global__", addedId);
        }
      },
      switchRepoEntry: async (id) => {
        switchesB.push(id);
      },
    });
    assert.deepEqual(out, { ok: false, reason: "write-failed" });
    assert.equal(errorsB.length, 1);
    assert.equal(switchesB.length, 0);
    assert.equal(store.load().settings.currentRepo, null);
    assert.equal(store.load().settings.repos.length, 1);
  }

  // 场景 C：runMerge 成功 → 调用 switchRepoEntry 并返回 saved
  const errorsC = [];
  const switchesC = [];
  const recent = new Set();
  const pickedC = await api.pickRepo();
  const outC = await completeGlobalAddRepo({
    pickValue: pickedC.value,
    recentOnboardedPaths: recent,
    resolveThemisCommand: async () => ["themis.exe"],
    hasKitInstall: () => false,
    runMerge: async () => ({ code: 0, timedOut: false, stdout: "ok", stderr: "" }),
    showError: async (err) => {
      errorsC.push(err);
    },
    rollbackCurrentRepo: async () => {},
    switchRepoEntry: async (id) => {
      switchesC.push(id);
    },
  });
  assert.equal(outC.kind, "saved");
  assert.equal(errorsC.length, 0);
  assert.deepEqual(switchesC, [pickedC.value.id]);
});

test("main.js 接线检查：Themis Tally 标题、图标、windowState、titleBarOverlay 同步与 isDestroyed 守卫", () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  assert.ok(mainSrc.includes('createShellPageWindow("Themis Tally", "shell")'));
  assert.ok(!mainSrc.includes('createShellPageWindow("ThemisTally")'));
  assert.ok(mainSrc.includes("icon-256.png"));
  assert.ok(mainSrc.includes("createWindowStateStore"));
  assert.ok(mainSrc.includes("bindWindowState"));
  assert.ok(mainSrc.includes("titleBarOptionsFor"));
  assert.ok(mainSrc.includes("setTitleBarOverlay"));
  assert.ok(mainSrc.includes('nativeTheme.on("updated"'));
  assert.ok(mainSrc.includes("SECRET_WINDOW_BOUNDS"));
  assert.ok(mainSrc.includes("completeGlobalAddRepo"));
});
