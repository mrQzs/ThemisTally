// T083 片一的替身用例：hub.reply 的登记与校验、argv、令牌、执行与路由（桌面端 §5.3、D01–D07）。进程内建 app（照
// write-config.test.ts 的写法），内核子进程走替身 fake-write-kernel.mjs。结构断言用 FAKE_WRITE_PREVIEW 覆盖成一份带
// preview 对象的 hub.reply 预览；执行那一支带 --json，替身的「读一支」（argv 有 --json 且没有 --dry-run）接住它——退出码取
// FAKE_KERNEL_EXIT，所以退出 4 由 FAKE_KERNEL_EXIT=4 触发（预览在设它之前先拿号）。替身只改了两处：SUBACTIONS.hub 加
// reply、stateFor 加 hub.reply 一支，其余记号一个未动。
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

const MSG = "20261127T120000000000Z-planner-opus-abcdef";
const MSG2 = "20261127T120000000000Z-planner-opus-ffffff";
const REPLY_STATE = `v1;letter=${"a".repeat(64)};replies=${"b".repeat(64)};task=${"c".repeat(64)}`;
/** 带 preview 对象的 hub.reply 预览（照内核 _hub_reply_preview 的形状；state 是 letter/replies/task 三段的令牌）。 */
const HUB_REPLY_PREVIEW = JSON.stringify({
  dry_run: true,
  action: "hub.reply",
  needs_yes: false,
  notes: [],
  preview: {
    from: "站主", to: "womovie-c8", type: "回复", task_id: "T083", in_reply_to: MSG,
    decision: false, rework: null, carry: null, facts_checked: false, chars: 16, sha256_12: "abcdef012345",
  },
  state: REPLY_STATE,
});

const CONFIRM_409 = "ERROR: 确认号无效、已过期或已用过：请重新预览";
const ARGV_409 = "ERROR: 确认号与这次请求的参数不符：请重新预览";
const PREVIEW_500 = "ERROR: 内核的预览不合格";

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
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-reply-"));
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

/** 执行一支的 argv（begin 行里有 --expect-state= 的，去重保持次序）。 */
function executionArgvs(report: string): string[][] {
  return readReport(report)
    .filter((line) => line.event === "begin" && line.argv.some((part) => part.startsWith("--expect-state=")))
    .map((line) => [...line.argv]);
}

const messagesOf = async (res: Response): Promise<unknown> => ((await res.json()) as Record<string, unknown>)["messages"];

/** 预览一次 hub.reply，取回状态、确认号与正文。 */
async function previewReply(app: WriteApp, args: Record<string, unknown>): Promise<{ status: number; confirmation: string; body: Record<string, unknown>; text: string }> {
  const res = await app.post("/api/v1/preview", { action: "hub.reply", args });
  const text = await res.text();
  const body = JSON.parse(text) as Record<string, unknown>;
  const data = body["data"] as Record<string, unknown> | null;
  return { status: res.status, confirmation: (data?.["confirmation"] as string) ?? "", body, text };
}

let started: WriteApp | null = null;

beforeEach(() => {
  for (const name of FAKE_VARS) delete process.env[name];
});

afterEach(async () => {
  for (const name of FAKE_VARS) delete process.env[name];
  await started?.dispose();
  started = null;
});

describe("hub.reply：预览 → 执行 → argv（D03/D06/D07）", () => {
  it("合法基线：预览 200、确认号 43 位、data.preview 是内核整份 JSON（无 state）、令牌不外泄", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = HUB_REPLY_PREVIEW;
    const { status, confirmation, body, text } = await previewReply(started, { task: "T083", reply_to: MSG, text: "demo reply body" });
    expect(status).toBe(200);
    expect(confirmation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const preview = (body["data"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    expect(Object.keys(preview).sort()).toEqual(["action", "dry_run", "needs_yes", "notes", "preview"]);
    expect(preview, "顶层 state 已拿掉").not.toHaveProperty("state");
    expect((preview["preview"] as Record<string, unknown>), "内核 preview 对象里也没有 state").not.toHaveProperty("state");
    expect(text, "整条令牌不外泄").not.toContain(REPLY_STATE);
    for (const segment of REPLY_STATE.match(/[0-9a-f]{64}/gu) ?? []) {
      expect(text, `令牌段 ${segment.slice(0, 8)}… 不外泄`).not.toContain(segment);
    }
  });

  it("执行 argv 逐项：config hub reply --task= --reply-to= --body-b64= --json --expect-state=（无 --yes），base64 解出来等于正文、data 恒为 null", async () => {
    started = await startApp();
    const { confirmation } = await previewReply(started, { task: "T083", reply_to: MSG, text: "demo reply body" });
    const token = started.confirmations.get(confirmation)?.state ?? "";
    expect(token).toMatch(/^v1;letter=(?:[0-9a-f]{64}|absent);replies=(?:[0-9a-f]{64}|absent);task=(?:[0-9a-f]{64}|absent)$/u);
    const res = await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: "demo reply body", confirmation });
    expect(res.status).toBe(200);
    const argv = executionArgvs(started.report)[0] ?? [];
    expect(argv).toEqual(["config", "hub", "reply", "--task=T083", `--reply-to=${MSG}`, "--body-b64=ZGVtbyByZXBseSBib2R5", "--json", `--expect-state=${token}`]);
    expect(argv.some((part) => part === "--yes"), "hub.reply 没有 --yes").toBe(false);
    const b64 = argv.find((part) => part.startsWith("--body-b64="))?.slice("--body-b64=".length) ?? "";
    expect(Buffer.from(b64, "base64").toString("utf8")).toBe("demo reply body");
    expect(((await res.json()) as Record<string, unknown>)["data"], "写命令的 data 恒为 null").toBeNull();
  });
});

describe("hub.reply：令牌不外泄（D05）", () => {
  it("替身报告的 expect_state 与整条令牌逐字一致；预览/执行/操作正文都不含令牌", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = HUB_REPLY_PREVIEW;
    const { confirmation, text: previewText } = await previewReply(started, { task: "T083", reply_to: MSG, text: "demo reply body" });
    const token = started.confirmations.get(confirmation)?.state ?? "";
    expect(token).toBe(REPLY_STATE);
    const execText = await (await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: "demo reply body", confirmation })).text();
    const opText = await (await started.get(`/api/v1/operations/${confirmation}`)).text();
    for (const [label, text] of [["预览", previewText], ["执行", execText], ["操作", opText]] as const) {
      expect(text, `${label} 正文不该含整条令牌`).not.toContain(token);
      for (const segment of token.match(/[0-9a-f]{64}/gu) ?? []) {
        expect(text, `${label} 正文不该含令牌段 ${segment.slice(0, 8)}…`).not.toContain(segment);
      }
    }
    const expectStates = readReport(started.report)
      .filter((line) => line.event === "begin" && line.argv.some((part) => part.startsWith("--expect-state=")))
      .map((line) => (line as unknown as { expect_state: string | null }).expect_state);
    expect(expectStates).toEqual([token]);
  });
});

describe("hub.reply：八类 400 与未知键、缺必填（D01/D02，不起子进程）", () => {
  const cases: readonly { label: string; args: Record<string, unknown>; message: string }[] = [
    { label: "task 不是 T0xx", args: { task: "T-83", reply_to: MSG, text: "x" }, message: "task 不合法" },
    { label: "reply_to 不合编号形状", args: { task: "T083", reply_to: "bad", text: "x" }, message: "reply_to 不合法" },
    { label: "text 空（只有空白）", args: { task: "T083", reply_to: MSG, text: "   " }, message: "text 不合法" },
    { label: "text 超过 2000 码点", args: { task: "T083", reply_to: MSG, text: "x".repeat(2001) }, message: "text 不合法" },
    { label: "text 含 C0 控制字符", args: { task: "T083", reply_to: MSG, text: "a\u0001b" }, message: "text 不合法" },
    { label: "text 含 DEL", args: { task: "T083", reply_to: MSG, text: "a\u007fb" }, message: "text 不合法" },
    { label: "decision 不是布尔", args: { task: "T083", reply_to: MSG, text: "x", decision: "true" }, message: "decision 不合法" },
    { label: "rework 不是七个阶段之一", args: { task: "T083", reply_to: MSG, text: "x", rework: "nope" }, message: "rework 不合法" },
    { label: "带 carry", args: { task: "T083", reply_to: MSG, text: "x", carry: "attempt-001" }, message: "参数含有未知键" },
    { label: "带 facts_checked", args: { task: "T083", reply_to: MSG, text: "x", facts_checked: true }, message: "参数含有未知键" },
    { label: "缺 task", args: { reply_to: MSG, text: "x" }, message: "参数缺少必填键" },
  ];
  for (const row of cases) {
    it(`${row.label} → 400「${row.message}」，不起子进程`, async () => {
      started = await startApp();
      const res = await started.post("/api/v1/preview", { action: "hub.reply", args: row.args });
      expect(res.status, row.label).toBe(400);
      expect(await messagesOf(res)).toEqual([`ERROR: ${row.message}`]);
      expect(argvsOf(started.report), `${row.label} 不起子进程`).toEqual([]);
    });
  }
});

describe("hub.reply：确认号的核对次序（D07）", () => {
  it("缺号、不是字符串、格式不对、不在表里 → 409「确认号无效…」，不起子进程", async () => {
    started = await startApp();
    for (const value of [undefined, 5, "short", "C".repeat(43)]) {
      const body: Record<string, unknown> = { task: "T083", text: "x" };
      if (value !== undefined) body["confirmation"] = value;
      const res = await started.post(`/api/v1/hub/inbox/${MSG}/reply`, body);
      expect(res.status, JSON.stringify(value)).toBe(409);
      expect(await messagesOf(res)).toEqual([CONFIRM_409]);
    }
    expect(argvsOf(started.report), "确认号不合格不起子进程").toEqual([]);
  });

  it("过期 → 409「确认号无效…」，不起子进程", async () => {
    started = await startApp();
    const { confirmation } = await previewReply(started, { task: "T083", reply_to: MSG, text: "x" });
    started.advanceClock(60_001);
    const res = await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: "x", confirmation });
    expect(res.status).toBe(409);
    expect(await messagesOf(res)).toEqual([CONFIRM_409]);
    expect(executionArgvs(started.report)).toEqual([]);
  });

  it("用第二次 → 409「确认号无效…」，只执行一次", async () => {
    started = await startApp();
    const { confirmation } = await previewReply(started, { task: "T083", reply_to: MSG, text: "x" });
    expect((await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: "x", confirmation })).status).toBe(200);
    const second = await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: "x", confirmation });
    expect(second.status).toBe(409);
    expect(await messagesOf(second)).toEqual([CONFIRM_409]);
    expect(readReport(started.report).filter((l) => l.event === "begin" && l.argv.some((p) => p.startsWith("--expect-state="))).length, "只执行一次").toBe(1);
  });

  it("换参数（task 不同）→ 409「参数不符」，号仍可按原参数用", async () => {
    started = await startApp();
    const { confirmation } = await previewReply(started, { task: "T083", reply_to: MSG, text: "x" });
    const wrong = await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T084", text: "x", confirmation });
    expect(wrong.status).toBe(409);
    expect(await messagesOf(wrong)).toEqual([ARGV_409]);
    expect(executionArgvs(started.report), "参数不符不消耗号、不起子进程").toEqual([]);
    const right = await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: "x", confirmation });
    expect(right.status, "号仍可按原参数用").toBe(200);
  });
});

describe("hub.reply：路径参数压正文（M16）", () => {
  it("正文给错 reply_to 时仍按路径执行：200，执行 argv 的 --reply-to 是路径值", async () => {
    started = await startApp();
    const { confirmation } = await previewReply(started, { task: "T083", reply_to: MSG, text: "x" });
    const res = await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: "x", reply_to: MSG2, confirmation });
    expect(res.status, "路径 reply_to 压过正文").toBe(200);
    const argv = executionArgvs(started.report)[0] ?? [];
    expect(argv, "执行 argv 用路径的 reply_to").toContain(`--reply-to=${MSG}`);
    expect(argv).not.toContain(`--reply-to=${MSG2}`);
  });
});

describe("hub.reply：退出 4 → 409 stale（D06）", () => {
  it("执行退出 4 → 409、exit_code 是 4、操作记 stale", async () => {
    started = await startApp();
    const { confirmation } = await previewReply(started, { task: "T083", reply_to: MSG, text: "x" });
    process.env["FAKE_KERNEL_EXIT"] = "4"; // 执行一支（带 --json）走替身的读一支，退出码取 FAKE_KERNEL_EXIT
    const res = await started.post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: "x", confirmation });
    expect(res.status).toBe(409);
    expect(((await res.json()) as Record<string, unknown>)["exit_code"]).toBe(4);
    const op = (await (await started.get(`/api/v1/operations/${confirmation}`)).json()) as Record<string, unknown>;
    expect(op["state"]).toBe("stale");
  });
});

describe("hub.reply：预览不合格 → 500（D05）", () => {
  it("state 是别的 action 的令牌形状（config=）→ 500「内核的预览不合格」，不发号", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = JSON.stringify({
      dry_run: true, action: "hub.reply", needs_yes: false, notes: [], preview: { from: "站主" }, state: `v1;config=${"0".repeat(64)}`,
    });
    const res = await started.post("/api/v1/preview", { action: "hub.reply", args: { task: "T083", reply_to: MSG, text: "x" } });
    expect(res.status).toBe(500);
    expect(await messagesOf(res)).toEqual([PREVIEW_500]);
    expect(started.confirmations.size, "坏令牌不发确认号").toBe(0);
  });

  it("预览 action 与请求不同 → 500「内核的预览不合格」，不发号", async () => {
    started = await startApp();
    process.env["FAKE_WRITE_PREVIEW"] = JSON.stringify({
      dry_run: true, action: "role.set", needs_yes: false, notes: [], preview: {}, state: REPLY_STATE,
    });
    const res = await started.post("/api/v1/preview", { action: "hub.reply", args: { task: "T083", reply_to: MSG, text: "x" } });
    expect(res.status).toBe(500);
    expect(await messagesOf(res)).toEqual([PREVIEW_500]);
    expect(started.confirmations.size, "action 不符不发确认号").toBe(0);
  });
});

describe("hub.reply：decision 的三种写法（D03，M7）", () => {
  it("true → argv 带 --decision；false → argv 带 --no-decision；不给 → 两个开关都不在", async () => {
    started = await startApp();
    const app = started;
    const run = async (decision: unknown): Promise<string[]> => {
      const args: Record<string, unknown> = { task: "T083", reply_to: MSG, text: "x" };
      if (decision !== undefined) args["decision"] = decision;
      const { confirmation } = await previewReply(app, args);
      const body: Record<string, unknown> = { task: "T083", text: "x", confirmation };
      if (decision !== undefined) body["decision"] = decision;
      await app.post(`/api/v1/hub/inbox/${MSG}/reply`, body);
      return executionArgvs(app.report).at(-1) ?? [];
    };
    expect(await run(true)).toContain("--decision");
    expect(await run(true)).not.toContain("--decision=true");
    expect(await run(false)).toContain("--no-decision");
    expect((await run(undefined)).some((part) => part.startsWith("--decision") || part.startsWith("--no-decision"))).toBe(false);
  });
});
