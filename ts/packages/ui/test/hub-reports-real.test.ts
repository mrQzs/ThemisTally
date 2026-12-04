// 真内核端到端：临时 git 仓库与信箱材料，GET /api/v1/hub/reports 和 CLI 逐字段相等。
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");
let dir = "", repo = "", assets = "", cookie = "";
let service: RunningService | null = null;
function cli(...args: string[]): SpawnSyncReturns<string> {
  return spawnSync(PYTHON, [KERNEL, "--repo", repo, ...args], { encoding: "utf8", timeout: 120_000 });
}
function makeRepo(): void {
  mkdirSync(repo, { recursive: true });
  for (const args of [["init", "-q", repo], ["-C", repo, "config", "user.email", "ui@example.invalid"], ["-C", repo, "config", "user.name", "ui"]]) {
    expect(spawnSync("git", args, { encoding: "utf8" }).status, args.join(" ")).toBe(0);
  }
  writeFileSync(join(repo, "README.md"), "# fixture\n");
  writeFileSync(join(repo, ".gitignore"), ".agent/\n");
  spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8" });
  expect(spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8" }).status).toBe(0);
}
function writeMailbox(): void {
  const root = join(repo, ".agent", "mailbox");
  mkdirSync(join(root, "tasks", "T001"), { recursive: true });
  const stage = join(root, "tasks", "T001-6-gate-post");
  mkdirSync(join(stage, "evidence", "gate"), { recursive: true });
  writeFileSync(join(stage, "report.md"), "# 战后门禁\n通过。\n");
  writeFileSync(join(stage, "state.json"), '{"step":"done"}\n');
  writeFileSync(join(stage, "result.json"), '{"ok":true}\n');
  writeFileSync(join(stage, "evidence", "gate", "result.json"), '{"ok":true}\n');
  spawnSync("git", ["-C", repo, "update-ref", "refs/themis/oracle/t001-materials/v1", "HEAD"], { encoding: "utf8" });
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-reports-real-"));
  repo = join(dir, "repo"); assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>reports</title>\n");
  makeRepo();
});
afterEach(() => {
  service?.kill(); service = null;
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
async function response(task: string, stage?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await request((service as RunningService).port, "GET", `/api/v1/hub/reports?task=${task}${stage === undefined ? "" : `&stage=${stage}`}`, [["Cookie", cookie]]);
  return { status: res.status, body: JSON.parse(res.body.toString("utf8")) as Record<string, unknown> };
}

describe("T099 真内核材料", () => {
  it("全量与单阶段均和 CLI 逐字段相等；不存在任务回 404", async () => {
    await open(); writeMailbox();
    for (const stage of [undefined, "T001-6-gate-post"]) {
      const direct = cli("config", "hub", "reports", "--task=T001", ...(stage === undefined ? [] : [`--stage=${stage}`]), "--json");
      expect(direct.status, direct.stderr).toBe(0);
      const shown = await response("T001", stage);
      expect(shown.status).toBe(200);
      expect(shown.body["data"]).toEqual(JSON.parse(direct.stdout));
      const data = shown.body["data"] as Record<string, unknown>;
      expect(data["oracles"]).toHaveLength(1);
      expect((data["oracles"] as Record<string, unknown>[])[0]!["ref"]).toBe("refs/themis/oracle/t001-materials/v1");
      expect(JSON.stringify(data)).not.toContain("<redacted>");
      if (stage === undefined) expect((data["coordinator"] as Record<string, unknown>)["stage"]).toBe("T001");
      if (stage !== undefined) {
        expect(data["coordinator"]).toBeNull();
        expect(data["stages"]).toHaveLength(1);
      }
    }
    const missing = await response("T999");
    expect(missing.status).toBe(404);
    expect(missing.body["exit_code"]).toBe(2);
    expect((missing.body["messages"] as string[])[0]).toContain("信箱里没有主任务 T999 的目录");
  });
});
