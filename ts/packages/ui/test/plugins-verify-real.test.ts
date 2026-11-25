// T076 的真内核端到端（桌面端 §5.3、D01、U6b/U9）：起真的服务（Bun）与真内核（scripts/pi_dispatch.py），在夹具
// git 仓库上核对 GET /api/v1/plugins-verify 与 plugins verify --json 逐字段一致。夹具写在系统临时目录里，不写进
// 仓库。不钉具体的锁/资源取值：本机 kit 的 plugins 目录状态与脱敏口径会变，只钉字段集合与信封口径。
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");

let dir = "";
let repo = "";
let assets = "";
let service: RunningService | null = null;
let cookie = "";

/** 经 CLI 直接跑内核（夹具的预备与逐字段比对用）。 */
function cli(...args: string[]): SpawnSyncReturns<string> {
  return spawnSync(PYTHON, [KERNEL, "--repo", repo, ...args], { encoding: "utf8", timeout: 120_000 });
}

/** 建一个 git 夹具仓库（.agent/ 忽略；plugins 目录由内核自己在 kit 根下找）。 */
function makeRepo(): void {
  for (const args of [["init", "-q", repo], ["-C", repo, "config", "user.email", "ui@example.invalid"], ["-C", repo, "config", "user.name", "ui"]]) {
    const done = spawnSync("git", args, { encoding: "utf8" });
    if (done.status !== 0) throw new Error(`git ${args.join(" ")} 失败：${done.stderr}`);
  }
  writeFileSync(join(repo, "README.md"), "# 夹具仓库\n");
  writeFileSync(join(repo, ".gitignore"), ".agent/\n");
  spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8" });
  spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8" });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-plugins-verify-real-"));
  repo = join(dir, "repo");
  assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  makeRepo();
});

afterEach(() => {
  service?.kill();
  service = null;
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});

async function open(): Promise<void> {
  service = await startService({ repo, assets, python: PYTHON, kernel: KERNEL, entry: "overrides", overrides: {} });
  const nonce = service.handshake.bootstrap.split("/").pop() ?? "";
  const booted = await request(service.port, "GET", `/bootstrap/${nonce}`);
  expect(booted.status).toBe(302);
  cookie = (header(booted, "set-cookie") ?? "").split(";")[0] ?? "";
}

async function getJson(path: string): Promise<Record<string, unknown>> {
  const res = await request((service as RunningService).port, "GET", path, [["Cookie", cookie]]);
  expect(res.status).toBe(200);
  return JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
}

describe("U9：GET /api/v1/plugins-verify 与 plugins verify --json 逐字段相等", () => {
  it("不带 id：整份 data 与内核输出一致，字段集合是 ok/plugins_root_link/plugins/not_installed/problems", async () => {
    await open();
    const shown = await getJson("/api/v1/plugins-verify");
    const direct = cli("plugins", "verify", "--json");
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
    const data = shown["data"] as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(["not_installed", "ok", "plugins", "plugins_root_link", "problems"]);
    expect(data["plugins_root_link"]).toBe(false);
    const plugins = data["plugins"] as Record<string, unknown>[];
    expect(Array.isArray(plugins)).toBe(true);
    for (const row of plugins) {
      expect(Object.keys(row).sort()).toEqual(["id", "lock", "problems", "resource"]);
    }
    expect(Array.isArray(data["not_installed"])).toBe(true);
    expect(Array.isArray(data["problems"])).toBe(true);
    // 有问题时内核退出 1：信封 ok 为假、exit_code 1，data 照给
    if (direct.status !== 0) {
      expect(shown["ok"]).toBe(false);
      expect(shown["exit_code"]).toBe(1);
      expect(shown["data"]).not.toBeNull();
    } else {
      expect(shown["ok"]).toBe(true);
      expect(shown["exit_code"]).toBe(0);
    }
  });

  it("带合法 id：argv 带上插件 id，信封与不带 id 时同一套字段", async () => {
    await open();
    const listed = await getJson("/api/v1/plugins-verify");
    const rows = (listed["data"] as Record<string, unknown>)["plugins"] as Record<string, unknown>[];
    const first = rows.length > 0 ? String(rows[0]?.["id"]) : "example-plugin";
    const shown = await getJson(`/api/v1/plugins-verify?id=${encodeURIComponent(first)}`);
    const direct = cli("plugins", "verify", first, "--json");
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
    const data = shown["data"] as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(["not_installed", "ok", "plugins", "plugins_root_link", "problems"]);
    const plugins = data["plugins"] as Record<string, unknown>[];
    for (const row of plugins) expect(Object.keys(row).sort()).toEqual(["id", "lock", "problems", "resource"]);
    if (direct.status !== 0) {
      expect(shown["ok"]).toBe(false);
      expect(shown["exit_code"]).toBe(1);
    } else {
      expect(shown["ok"]).toBe(true);
      expect(shown["exit_code"]).toBe(0);
    }
  });
});
