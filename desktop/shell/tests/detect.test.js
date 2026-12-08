"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");

const realSpawn = cp.spawn;
const spawnCalls = [];
cp.spawn = function recordedSpawn(command, args, options) {
  spawnCalls.push({ command, args: Array.isArray(args) ? args.slice() : args, options });
  return realSpawn.apply(cp, arguments);
};

const detect = require("../src/detect.js");
const { KIT_VERSION_RE, VERSION_RE, runProcess, checkRepo, probeThemis, probeQuizs, detectThemisRuntime } = detect;

const NODE = process.execPath;
const FIXTURE = (name) => path.join(__dirname, "fixtures", name);
const ECHO = FIXTURE("fake-echo-argv.js");
const HANG = FIXTURE("fake-python-hang.js");
const KIT_VERSION = FIXTURE("fake-kit-version.js");
const KIT_VERSION_STDERR = FIXTURE("fake-kit-version-stderr.js");
const KIT_NO_VERSION = FIXTURE("fake-kit-no-version.js");
const KIT_FAIL = FIXTURE("fake-kit-fail.js");

const B = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t028-detect-")));

test.after(() => {
  cp.spawn = realSpawn;
  fs.rmSync(B, { recursive: true, force: true });
});

test("常量：版本号正则取 x.y.z", () => {
  assert.equal(KIT_VERSION_RE, VERSION_RE);
  assert.equal(KIT_VERSION_RE.exec("themis 2.12.0")[0], "2.12.0");
  assert.equal(KIT_VERSION_RE.exec("quizs 3.0.0 (abc123def456)")[0], "3.0.0");
  assert.equal(KIT_VERSION_RE.test("no digits here"), false);
});

test("runProcess：正常结束带回 code/stdout/stderr，参数原样到达（不经 shell）", async () => {
  spawnCalls.length = 0;
  const args = ["带空格 & echo hacked", "C:/path with space/x.js", "<>|", ";whoami"];
  const r = await runProcess(NODE, [ECHO, ...args], { timeoutMs: 15000 });
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.equal(r.timedOut, false);
  assert.equal(r.error, undefined);
  assert.deepEqual(JSON.parse(r.stdout), args, "经 shell 的话元字符会被解释掉");
  assert.equal(r.stderr, "err-line\n");
  assert.equal(spawnCalls.length, 1);
  const opts = spawnCalls[0].options || {};
  assert.equal(opts.shell, false, "spawn 必须 shell:false");
  assert.equal(opts.windowsHide, true, "spawn 必须 windowsHide:true");
  assert.deepEqual(opts.stdio, ["ignore", "pipe", "pipe"]);
});

test("runProcess：退出码非 0 原样带回", async () => {
  const r = await runProcess(NODE, [FIXTURE("fake-python-fail.js")], { timeoutMs: 15000 });
  assert.equal(r.code, 9009);
  assert.equal(r.timedOut, false);
});

test("runProcess：超时杀进程、回 timedOut:true 与 code:null", async () => {
  const t0 = Date.now();
  const r = await runProcess(NODE, [HANG], { timeoutMs: 400 });
  assert.equal(r.timedOut, true);
  assert.equal(r.code, null);
  assert.ok(Date.now() - t0 < 8000, "超时要按时限返回，不许挂住");
});

test("runProcess：进程起不来回 error 错误码", async () => {
  const r = await runProcess("t028-no-such-cmd-xyz", [], { timeoutMs: 8000 });
  assert.equal(r.code, null);
  assert.equal(r.timedOut, false);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  assert.equal(r.error, "ENOENT");
});

test("checkRepo：.git 目录 + .agent 目录 → ok", () => {
  const d = path.join(B, "repo-ok");
  fs.mkdirSync(path.join(d, ".git"), { recursive: true });
  fs.mkdirSync(path.join(d, ".agent"), { recursive: true });
  assert.equal(checkRepo(d), "ok");
});

test("checkRepo：.git 是文件（worktree）也算 → ok", () => {
  const d = path.join(B, "repo-file-git");
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, ".git"), "gitdir: ../elsewhere\n");
  fs.mkdirSync(path.join(d, ".agent"));
  assert.equal(checkRepo(d), "ok");
});

test("checkRepo：缺 .git、路径不存在 → not-git", () => {
  const d = path.join(B, "repo-no-git");
  fs.mkdirSync(path.join(d, ".agent"), { recursive: true });
  assert.equal(checkRepo(d), "not-git");
  assert.equal(checkRepo(path.join(B, "no-such-dir")), "not-git");
  assert.equal(checkRepo(""), "not-git");
});

test("checkRepo：.agent 缺失或是文件 → no-agent", () => {
  const d1 = path.join(B, "repo-no-agent");
  fs.mkdirSync(path.join(d1, ".git"), { recursive: true });
  assert.equal(checkRepo(d1), "no-agent");
  const d2 = path.join(B, "repo-agent-file");
  fs.mkdirSync(d2);
  fs.writeFileSync(path.join(d2, ".git"), "gitdir: x\n");
  fs.writeFileSync(path.join(d2, ".agent"), "not a dir");
  assert.equal(checkRepo(d2), "no-agent");
});

test("probeThemis / probeQuizs：stdout 与 stderr 取版本号、失败原因分明", async () => {
  assert.deepEqual(await probeThemis([NODE, KIT_VERSION], { timeoutMs: 15000 }), {
    ok: true,
    version: "2.12.0",
    path: NODE,
    command: [NODE, KIT_VERSION],
  });
  assert.deepEqual(await probeQuizs([NODE, KIT_VERSION_STDERR], { timeoutMs: 15000 }), {
    ok: true,
    version: "9.9.9",
    path: NODE,
    command: [NODE, KIT_VERSION_STDERR],
  });
  assert.deepEqual(await probeThemis([NODE, KIT_NO_VERSION], { timeoutMs: 15000 }), {
    ok: false,
    reason: "bad-output",
  });
  assert.deepEqual(await probeThemis([NODE, KIT_FAIL], { timeoutMs: 15000 }), {
    ok: false,
    reason: "kit-unusable",
  });
  assert.deepEqual(await probeQuizs([NODE, KIT_FAIL], { timeoutMs: 15000 }), {
    ok: false,
    reason: "runtime-unusable",
  });
  assert.deepEqual(await probeThemis([NODE, HANG], { timeoutMs: 400 }), {
    ok: false,
    reason: "timeout",
  });
  assert.deepEqual(await probeThemis(["t028-no-such-cmd-xyz"], { timeoutMs: 8000 }), {
    ok: false,
    reason: "no-command",
  });
  assert.deepEqual(await probeThemis([], { timeoutMs: 8000 }), {
    ok: false,
    reason: "no-command",
  });
});

test("detectThemisRuntime：发现 kitPath 下的 scripts/themis.exe 并返回 absolute command", async () => {
  const ext = path.join(B, "ext-kit");
  fs.mkdirSync(path.join(ext, "scripts"), { recursive: true });
  const fakeThemis = path.join(ext, "scripts", "themis.exe");
  const fakeQuizs = path.join(ext, "scripts", "quizs.exe");
  fs.writeFileSync(fakeThemis, "");
  fs.writeFileSync(fakeQuizs, "");

  const probeCalls = [];
  const res = await detectThemisRuntime({
    kitPath: ext,
    probeThemis: async (cmd) => {
      probeCalls.push(cmd);
      return { ok: true, version: "2.12.0", path: cmd[0], command: cmd };
    },
    probeQuizs: async (cmd) => ({ ok: true, version: "3.0.0", path: cmd[0], command: cmd }),
  });

  assert.equal(res.themis.status, "ok");
  assert.equal(res.themis.source, "external");
  assert.equal(res.themis.version, "2.12.0");
  assert.equal(path.resolve(res.themis.path), path.resolve(fakeThemis));
  assert.deepEqual(res.themis.command, [path.resolve(fakeThemis)]);
  assert.equal(res.runtime.status, "ok");
  assert.equal(res.runtime.version, "3.0.0");
  assert.equal(probeCalls.length, 1);
});

test("detectThemisRuntime：相对 kitPath → 返回绝对路径", async () => {
  const relDir = path.join(B, "kit-rel");
  fs.mkdirSync(path.join(relDir, "dist"), { recursive: true });
  const exe = path.join(relDir, "dist", "themis.exe");
  fs.writeFileSync(exe, "");
  const prev = process.cwd();
  process.chdir(B);
  try {
    const res = await detectThemisRuntime({
      kitPath: path.basename(relDir),
      probeThemis: async (cmd) => ({ ok: true, version: "2.12.0", path: cmd[0], command: cmd }),
      probeQuizs: async () => ({ ok: false, reason: "no-command" }),
    });
    assert.equal(res.themis.status, "ok");
    assert.ok(path.isAbsolute(res.themis.path));
    assert.equal(res.themis.path, path.resolve(exe));
  } finally {
    process.chdir(prev);
  }
});

test("子进程时限默认 10 秒", async () => {
  const t0 = Date.now();
  const r = await runProcess(NODE, [HANG]);
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 >= 9000, "不给 timeoutMs 时要用 10 秒");
});

test("runProcess：输出在退出之后才到（在 close 里取输出）", async () => {
  const r = await runProcess(NODE, [FIXTURE("fake-late-output.js")], { timeoutMs: 20000 });
  assert.equal(r.error, undefined, JSON.stringify(r));
  assert.equal(r.timedOut, false, JSON.stringify(r));
  assert.equal(r.code, 0, JSON.stringify(r));
  assert.ok(String(r.stdout).trim().length > 0);
});
