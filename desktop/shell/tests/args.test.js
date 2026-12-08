"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseShellArgs } = require("../src/args.js");

function makeDirs(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t025-args-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, "repo");
  const assets = path.join(base, "assets");
  const exe = path.join(base, "themis.exe");
  fs.mkdirSync(repo);
  fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, "index.html"), "");
  fs.writeFileSync(exe, "");
  return { base, repo, assets, exe };
}

test("缺两个必需项：按 repo、assets 次序用「、」连接", () => {
  const r = parseShellArgs([]);
  assert.equal(r.ok, false);
  assert.equal(r.error, "缺少必需参数：--repo、--assets");
});

test("缺一个必需项", () => {
  const r = parseShellArgs(["--repo", "r"]);
  assert.equal(r.ok, false);
  assert.equal(r.error, "缺少必需参数：--assets");
});

test("未知选项（含已移除的 --kit / --python）", () => {
  for (const flag of ["--foo", "--kit", "--python"]) {
    const r = parseShellArgs([flag, "x"]);
    assert.equal(r.ok, false);
    assert.equal(r.error, `未知参数：${flag}`);
  }
});

test("多余的位置参数", () => {
  const r = parseShellArgs(["--repo", "r", "--assets", "a", "extra-arg"]);
  assert.equal(r.ok, false);
  assert.equal(r.error, "不接受位置参数：extra-arg");
});

test("--repo 不是目录（不存在的路径）", (t) => {
  const d = makeDirs(t);
  const bad = path.join(d.base, "no-such-repo");
  const r = parseShellArgs(["--repo", bad, "--assets", d.assets]);
  assert.equal(r.ok, false);
  assert.equal(r.error, `--repo 不是目录：${path.resolve(bad)}`);
});

test("--repo 指向文件也算不是目录", (t) => {
  const d = makeDirs(t);
  const fileRepo = path.join(d.base, "file-repo");
  fs.writeFileSync(fileRepo, "x");
  const r = parseShellArgs(["--repo", fileRepo, "--assets", d.assets]);
  assert.equal(r.ok, false);
  assert.equal(r.error, `--repo 不是目录：${path.resolve(fileRepo)}`);
});

test("--assets 缺 index.html", (t) => {
  const d = makeDirs(t);
  const emptyAssets = path.join(d.base, "empty-assets");
  fs.mkdirSync(emptyAssets);
  const r = parseShellArgs(["--repo", d.repo, "--assets", emptyAssets]);
  assert.equal(r.ok, false);
  assert.equal(r.error, `--assets 下没有 index.html：${path.resolve(emptyAssets)}`);
});

test("--themis-exe 不是文件", (t) => {
  const d = makeDirs(t);
  const missing = path.join(d.base, "missing-themis.exe");
  const r = parseShellArgs(["--repo", d.repo, "--assets", d.assets, "--themis-exe", missing]);
  assert.equal(r.ok, false);
  assert.equal(r.error, `--themis-exe 不是文件：${path.resolve(missing)}`);
});

test("齐备最小项：默认 themisExe 为 null、transcripts 为 []", (t) => {
  const d = makeDirs(t);
  const r = parseShellArgs(["--repo", d.repo, "--assets", d.assets]);
  assert.deepEqual(r, {
    ok: true,
    value: {
      repo: path.resolve(d.repo),
      assets: path.resolve(d.assets),
      themisExe: null,
      transcripts: [],
    },
  });
});

test("完整参数：--themis-exe 与多条 --transcript 原样保留顺序", (t) => {
  const d = makeDirs(t);
  const r = parseShellArgs([
    "--repo", d.repo,
    "--assets", d.assets,
    "--themis-exe", d.exe,
    "--transcript", "C:\\logs\\a",
    "--transcript", "C:\\logs\\b",
  ]);
  assert.deepEqual(r, {
    ok: true,
    value: {
      repo: path.resolve(d.repo),
      assets: path.resolve(d.assets),
      themisExe: path.resolve(d.exe),
      transcripts: ["C:\\logs\\a", "C:\\logs\\b"],
    },
  });
});
