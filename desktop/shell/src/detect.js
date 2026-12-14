"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const KIT_VERSION_RE = /\d+\.\d+\.\d+/;
const VERSION_RE = KIT_VERSION_RE;
const DEFAULT_TIMEOUT_MS = 10000;

function timeoutOf(options) {
  const opts = options || {};
  return typeof opts.timeoutMs === "number" ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
}

function isFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

// 子进程一律不经 shell：参数原样到达，metacharacter 不会被解释
function runProcess(command, args, options) {
  const timeoutMs = timeoutOf(options);
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, {
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
      });
    } catch (err) {
      resolve({ code: null, stdout: "", stderr: "", timedOut: false, error: errorCodeOf(err) });
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        // 已经没了
      }
      resolve({ code: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: "", timedOut: false, error: errorCodeOf(err) });
    });
    // 在 close（管道关闭）里取输出：孙进程若继承了 stdout 并晚于本进程退出，
    // exit 到时 stdout 还没读完，close 才保证输出收全。
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut: false });
    });
  });
}

function errorCodeOf(err) {
  if (err && typeof err.code === "string") return err.code;
  return String((err && err.message) || err);
}

// 仓库只看文件系统：.git 目录或文件都算（worktree 与子模块是文件），.agent 必须是目录
function checkRepo(repoPath) {
  if (typeof repoPath !== "string" || repoPath.length === 0) return "not-git";
  let git;
  try {
    git = fs.statSync(path.join(repoPath, ".git"));
  } catch {
    return "not-git";
  }
  if (!git.isFile() && !git.isDirectory()) return "not-git";
  let agent;
  try {
    agent = fs.statSync(path.join(repoPath, ".agent"));
  } catch {
    return "no-agent";
  }
  if (!agent.isDirectory()) return "no-agent";
  return "ok";
}

async function probeVersion(commandArgs, options, failReason) {
  if (!Array.isArray(commandArgs) || commandArgs.length === 0) {
    return { ok: false, reason: "no-command" };
  }
  const result = await runProcess(commandArgs[0], [...commandArgs.slice(1), "--version"], {
    timeoutMs: timeoutOf(options),
  });
  if (result.error !== undefined) return { ok: false, reason: "no-command" };
  if (result.timedOut) return { ok: false, reason: "timeout" };
  if (result.code !== 0) return { ok: false, reason: failReason };
  const match = KIT_VERSION_RE.exec(`${result.stdout}\n${result.stderr}`);
  if (match === null) return { ok: false, reason: "bad-output" };
  return { ok: true, version: match[0], path: commandArgs[0], command: [...commandArgs] };
}

async function probeThemis(commandArgs, options) {
  return probeVersion(commandArgs, options, "kit-unusable");
}

async function probeQuizs(commandArgs, options) {
  return probeVersion(commandArgs, options, "runtime-unusable");
}

function themisCandidatesForTarget(target, bunExe) {
  if (typeof target !== "string" || target.length === 0) return [];
  if (isFile(target)) return [[path.resolve(target)]];
  if (!isDirectory(target)) return [];
  const root = path.resolve(target);
  const out = [];
  const exeNames = process.platform === "win32" ? ["themis.exe", "themis"] : ["themis", "themis.exe"];
  for (const dir of [root, path.join(root, "scripts"), path.join(root, "dist")]) {
    for (const name of exeNames) {
      const candidate = path.join(dir, name);
      if (isFile(candidate)) out.push([candidate]);
    }
  }
  const mainTs = path.join(root, "ts", "packages", "cli", "src", "main.ts");
  if (isFile(mainTs)) {
    out.push([bunExe || "bun", mainTs]);
  }
  return out;
}

function quizsCandidatesForTarget(target, bunExe) {
  if (typeof target !== "string" || target.length === 0) return [];
  if (isFile(target)) return [[path.resolve(target)]];
  if (!isDirectory(target)) return [];
  const root = path.resolve(target);
  const out = [];
  const exeNames = process.platform === "win32" ? ["quizs.exe", "quizs"] : ["quizs", "quizs.exe"];
  for (const dir of [root, path.join(root, "scripts"), path.join(root, "dist")]) {
    for (const name of exeNames) {
      const candidate = path.join(dir, name);
      if (isFile(candidate)) out.push([candidate]);
    }
  }
  const mainTs = path.join(root, "ts", "packages", "quizs-cli", "src", "main.ts");
  if (isFile(mainTs)) {
    out.push([bunExe || "bun", mainTs]);
  }
  return out;
}

async function detectThemisRuntime(options) {
  const opts = options || {};
  const timeoutMs = timeoutOf(opts);
  const probeThemisFn = typeof opts.probeThemis === "function" ? opts.probeThemis : probeThemis;
  const probeQuizsFn = typeof opts.probeQuizs === "function" ? opts.probeQuizs : probeQuizs;
  const bunExe = typeof opts.runtimePath === "string" && opts.runtimePath.length > 0
    ? opts.runtimePath
    : (process.env.THEMIS_BUN_EXE || "bun");

  const searchSpecs = [];
  if (typeof opts.serviceExe === "string" && opts.serviceExe.length > 0) {
    searchSpecs.push({ source: "repo", commands: [[path.resolve(opts.serviceExe)]], dir: path.dirname(path.resolve(opts.serviceExe)) });
  }
  if (typeof opts.themisExe === "string" && opts.themisExe.length > 0) {
    searchSpecs.push({ source: "external", commands: [[path.resolve(opts.themisExe)]], dir: path.dirname(path.resolve(opts.themisExe)) });
  }
  if (typeof opts.kitPath === "string" && opts.kitPath.length > 0) {
    searchSpecs.push({
      source: "external",
      commands: themisCandidatesForTarget(opts.kitPath, bunExe),
      dir: isFile(opts.kitPath) ? path.dirname(path.resolve(opts.kitPath)) : path.resolve(opts.kitPath),
    });
  }
  if (typeof opts.repoPath === "string" && opts.repoPath.length > 0) {
    searchSpecs.push({
      source: "repo",
      commands: themisCandidatesForTarget(opts.repoPath, bunExe),
      dir: path.resolve(opts.repoPath),
    });
  }
  if (!opts.kitPath && !opts.serviceExe && !opts.themisExe) {
    if (!opts.repoPath) {
      const workspaceRoot = path.resolve(__dirname, "..", "..", "..");
      const workspaceCandidates = themisCandidatesForTarget(workspaceRoot, bunExe);
      if (workspaceCandidates.length > 0) {
        searchSpecs.push({ source: "external", commands: workspaceCandidates, dir: workspaceRoot });
      }
    }
    const pathNames = process.platform === "win32" ? [["themis.exe"], ["themis"]] : [["themis"], ["themis.exe"]];
    searchSpecs.push({ source: "repo", commands: pathNames, dir: "" });
  }

  let themis = { status: "missing", source: opts.kitPath ? "external" : "repo", path: "", version: "", command: [] };
  let resolvedDir = "";
  for (const spec of searchSpecs) {
    for (const cmd of spec.commands) {
      const res = await probeThemisFn(cmd, { timeoutMs });
      if (res && res.ok) {
        const displayPath = cmd.length > 1 ? cmd[1] : (res.path || cmd[0]);
        themis = {
          status: "ok",
          source: spec.source,
          path: displayPath,
          version: res.version,
          command: res.command || cmd,
        };
        resolvedDir = spec.dir || path.dirname(displayPath);
        break;
      }
    }
    if (themis.status === "ok") break;
  }

  let runtime = { status: "missing", source: opts.runtimePath ? "custom" : "auto", path: "", version: "", command: [] };
  const quizsCommands = [];
  if (typeof opts.runtimePath === "string" && opts.runtimePath.length > 0) {
    quizsCommands.push({ source: "custom", cmd: [opts.runtimePath] });
  }
  if (resolvedDir) {
    for (const cmd of quizsCandidatesForTarget(resolvedDir, bunExe)) {
      quizsCommands.push({ source: "auto", cmd });
    }
  }
  for (const name of process.platform === "win32" ? ["quizs.exe", "quizs"] : ["quizs", "quizs.exe"]) {
    quizsCommands.push({ source: "auto", cmd: [name] });
  }
  for (const item of quizsCommands) {
    const res = await probeQuizsFn(item.cmd, { timeoutMs });
    if (res && res.ok) {
      const displayPath = item.cmd.length > 1 ? item.cmd[1] : (res.path || item.cmd[0]);
      runtime = {
        status: "ok",
        source: item.source,
        path: displayPath,
        version: res.version,
        command: res.command || item.cmd,
      };
      break;
    }
  }

  return { themis, runtime };
}

module.exports = {
  KIT_VERSION_RE,
  VERSION_RE,
  runProcess,
  checkRepo,
  probeThemis,
  probeQuizs,
  detectThemisRuntime,
};
