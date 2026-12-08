"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { serviceProgramPath } = require("../src/paths.js");

test("serviceProgramPath：非打包态固定返回空串", () => {
  assert.equal(serviceProgramPath(), "");
  assert.equal(serviceProgramPath({ isPackaged: false, resourcesPath: "C:/Program Files/Themis Tally/resources" }), "");
});

test("serviceProgramPath：打包态返回 <resourcesPath>/service/themis.exe", () => {
  const resourcesPath = path.join("C:", "Program Files", "Themis Tally", "resources");
  assert.equal(
    serviceProgramPath({ isPackaged: true, resourcesPath }),
    path.join(resourcesPath, "service", "themis.exe"),
  );
});
