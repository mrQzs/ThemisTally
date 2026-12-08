// T072 的替身用例（桌面端 §5.3、D01/D02、U4）：起真的服务进程（Bun，照 hub-routes.test.ts 的写法用 harness 的
// startService），内核子进程走 fake-kernel.mjs，用 FAKE_KERNEL_JSON 给一份 config hub status --json 形状的 JSON。核对
// argv 逐字、不带会话 401、HUB_STATUS_ALLOW 的逐字段放行与遮罩（越界枚举、形状不合、凭据形状的 slug 与 title），以及
// 内核退出 1 时回 200 且信封 ok 为假。凭据形状的值在运行时拼出来，文件里不出现整串。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { header, request, startService, type RawResponse } from "./harness.ts";
import { readReport } from "./support.ts";
import { TS_ROOT } from "./harness.ts";

const FAKE_KERNEL = join(TS_ROOT, "packages", "ui", "test", "fixtures", "fake-kernel.mjs");

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** 等替身报告里出现 count 条 begin 行（子进程真的起来了），照 kernel-runner 的 waitForBegin 写法。 */
async function waitForBegins(report: string, count: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      if (readReport(report).filter((line) => line.event === "begin").length >= count) return;
    } catch {
      // 半行
    }
    await sleep(50);
  }
}

/** 凭据形状的一段：运行时拼出来，文件里不出现整串（sk- 加 32 个 a 就是 SECRET_TOKEN_RE 认的形状）。 */
const TOKEN_SLUG = `${"sk-"}${"a".repeat(32)}`;
const TOKEN_TITLE = `${"sk-"}${"b".repeat(32)}`;

/** 九个阶段：照 scripts/kit_roles.py 的 HUB_STAGES 次序，字段照 HUB_STAGE_FIELDS。 */
const STAGE_NAMES: readonly [string, string][] = [
  ["1-plan", "planner-opus"],
  ["2-contract", "contract-glm"],
  ["3-gate-pre", "gate-sonnet"],
  ["3j-jev", "jev-judge"],
  ["4-audit-pre", "audit-sonnet"],
  ["5-exec", "exec-step"],
  ["6-gate-post", "gate-sonnet"],
  ["6j-jev", "jev-judge"],
  ["7-audit-post", "audit-sonnet"],
];

/** 一行阶段：缺的字段给 null（内核的 _str_or_none 对不是字符串的值给 null）。 */
function stage(name: string, worker: string, status: string | null, letter: string | null, at: string | null): Record<string, unknown> {
  return { stage: name, worker, status, last_letter: letter, assigned_at: at, delivered_at: at, paused_at: null };
}

/** 一个主任务：五个短字段加九个阶段。 */
function task(fields: Record<string, unknown>, stages: readonly Record<string, unknown>[]): Record<string, unknown> {
  return { ...fields, stages };
}

/** config hub status --json 形状的一份 JSON：四个主任务（active/blocked/done/stopped）与八个未读。 */
const HUB_STATUS_JSON = JSON.stringify({
  schema_version: "hub-status.v1",
  tasks: [
    task(
      { task: "T072", slug: "desktop-hub-status", title: "七端与信箱只读页", status: "active", created_at: "2026-11-23T00:30:00Z" },
      STAGE_NAMES.map(([name, worker], index) =>
        index === 0
          ? stage(name, worker, "delivered", "交付", "2026-11-23T00:38:00Z")
          : index === 1
            ? stage(name, worker, "assigned", "进度", "2026-11-23T01:05:00Z")
            : index === 2
              ? stage(name, worker, "failed", "阻塞", null)
              : index === 3
                ? stage(name, worker, "paused", "提问", null)
                : stage(name, worker, index === 4 ? null : "idle", null, null),
      ),
    ),
    // 主任务的五个字段全是 null、阶段字段也全是 null：白名单放行 null，界面照合同 B6 显示
    task({ task: null, slug: null, title: null, status: null, created_at: null }, STAGE_NAMES.map(([name, worker]) => stage(name, worker, null, null, null))),
    task({ task: "T071", slug: "older-task", title: "早一些的主任务", status: "done", created_at: "2026-11-20T08:00:00Z" }, STAGE_NAMES.map(([name, worker]) => stage(name, worker, "delivered", "返工完成", "2026-11-20T09:00:00Z"))),
    // 越界与形状不合的一行：枚举越界、任务号形状不合、slug 与 title 是凭据形状
    task(
      { task: "X001", slug: TOKEN_SLUG, title: TOKEN_TITLE, status: "bogus-status", created_at: "2026-11-23 00:30:00" },
      STAGE_NAMES.map(([name, worker], index) =>
        index === 0
          ? { stage: "9-bogus", worker: "nobody", status: "bogus", last_letter: "别的话", assigned_at: "not-a-time", delivered_at: null, paused_at: "nope" }
          : stage(name, worker, "delivered", "交接", "2026-11-23T02:00:00Z"),
      ),
    ),
  ],
  unread: { "womovie-c8": 1, "planner-opus": 0, "contract-glm": 3, "gate-sonnet": 0, "audit-sonnet": 0, "exec-step": 0, "jev-judge": 0, "站主": 2 },
});

interface HubService {
  readonly port: number;
  readonly report: string;
  get(target: string): Promise<RawResponse>;
  dispose(): void;
}

/** 起一个真的服务进程：内核子进程走给定替身，env 合进服务子进程环境（替身据此演命令）。 */
async function startHubService(env: Readonly<Record<string, string>>): Promise<HubService> {
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-status-"));
  const report = join(dir, "report.jsonl");
  const assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>hub-status</title>\n");
  const service = await startService({ repo: dir, assets, entry: "overrides", overrides: { commandPrefix: [process.execPath, FAKE_KERNEL] }, env: { FAKE_KERNEL_REPORT: report, ...env } });
  const nonce = service.handshake.bootstrap.split("/").pop() ?? "";
  const booted = await request(service.port, "GET", `/bootstrap/${nonce}`);
  const cookie = (header(booted, "set-cookie") ?? "").split(";")[0] ?? "";
  const port = service.port;
  const withCookie: [string, string][] = [["Cookie", cookie]];
  return {
    port,
    report,
    get: (target) => request(port, "GET", target, withCookie),
    dispose: () => {
      service.kill();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** 响应正文里的 data。 */
function dataOf(res: RawResponse): Record<string, unknown> {
  return ((JSON.parse(res.body.toString("utf8")) as Record<string, unknown>)["data"] as Record<string, unknown>) ?? {};
}

let current: HubService | null = null;

afterEach(() => {
  current?.dispose();
  current = null;
});

describe("读路由 GET /api/v1/hub/status（fake-kernel.mjs 演 config hub status --json）", () => {
  it("argv 恰为 config hub status --json、不带会话 401、合格值与 null 原样到达", async () => {
    current = await startHubService({ FAKE_KERNEL_JSON: HUB_STATUS_JSON });
    const anon = await request(current.port, "GET", "/api/v1/hub/status");
    expect(anon.status, "不带会话一律 401").toBe(401);
    const res = await current.get("/api/v1/hub/status");
    expect(res.status).toBe(200);
    await waitForBegins(current.report, 1);
    const begin = readReport(current.report).filter((line) => line.event === "begin").at(-1);
    expect(begin?.argv, "读路由交出的 argv").toEqual(["config", "hub", "status", "--json"]);
    const body = JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
    expect(body["ok"]).toBe(true);
    expect(body["exit_code"]).toBe(0);
    const data = dataOf(res);
    expect(data["schema_version"]).toBe("hub-status.v1");
    const tasks = data["tasks"] as Record<string, unknown>[];
    expect(tasks).toHaveLength(4);
    // 第一行：五个短字段与九个阶段原样（白名单对合法值不作改动）
    const first = tasks[0] as Record<string, unknown>;
    expect(first["task"]).toBe("T072");
    expect(first["slug"]).toBe("desktop-hub-status");
    expect(first["title"]).toBe("七端与信箱只读页");
    expect(first["status"]).toBe("active");
    expect(first["created_at"]).toBe("2026-11-23T00:30:00Z");
    const firstStages = first["stages"] as Record<string, unknown>[];
    expect(firstStages).toHaveLength(9);
    expect(firstStages.map((row) => row["stage"])).toEqual(STAGE_NAMES.map(([name]) => name));
    expect(firstStages.map((row) => row["worker"])).toEqual(STAGE_NAMES.map(([, worker]) => worker));
    expect(firstStages[0]?.["status"]).toBe("delivered");
    expect(firstStages[0]?.["last_letter"]).toBe("交付");
    expect(firstStages[0]?.["delivered_at"]).toBe("2026-11-23T00:38:00Z");
    expect(firstStages[3]?.["status"]).toBe("paused");
    expect(firstStages[4]?.["status"]).toBeNull();
    // 第二行：五个短字段与阶段字段全是 null，原样到达
    const second = tasks[1] as Record<string, unknown>;
    for (const key of ["task", "slug", "title", "status", "created_at"]) expect(second[key], key).toBeNull();
    const secondStages = second["stages"] as Record<string, unknown>[];
    for (const row of secondStages) {
      expect(row["status"]).toBeNull();
      expect(row["last_letter"]).toBeNull();
      expect(row["assigned_at"]).toBeNull();
    }
    // 八个未读各一例
    expect(data["unread"]).toEqual({ "womovie-c8": 1, "planner-opus": 0, "contract-glm": 3, "gate-sonnet": 0, "audit-sonnet": 0, "exec-step": 0, "jev-judge": 0, "站主": 2 });
  });

  it("越界的枚举、不合形状的值与凭据形状的 slug/title 一律遮成 <redacted>", async () => {
    current = await startHubService({ FAKE_KERNEL_JSON: HUB_STATUS_JSON });
    const res = await current.get("/api/v1/hub/status");
    await waitForBegins(current.report, 1);
    const tasks = dataOf(res)["tasks"] as Record<string, unknown>[];
    const bogus = tasks[3] as Record<string, unknown>;
    expect(bogus["task"], "任务号形状不合应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["slug"], "凭据形状的 slug 应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["title"], "凭据形状的 title 应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["status"], "越界枚举应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["created_at"], "不是秒级 ISO UTC 应遮成 <redacted>").toBe("<redacted>");
    const bogusStages = bogus["stages"] as Record<string, unknown>[];
    expect(bogusStages[0]?.["stage"], "越界阶段名应遮成 <redacted>").toBe("<redacted>");
    expect(bogusStages[0]?.["worker"], "越界工人名应遮成 <redacted>").toBe("<redacted>");
    expect(bogusStages[0]?.["status"], "越界阶段状态应遮成 <redacted>").toBe("<redacted>");
    expect(bogusStages[0]?.["last_letter"], "越界的话应遮成 <redacted>").toBe("<redacted>");
    expect(bogusStages[0]?.["assigned_at"], "不是秒级 ISO UTC 应遮成 <redacted>").toBe("<redacted>");
    expect(bogusStages[0]?.["paused_at"], "不是秒级 ISO UTC 应遮成 <redacted>").toBe("<redacted>");
    // 同一行里合格的阶段原样：遮罩只落在越界的那一格上
    expect(bogusStages[1]?.["status"]).toBe("delivered");
    expect(bogusStages[1]?.["last_letter"]).toBe("交接");
    // 合格的 done 与 stopped 原样
    expect((tasks[2] as Record<string, unknown>)["status"]).toBe("done");
    const text = res.body.toString("utf8");
    expect(text, "凭据形状的值整个正文都不出现").not.toContain(TOKEN_SLUG);
    expect(text, "凭据形状的值整个正文都不出现").not.toContain(TOKEN_TITLE);
  });

  it("内核退出 1 时回 200、信封 ok 为假", async () => {
    // stdout 不是合法 JSON（内核读不出 state.json 时就是这样）：退出非 0 → data 为 null
    current = await startHubService({ FAKE_KERNEL_JSON: "{ 不是合法的 JSON", FAKE_KERNEL_EXIT: "1", FAKE_KERNEL_STDERR: "ERROR: 读不出 hub 的状态文件" });
    const res = await current.get("/api/v1/hub/status");
    expect(res.status, "内核退出非 0 也回 200").toBe(200);
    const body = JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(1);
    expect(body["data"]).toBeNull();
    expect(body["messages"]).toEqual(["ERROR: 读不出 hub 的状态文件"]);
  });
});
