"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { serviceCommand, packagedServiceCommand } = require("../src/service.js");
const { createShellApi } = require("../src/shellapi.js");
const { createSettingsStore } = require("../src/settings.js");

const tempDirs = [];
test.after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("serviceCommand & packagedServiceCommand emit --global for __global__ while keeping --repo for repos", () => {
  const devGlobal = serviceCommand({
    exe: ["bun", "ts/packages/cli/src/main.ts"],
    repo: "__global__",
    assets: "C:/Assets",
    transcripts: ["t1"],
  });
  assert.deepEqual(devGlobal, [
    "bun",
    "ts/packages/cli/src/main.ts",
    "ui",
    "--global",
    "--desktop",
    "--assets",
    "C:/Assets",
    "--transcript",
    "t1",
  ]);
  assert.ok(!devGlobal.includes("--repo"));

  const devRepo = serviceCommand({
    exe: "themis.exe",
    repo: "C:/Repo",
    assets: "C:/Assets",
    transcripts: [],
  });
  assert.deepEqual(devRepo, ["themis.exe", "ui", "--repo", "C:/Repo", "--desktop", "--assets", "C:/Assets"]);

  const pkgGlobal = packagedServiceCommand({
    exe: "C:/App/resources/service/themis.exe",
    repo: "__global__",
    assets: "C:/App/assets",
    transcripts: [],
  });
  assert.deepEqual(pkgGlobal, [
    "C:/App/resources/service/themis.exe",
    "ui",
    "--global",
    "--desktop",
    "--assets",
    "C:/App/assets",
  ]);
  assert.ok(!pkgGlobal.includes("--repo"));

  const pkgRepo = packagedServiceCommand({
    exe: "C:/App/resources/service/themis.exe",
    repo: "D:/Projects/my-repo",
    assets: "C:/App/assets",
    transcripts: [],
  });
  assert.deepEqual(pkgRepo, [
    "C:/App/resources/service/themis.exe",
    "ui",
    "--repo",
    "D:/Projects/my-repo",
    "--desktop",
    "--assets",
    "C:/App/assets",
  ]);
});

test("shellapi startService('__global__') succeeds without failing 'unknown-repo' and onboardRepo triggers on no-agent repo", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tt-shell-global-"));
  tempDirs.push(root);
  const userData = path.join(root, "userData");
  const repoWithoutAgent = path.join(root, "no-agent-repo");
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(path.join(repoWithoutAgent, ".git"), { recursive: true });

  const store = createSettingsStore({ dir: userData });
  const startedCalls = [];
  const onboardedPaths = [];

  const api = createShellApi({
    store,
    assets: path.join(root, "assets"),
    serviceExe: "C:/fake/themis.exe",
    chooseDirectory: async () => repoWithoutAgent,
    onboardRepo: async (chosenPath) => {
      onboardedPaths.push(chosenPath);
      fs.mkdirSync(path.join(chosenPath, ".agent"), { recursive: true });
      fs.writeFileSync(path.join(chosenPath, ".agent", "dispatch.config.json"), "{}", "utf8");
      return { ok: true };
    },
    service: {
      state: () => ({ kind: "idle" }),
      start: async (arg) => {
        startedCalls.push(arg);
        return { ok: true, value: null };
      },
      subscribe: () => () => {},
    },
  });

  // 1. startService("__global__") succeeds even with zero configured repos
  const globalRes = await api.startService("__global__");
  assert.deepEqual(globalRes, { ok: true, value: null });
  assert.equal(startedCalls.length, 1);
  assert.equal(startedCalls[0].repo, "__global__");
  assert.ok(startedCalls[0].command.includes("--global"));
  assert.ok(!startedCalls[0].command.includes("--repo"));
  assert.equal(onboardedPaths.length, 0);

  // 2. Non-existent normal repo id still fails with unknown-repo
  const badRes = await api.startService("nonexistent-repo-id");
  assert.deepEqual(badRes, { ok: false, reason: "unknown-repo" });

  // 3. pickRepo on a git repo without .agent triggers onboardRepo
  const picked = await api.pickRepo();
  assert.equal(picked.ok, true);
  assert.equal(picked.value.kind, "saved");
  assert.deepEqual(onboardedPaths, [repoWithoutAgent]);

  // 4. Verify selectRepo("__global__") clears currentRepo cleanly and rejects duplicate "__global__"
  let repoOps = null;
  const apiSwitch = createShellApi({
    store,
    assets: path.join(root, "assets"),
    serviceExe: "C:/fake/themis.exe",
    onRepoOps: (handed) => {
      repoOps = handed;
    },
  });
  assert.ok(repoOps && typeof repoOps.selectRepo === "function");
  const dupGlobal = await repoOps.selectRepo("__global__", "__global__", Date.now());
  assert.deepEqual(dupGlobal, { ok: false, reason: "current-repo" });
  const toGlobal = await repoOps.selectRepo("__global__", "some-repo-id", Date.now());
  assert.deepEqual(toGlobal, { ok: true });
  const afterState = await apiSwitch.getState();
  assert.equal(afterState.ok, true);
  assert.equal(afterState.value.settings.currentRepo, null);

  // 5. Verify desktop/shell/main.js wires --merge-global and __global__ switchback
  const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  assert.match(mainSrc, /"--merge-global",\s*"prefer-global"/u);
  assert.match(mainSrc, /"--merge-global",\s*mergeMode/u);
  assert.match(mainSrc, /if\s*\(\s*id\s*===\s*"__global__"\s*\)/u);
  assert.match(mainSrc, /api\.startService\(\s*"__global__"\s*\)/u);
});
