import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { PyOut } from "@themis/base/pyfmt";
import { type PyDict, loads } from "@themis/base/pyjson";
import { configErrors } from "@themis/config/roles-check";
import { readLocal } from "@themis/config/roles-local";
import { Hub } from "@themis/hub/mailbox";
import { OWNER } from "@themis/hub/constants";
import { runInstallCommand } from "../src/install.ts";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("themis install full auto-configuration", () => {
  it("auto-configures Quizs 7-role dispatch.config.json, dispatch.local.json, AGENTS.md append, .gitignore, skills, and Hub mailbox", () => {
    const repo = mkdtempSync(join(tmpdir(), "tt-auto-install-"));
    const isolatedConfigHome = mkdtempSync(join(tmpdir(), "tt-auto-global-"));
    tempDirs.push(repo, isolatedConfigHome);

    const init = spawnSync("git", ["init"], { cwd: repo, windowsHide: true });
    expect(init.status).toBe(0);

    // Pre-existing project AGENTS.md (like D:\Code\TalarisEmail\AGENTS.md)
    const customAgents = "# TalarisEmail Rules\n\n- Keep custom domain rules intact.\n";
    writeFileSync(join(repo, "AGENTS.md"), customAgents, "utf8");

    const lines: string[] = [];
    const errs: string[] = [];
    const out = {
      print: (s = "") => lines.push(s),
      printErr: (s = "") => errs.push(s),
      flush: () => {},
    } as unknown as PyOut;

    const code = runInstallCommand("install", repo, false, out, { configHome: isolatedConfigHome });
    expect(errs).toEqual([]);
    expect(code).toBe(0);

    // 1. Pre-existing AGENTS.md preserved + missing TT sections appended
    const mergedAgents = readFileSync(join(repo, "AGENTS.md"), "utf8");
    expect(mergedAgents.startsWith(customAgents)).toBe(true);
    expect(mergedAgents).toContain("## 角色判定");
    expect(mergedAgents).toContain("## 通用工程要求");

    // 2. Skills & executables installed
    expect(existsSync(join(repo, ".agents", "skills", "plan-task", "SKILL.md"))).toBe(true);
    expect(existsSync(join(repo, ".claude", "skills", "plan-task", "SKILL.md"))).toBe(true);
    const quizsBin = process.platform === "win32" ? "quizs.exe" : "quizs";
    const themisBin = process.platform === "win32" ? "themis.exe" : "themis";
    expect(existsSync(join(repo, "scripts", quizsBin))).toBe(true);
    expect(existsSync(join(repo, "scripts", themisBin))).toBe(true);

    // 3. .gitignore ignores local state, mailbox, broker control.db, and large binaries
    for (const ignoredRel of [
      ".agent/dispatch.local.json",
      ".agent/mailbox/ledger/state.json",
      ".agent/broker/objects",
      ".agent/control.db",
      `scripts/${themisBin}`,
    ]) {
      const chk = spawnSync("git", ["check-ignore", "-q", "--", ignoredRel], { cwd: repo, windowsHide: true });
      expect(chk.status).toBe(0);
    }

    // 4. .agent/dispatch.config.json passes configErrors with 0 errors, pre-wires quizs runtime, and starts clean without legacy preset profiles
    const cfgRaw = readFileSync(join(repo, ".agent", "dispatch.config.json"), "utf8");
    const cfgParsed = loads(cfgRaw) as PyDict;
    expect(configErrors(cfgParsed)).toEqual([]);
    const cfgJson = JSON.parse(cfgRaw);
    expect(cfgJson.runtimes?.quizs?.adapter).toBe("quizs");
    expect(Object.keys(cfgJson.profiles ?? {})).toEqual([]);
    expect(Object.keys(cfgJson.hub_roles ?? {})).toEqual([]);
    expect(Object.keys(cfgJson.roles ?? {})).toEqual([]);

    // 5. .agent/dispatch.local.json binds quizs runtime cleanly with 0 errors/warnings
    const localRead = readLocal({ root: repo, agentDir: join(repo, ".agent") }, cfgParsed as any);
    expect(localRead.errors).toEqual([]);
    expect(localRead.warnings).toEqual([]);
    expect(localRead.commands?.get("quizs")).toEqual([join(repo, "scripts", quizsBin)]);

    // 6. Hub mailbox & Broker state initialized
    const hub = new Hub(repo);
    expect(existsSync(join(repo, ".agent", "mailbox", "ledger"))).toBe(true);
    expect(existsSync(hub.inbox(OWNER, "new"))).toBe(true);
    expect(existsSync(join(repo, ".agent", "broker"))).toBe(true);
  });
});
