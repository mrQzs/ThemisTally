import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { hubWorkflowRoutes } from "../src/hubworkflowroutes.ts";
import { JOB_ID_RE, JobTable, type JobRecord } from "../src/jobs.ts";
import type { KernelRunner, RunOutcome } from "../src/kernel.ts";
import {
  SELF_ITERATE_JOB_SECONDS,
  SELF_ITERATE_TIMEOUT_SECONDS,
  selfIterateRoutes,
} from "../src/selfiterateroutes.ts";

const PORT = 53288;
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function completedOutcome(stdout = "", stderr = "", exitCode = 0): RunOutcome {
  return {
    kind: "completed",
    result: { exit_code: exitCode, wall_seconds: 0.05 },
    stdout,
    stderr,
  } as RunOutcome;
}

function makeAssetsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tt-ui-si-routes-"));
  tempDirs.push(dir);
  const assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>self-iterate</title>\n", "utf8");
  return assets;
}

describe("M4: selfIterateRoutes & hub-run mutual exclusion", () => {
  it("exports expected timeout constants and rejects global mode (repo === null) with 409", async () => {
    expect(SELF_ITERATE_JOB_SECONDS).toBe(10_800);
    expect(SELF_ITERATE_TIMEOUT_SECONDS).toEqual({ status: 30, discover: 120, stop: 30 });

    const calls: string[][] = [];
    const runner = {
      canAccept: () => true,
      run: async (argv: readonly string[]) => {
        calls.push([...argv]);
        return completedOutcome("{}");
      },
    } as unknown as KernelRunner;

    const routes = selfIterateRoutes({ repo: null, runner, jobs: new JobTable() });
    for (const [name, body] of [
      ["api.self-iterate.status", undefined],
      ["api.self-iterate.discover", {}],
      ["api.self-iterate.start", {}],
      ["api.self-iterate.stop", {}],
    ] as const) {
      const route = routes.find((r) => r.name === name)!;
      const res = await route.handle({} as never, [], { body } as never);
      expect(res.status, name).toBe(409);
      const json = (await res.json()) as { ok: boolean; messages: string[] };
      expect(json.ok).toBe(false);
      expect(json.messages[0]).toContain("全局配置模式");
    }
    expect(calls).toHaveLength(0);
  });

  it("validates discover, start, and stop request payloads (400) and maps valid arguments cleanly", async () => {
    const calls: Array<{ argv: string[]; timeout: number }> = [];
    const runner = {
      canAccept: () => true,
      run: async (argv: readonly string[], timeout: number) => {
        calls.push({ argv: [...argv], timeout });
        if (argv[1] === "status") {
          return completedOutcome(JSON.stringify({ state: null, readiness: { ready: false }, stop_requested: false }));
        }
        if (argv[1] === "discover") {
          return completedOutcome(JSON.stringify({ ok: true, repo_root: "/repo", candidates: [], count: 0 }));
        }
        return completedOutcome(JSON.stringify({ ok: true, stop_requested: true, stop_file: "/repo/.agent/self-iterate/.stop" }));
      },
    } as unknown as KernelRunner;

    const jobs = new JobTable();
    const routes = selfIterateRoutes({ repo: "/repo", runner, jobs });
    const statusRoute = routes.find((r) => r.name === "api.self-iterate.status")!;
    const discoverRoute = routes.find((r) => r.name === "api.self-iterate.discover")!;
    const startRoute = routes.find((r) => r.name === "api.self-iterate.start")!;
    const stopRoute = routes.find((r) => r.name === "api.self-iterate.stop")!;

    // Bad discover bodies -> 400
    for (const bad of [null, [], { extra: 1 }, { limit: 0 }, { limit: 101 }, { limit: 1.5 }]) {
      const res = await discoverRoute.handle({} as never, [], { body: bad } as never);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }

    // Bad start bodies -> 400
    for (const bad of [
      null,
      [],
      { unknown: true },
      { max_rounds: 0 },
      { max_rounds: 51 },
      { tier: "L3" },
      { max_failures: 11 },
      { cap_usd: 0 },
      { cap_tokens: 1.2 },
      { max_wall_seconds: 59 },
      { allow_kernel_modify: "yes" },
      { dry_run: 1 },
    ]) {
      const res = await startRoute.handle({} as never, [], { body: bad } as never);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }

    // Bad stop bodies -> 400
    for (const bad of [null, [], { force: true }]) {
      const res = await stopRoute.handle({} as never, [], { body: bad } as never);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }

    // Valid status / discover / stop
    const stRes = await statusRoute.handle({} as never, [], {} as never);
    expect(stRes.status).toBe(200);
    const stJson = (await stRes.json()) as Record<string, unknown>;
    expect(Object.keys(stJson).sort()).toEqual(["command", "data", "elapsed_ms", "exit_code", "messages", "ok", "output"]);
    expect(stJson["ok"]).toBe(true);

    const discRes = await discoverRoute.handle({} as never, [], { body: { limit: 7 } } as never);
    expect(discRes.status).toBe(200);
    expect(calls[1]).toEqual({ argv: ["self-iterate", "discover", "--json", "--limit", "7"], timeout: 120 });

    const stopRes = await stopRoute.handle({} as never, [], { body: {} } as never);
    expect(stopRes.status).toBe(200);
    expect(calls[2]).toEqual({ argv: ["self-iterate", "stop", "--json"], timeout: 30 });
  });

  it("enforces bidirectional 409 mutual exclusion between hub-run and self-iterate and returns 201 8-key JobView", async () => {
    const jobs = new JobTable();
    let releaseCurrent!: (outcome: RunOutcome) => void;
    const seenCalls: string[][] = [];

    const runner = {
      canAccept: () => true,
      run: (argv: readonly string[], _sec: number, signal?: AbortSignal, hooks?: { onStart?: () => void }) => {
        seenCalls.push([...argv]);
        hooks?.onStart?.();
        return new Promise<RunOutcome>((resolve) => {
          releaseCurrent = resolve;
          signal?.addEventListener("abort", () => resolve({ kind: "interrupted", result: null }));
        });
      },
    } as unknown as KernelRunner;

    const siRoutes = selfIterateRoutes({ repo: "/repo", runner, jobs });
    const hwRoutes = hubWorkflowRoutes({ repo: "/repo", runner, jobs });
    const siStart = siRoutes.find((r) => r.name === "api.self-iterate.start")!;
    const hubRun = hwRoutes.find((r) => r.name === "api.hub.run")!;

    // 1. Start self-iterate -> 201 8-key JobView
    const resSi1 = await siStart.handle(
      {} as never,
      [],
      {
        body: {
          max_rounds: 2,
          tier: "L1",
          max_failures: 1,
          cap_usd: 5,
          cap_tokens: 50000,
          max_wall_seconds: 600,
          allow_kernel_modify: true,
          dry_run: true,
        },
      } as never,
    );
    expect(resSi1.status).toBe(201);
    const job1 = (await resSi1.json()) as Record<string, unknown>;
    expect(Object.keys(job1).sort()).toEqual([
      "created_ms",
      "envelope",
      "finished_ms",
      "id",
      "kind",
      "reason",
      "started_ms",
      "state",
    ]);
    expect(JOB_ID_RE.test(String(job1["id"]))).toBe(true);
    expect(job1["kind"]).toBe("self-iterate");
    expect(seenCalls[0]).toEqual([
      "self-iterate",
      "start",
      "--json",
      "--max-rounds",
      "2",
      "--tier",
      "L1",
      "--max-failures",
      "1",
      "--cap-usd",
      "5",
      "--cap-tokens",
      "50000",
      "--max-wall-seconds",
      "600",
      "--allow-kernel-modify",
      "--dry-run",
    ]);

    // 2. Duplicate self-iterate -> 409; concurrent hub-run -> 409
    expect((await siStart.handle({} as never, [], { body: {} } as never)).status).toBe(409);
    const blockedHubRun = await hubRun.handle({} as never, [], { body: {} } as never);
    expect(blockedHubRun.status).toBe(409);
    expect(((await blockedHubRun.json()) as { messages: string[] }).messages[0]).toContain("自我迭代");

    // 3. Complete self-iterate job -> succeeded
    releaseCurrent(completedOutcome(JSON.stringify({ status: "completed", completed_rounds: 2 })));
    const rec1 = jobs.get(String(job1["id"]))!;
    await rec1.run;
    expect(rec1.state).toBe("succeeded");

    // 4. Start hub-run -> 201, then concurrent self-iterate -> 409
    const resHub = await hubRun.handle({} as never, [], { body: {} } as never);
    expect(resHub.status).toBe(201);
    const hubJob = (await resHub.json()) as JobRecord;
    const blockedSi = await siStart.handle({} as never, [], { body: {} } as never);
    expect(blockedSi.status).toBe(409);
    expect(((await blockedSi.json()) as { messages: string[] }).messages[0]).toContain("Hub 调度");

    // 5. Cancel hub-run -> cancelled, then self-iterate can start again
    jobs.get(hubJob.id)!.controller.abort();
    await jobs.get(hubJob.id)!.run;
    const resSi2 = await siStart.handle({} as never, [], { body: {} } as never);
    expect(resSi2.status).toBe(201);
    const job2 = (await resSi2.json()) as JobRecord;
    releaseCurrent(completedOutcome("{}", "", 3));
    await jobs.get(job2.id)!.run;
    expect(jobs.get(job2.id)!.state).toBe("failed");
    expect(jobs.get(job2.id)!.reason).toBe("exit");
  });

  it("enforces session cookie auth (401) and CSRF headers (403) through createApp", async () => {
    const assets = makeAssetsDir();
    const jobs = new JobTable();
    const runner = {
      canAccept: () => true,
      run: async (argv: readonly string[], _s: number, _sig?: AbortSignal, hooks?: { onStart?: () => void }) => {
        hooks?.onStart?.();
        if (argv[1] === "status") {
          return completedOutcome(JSON.stringify({ state: null, readiness: { ready: false }, stop_requested: false }));
        }
        return completedOutcome(JSON.stringify({ ok: true, candidates: [], count: 0 }));
      },
    } as unknown as KernelRunner;

    const app = createApp({
      port: PORT,
      assets,
      controlToken: "t".repeat(43),
      extraRoutes: selfIterateRoutes({ repo: "/repo", runner, jobs }),
    });

    // Unauthenticated requests -> 401
    for (const [method, path] of [
      ["GET", "/api/v1/self-iterate/status"],
      ["POST", "/api/v1/self-iterate/discover"],
      ["POST", "/api/v1/self-iterate/start"],
      ["POST", "/api/v1/self-iterate/stop"],
    ] as const) {
      const res = await app.fetch(
        new Request(`http://127.0.0.1:${PORT}${path}`, {
          method,
          headers: { host: `127.0.0.1:${PORT}` },
        }),
      );
      expect(res.status, `${method} ${path} without cookie`).toBe(401);
    }

    // Bootstrap session
    const nonce = app.issueBootstrap();
    const boot = await app.fetch(
      new Request(`http://127.0.0.1:${PORT}/bootstrap/${nonce}`, {
        headers: { host: `127.0.0.1:${PORT}` },
      }),
    );
    const cookie = boot.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie.length).toBeGreaterThan(0);

    // POST without Origin / X-Themis-UI -> 403 CSRF
    const csrfFail = await app.fetch(
      new Request(`http://127.0.0.1:${PORT}/api/v1/self-iterate/discover`, {
        method: "POST",
        headers: { host: `127.0.0.1:${PORT}`, cookie, "content-type": "application/json" },
        body: JSON.stringify({ limit: 5 }),
      }),
    );
    expect(csrfFail.status).toBe(403);

    // Authenticated GET + CSRF-safe POST -> 200 / 201
    const getStatus = await app.fetch(
      new Request(`http://127.0.0.1:${PORT}/api/v1/self-iterate/status`, {
        method: "GET",
        headers: { host: `127.0.0.1:${PORT}`, cookie },
      }),
    );
    expect(getStatus.status).toBe(200);

    const postStart = await app.fetch(
      new Request(`http://127.0.0.1:${PORT}/api/v1/self-iterate/start`, {
        method: "POST",
        headers: {
          host: `127.0.0.1:${PORT}`,
          cookie,
          origin: `http://127.0.0.1:${PORT}`,
          "x-themis-ui": "1",
          "content-type": "application/json",
        },
        body: JSON.stringify({ max_rounds: 1, dry_run: true }),
      }),
    );
    expect(postStart.status).toBe(201);
    const started = (await postStart.json()) as JobRecord;
    await jobs.get(started.id)!.run;
  });
});
