"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { shellAssetsRoot, serviceProgramPath } = require("../src/paths.js");

const SHELL_DIR = __dirname.endsWith("tests") ? path.join(__dirname, "..") : __dirname;

test("开发态：shellAssetsRoot 与原式逐字相同", () => {
  for (const dirname of ["C:\\app\\resources\\app.asar", "D:\\x y\\desktop\\shell", "/opt/themis/shell"]) {
    assert.equal(shellAssetsRoot({ isPackaged: false, resourcesPath: "C:\\res", dirname }), path.join(dirname, "..", "web", "dist"));
  }
  assert.equal(
    shellAssetsRoot({ isPackaged: false, resourcesPath: "R:\\res", dirname: SHELL_DIR }),
    path.join(SHELL_DIR, "..", "web", "dist"),
  );
  assert.equal(shellAssetsRoot({ resourcesPath: "C:\\res", dirname: "D:\\sh" }), path.join("D:\\sh", "..", "web", "dist"));
});

test("打包态：shellAssetsRoot 取 resources/web", () => {
  const resourcesPath = "C:\\Program Files\\Themis Tally\\resources";
  assert.equal(
    shellAssetsRoot({ isPackaged: true, resourcesPath, dirname: "C:\\anywhere" }),
    path.join(resourcesPath, "web"),
  );
});

test("serviceProgramPath：打包态 resources/service/themis-ui.exe，开发态空串", () => {
  const resourcesPath = "C:\\Program Files\\Themis Tally\\resources";
  assert.equal(
    serviceProgramPath({ isPackaged: true, resourcesPath }),
    path.join(resourcesPath, "service", "themis-ui.exe"),
  );
  assert.equal(serviceProgramPath({ isPackaged: false, resourcesPath }), "");
  assert.equal(serviceProgramPath({ resourcesPath }), "");
});
