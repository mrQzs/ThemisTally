import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfirmationTable } from "../src/confirmations.ts";
import { hubWorkflowRoutes } from "../src/hubworkflowroutes.ts";
import { integrateRoutes } from "../src/integrateroutes.ts";
import { JobTable, type JobRecord } from "../src/jobs.ts";
import { KernelRunner, type RunOutcome } from "../src/kernel.ts";
import { OperationTable } from "../src/operations.ts";
import { writeRoutes } from "../src/writeroutes.ts";
import { TS_ROOT } from "./harness.ts";

const FAKE_WRITE_KERNEL = join(TS_ROOT, "packages", "ui", "test", "fixtures", "fake-write-kernel.mjs");
const tempDirs: string[] = [];

const prevReportEnv = process.env["FAKE_KERNEL_REPORT"];

afterEach(() => {
  if (prevReportEnv === undefined) delete process.env["FAKE_KERNEL_REPORT"];
  else process.env["FAKE_KERNEL_REPORT"] = prevReportEnv;
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function completedOutcome(stdout = "", stderr = "", exitCode = 0): RunOutcome {
  return {
    kind: "completed",
    result: { exit_code: exitCode, wall_seconds: 0.1 },
    stdout,
    stderr,
  } as RunOutcome;
}

describe("IT-08: hubWorkflowRoutes (POST /api/v1/hub/tasks & /api/v1/hub/run)", () => {
  it("POST /api/v1/hub/tasks 拒绝全局模式（409）与非法参数（400）", async () => {
    const calls: string[][] = [];
    const runner = {
      canAccept: () => true,
      run: async (argv: readonly string[]) => {
        calls.push([...argv]);
        return completedOutcome("ok\n");
      },
    } as unknown as KernelRunner;

    const globalRoutes = hubWorkflowRoutes({ runner, jobs: new JobTable(), repo: null });
    const createGlobal = globalRoutes.find((r) => r.name === "api.hub.tasks.create")!;
    const resGlobal = await createGlobal.handle(
      {} as never,
      [],
      {
        body: { task: "T120", slug: "demo-task", title: "Demo", brief: "# Brief" },
        request: new Request("http://127.0.0.1/api/v1/hub/tasks", { method: "POST" }),
      } as never,
    );
    expect(resGlobal.status).toBe(409);
    expect(calls).toHaveLength(0);

    const repoRoutes = hubWorkflowRoutes({ runner, jobs: new JobTable(), repo: "/mock/repo" });
    const createRepo = repoRoutes.find((r) => r.name === "api.hub.tasks.create")!;
    for (const badBody of [
      { task: "bad task", slug: "ok", title: "t", brief: "b" },
      { task: "T120", slug: "Bad_Slug", title: "t", brief: "b" },
      { task: "T120", slug: "ok", title: "", brief: "b" },
      { task: "T120", slug: "ok", title: "t", brief: "   " },
      { task: "T120", slug: "ok", title: "t", brief: "b", tier: "L9" },
      { task: "T120", slug: "ok", title: "t", brief: "b", jev: "gating", no_jev: true },
      { task: "T120", slug: "ok", title: "t", brief: "b", cap_usd: -1 },
      { task: "T120", slug: "ok", title: "t", brief: "b", cap_tokens: 1.5 },
      { task: "T120", slug: "ok", title: "t", brief: "b", unknown: 1 },
    ]) {
      const res = await createRepo.handle(
        {} as never,
        [],
        {
          body: badBody,
          request: new Request("http://127.0.0.1/api/v1/hub/tasks", { method: "POST" }),
        } as never,
      );
      expect(res.status, JSON.stringify(badBody)).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("POST /api/v1/hub/tasks 将 brief 写入私有临时文件、执行 hub task new、在 finally 清理临时目录并返回 {task, output}", async () => {
    let seenBriefPath = "";
    let seenBriefText = "";
    let seenArgv: string[] = [];

    const runner = {
      canAccept: () => true,
      run: async (argv: readonly string[]) => {
        seenArgv = [...argv];
        const briefFlag = argv.find((a) => a.startsWith("--brief=")) ?? "";
        seenBriefPath = briefFlag.slice("--brief=".length);
        seenBriefText = readFileSync(seenBriefPath, "utf8");
        return completedOutcome("created T120\n");
      },
    } as unknown as KernelRunner;

    const routes = hubWorkflowRoutes({ runner, jobs: new JobTable(), repo: "/mock/repo" });
    const createRoute = routes.find((r) => r.name === "api.hub.tasks.create")!;
    const res = await createRoute.handle(
      {} as never,
      [],
      {
        body: {
          task: "T120",
          slug: "auth-workbench",
          title: "Auth Workbench",
          brief: "# Brief\nLine 2",
          tier: "L2",
          after: ["T118", "T119"],
          jev: "gating",
          cap_usd: 12.5,
          cap_tokens: 250000,
        },
        request: new Request("http://127.0.0.1/api/v1/hub/tasks", { method: "POST" }),
      } as never,
    );
    expect(res.status).toBe(200);
    expect(seenBriefPath.length).toBeGreaterThan(0);
    expect(seenBriefText).toBe("# Brief\nLine 2");
    expect(existsSync(seenBriefPath), "临时 brief 文件应在 finally 删除").toBe(false);
    expect(existsSync(dirname(seenBriefPath)), "临时目录应在 finally 删除").toBe(false);
    expect(seenArgv).toContain("--tier=L2");
    expect(seenArgv).toContain("--after=T118,T119");
    expect(seenArgv).toContain("--jev=gating");
    expect(seenArgv).toContain("--cap-usd=12.5");
    expect(seenArgv).toContain("--cap-tokens=250000");

    const body = (await res.json()) as { ok: boolean; data: { task: string; output: string[] }; command: string[] };
    expect(body.ok).toBe(true);
    expect(body.data).toEqual({ task: "T120", output: ["created T120"] });
    expect(body.command).toContain("--brief=<brief>");
    expect(body.command.join(" ")).not.toContain(seenBriefPath);
  });

  it("POST /api/v1/hub/run 拒绝全局模式、强制单例 409、并支持取消作业", async () => {
    const jobs = new JobTable();
    let resolveRun!: (value: RunOutcome) => void;
    let aborted = false;

    const runner = {
      canAccept: () => true,
      run: (_argv: readonly string[], _seconds: number, signal?: AbortSignal, hooks?: { onStart?: () => void }) => {
        hooks?.onStart?.();
        return new Promise<RunOutcome>((resolve) => {
          resolveRun = resolve;
          signal?.addEventListener("abort", () => {
            aborted = true;
            resolve({ kind: "interrupted", result: null });
          });
        });
      },
    } as unknown as KernelRunner;

    // 全局模式 409
    const globalRun = hubWorkflowRoutes({ runner, jobs, repo: null }).find((r) => r.name === "api.hub.run")!;
    const resGlobal = await globalRun.handle({} as never, [], { body: {} } as never);
    expect(resGlobal.status).toBe(409);

    // 仓库模式启动 hub-run
    const repoRun = hubWorkflowRoutes({ runner, jobs, repo: "/mock/repo" }).find((r) => r.name === "api.hub.run")!;
    const res1 = await repoRun.handle({} as never, [], { body: { task: "T120", parallel: 2, max_steps: 5 } } as never);
    expect(res1.status).toBe(201);
    const view1 = (await res1.json()) as JobRecord;
    expect(view1.kind).toBe("hub-run");

    // 并发第二次启动命中单例锁 409
    const res2 = await repoRun.handle({} as never, [], { body: {} } as never);
    expect(res2.status).toBe(409);

    // 取消第一个作业
    const rec = jobs.get(view1.id)!;
    rec.controller.abort();
    await rec.run;
    expect(aborted).toBe(true);
    expect(rec.state).toBe("cancelled");

    // 取消之后允许重新启动
    const res3 = await repoRun.handle({} as never, [], { body: {} } as never);
    expect(res3.status).toBe(201);
    resolveRun(completedOutcome("done\n"));
    const view3 = (await res3.json()) as JobRecord;
    await jobs.get(view3.id)!.run;
    expect(jobs.get(view3.id)!.state).toBe("succeeded");
  });
});

describe("IT-08: 正式集成路由 POST /api/v1/attempts/:task/:attempt/integrate", () => {
  it("保持 integrate-preview 在索引 0，正式 integrate 在索引 1；校验 confirm_target 409 与去重 409，并传递 --name/--recheck/--json", async () => {
    const calls: string[][] = [];
    const jobs = new JobTable();
    let release!: (value: RunOutcome) => void;
    const runner = {
      canAccept: () => true,
      run: (argv: readonly string[], _sec: number, _sig?: AbortSignal, hooks?: { onStart?: () => void }) => {
        calls.push([...argv]);
        hooks?.onStart?.();
        return new Promise<RunOutcome>((resolve) => {
          release = resolve;
        });
      },
    } as unknown as KernelRunner;

    const routes = integrateRoutes(runner, jobs);
    expect(routes[0]?.name).toBe("api.attempts.integrate-preview");
    expect(routes[1]?.name).toBe("api.attempts.integrate");
    const formalRoute = routes[1]!;

    // 缺少或不匹配的 confirm_target -> 409
    const missingTarget = await formalRoute.handle({} as never, ["demo-task", "attempt-001"], { body: {} } as never);
    expect(missingTarget.status).toBe(409);
    const wrongTarget = await formalRoute.handle(
      {} as never,
      ["demo-task", "attempt-001"],
      { body: { confirm_target: "other-task/attempt-001" } } as never,
    );
    expect(wrongTarget.status).toBe(409);
    expect(calls).toHaveLength(0);

    // 合法 confirm_target -> 201 + kind="integrate"
    const started = await formalRoute.handle(
      {} as never,
      ["demo-task", "attempt-001"],
      { body: { confirm_target: "demo-task/attempt-001", name: "feat-land", recheck: true } } as never,
    );
    expect(started.status).toBe(201);
    const jobView = (await started.json()) as JobRecord;
    expect(jobView.kind).toBe("integrate");
    expect(calls).toEqual([["integrate", "demo-task/attempt-001", "--name=feat-land", "--recheck", "--json"]]);

    // 同一 attempt 重复集成 -> 409
    const dup = await formalRoute.handle(
      {} as never,
      ["demo-task", "attempt-001"],
      { body: { confirm_target: "demo-task/attempt-001" } } as never,
    );
    expect(dup.status).toBe(409);

    release(completedOutcome('{"integrated":true}\n'));
    await jobs.get(jobView.id)!.run;
    expect(jobs.get(jobView.id)!.state).toBe("succeeded");
  });
});

describe("IT-08: POST /api/v1/config/decisions 两步确认写路由", () => {
  it("缺确认号回 409；先 preview config.decisions 再 execute 跑 config decisions <mode> --expect-state=...（不带 --json）", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tt-ui-decisions-write-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, ".agent"), { recursive: true });
    const report = join(dir, "report.jsonl");
    process.env["FAKE_KERNEL_REPORT"] = report;

    const runner = new KernelRunner({
      repo: dir,
      commandPrefix: [process.execPath, FAKE_WRITE_KERNEL],
    });
    const routes = writeRoutes({
      runner,
      confirmations: new ConfirmationTable(),
      operations: new OperationTable(),
    });
    const previewRoute = routes.find((r) => r.name === "api.preview")!;
    const decisionsRoute = routes.find((r) => r.name === "api.config.decisions")!;
    expect(decisionsRoute).toBeTruthy();

    // 1. 缺 confirmation -> 409，不启动内核
    const noConf = await decisionsRoute.handle({} as never, [], { body: { mode: "shadow" } } as never);
    expect(noConf.status).toBe(409);
    expect(existsSync(report)).toBe(false);

    // 2. 预览 config.decisions
    const pv = await previewRoute.handle(
      {} as never,
      [],
      {
        body: { action: "config.decisions", args: { mode: "shadow" } },
        request: new Request("http://127.0.0.1/api/v1/preview", { method: "POST" }),
      } as never,
    );
    expect(pv.status).toBe(200);
    const pvJson = (await pv.json()) as { ok: boolean; data: { confirmation: string } };
    expect(pvJson.ok).toBe(true);
    expect(pvJson.data.confirmation).toHaveLength(43);

    // 3. 带确认号执行
    const exec = await decisionsRoute.handle(
      {} as never,
      [],
      { body: { mode: "shadow", confirmation: pvJson.data.confirmation } } as never,
    );
    expect(exec.status).toBe(200);
    const execJson = (await exec.json()) as { ok: boolean; command: string[] };
    expect(execJson.ok).toBe(true);
    expect(execJson.command.slice(0, 3)).toEqual(["config", "decisions", "shadow"]);
    expect(execJson.command.some((part) => part.startsWith("--expect-state="))).toBe(true);
    expect(execJson.command).not.toContain("--json");
    expect(execJson.command).not.toContain("--yes");
  });
});
