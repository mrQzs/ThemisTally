"use strict";

const fs = require("node:fs");
const path = require("node:path");

const WINDOW_STATE_FILE = "window-state.json";
const TITLEBAR_OVERLAY_HEIGHT = 40;

const DARK_OVERLAY = Object.freeze({
  color: "#141A25",
  symbolColor: "#E8ECF2",
  height: TITLEBAR_OVERLAY_HEIGHT,
});

const LIGHT_OVERLAY = Object.freeze({
  color: "#FFFFFF",
  symbolColor: "#141A25",
  height: TITLEBAR_OVERLAY_HEIGHT,
});

const ROLE_DEFAULTS = Object.freeze({
  main: Object.freeze({ width: 1280, height: 800, minWidth: 960, minHeight: 600 }),
  shell: Object.freeze({ width: 1040, height: 720, minWidth: 760, minHeight: 560 }),
  settings: Object.freeze({ width: 980, height: 720, minWidth: 720, minHeight: 540 }),
});

const SECRET_WINDOW_BOUNDS = Object.freeze({
  width: 560,
  height: 480,
  minWidth: 440,
  minHeight: 380,
});

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isValidWorkArea(area) {
  return (
    isPlainObject(area) &&
    isFiniteNumber(area.x) &&
    isFiniteNumber(area.y) &&
    isFiniteNumber(area.width) &&
    isFiniteNumber(area.height) &&
    area.width > 0 &&
    area.height > 0
  );
}

function titleBarOverlayFor(theme, systemDark) {
  if (theme === "dark") return { ...DARK_OVERLAY };
  if (theme === "light") return { ...LIGHT_OVERLAY };
  return systemDark ? { ...DARK_OVERLAY } : { ...LIGHT_OVERLAY };
}

function titleBarOptionsFor(theme, systemDark, platform = process.platform) {
  if (platform === "win32") {
    return {
      titleBarStyle: "hidden",
      titleBarOverlay: titleBarOverlayFor(theme, systemDark),
    };
  }
  if (platform === "darwin") {
    return { titleBarStyle: "hiddenInset" };
  }
  return {};
}

function pickBestWorkArea(rect, areas) {
  let best = null;
  let bestIntersection = 0;
  for (const area of areas) {
    const interW = Math.max(0, Math.min(rect.x + rect.width, area.x + area.width) - Math.max(rect.x, area.x));
    const interH = Math.max(0, Math.min(rect.y + rect.height, area.y + area.height) - Math.max(rect.y, area.y));
    const intersection = interW * interH;
    if (intersection > bestIntersection) {
      bestIntersection = intersection;
      best = area;
    }
  }
  return best || areas[0];
}

function clampBounds(raw, defaults, workAreas) {
  const def = defaults || ROLE_DEFAULTS.main;
  const areas = Array.isArray(workAreas) ? workAreas.filter(isValidWorkArea) : [];

  let width = isPlainObject(raw) && isFiniteNumber(raw.width) && raw.width > 0 ? Math.round(raw.width) : def.width;
  let height = isPlainObject(raw) && isFiniteNumber(raw.height) && raw.height > 0 ? Math.round(raw.height) : def.height;
  width = Math.max(def.minWidth, width);
  height = Math.max(def.minHeight, height);

  const maximized = Boolean(isPlainObject(raw) && raw.maximized === true);
  const hasSavedPos = isPlainObject(raw) && isFiniteNumber(raw.x) && isFiniteNumber(raw.y);

  let x;
  let y;

  if (areas.length > 0) {
    const rawX = hasSavedPos ? Math.round(raw.x) : areas[0].x;
    const rawY = hasSavedPos ? Math.round(raw.y) : areas[0].y;
    const targetArea = hasSavedPos
      ? pickBestWorkArea({ x: rawX, y: rawY, width, height }, areas)
      : areas[0];

    const maxW = Math.max(def.minWidth, Math.round(targetArea.width));
    const maxH = Math.max(def.minHeight, Math.round(targetArea.height));
    width = Math.min(width, maxW);
    height = Math.min(height, maxH);

    if (hasSavedPos) {
      const minX = Math.round(targetArea.x);
      const minY = Math.round(targetArea.y);
      const maxX = Math.max(minX, Math.round(targetArea.x + targetArea.width) - width);
      const maxY = Math.max(minY, Math.round(targetArea.y + targetArea.height) - height);
      x = Math.min(Math.max(rawX, minX), maxX);
      y = Math.min(Math.max(rawY, minY), maxY);
    }
  } else if (hasSavedPos) {
    x = Math.round(raw.x);
    y = Math.round(raw.y);
  }

  const out = {
    width,
    height,
    minWidth: def.minWidth,
    minHeight: def.minHeight,
    maximized,
  };
  if (x !== undefined && y !== undefined) {
    out.x = x;
    out.y = y;
  }
  return out;
}

function windowOptionsFromState(state) {
  const opts = {
    width: state.width,
    height: state.height,
    minWidth: state.minWidth,
    minHeight: state.minHeight,
  };
  if (isFiniteNumber(state.x) && isFiniteNumber(state.y)) {
    opts.x = state.x;
    opts.y = state.y;
  }
  return opts;
}

function createWindowStateStore(options) {
  const opts = options || {};
  const dir = opts.dir;
  const fileName = typeof opts.fileName === "string" && opts.fileName.length > 0 ? opts.fileName : WINDOW_STATE_FILE;
  const filePath = path.join(dir, fileName);

  function readAll() {
    let raw;
    try {
      raw = fs.readFileSync(filePath, "utf8");
    } catch {
      return {};
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {};
    }
    if (!isPlainObject(parsed)) return {};
    const clean = {};
    for (const key of Object.keys(parsed)) {
      if (isPlainObject(parsed[key])) clean[key] = parsed[key];
    }
    return clean;
  }

  function loadRole(role, workAreas) {
    const defaults = ROLE_DEFAULTS[role] || ROLE_DEFAULTS.main;
    const all = readAll();
    const entry = isPlainObject(all[role]) ? all[role] : null;
    return clampBounds(entry, defaults, workAreas);
  }

  function saveRole(role, bounds) {
    if (typeof role !== "string" || role.length === 0) return false;
    if (!isPlainObject(bounds)) return false;
    if (
      !isFiniteNumber(bounds.x) ||
      !isFiniteNumber(bounds.y) ||
      !isFiniteNumber(bounds.width) ||
      !isFiniteNumber(bounds.height) ||
      bounds.width <= 0 ||
      bounds.height <= 0
    ) {
      return false;
    }

    const all = readAll();
    all[role] = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
      maximized: Boolean(bounds.maximized),
    };

    const data = `${JSON.stringify(all, null, 2)}\n`;
    const tmpPath = `${filePath}.tmp`;
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.writeFileSync(tmpPath, data);
      fs.renameSync(tmpPath, filePath);
    } catch (err) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
    return true;
  }

  return { dir, filePath, loadRole, saveRole };
}

function bindWindowState(win, role, store, options) {
  const opts = options || {};
  const debounceMs = isFiniteNumber(opts.debounceMs) && opts.debounceMs >= 0 ? opts.debounceMs : 200;
  let timer = null;
  let disposed = false;

  function captureAndSave() {
    if (disposed || win.isDestroyed()) return false;
    if (typeof win.isMinimized === "function" && win.isMinimized()) return false;
    const maximized = typeof win.isMaximized === "function" ? Boolean(win.isMaximized()) : false;
    const rect = maximized && typeof win.getNormalBounds === "function"
      ? win.getNormalBounds()
      : win.getBounds();
    if (
      !isPlainObject(rect) ||
      !isFiniteNumber(rect.x) ||
      !isFiniteNumber(rect.y) ||
      !isFiniteNumber(rect.width) ||
      !isFiniteNumber(rect.height) ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      return false;
    }
    try {
      return store.saveRole(role, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        maximized,
      });
    } catch {
      return false;
    }
  }

  function scheduleSave() {
    if (disposed) return;
    if (timer !== null) clearTimeout(timer);
    if (debounceMs === 0) {
      captureAndSave();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      captureAndSave();
    }, debounceMs);
  }

  function flushSave() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    return captureAndSave();
  }

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  win.on("resize", scheduleSave);
  win.on("move", scheduleSave);
  win.on("maximize", flushSave);
  win.on("unmaximize", flushSave);
  win.on("close", flushSave);
  win.on("closed", clearTimer);

  if (opts.initialState && opts.initialState.maximized && !win.isDestroyed() && typeof win.maximize === "function") {
    win.maximize();
  }

  function dispose() {
    disposed = true;
    clearTimer();
    if (typeof win.removeListener === "function") {
      win.removeListener("resize", scheduleSave);
      win.removeListener("move", scheduleSave);
      win.removeListener("maximize", flushSave);
      win.removeListener("unmaximize", flushSave);
      win.removeListener("close", flushSave);
      win.removeListener("closed", clearTimer);
    }
  }

  return { flush: flushSave, dispose };
}

module.exports = {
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
};
