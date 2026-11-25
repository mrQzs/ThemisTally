// T073 的替身用例（桌面端 §5.3、D01/D02、U4）：内核子进程走 fake-kernel.mjs（照 kernel-runner.test.ts 的写法用 support 的
// startApp 起进程内的应用），用 FAKE_KERNEL_JSON 给一份 config hub letters --json 形状的 JSON。核对 argv 逐字、不带会话
// 401、任务号不合 ^T[0-9]{3,6}$ 回 400 且不起内核、HUB_LETTERS_ALLOW 的逐字段放行与遮罩（越界枚举、形状不合、非布尔值），
// 正文走默认脱敏（键值形状的假凭据只遮那一段、其余原样），以及内核退出 1 时回 200 且信封 ok 为假。凭据形状的值在运行时拼出来，
// 文件里不出现整串。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { argvsOf, envelopeOf, startApp, type StartedApp } from "./support.ts";

const LETTER_PATH = "/api/v1/hub/letters/T072";

/** 一封信交出的十个键（scripts/kit_roles.py 的 _hub_letter）：用不到的字段由调用方覆盖。 */
function letter(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    msg_id: "20261123T003000123456Z-owner-abcdef",
    at: "2026-11-23T00:30:00Z",
    from: "站主",
    to: "womovie-c8",
    task_id: "T072",
    in_reply_to: "none",
    type: "任务",
    unread: true,
    body: "第一行：摘要\n第二行：提交",
    body_truncated: false,
    ...fields,
  };
}

/** 键值形状的一段假凭据：运行时拼出来，文件里不出现整串（sk- 加 32 个 a 就是 SECRET_TOKEN_RE 认的形状）。 */
const TOKEN = `${"sk-"}${"a".repeat(32)}`;

/** config hub letters --json 形状的一份 JSON：一封全合格、一封头部字段是 null、一封越界。 */
const HUB_LETTERS_JSON = JSON.stringify({
  schema_version: "hub-letters.v1",
  task: "T072",
  letters: [
    letter({}),
    // 头部字段缺的都给 null（内核的 _hub_letter 对缺的键给 None）；正文里带 HTML 样式的文字
    letter({
      msg_id: "20261123T010500000000Z-exec-step-0a1b2c",
      at: null,
      from: null,
      to: null,
      task_id: "T073-5-exec",
      in_reply_to: null,
      type: null,
      unread: false,
      body: "执行端交付：改动 <b>x</b> 已完成",
      body_truncated: true,
    }),
    // 越界与形状不合的一封：编号、时刻、收发人、事由、复信、类型都不合格，两个布尔也不是布尔
    letter({
      msg_id: "not-a-msg-id",
      at: "2026-11-23 00:30:00",
      from: "someone-else",
      to: "someone-else",
      task_id: "",
      in_reply_to: "yesterday",
      type: "",
      unread: "yes",
      body: `第一行：摘要\napi_key: ${TOKEN}\n第三行：验证`,
      body_truncated: 1,
    }),
  ],
});

let started: StartedApp | null = null;

beforeEach(() => {
  delete process.env["FAKE_KERNEL_STDERR"];
  delete process.env["FAKE_KERNEL_EXIT"];
});

afterEach(async () => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_STDERR"];
  delete process.env["FAKE_KERNEL_EXIT"];
  await started?.dispose();
  started = null;
});

/** 响应正文里的 data。 */
function dataOf(body: Record<string, unknown>): Record<string, unknown> {
  return (body["data"] as Record<string, unknown>) ?? {};
}

describe("读路由 GET /api/v1/hub/letters/<T>（fake-kernel.mjs 演 config hub letters --json）", () => {
  it("argv 恰为 config hub letters --task=T072 --json、不带会话 401", async () => {
    process.env["FAKE_KERNEL_JSON"] = HUB_LETTERS_JSON;
    started = await startApp();
    const anon = await started.getAnon(LETTER_PATH);
    expect(anon.status, "不带会话一律 401").toBe(401);
    const res = await started.get(LETTER_PATH);
    expect(res.status).toBe(200);
    const body = await envelopeOf(res);
    expect(body["ok"]).toBe(true);
    expect(body["exit_code"]).toBe(0);
    expect(argvsOf(started.report), "读路由交出的 argv").toEqual([["config", "hub", "letters", "--task=T072", "--json"]]);
    expect(body["command"]).toEqual(["config", "hub", "letters", "--task=T072", "--json"]);
    expect(dataOf(body)["schema_version"]).toBe("hub-letters.v1");
    expect(dataOf(body)["task"]).toBe("T072");
  });

  it("十一个登记字段：合格值与 null 原样到达", async () => {
    process.env["FAKE_KERNEL_JSON"] = HUB_LETTERS_JSON;
    started = await startApp();
    const body = await envelopeOf(await started.get(LETTER_PATH));
    const letters = dataOf(body)["letters"] as Record<string, unknown>[];
    expect(letters).toHaveLength(3);
    // 第一封：十个键全合格，原样到达
    expect(letters[0]).toEqual({
      msg_id: "20261123T003000123456Z-owner-abcdef",
      at: "2026-11-23T00:30:00Z",
      from: "站主",
      to: "womovie-c8",
      task_id: "T072",
      in_reply_to: "none",
      type: "任务",
      unread: true,
      body: "第一行：摘要\n第二行：提交",
      body_truncated: false,
    });
    // 第二封：可空的头部字段给 null 时原样到达，带阶段后缀的事由与 HTML 样式的正文也原样
    const second = letters[1] as Record<string, unknown>;
    for (const key of ["at", "from", "to", "in_reply_to", "type"]) expect(second[key], key).toBeNull();
    expect(second["task_id"]).toBe("T073-5-exec");
    expect(second["unread"]).toBe(false);
    expect(second["body_truncated"]).toBe(true);
    expect(second["body"]).toBe("执行端交付：改动 <b>x</b> 已完成");
    expect(second["msg_id"]).toBe("20261123T010500000000Z-exec-step-0a1b2c");
  });

  it("越界的枚举、不合形状的值与非布尔一律遮成 <redacted>；正文只遮像凭据的那一段", async () => {
    process.env["FAKE_KERNEL_JSON"] = HUB_LETTERS_JSON;
    started = await startApp();
    const body = await envelopeOf(await started.get(LETTER_PATH));
    const letters = dataOf(body)["letters"] as Record<string, unknown>[];
    const bogus = letters[2] as Record<string, unknown>;
    expect(bogus["msg_id"], "不合形状的信件编号应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["at"], "不是秒级 ISO UTC 应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["from"], "越界的发信人应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["to"], "越界的收信人应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["task_id"], "不合形状的事由应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["in_reply_to"], "不是 none 也不是信件编号应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["type"], "越界的信件类型应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["unread"], "不是布尔应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["body_truncated"], "不是布尔应遮成 <redacted>").toBe("<redacted>");
    // 正文没登记：走默认脱敏，键值形状的假凭据只遮那一段，其余原样
    expect(bogus["body"]).toBe("第一行：摘要\napi_key: <redacted>\n第三行：验证");
    const text = JSON.stringify(body);
    expect(text, "凭据形状的值整个正文都不出现").not.toContain(TOKEN);
    // 同一份数据里合格的字段没被牵连
    expect((letters[0] as Record<string, unknown>)["body"]).toBe("第一行：摘要\n第二行：提交");
  });

  it("任务号不合 ^T[0-9]{3,6}$：400 且不起内核", async () => {
    process.env["FAKE_KERNEL_JSON"] = HUB_LETTERS_JSON;
    started = await startApp();
    for (const target of ["/api/v1/hub/letters/T07", "/api/v1/hub/letters/x072", "/api/v1/hub/letters/T072-5-exec"]) {
      const res = await started.get(target);
      expect(res.status, target).toBe(400);
      const body = await envelopeOf(res);
      expect(body["ok"], target).toBe(false);
      expect(body["exit_code"], target).toBe(null);
      expect(body["messages"], target).toEqual(["ERROR: 任务号不合法"]);
    }
    expect(argvsOf(started.report), "任务号不合法不起内核").toEqual([]);
  });

  it("内核退出 1 时回 200、信封 ok 为假", async () => {
    process.env["FAKE_KERNEL_JSON"] = "{ 不是合法的 JSON";
    process.env["FAKE_KERNEL_EXIT"] = "1";
    process.env["FAKE_KERNEL_STDERR"] = "ERROR: 读不出信箱";
    started = await startApp();
    const res = await started.get(LETTER_PATH);
    expect(res.status, "内核退出非 0 也回 200").toBe(200);
    const body = await envelopeOf(res);
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(1);
    expect(body["data"]).toBeNull();
    expect(body["messages"]).toEqual(["ERROR: 读不出信箱"]);
  });
});
