// T086 片一的替身用例：hub.stop 与 hub.budget 的登记与校验、argv、令牌、执行与路由（桌面端 §5.3、D01–D07、D08）。
// 进程内建 app（照 write-config.test.ts 的写法），内核子进程走替身 fake-write-kernel.mjs。结构断言用 FAKE_WRITE_PREVIEW
// 覆盖成带 preview 对象的 hub.stop / hub.budget 预览；执行那一支带 --json 与 --expect-state=，落到替身的 FAKE_WRITE_PLAN
// 一支（T086 把「读一支」的判据收窄成「含 --json 且没有以 --expect-state= 开头的项」，busy 档才可达）。替身另加了两处：
// SUBACTIONS 字面量之后补 hub.stop 与 hub.budget、stateFor 给两个 action 派各自形状的令牌。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type App } from "../src/app.ts";
import { KernelRunner } from "../src/kernel.ts";
import { writeRoutes } from "../src/writeroutes.ts";
import { ConfirmationTable } from "../src/confirmations.ts";
import { OperationTable } from "../src/operations.ts";
import { argvsOf, readReport } from "./support.ts";
import { TS_ROOT } from "./harness.ts";

const FAKE_WRITE_KERNEL = join(TS_ROOT, "packages", "ui", "test", "fixtures", "fake-write-kernel.mjs");
const FAKE_VARS = ["FAKE_WRITE_PREVIEW", "FAKE_WRITE_PLAN", "FAKE_WRITE_GATE", "FAKE_WRITE_BEGIN", "FAKE_KERNEL_EXIT", "FAKE_WRITE_SLOW_GATE", "FAKE_WRITE_SLEEP_MS"];

const TASK = "T086";
const DEMO_BODY = "demo stop body";
const DEMO_REASON = "demo budget reason";
const BODY_B64 = "ZGVtbyBzdG9wIGJvZHk=";
const REASON_B64 = "ZGVtbyBidWRnZXQgcmVhc29u";
const STOP_STATE = `v1;task=${"a".repeat(64)}`;
const BUDGET_STATE = `v1;task=${"b".repeat(64)};contract=${"c".repeat(64)}`;
const REPLY_STATE = `v1;letter=${"d".repeat(64)};replies=${"e".repeat(64)};task=${"f".repeat(64)}`;
const REPLY_TO = "20261127T120000000000Z-planner-opus-abcdef";
const BUSY_LINE = "ERROR: T086 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）";
const CONFIRM_409 = "ERROR: 确认号无效、已过期或已用过：请重新预览";
const ARGV_409 = "ERROR: 确认号与这次请求的参数不符：请重新预览";
const PREVIEW_500 = "ERROR: 内核的预览不合格";

/** 带 preview 对象的 hub.stop 预览（照内核 _hub_stop_preview 的形状；state 是 v1;task=… 一段的令牌）。 */
const STOP_PREVIEW = JSON.stringify({
  dry_run: true,
  action: "hub.stop",
  needs_yes: false,
  notes: [],
  preview: {
    from: "站主", to: "womovie-c8", type: "停止", task_id: TASK, chars: [...DEMO_BODY].length, sha256_12: "abcdef012345",
    api_key: "sk-abcdefghijklmnopqrstuvwxyz012345",
  },
  state: STOP_STATE,
});

/** 带 preview 对象的 hub.budget 预览（照内核 _hub_budget_preview 的形状；version 与两个上限都是两元数组）。 */
const BUDGET_PREVIEW = JSON.stringify({
  dry_run: true,
  action: "hub.budget",
  needs_yes: false,
  notes: [],
  preview: {
    task_id: TASK, version: [3, 4], attempts_used: 2, max_attempts_total: [6, 9], max_wall_seconds_total: [21600, 32400],
    chars: [...DEMO_REASON].length, sha256_12: "abcdef012345",
  },
  state: BUDGET_STATE,
});

/** hub.reply 的预览（busy 一例里让 hub.reply 仍回 200、ok 为假）。 */
const REPLY_PREVIEW = JSON.stringify({
  dry_run: true, action: "hub.reply", needs_yes: false, notes: [], preview: { from: "站主", to: "womovie-c8", type: "回复", task_id: TASK }, state: REPLY_STATE,
});

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

interface WriteApp {
  readonly app: App;
  readonly runner: KernelRunner;
  readonly confirmations: ConfirmationTable;
  readonly operations: OperationTable;
  readonly report: string;
  advanceClock(ms: number): void;
  get(target: string): Promise<Response>;
  post(target: string, body: unknown): Promise<Response>;
  dispose(): Promise<void>;
}

async function startApp(): Promise<WriteApp> {
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-stop-budget-"));
  const report = join(dir, "report.jsonl");
  process.env["FAKE_KERNEL_REPORT"] = report;
  const runner = new KernelRunner({ repo: TS_ROOT, commandPrefix: [process.execPath, FAKE_WRITE_KERNEL] });
  let clock = 1000;
  const confirmations = new ConfirmationTable({ now: () => clock });
  const operations = new OperationTable();
  const app = createApp({ port: 1, assets: dir, controlToken: "t".repeat(43), extraRoutes: writeRoutes({ runner, confirmations, operations }) });
  const nonce = app.issueBootstrap();
  const booted = await app.fetch(new Request(`http://127.0.0.1:1/bootstrap/${nonce}`, { headers: { host: "127.0.0.1:1" } }));
  const cookie = booted.headers.get("set-cookie")?.split(";")[0] ?? "";
  const headers = { host: "127.0.0.1:1", cookie, origin: "http://127.0.0.1:1", "x-themis-ui": "1", "content-type": "application/json" };
  return {
    app,
    runner,
    confirmations,
    operations,
    report,
    advanceClock: (ms) => {
      clock += ms;
    },
    get: (target) => app.fetch(new Request(`http://127.0.0.1:1${target}`, { headers: { host: "127.0.0.1:1", cookie } })),
    post: (target, body) => app.fetch(new Request(`http://127.0.0.1:1${target}`, { method: "POST", headers, body: JSON.stringify(body) })),
    dispose: async () => {
      delete process.env["FAKE_KERNEL_REPORT"];
      await runner.shutdown();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** 执行那一支的 argv（begin 行里有 --expect-state= 的，去重保持次序）。 */
function executionArgvs(report: string): string[][] {
  return readReport(report)
    .filter((line) => line.event === "begin" && line.argv.some((part) => part.startsWith("--expect-state=")))
    .map((line) => [...line.argv]);
}

/** 等替身真的把某一条 argv 写进报告（照 kernel-runner.test.ts 的 waitForBegin 写法，不固定睡几百毫秒）。 */
async function waitForBegin(report: string, predicate: (argv: readonly string[]) => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (readReport(report).some((line) => line.event === "begin" && predicate(line.argv))) return;
    await sleep(25);
  }
  throw new Error("替身没有把期望的那一支写进报告");
}

const messagesOf = async (res: Response): Promise<unknown> => ((await res.json()) as Record<string, unknown>)["messages"];

/** 预览一次，取回状态、确认号、信封正文与正文原文。 */
async function preview(
  started: WriteApp,
  action: string,
  args: Record<string, unknown>,
): Promise<{ status: number; confirmation: string; body: Record<string, unknown>; text: string }> {
  const res = await started.post("/api/v1/preview", { action, args });
  const text = await res.text();
  const body = JSON.parse(text) as Record<string, unknown>;
  const data = body["data"] as Record<string, unknown> | null;
  return { status: res.status, confirmation: (data?.["confirmation"] as string) ?? "", body, text };
}

const STOP_ARGS: Record<string, unknown> = { task: TASK, text: DEMO_BODY };
const BUDGET_ARGS: Record<string, unknown> = { task: TASK, attempts: 5, reason: DEMO_REASON };

let started: WriteApp | null = null;

beforeEach(() => {
  for (const name of FAKE_VARS) delete process.env[name];
});

afterEach(async () => {
  for (const name of FAKE_VARS) delete process.env[name];
  await started?.dispose();
  started = null;
});

describe("hub.stop 与 hub.budget：合法基线的预览（D01/D04）", () => {
  for (const [label, action, args, previewJson, token] of [
    ["hub.stop", "hub.stop", STOP_ARGS, STOP_PREVIEW, STOP_STATE],
    ["hub.budget", "hub.budget", BUDGET_ARGS, BUDGET_PREVIEW, BUDGET_STATE],
  ] as const) {
    it(`${label}：预览 200、确认号 43 位、data.preview 是内核整份 JSON（无 state）、令牌不外泄`, async () => {
      started = await startApp();
      process.env["FAKE_WRITE_PREVIEW"] = previewJson;
      const out = await preview(started, action, args);
      expect(out.status, out.text.slice(0, 200)).toBe(200);
      expect(out.confirmation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
      const data = out.body["data"] as Record<string, unknown>;
      const shown = data["preview"] as Record<string, unknown>;
      expect(Object.keys(shown).sort()).toEqual(["action", "dry_run", "needs_yes", "notes", "preview"]);
      expect(shown, "顶层 state 已拿掉").not.toHaveProperty("state");
      expect(shown["preview"] as Record<string, unknown>, "内核 preview 对象里也没有 state").not.toHaveProperty("state");
      const inner = shown["preview"] as Record<string, unknown>;
      expect(inner["task_id"]).toBe(TASK);
      expect(inner["sha256_12"]).toMatch(/^[0-9a-f]{12}$/u);
      if (action === "hub.stop") expect(inner["api_key"], "敏感键照样遮掉").toBe("<redacted>");
      expect(out.text, "整条令牌不外泄").not.toContain(token);
      for (const segment of token.match(/[0-9a-f]{64}/gu) ?? []) {
        expect(out.text, `令牌段 ${segment.slice(0, 8)}… 不外泄`).not.toContain(segment);
      }
      expect(out.text, "正文里不出现令牌原文").not.toContain("v1;task=");
    });
  }
});

describe("hub.stop 与 hub.budget：八类 400（D01，不起子进程）", () => {
  const cases: readonly { label: string; action: string; args: Record<string, unknown>; message: string }[] = [
    { label: "stop 带未知键 attempts", action: "hub.stop", args: { ...STOP_ARGS, attempts: 5 }, message: "参数含有未知键" },
    { label: "budget 带未知键 text", action: "hub.budget", args: { ...BUDGET_ARGS, text: "x" }, message: "参数含有未知键" },
    { label: "stop 缺 text", action: "hub.stop", args: { task: TASK }, message: "参数缺少必填键" },
    { label: "budget 缺 reason", action: "hub.budget", args: { task: TASK, attempts: 5 }, message: "参数缺少必填键" },
    { label: "stop 的 task 不是 T0xx", action: "hub.stop", args: { task: "T-86", text: DEMO_BODY }, message: "task 不合法" },
    { label: "budget 的 task 是小写 slug", action: "hub.budget", args: { task: "t086", attempts: 5, reason: DEMO_REASON }, message: "task 不合法" },
    { label: "attempts 取 0", action: "hub.budget", args: { ...BUDGET_ARGS, attempts: 0 }, message: "attempts 不合法" },
    { label: "attempts 取 21", action: "hub.budget", args: { ...BUDGET_ARGS, attempts: 21 }, message: "attempts 不合法" },
    { label: "attempts 取 1.5", action: "hub.budget", args: { ...BUDGET_ARGS, attempts: 1.5 }, message: "attempts 不合法" },
    { label: "attempts 是字符串 5", action: "hub.budget", args: { ...BUDGET_ARGS, attempts: "5" }, message: "attempts 不合法" },
    { label: "attempts 是 true", action: "hub.budget", args: { ...BUDGET_ARGS, attempts: true }, message: "attempts 不合法" },
    { label: "stop 的 text 只有空白", action: "hub.stop", args: { ...STOP_ARGS, text: "   " }, message: "text 不合法" },
    { label: "stop 的 text 超长（2001 码点）", action: "hub.stop", args: { ...STOP_ARGS, text: "x".repeat(2001) }, message: "text 不合法" },
    { label: "budget 的 reason 空", action: "hub.budget", args: { ...BUDGET_ARGS, reason: "" }, message: "reason 不合法" },
    { label: "budget 的 reason 超长（2001 码点）", action: "hub.budget", args: { ...BUDGET_ARGS, reason: "x".repeat(2001) }, message: "reason 不合法" },
    { label: "stop 的 text 含 C0", action: "hub.stop", args: { ...STOP_ARGS, text: "a\u0001b" }, message: "text 不合法" },
    { label: "budget 的 reason 含 C0", action: "hub.budget", args: { ...BUDGET_ARGS, reason: "a\u0001b" }, message: "reason 不合法" },
  ];
  for (const row of cases) {
    it(`${row.label} → 400「${row.message}」，不起子进程`, async () => {
      started = await startApp();
      const res = await started.post("/api/v1/preview", { action: row.action, args: row.args });
      expect(res.status, row.label).toBe(400);
      expect(await messagesOf(res)).toEqual([`ERROR: ${row.message}`]);
      expect(argvsOf(started.report), `${row.label} 不起子进程`).toEqual([]);
    });
  }
});

describe("hub.stop 与 hub.budget：执行的 argv 逐项（D02/D05）", () => {
  it("stop：config hub stop --task= --body-b64= --json --expect-state=（--json 在前、没有 --yes），base64 解出来等于正文", async () => {
    started = await startApp();
    const { confirmation } = await preview(started, "hub.stop", STOP_ARGS);
    const token = started.confirmations.get(confirmation)?.state ?? "";
    expect(token).toMatch(/^v1;task=(?:[0-9a-f]{64}|absent)$/u);
    const res = await started.post(`/api/v1/hub/tasks/${TASK}/stop`, { text: DEMO_BODY, confirmation });
    expect(res.status).toBe(200);
    await waitForBegin(started.report, (argv) => argv.some((part) => part.startsWith("--expect-state=")));
    const argv = executionArgvs(started.report)[0] ?? [];
    expect(argv).toEqual(["config", "hub", "stop", `--task=${TASK}`, `--body-b64=${BODY_B64}`, "--json", `--expect-state=${token}`]);
    expect(argv.some((part) => part === "--yes"), "hub.stop 没有 --yes").toBe(false);
    expect(argv.indexOf("--json")).toBeLessThan(argv.indexOf(`--expect-state=${token}`));
    expect(Buffer.from(argv[4]?.slice("--body-b64=".length) ?? "", "base64").toString("utf8")).toBe(DEMO_BODY);
    expect(((await res.json()) as Record<string, unknown>)["data"], "写命令的 data 恒为 null").toBeNull();
  });

  it("budget：config hub budget --task= --attempts= --reason-b64= --json --expect-state=，base64 解出来等于理由", async () => {
    started = await startApp();
    const { confirmation } = await preview(started, "hub.budget", BUDGET_ARGS);
    const token = started.confirmations.get(confirmation)?.state ?? "";
    expect(token).toMatch(/^v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)$/u);
    const res = await started.post(`/api/v1/hub/tasks/${TASK}/budget`, { attempts: 5, reason: DEMO_REASON, confirmation });
    expect(res.status).toBe(200);
    await waitForBegin(started.report, (argv) => argv.some((part) => part.startsWith("--expect-state=")));
    const argv = executionArgvs(started.report)[0] ?? [];
    expect(argv).toEqual([
      "config", "hub", "budget", `--task=${TASK}`, "--attempts=5", `--reason-b64=${REASON_B64}`, "--json", `--expect-state=${token}`,
    ]);
    expect(argv.some((part) => part === "--yes"), "hub.budget 没有 --yes").toBe(false);
    expect(argv.indexOf("--json")).toBeLessThan(argv.indexOf(`--expect-state=${token}`));
    expect(Buffer.from(argv[5]?.slice("--reason-b64=".length) ?? "", "base64").toString("utf8")).toBe(DEMO_REASON);
  });

  it("预览 argv 是基础 argv 加 --dry-run --json（两个 action 都一样）", async () => {
    started = await startApp();
    await preview(started, "hub.stop", STOP_ARGS);
    await preview(started, "hub.budget", BUDGET_ARGS);
    const previews = argvsOf(started.report).filter((argv) => argv.includes("--dry-run"));
    expect(previews).toEqual([
      ["config", "hub", "stop", `--task=${TASK}`, `--body-b64=${BODY_B64}`, "--dry-run", "--json"],
      ["config", "hub", "budget", `--task=${TASK}`, "--attempts=5", `--reason-b64=${REASON_B64}`, "--dry-run", "--json"],
    ]);
  });
});

describe("hub.stop 与 hub.budget：令牌不外泄（D04）", () => {
  for (const [label, action, args, previewJson, token] of [
    ["hub.stop", "hub.stop", STOP_ARGS, STOP_PREVIEW, STOP_STATE],
    ["hub.budget", "hub.budget", BUDGET_ARGS, BUDGET_PREVIEW, BUDGET_STATE],
  ] as const) {
    it(`${label}：替身报告的 expect_state 与整条令牌逐字一致；预览/执行/操作正文都不含令牌`, async () => {
      started = await startApp();
      process.env["FAKE_WRITE_PREVIEW"] = previewJson;
      const out = await preview(started, action, args);
      const execRes = await started.post(
        action === "hub.stop" ? `/api/v1/hub/tasks/${TASK}/stop` : `/api/v1/hub/tasks/${TASK}/budget`,
        { ...(action === "hub.stop" ? { text: DEMO_BODY } : { attempts: 5, reason: DEMO_REASON }), confirmation: out.confirmation },
      );
      const execText = await execRes.text();
      const opText = await (await started.get(`/api/v1/operations/${out.confirmation}`)).text();
      for (const [where, text] of [["预览", out.text], ["执行", execText], ["操作", opText]] as const) {
        expect(text, `${label} ${where}正文不该含整条令牌`).not.toContain(token);
        for (const segment of token.match(/[0-9a-f]{64}/gu) ?? []) {
          expect(text, `${label} ${where}正文不该含令牌段 ${segment.slice(0, 8)}…`).not.toContain(segment);
        }
      }
      const expectStates = readReport(started.report)
        .filter((line) => line.event === "begin" && line.argv.some((part) => part.startsWith("--expect-state=")))
        .map((line) => (line as unknown as { expect_state: string | null }).expect_state);
      expect(expectStates).toEqual([token]);
    });
  }
});

describe("hub.stop 与 hub.budget：确认号的核对次序（D07）", () => {
  it("缺号、不是字符串、格式不对、不在表里 → 409「确认号无效…」，不起子进程", async () => {
    started = await startApp();
    for (const value of [undefined, 5, "short", "C".repeat(43)]) {
      const body: Record<string, unknown> = { text: DEMO_BODY };
      if (value !== undefined) body["confirmation"] = value;
      const res = await started.post(`/api/v1/hub/tasks/${TASK}/stop`, body);
      expect(res.status, JSON.stringify(value)).toBe(409);
      expect(await messagesOf(res)).toEqual([CONFIRM_409]);
    }
    expect(executionArgvs(started.report), "确认号不合格不起子进程").toEqual([]);
  });

  it("过期 → 409「确认号无效…」，不起子进程", async () => {
    started = await startApp();
    const { confirmation } = await preview(started, "hub.budget", BUDGET_ARGS);
    started.advanceClock(60_001);
    const res = await started.post(`/api/v1/hub/tasks/${TASK}/budget`, { attempts: 5, reason: DEMO_REASON, confirmation });
    expect(res.status).toBe(409);
    expect(await messagesOf(res)).toEqual([CONFIRM_409]);
    expect(executionArgvs(started.report)).toEqual([]);
  });

  it("用第二次 → 409「确认号无效…」，只执行一次", async () => {
    started = await startApp();
    const { confirmation } = await preview(started, "hub.stop", STOP_ARGS);
    expect((await started.post(`/api/v1/hub/tasks/${TASK}/stop`, { text: DEMO_BODY, confirmation })).status).toBe(200);
    const second = await started.post(`/api/v1/hub/tasks/${TASK}/stop`, { text: DEMO_BODY, confirmation });
    expect(second.status).toBe(409);
    expect(await messagesOf(second)).toEqual([CONFIRM_409]);
    expect(executionArgvs(started.report).length, "只执行一次").toBe(1);
  });

  it("换了参数（正文不同）→ 409「参数不符」，号仍可按原参数用", async () => {
    started = await startApp();
    const { confirmation } = await preview(started, "hub.stop", STOP_ARGS);
    const wrong = await started.post(`/api/v1/hub/tasks/${TASK}/stop`, { text: "另一段正文", confirmation });
    expect(wrong.status).toBe(409);
    expect(await messagesOf(wrong)).toEqual([ARGV_409]);
    expect(executionArgvs(started.report), "参数不符不消耗号、不起子进程").toEqual([]);
    const right = await started.post(`/api/v1/hub/tasks/${TASK}/stop`, { text: DEMO_BODY, confirmation });
    expect(right.status, "号仍可按原参数用").toBe(200);
  });

  it("路径参数压过正文里的 task：正文给错 task 时仍按路径执行", async () => {
    started = await startApp();
    const { confirmation } = await preview(started, "hub.stop", STOP_ARGS);
    const res = await started.post(`/api/v1/hub/tasks/${TASK}/stop`, { task: "T087", text: DEMO_BODY, confirmation });
    expect(res.status, "路径 task 压过正文").toBe(200);
    const argv = executionArgvs(started.report)[0] ?? [];
    expect(argv, "执行 argv 用路径的 task").toContain(`--task=${TASK}`);
    expect(argv).not.toContain("--task=T087");
  });
});

describe("hub.stop 与 hub.budget：退出码与信封（D06）", () => {
  it("退出 4 → 409、exit_code 是 4、操作记 stale", async () => {
    started = await startApp();
    const { confirmation } = await preview(started, "hub.stop", STOP_ARGS);
    process.env["FAKE_WRITE_PLAN"] = "stale";
    const res = await started.post(`/api/v1/hub/tasks/${TASK}/stop`, { text: DEMO_BODY, confirmation });
    expect(res.status).toBe(409);
    expect(((await res.json()) as Record<string, unknown>)["exit_code"]).toBe(4);
    const op = (await (await started.get(`/api/v1/operations/${confirmation}`)).json()) as Record<string, unknown>;
    expect(op["state"]).toBe("stale");
  });

  it("退出 3 → 409、exit_code 是 3、messages 是内核那一行原文、操作记 failed/exit", async () => {
    started = await startApp();
    const { confirmation } = await preview(started, "hub.budget", BUDGET_ARGS);
    process.env["FAKE_WRITE_PLAN"] = "busy";
    const res = await started.post(`/api/v1/hub/tasks/${TASK}/budget`, { attempts: 5, reason: DEMO_REASON, confirmation });
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["exit_code"]).toBe(3);
    expect(body["ok"]).toBe(false);
    expect(body["messages"]).toEqual([BUSY_LINE]);
    const op = (await (await started.get(`/api/v1/operations/${confirmation}`)).json()) as Record<string, unknown>;
    expect(op["state"]).toBe("failed");
    expect(op["reason"]).toBe("exit");
    expect(op["action"]).toBe("hub.budget");
  });

  it("同一个 busy 档下 hub.reply 仍回 200、ok 为假（退出 3 转 409 只对这两个 action）", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = REPLY_PREVIEW;
    const { confirmation } = await preview(started, "hub.reply", { task: TASK, reply_to: REPLY_TO, text: "x" });
    process.env["FAKE_WRITE_PLAN"] = "busy";
    const res = await started.post(`/api/v1/hub/inbox/${REPLY_TO}/reply`, { task: TASK, text: "x", confirmation });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(3);
    expect(body["messages"]).toEqual([BUSY_LINE]);
  });

  it("预览时内核退出 3 → 200、ok 为假、不发号（既有行为）", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_EXIT"] = "3";
    const out = await preview(started, "hub.stop", STOP_ARGS);
    expect(out.status).toBe(200);
    expect(out.body["ok"]).toBe(false);
    expect(out.body["exit_code"]).toBe(3);
    expect(started.confirmations.size, "不发确认号").toBe(0);
  });
});

describe("hub.stop 与 hub.budget：预览不合格 → 500（D04）", () => {
  it("stop 的 state 是别的形状（config=）→ 500「内核的预览不合格」，不发号", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = JSON.stringify({
      dry_run: true, action: "hub.stop", needs_yes: false, notes: [], preview: { from: "站主" }, state: `v1;config=${"0".repeat(64)}`,
    });
    const out = await preview(started, "hub.stop", STOP_ARGS);
    expect(out.status).toBe(500);
    expect(out.body["messages"]).toEqual([PREVIEW_500]);
    expect(started.confirmations.size, "坏令牌不发确认号").toBe(0);
  });

  it("budget 的 state 缺 contract 段 → 500「内核的预览不合格」，不发号", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = JSON.stringify({
      dry_run: true, action: "hub.budget", needs_yes: false, notes: [], preview: { task_id: TASK }, state: `v1;task=${"0".repeat(64)}`,
    });
    const out = await preview(started, "hub.budget", BUDGET_ARGS);
    expect(out.status).toBe(500);
    expect(out.body["messages"]).toEqual([PREVIEW_500]);
    expect(started.confirmations.size, "坏令牌不发确认号").toBe(0);
  });

  it("预览的 action 与请求不同 → 500「内核的预览不合格」，不发号", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = JSON.stringify({
      dry_run: true, action: "hub.set", needs_yes: false, notes: [], preview: {}, state: BUDGET_STATE,
    });
    const out = await preview(started, "hub.budget", BUDGET_ARGS);
    expect(out.status).toBe(500);
    expect(out.body["messages"]).toEqual([PREVIEW_500]);
    expect(started.confirmations.size, "action 不符不发确认号").toBe(0);
  });
});

describe("hub.stop 与 hub.budget：预览白名单（D08）", () => {
  it("stop 的 preview.type 是「停止」时原样放行，from/to/task_id/sha256_12 照旧", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = STOP_PREVIEW;
    const out = await preview(started, "hub.stop", STOP_ARGS);
    const inner = ((out.body["data"] as Record<string, unknown>)["preview"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    expect(inner["type"]).toBe("停止");
    expect(inner["from"]).toBe("站主");
    expect(inner["to"]).toBe("womovie-c8");
    expect(inner["task_id"]).toBe(TASK);
    expect(inner["chars"]).toBe([...DEMO_BODY].length);
    expect(inner["sha256_12"]).toBe("abcdef012345");
    expect(inner["api_key"]).toBe("<redacted>");
  });

  it("budget 的四个数值叶子合格值原样放行；越界的那一个元素遮成 <redacted>", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = BUDGET_PREVIEW;
    const good = ((await preview(started, "hub.budget", BUDGET_ARGS)).body["data"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    const goodInner = good["preview"] as Record<string, unknown>;
    expect(goodInner["version"]).toEqual([3, 4]);
    expect(goodInner["attempts_used"]).toBe(2);
    expect(goodInner["max_attempts_total"]).toEqual([6, 9]);
    expect(goodInner["max_wall_seconds_total"]).toEqual([21600, 32400]);

    process.env["FAKE_WRITE_PREVIEW"] = JSON.stringify({
      dry_run: true, action: "hub.budget", needs_yes: false, notes: [],
      preview: {
        task_id: TASK, version: [-1, 4], attempts_used: 2, max_attempts_total: [6, "9"], max_wall_seconds_total: [-1, 3], chars: 5, sha256_12: "abcdef012345",
      },
      state: BUDGET_STATE,
    });
    const bad = ((await preview(started, "hub.budget", BUDGET_ARGS)).body["data"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    const badInner = bad["preview"] as Record<string, unknown>;
    expect(badInner["version"]).toEqual(["<redacted>", 4]); // 逐元素：坏的是那一个元素
    expect(badInner["max_attempts_total"]).toEqual([6, "<redacted>"]);
    expect(badInner["max_wall_seconds_total"]).toEqual(["<redacted>", 3]);
    expect(badInner["attempts_used"]).toBe(2); // 好的那一个原样留着
  });
});
