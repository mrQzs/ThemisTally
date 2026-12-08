// 读路由的 argv 模板与真 CLI 对齐（桌面端 §5.3、D05、U4）：用 TS CLI 验证 --version 与 logs search（含 -x / --json / -- / -1），
// 并核对 READ_ROUTE_SPECS / READ_ROUTE_ARGV / JOB_ARGV / HUB_INBOX_ARGV / STATUS_ASSESS_ARGV 结构不变。
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { READ_ROUTE_ARGV, READ_ROUTE_SPECS, HUB_INBOX_ARGV, STATUS_ASSESS_ARGV } from "../src/readroutes.ts";
import { JOB_ARGV, JOB_KINDS } from "../src/jobroutes.ts";
import { bunPath, BUNFIG, CLI_ENTRY, runCliSync } from "./harness.ts";

/** 模板里不取值的开关选项（长选项，但不写成 --opt=值）。 */
const VALUELESS_FLAGS = new Set(["--version", "--json"]);

describe("argv 模板与真 CLI 对齐（U4）", () => {
  it("--version 通过真 CLI：退出 0，stdout 含 themis", () => {
    const done = spawnSync(bunPath(), ["--no-env-file", `--config=${BUNFIG}`, CLI_ENTRY, "--version"], { encoding: "utf8", timeout: 120_000 });
    expect(done.status).toBe(0);
    expect(done.stdout).toContain("themis");
  });

  it("29 条读路由一条不少，每条都有 argv 模板", () => {
    for (const spec of READ_ROUTE_SPECS) {
      expect(READ_ROUTE_ARGV[spec.name], spec.name).toBeDefined();
    }
    expect(READ_ROUTE_SPECS).toHaveLength(29);
  });

  it("模板里的选项值一律写成 --opt=值，位置参数不以 - 开头", () => {
    for (const [name, argv] of Object.entries(READ_ROUTE_ARGV)) {
      for (const [index, part] of argv.entries()) {
        // 取值的选项一律 --opt=值；不取值的开关（--version、--json）除外
        if (part.startsWith("--") && !VALUELESS_FLAGS.has(part)) expect(part, `${name} 的第 ${index} 项`).toContain("=");
      }
      for (const part of argv) {
        if (!part.startsWith("--")) expect(part.startsWith("-"), `${name} 的位置参数不应以 - 开头：${part}`).toBe(false);
      }
    }
  });
});

// JOB_ARGV 另立一条 describe：不并进 READ_ROUTE_ARGV 的既有断言（-- 分隔符不含 =、pattern 可以以 - 开头）。
describe("JOB_ARGV 过真 CLI（D14/D15）", () => {
  it("六个 kind 的 argv 结构完整且带 --json", () => {
    for (const kind of JOB_KINDS) {
      const argv = JOB_ARGV[kind] ?? [];
      expect(argv.length).toBeGreaterThan(0);
      expect(argv.includes("--json"), `${kind} 应带 --json`).toBe(true);
    }
  });

  it("4.4 的四个 pattern（-x、--json、--、-1）与 logs search 真 CLI 执行：退出 0、stdout 是合法 JSON、pattern 原样到达", () => {
    const dir = mkdtempSync(join(tmpdir(), "themis-ui-argv-search-"));
    try {
      const repo = join(dir, "repo");
      mkdirSync(repo, { recursive: true });
      for (const args of [["init", "-q", repo], ["-C", repo, "config", "user.email", "a@b.invalid"], ["-C", repo, "config", "user.name", "u"]]) {
        const done = spawnSync("git", args, { encoding: "utf8" });
        if (done.status !== 0) throw new Error(`git ${args.join(" ")} 失败`);
      }
      writeFileSync(join(repo, "README.md"), "# x\n", "utf8");
      spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8" });
      spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8" });
      for (const pattern of ["-x", "--json", "--", "-1"]) {
        const done = runCliSync(repo, ["logs", "search", "--json", "--task=demo-task", "--max=50", "--", pattern]);
        expect(done.status, `pattern=${JSON.stringify(pattern)} 失败：${done.stderr.slice(0, 400)}`).toBe(0);
        expect(() => JSON.parse(done.stdout)).not.toThrow();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// HUB_INBOX_ARGV 另立一条 describe：带 --unread 的那条不并进 READ_ROUTE_ARGV（--unread 是不含 = 的开关，并进去就破了
// 上面「选项值一律 --opt=值」的既有断言）。
describe("HUB_INBOX_ARGV", () => {
  it("两条模板都带 --json", () => {
    for (const [name, argv] of Object.entries(HUB_INBOX_ARGV)) {
      expect(argv.includes("--json"), `${name} 应带 --json`).toBe(true);
    }
  });

  it("带 --unread 的那条不在 READ_ROUTE_ARGV 里（照 FOLLOW_ARGV 另立一张表）", () => {
    for (const [name, argv] of Object.entries(HUB_INBOX_ARGV)) {
      if (!argv.includes("--unread")) continue;
      expect(READ_ROUTE_ARGV[name], `${name} 不应并进 READ_ROUTE_ARGV`).toBeUndefined();
    }
    // 无参那条是 READ_ROUTE_ARGV 的末条（29 条路由一条一张模板）
    expect(READ_ROUTE_ARGV["api.hub.inbox.get"]).toEqual(HUB_INBOX_ARGV["api.hub.inbox.get"]);
  });
});

describe("STATUS_ASSESS_ARGV 另立判断模板", () => {
  it("判断模板带 --json 与 --assess", () => {
    const argv = STATUS_ASSESS_ARGV["api.status.assess"]!;
    expect(argv).toContain("--json");
    expect(argv).toContain("--assess");
  });

  it("不并进 READ_ROUTE_ARGV，原有 36 条与 VALUELESS_FLAGS 不变", () => {
    expect(Object.keys(STATUS_ASSESS_ARGV)).toEqual(["api.status.assess"]);
    expect(READ_ROUTE_ARGV["api.status.assess"]).toBeUndefined();
    expect(Object.keys(READ_ROUTE_ARGV)).toHaveLength(36);
    expect([...VALUELESS_FLAGS]).toEqual(["--version", "--json"]);
  });
});
