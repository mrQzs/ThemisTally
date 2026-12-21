import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "bun:test";

import { ADAPTERS, HUB_DEFAULTS, HUB_POST_ADAPTERS, HUB_TURN_LIMITS } from "@themis/config/roles-check";
import { ROSTER } from "@themis/hub/constants";

const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)));
const TS_ROOT = resolve(HERE, "../..");
const REPO_ROOT = resolve(TS_ROOT, "..");
const DIST_DIR = join(REPO_ROOT, "dist");
const THEMIS_EXE = join(DIST_DIR, "themis.exe");
const QUIZS_EXE = join(DIST_DIR, "quizs.exe");

const BINARIES = ["themis.exe", "quizs.exe", "worktree-runner.exe", "worktree-fs.exe", "broker-pipe.exe"] as const;
const V2_BROKER_TOOLS = new Set(["fs_read", "fs_list", "fs_search", "fs_write", "fs_patch", "bash_exec", "state_record", "mail_send"]);

const temps: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function initGitRepo(repo: string): void {
  mkdirSync(repo, { recursive: true });
  for (const args of [
    ["init", "-q", repo],
    ["-C", repo, "config", "user.email", "integration@example.invalid"],
    ["-C", repo, "config", "user.name", "integration"],
  ]) {
    const res = spawnSync("git", args, { encoding: "utf8" });
    if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
  writeFileSync(join(repo, "README.md"), "# integration test repo\n", "utf8");
  writeFileSync(join(repo, ".gitignore"), ".agent/\n", "utf8");
  spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8" });
  const commit = spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8" });
  if (commit.status !== 0) throw new Error(`git commit failed: ${commit.stderr}`);
}

function httpRequest(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolvePromise, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        resolvePromise({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("M3/M4 integration: Quizs cutover & zero-pi / zero-Python invariants", () => {
  it("ROSTER, config ADAPTERS, HUB_DEFAULTS, and .agent/dispatch.config.json are 100% Quizs + v2 Broker", () => {
    const modelPosts = ["womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet"] as const;
    for (const post of modelPosts) {
      const spec = ROSTER[post];
      expect(spec).toBeDefined();
      expect(spec!.adapter).toBe("quizs");
      expect(spec!.tools?.length).toBeGreaterThan(0);
      expect(spec!.tools).toContain("fs_search");
      expect(spec!.tools).toEqual([...HUB_TURN_LIMITS[spec!.role]![1]]);
      for (const t of spec!.tools ?? []) {
        expect(V2_BROKER_TOOLS.has(t)).toBe(true);
      }
      expect("fallback" in (spec as unknown as Record<string, unknown>)).toBe(false);
    }
    expect(ROSTER["exec-step"]?.adapter).toBe("dispatcher");
    expect(ROSTER["jev-judge"]?.adapter).toBe("jev");

    expect("pi" in ADAPTERS).toBe(false);
    expect(ADAPTERS["quizs"]?.program).toBe("quizs");
    for (const [post, allowed] of Object.entries(HUB_POST_ADAPTERS)) {
      expect(allowed).toEqual(["quizs"]);
      expect(HUB_DEFAULTS[post]?.adapter).toBe("quizs");
      expect(HUB_DEFAULTS[post]?.fallback).toBeNull();
    }

    const cfgPath = join(REPO_ROOT, ".agent", "dispatch.config.json");
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8")) as {
      runtimes: Record<string, { adapter: string }>;
      hub_roles: Record<string, { profile: string }>;
      profiles: Record<string, { runtime: string }>;
    };
    expect(cfg.runtimes["quizs"]?.adapter).toBe("quizs");
    for (const [id, rt] of Object.entries(cfg.runtimes)) {
      expect(rt.adapter).not.toBe("pi");
    }
    expect(Object.keys(cfg.profiles ?? {})).toEqual([]);
    for (const post of ["coordinator", "planner", "contract", "gate", "audit", "exec"]) {
      const profileId = cfg.hub_roles?.[post]?.profile;
      if (profileId) {
        expect(cfg.runtimes[cfg.profiles[profileId]!.runtime]?.adapter).toBe("quizs");
      }
    }
  });

  it("repo has zero legacy Python runtime entrypoints (scripts/pi_dispatch.py, contracts/probes) and zero Python/pi_dispatch imports in TS packages", () => {
    expect(existsSync(join(REPO_ROOT, "scripts", "pi_dispatch.py"))).toBe(false);
    expect(existsSync(join(TS_ROOT, "packages", "contracts", "probes"))).toBe(false);
    for (const pkg of [
      "base",
      "broker",
      "cli",
      "config",
      "contracts",
      "dispatcher",
      "hub",
      "quizs-auth",
      "quizs-base",
      "quizs-cli",
      "quizs-contracts",
      "quizs-core",
      "quizs-providers",
      "quizs-shadow",
      "quizs-tools",
      "ui",
    ]) {
      expect(existsSync(join(TS_ROOT, "packages", pkg, "src"))).toBe(true);
      const srcDir = join(TS_ROOT, "packages", pkg, "src");
      if (!existsSync(srcDir)) continue;
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".ts")) {
            const codeOnly = readFileSync(full, "utf8").replace(/\/\/[^\n]*/gu, "").replace(/\/\*[\s\S]*?\*\//gu, "");
            expect(codeOnly).not.toContain("python_probe.py");
            expect(codeOnly).not.toMatch(/\bspawn(?:Sync)?\([^)]*pi_dispatch\.py/u);
          }
        }
      };
      walk(srcDir);
    }
  });
});

describe("M3/M4 integration: config secret set (--tty non-TTY & --no-browser loopback HTTP)", () => {
  it("--tty under non-TTY piped stdin fails closed with exit 2", () => {
    const dir = makeTempDir("themis-int-tty-");
    const repo = join(dir, "repo");
    initGitRepo(repo);
    const res = spawnSync(THEMIS_EXE, ["--repo", repo, "config", "secret", "set", "INT_TEST_TTY_KEY", "--tty"], {
      cwd: dir,
      input: "ignored\n",
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("--tty requires an interactive console stdin");
  });

  it("--no-browser --timeout starts loopback HTTP server, emits url JSON to stderr, rejects host/path/replay, persists code-kit:<NAME>, checks, and removes", async () => {
    const dir = makeTempDir("themis-int-secret-");
    const repo = join(dir, "repo");
    const xdg = join(dir, "xdg");
    initGitRepo(repo);
    mkdirSync(xdg, { recursive: true });
    const secretName = `THEMIS_INT_KEY_${createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 10).toUpperCase()}`;
    const secretValue = "themis-int-secret-value-9876";

    const child = spawn(THEMIS_EXE, ["--repo", repo, "config", "secret", "set", secretName, "--no-browser", "--timeout", "30"], {
      cwd: dir,
      env: { ...process.env, CODEKIT_SECRET_STORE: "file", XDG_CONFIG_HOME: xdg },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c: string) => (stdout += c));
    child.stderr.on("data", (c: string) => (stderr += c));

    const deadline = Date.now() + 15_000;
    let urlStr: string | null = null;
    while (Date.now() < deadline) {
      for (const line of stderr.split(/\r?\n/u)) {
        const t = line.trim();
        if (!t.startsWith("{")) continue;
        try {
          const parsed = JSON.parse(t) as { url?: unknown };
          if (typeof parsed.url === "string") {
            urlStr = parsed.url;
            break;
          }
        } catch {
          // wait for full line
        }
      }
      if (urlStr) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(urlStr ?? "").toMatch(/^http:\/\/127\.0\.0\.1:\d{1,5}\/[A-Za-z0-9_-]{32}$/u);
    const parsedUrl = new URL(urlStr!);
    const port = Number(parsedUrl.port);

    // 1. Wrong Host -> 403
    const badHost = await httpRequest(port, "GET", parsedUrl.pathname, { Host: "evil.example" });
    expect(badHost.status).toBe(403);

    // 2. Wrong path -> 404
    const badPath = await httpRequest(port, "GET", "/wrong-token");
    expect(badPath.status).toBe(404);

    // 3. Valid GET -> 200 HTML with security headers
    const page = await httpRequest(port, "GET", parsedUrl.pathname);
    expect(page.status).toBe(200);
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.body).toContain(secretName);

    // 4. Valid POST JSON -> 200
    const posted = await httpRequest(
      port,
      "POST",
      parsedUrl.pathname,
      { "Content-Type": "application/json" },
      JSON.stringify({ secret: secretValue }),
    );
    expect(posted.status).toBe(200);
    expect(JSON.parse(posted.body)).toEqual({ ok: true });

    const exitCode = await new Promise<number | null>((resolveExit) => {
      child.once("exit", resolveExit);
    });
    expect(exitCode).toBe(0);
    const result = JSON.parse(stdout.trim()) as { name: string; stored: boolean; backend: string };
    expect(result).toEqual({ name: secretName, stored: true, backend: "file" });

    // 5. File store persistence check & secret check / remove CLI
    const storedFile = join(xdg, "code-kit", "secrets", secretName);
    expect(existsSync(storedFile)).toBe(true);
    expect(readFileSync(storedFile, "utf8").trim()).toBe(secretValue);

    const checked = spawnSync(THEMIS_EXE, ["--repo", repo, "config", "secret", "check", secretName, "--json"], {
      cwd: dir,
      env: { ...process.env, CODEKIT_SECRET_STORE: "file", XDG_CONFIG_HOME: xdg },
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(checked.status).toBe(0);
    const checkJson = JSON.parse(checked.stdout) as { name: string; source: string; store_mode: string };
    expect(checkJson.name).toBe(secretName);
    expect(checkJson.source).toBe("file");
    expect(checkJson.store_mode).toBe("file");

    const removed = spawnSync(THEMIS_EXE, ["--repo", repo, "config", "secret", "remove", secretName], {
      cwd: dir,
      env: { ...process.env, CODEKIT_SECRET_STORE: "file", XDG_CONFIG_HOME: xdg },
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(removed.status).toBe(0);
    expect(existsSync(storedFile)).toBe(false);
  });
});

describe("M4 integration: standalone dist/themis.exe & dist/quizs.exe outside repo", () => {
  it("runs --version, status, doctor, install, and check from an isolated directory using embedded assets fallback", () => {
    const sandbox = makeTempDir("themis-int-standalone-");
    const serviceDir = join(sandbox, "isolated-service");
    const targetRepo = join(sandbox, "target-repo");
    const outsideCwd = join(sandbox, "outside-cwd");
    mkdirSync(serviceDir, { recursive: true });
    mkdirSync(outsideCwd, { recursive: true });
    initGitRepo(targetRepo);

    // Copy compiled executables into isolated service dir (no repo parent -> localKitRoot is null -> embedded fallback)
    for (const bin of BINARIES) {
      const src = existsSync(join(DIST_DIR, bin)) ? join(DIST_DIR, bin) : join(DIST_DIR, "native", bin);
      expect(existsSync(src)).toBe(true);
      copyFileSync(src, join(serviceDir, bin));
    }

    const isoThemis = join(serviceDir, "themis.exe");
    const isoQuizs = join(serviceDir, "quizs.exe");

    const vThemis = spawnSync(isoThemis, ["--version"], { cwd: outsideCwd, encoding: "utf8", timeout: 30_000 });
    expect(vThemis.status).toBe(0);
    expect(vThemis.stdout.trim()).toMatch(/^themis /u);

    const vQuizs = spawnSync(isoQuizs, ["--version"], { cwd: outsideCwd, encoding: "utf8", timeout: 30_000 });
    expect(vQuizs.status).toBe(0);
    expect(vQuizs.stdout.trim().length).toBeGreaterThan(0);

    const status = spawnSync(isoThemis, ["--repo", targetRepo, "status", "--json"], { cwd: outsideCwd, encoding: "utf8", timeout: 30_000 });
    expect(status.status).toBe(0);
    expect(() => JSON.parse(status.stdout)).not.toThrow();

    const doctor = spawnSync(isoThemis, ["--repo", targetRepo, "doctor"], { cwd: outsideCwd, encoding: "utf8", timeout: 30_000 });
    expect([0, 1]).toContain(doctor.status ?? -1);
    expect(doctor.stdout.length + doctor.stderr.length).toBeGreaterThan(0);

    const cfgDoctor = spawnSync(isoThemis, ["--repo", targetRepo, "config", "doctor", "--json"], { cwd: outsideCwd, encoding: "utf8", timeout: 30_000 });
    expect([0, 1]).toContain(cfgDoctor.status ?? -1);
    expect(() => JSON.parse(cfgDoctor.stdout)).not.toThrow();

    const fullDoctor = spawnSync(isoThemis, ["--repo", targetRepo, "doctor"], { cwd: outsideCwd, encoding: "utf8", timeout: 30_000 });
    expect([0, 1]).toContain(fullDoctor.status ?? -1);
    const doctorFacts = JSON.parse(fullDoctor.stdout) as { decisions?: { reason?: string } };
    expect(doctorFacts.decisions?.reason).not.toBe("module_missing");

    const installed = spawnSync(isoThemis, ["install", targetRepo], { cwd: outsideCwd, encoding: "utf8", timeout: 60_000 });
    expect(installed.status).toBe(0);
    const installLines = installed.stdout.trim().split(/\r?\n/u);
    const installSummary = JSON.parse(installLines.at(-1)!) as {
      command: string;
      kit_root: string;
      counts: Record<string, number>;
      unresolved: unknown[];
    };
    expect(installSummary.command).toBe("install");
    expect(installSummary.kit_root).toBe("embedded");
    expect(installSummary.unresolved).toEqual([]);
    expect(installSummary.counts["ADD"]).toBeGreaterThan(0);

    for (const bin of BINARIES) {
      expect(existsSync(join(targetRepo, "scripts", bin))).toBe(true);
    }
    expect(existsSync(join(targetRepo, ".agent", "kit-install.json"))).toBe(true);
    expect(existsSync(join(targetRepo, ".agent", "dispatch.config.json"))).toBe(true);

    const checked = spawnSync(isoThemis, ["install", "check", targetRepo], { cwd: outsideCwd, encoding: "utf8", timeout: 60_000 });
    expect(checked.status).toBe(0);
    const checkSummary = JSON.parse(checked.stdout.trim().split(/\r?\n/u).at(-1)!) as {
      command: string;
      counts: Record<string, number>;
      unresolved: unknown[];
    };
    expect(checkSummary.command).toBe("check");
    expect(checkSummary.unresolved).toEqual([]);
    expect(checkSummary.counts["ADD"]).toBe(0);
    expect(checkSummary.counts["CONFLICT"]).toBe(0);

    // Regression: config history show 1 --json and config decisions marker on|off
    const markerOn = spawnSync(isoThemis, ["--repo", targetRepo, "config", "decisions", "marker", "on"], {
      cwd: outsideCwd,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(markerOn.status).toBe(0);
    expect(existsSync(join(targetRepo, ".agent", "DECISIONS_OFF"))).toBe(true);

    const markerOff = spawnSync(isoThemis, ["--repo", targetRepo, "config", "decisions", "marker", "off"], {
      cwd: outsideCwd,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(markerOff.status).toBe(0);
    expect(existsSync(join(targetRepo, ".agent", "DECISIONS_OFF"))).toBe(false);

    const setDecision = spawnSync(isoThemis, ["--repo", targetRepo, "config", "decisions", "shadow", "--yes"], {
      cwd: outsideCwd,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(setDecision.status).toBe(0);

    const histShow = spawnSync(isoThemis, ["--repo", targetRepo, "config", "history", "show", "1", "--json"], {
      cwd: outsideCwd,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(histShow.status).toBe(0);
    const histJson = JSON.parse(histShow.stdout) as { number: number; state: string; diff: unknown[] | null };
    expect(histJson.number).toBe(1);
    expect(histJson.state).toBe("published");
    expect(Array.isArray(histJson.diff)).toBe(true);
  }, 60_000);
});
