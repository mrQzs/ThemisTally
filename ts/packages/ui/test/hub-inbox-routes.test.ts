// T079 的替身用例（桌面端 §5.3、D01/D02）：内核子进程走 fake-kernel.mjs（照 kernel-runner.test.ts 的写法用 support 的
// startApp 起进程内的应用），用 FAKE_KERNEL_JSON 给一份 config hub letters --to=站主 --json 形状的 JSON。核对无参与
// unread=1 两条 argv 逐字、不带会话 401、五类坏参数回 400 且不起内核、HUB_INBOX_ALLOW 的逐字段放行与遮罩（七个顶层键的
// 合格值与越界值、last 的 200 是 bigint、信件字段与 HUB_LETTERS_ALLOW 共用、未登记的键不丢——凭据形状的字符串只遮那一段），
// 以及内核退出 1 时回 200 且信封 ok 为假。凭据形状的值在运行时拼出来，文件里不出现整串。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { argvsOf, envelopeOf, startApp, type StartedApp } from "./support.ts";

const INBOX_PATH = "/api/v1/hub/inbox";
const ALL_ARGV = ["config", "hub", "letters", "--to=站主", "--last=200", "--json"];
const UNREAD_ARGV = ["config", "hub", "letters", "--to=站主", "--last=200", "--unread", "--json"];

/** 一封信交出的十个键（scripts/kit_roles.py 的 _hub_letter）：用不到的字段由调用方覆盖。 */
function letter(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    msg_id: "20261123T003000123456Z-owner-abcdef",
    at: "2026-11-23T00:30:00Z",
    from: "站主",
    to: "站主",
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

/** config hub letters --to=站主 --json 形状的一份 JSON：七个顶层键全合格、两封信（一封全合格、一封越界）。 */
const INBOX_JSON = JSON.stringify({
  schema_version: "hub-inbox.v1",
  to: "站主",
  task: null,
  unread_only: false,
  last: 200,
  total: 2,
  unread: 1,
  letters: [letter({}), letter({ msg_id: "not-a-msg-id", type: "", unread: "yes", body_truncated: 1 })],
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

describe("读路由 GET /api/v1/hub/inbox（fake-kernel.mjs 演 config hub letters --to=站主 --json）", () => {
  it("两条 argv 逐字（无参与 unread=1）、不带会话 401", async () => {
    process.env["FAKE_KERNEL_JSON"] = INBOX_JSON;
    started = await startApp();
    const anon = await started.getAnon(INBOX_PATH);
    expect(anon.status, "不带会话一律 401").toBe(401);
    const res = await started.get(INBOX_PATH);
    expect(res.status).toBe(200);
    const body = await envelopeOf(res);
    expect(body["ok"]).toBe(true);
    expect(body["exit_code"]).toBe(0);
    expect(argvsOf(started.report), "没有查询参数时走无参那条 argv").toEqual([ALL_ARGV]);
    expect(body["command"]).toEqual(ALL_ARGV);
    expect(dataOf(body)["schema_version"]).toBe("hub-inbox.v1");
    expect(dataOf(body)["to"]).toBe("站主");
    expect(dataOf(body)["task"]).toBeNull();
    expect(dataOf(body)["unread_only"]).toBe(false);
    expect(dataOf(body)["last"]).toBe(200);
    expect(dataOf(body)["total"]).toBe(2);
    expect(dataOf(body)["unread"]).toBe(1);
    // ?unread=1：在 --json 之前插 --unread
    const unreadRes = await started.get(`${INBOX_PATH}?unread=1`);
    expect(unreadRes.status).toBe(200);
    expect(argvsOf(started.report), "unread=1 时走带 --unread 那条 argv").toEqual([ALL_ARGV, UNREAD_ARGV]);
    expect((await envelopeOf(unreadRes))["command"]).toEqual(UNREAD_ARGV);
    // ? 后为空也算没有参数：argvsOf 去重，所以还是那两条
    const emptyRes = await started.get(`${INBOX_PATH}?`);
    expect(emptyRes.status).toBe(200);
    expect(argvsOf(started.report)).toEqual([ALL_ARGV, UNREAD_ARGV]);
    expect((await envelopeOf(emptyRes))["command"]).toEqual(ALL_ARGV);
  });

  it("七个顶层键的合格值原样到达（last 的 200 原样）", async () => {
    process.env["FAKE_KERNEL_JSON"] = INBOX_JSON;
    started = await startApp();
    const body = await envelopeOf(await started.get(INBOX_PATH));
    const data = dataOf(body);
    expect(data).toEqual({
      schema_version: "hub-inbox.v1",
      to: "站主",
      task: null,
      unread_only: false,
      last: 200,
      total: 2,
      unread: 1,
      letters: [
        {
          msg_id: "20261123T003000123456Z-owner-abcdef",
          at: "2026-11-23T00:30:00Z",
          from: "站主",
          to: "站主",
          task_id: "T072",
          in_reply_to: "none",
          type: "任务",
          unread: true,
          body: "第一行：摘要\n第二行：提交",
          body_truncated: false,
        },
        {
          msg_id: "<redacted>",
          at: "2026-11-23T00:30:00Z",
          from: "站主",
          to: "站主",
          task_id: "T072",
          in_reply_to: "none",
          type: "<redacted>",
          unread: "<redacted>",
          body: "第一行：摘要\n第二行：提交",
          body_truncated: "<redacted>",
        },
      ],
    });
  });

  it("七个登记键的越界值各遮成 <redacted>；未登记的键不丢（只遮像凭据的那一段）", async () => {
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify({
      schema_version: "hub-letters.v1",
      to: "别人",
      task: "T072",
      unread_only: "yes",
      last: 201,
      total: -1,
      unread: 1.5,
      letters: [],
      note: `api_key: ${TOKEN}`,
      plain_note: "一句普通的话",
      count: 7,
      flag: true,
    });
    started = await startApp();
    const body = await envelopeOf(await started.get(INBOX_PATH));
    const data = dataOf(body);
    for (const key of ["schema_version", "to", "task", "unread_only", "last", "total", "unread"]) {
      expect(data[key], `${key} 越界应遮成 <redacted>`).toBe("<redacted>");
    }
    // 没登记的键照样保留：字符串走默认脱敏（只遮像凭据的片段），数字与布尔原样
    expect(data["note"]).toBe(`api_key: <redacted>`);
    expect(data["plain_note"]).toBe("一句普通的话");
    expect(data["count"]).toBe(7);
    expect(data["flag"]).toBe(true);
    const text = JSON.stringify(body);
    expect(text, "凭据形状的值整份响应都不出现").not.toContain(TOKEN);
  });

  it("信件字段与 HUB_LETTERS_ALLOW 共用：合格值与 null 原样，越界遮成 <redacted>，正文走默认脱敏", async () => {
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify({
      schema_version: "hub-inbox.v1",
      to: "站主",
      task: null,
      unread_only: true,
      last: 200,
      total: 2,
      unread: 2,
      letters: [
        // 头部字段缺的都给 null（内核的 _hub_letter 对缺的键给 None）；带阶段后缀的事由也放行
        letter({ at: null, from: null, to: null, in_reply_to: null, type: null, task_id: "T078-5-exec", unread: true }),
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
    started = await startApp();
    const body = await envelopeOf(await started.get(INBOX_PATH));
    const letters = dataOf(body)["letters"] as Record<string, unknown>[];
    expect(letters).toHaveLength(2);
    const first = letters[0] as Record<string, unknown>;
    for (const key of ["at", "from", "to", "in_reply_to", "type"]) expect(first[key], key).toBeNull();
    expect(first["task_id"]).toBe("T078-5-exec");
    expect(first["unread"]).toBe(true);
    const bogus = letters[1] as Record<string, unknown>;
    for (const key of ["msg_id", "at", "from", "to", "task_id", "in_reply_to", "type", "unread", "body_truncated"]) {
      expect(bogus[key], `${key} 不合格应遮成 <redacted>`).toBe("<redacted>");
    }
    expect(bogus["body"], "正文没登记：只遮像凭据的那一段").toBe("第一行：摘要\napi_key: <redacted>\n第三行：验证");
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it("五类坏参数各一例回 400，且不起内核", async () => {
    process.env["FAKE_KERNEL_JSON"] = INBOX_JSON;
    started = await startApp();
    const bad = [
      `${INBOX_PATH}?unread=0`,
      `${INBOX_PATH}?unread=true`,
      `${INBOX_PATH}?unread=1&unread=1`,
      `${INBOX_PATH}?task=T072`,
      `${INBOX_PATH}?unread=`,
      `${INBOX_PATH}?unread=1&task=T072`,
      `${INBOX_PATH}?last=200`,
    ];
    for (const target of bad) {
      const res = await started.get(target);
      expect(res.status, target).toBe(400);
      const body = await envelopeOf(res);
      expect(body["ok"], target).toBe(false);
      expect(body["exit_code"], target).toBe(null);
      expect(body["messages"], target).toEqual(["ERROR: 收件箱参数不合格（只接受 unread=1）"]);
    }
    expect(argvsOf(started.report), "坏参数不起内核").toEqual([]);
  });

  it("内核退出 1 时回 200、信封 ok 为假", async () => {
    process.env["FAKE_KERNEL_JSON"] = "{ 不是合法的 JSON";
    process.env["FAKE_KERNEL_EXIT"] = "1";
    process.env["FAKE_KERNEL_STDERR"] = "ERROR: 读不出信箱";
    started = await startApp();
    const res = await started.get(INBOX_PATH);
    expect(res.status, "内核退出非 0 也回 200").toBe(200);
    const body = await envelopeOf(res);
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(1);
    expect(body["data"]).toBeNull();
    expect(body["messages"]).toEqual(["ERROR: 读不出信箱"]);
  });
});
