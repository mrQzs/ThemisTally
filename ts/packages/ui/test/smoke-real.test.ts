// 真内核只跑 --dry-run：不起 pi、不调用模型、不写 smoke 临时目录、不联网。
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { KernelRunner } from "../src/kernel.ts";
import { JobTable } from "../src/jobs.ts";
import { smokeRoutes } from "../src/smokeroutes.ts";
import { REPO_ROOT, TS_ROOT } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");
const probe = spawnSync("pi", ["--version"], { encoding: "utf8" });
let dir = "";
let runner: KernelRunner | null = null;
afterEach(async () => {
  await runner?.shutdown();
  runner = null;
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});

describe("真内核 smoke 预览（只 dry-run）", () => {
  it("两步、max_seconds=2×timeout、notice 含会联网会花钱；缺 pi 时只核对固定错误", async () => {
    dir = mkdtempSync(join(tmpdir(), "themis-smoke-real-"));
    runner = new KernelRunner({ repo: TS_ROOT, python: PYTHON, kernel: KERNEL });
    const app = createApp({ port: 1, assets: dir, controlToken: "t".repeat(43), extraRoutes: smokeRoutes(runner, new JobTable()) });
    const boot = await app.fetch(new Request(`http://127.0.0.1:1/bootstrap/${app.issueBootstrap()}`, { headers: { host: "127.0.0.1:1" } }));
    const cookie = boot.headers.get("set-cookie")?.split(";")[0] ?? "";
    const response = await app.fetch(new Request("http://127.0.0.1:1/api/v1/smoke/preview", {
      method: "POST",
      headers: { host: "127.0.0.1:1", cookie, origin: "http://127.0.0.1:1", "x-themis-ui": "1", "content-type": "application/json" },
      body: JSON.stringify({ provider: "demo-provider", model: "demo-model", thinking: "high", timeout: 7 }),
    }));
    expect(response.status).toBe(200);
    const envelope = await response.json() as { ok: boolean; data: { steps: string[]; max_seconds: number; notice: string } | null; messages: string[]; command: string[] };
    expect(envelope.command).toContain("--dry-run");
    if (probe.error !== undefined || probe.status !== 0) {
      expect(envelope.ok).toBe(false);
      expect(envelope.data).toBeNull();
      expect(envelope.messages.join("\n")).toContain("找不到 pi");
      return;
    }
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.steps).toEqual(["no_tools", "tools"]);
    expect(envelope.data?.max_seconds).toBe(14);
    expect(envelope.data?.notice).toContain("会联网、会花钱");
  });
});
