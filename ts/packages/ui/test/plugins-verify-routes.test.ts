// T076 的替身用例（桌面端 §5.3、D01/D02、U4）：内核子进程走 fake-kernel.mjs（照 kernel-runner.test.ts 的写法用 support 的
// startApp 起进程内的应用），用 FAKE_KERNEL_JSON 给一份 plugins verify --json 形状的 JSON。核对 argv 两种形态逐字、
// 不带会话 401、id 不合格回 400 且不起内核、PLUGINS_VERIFY_ALLOW 的逐字段放行与遮罩（越界枚举、形状不合、凭据形状的
// id 与 problems），以及内核退出 1 时回 200 且信封 ok 为假。凭据形状的值在运行时拼出来，文件里不出现整串。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { argvsOf, envelopeOf, startApp, type StartedApp } from "./support.ts";

const VERIFY_PATH = "/api/v1/plugins-verify";

/** 插件 id（内核的 _validate_id 与 PLUGIN_ID_RE）：小写字母开头，后接小写字母、数字与连字符。 */
const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{0,63}$/u;

/** plugins verify --json 形状的一份 JSON（scripts/kit_plugins.py 的 cmd_verify）。 */
function verifyJson(): Record<string, unknown> {
  return {
    ok: false,
    plugins_root_link: false,
    plugins: [
      { id: "decisions", lock: "一致", resource: "一致", problems: [] },
      { id: "code-change", lock: "漂移", resource: "不一致", problems: ["lock.json：锁与内容不一致"] },
      // 链接类资源失败：resource 是 null（_check_plugin 对读不出的资源给 None）
      { id: "docs-checks", lock: "无效", resource: null, problems: ["manifest.json：不是普通文件"] },
    ],
    not_installed: ["ghost-plugin"],
    problems: [],
  };
}

/** 键值形状的一段假凭据：运行时拼出来，文件里不出现整串（sk- 加 32 个 a 就是 SECRET_TOKEN_RE 认的形状）。 */
const TOKEN = `${"sk-"}${"a".repeat(32)}`;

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

describe("读路由 GET /api/v1/plugins-verify（fake-kernel.mjs 演 plugins verify --json）", () => {
  it("不带 id：argv 恰为 plugins verify --json、不带会话 401", async () => {
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(verifyJson());
    started = await startApp();
    const anon = await started.getAnon(VERIFY_PATH);
    expect(anon.status, "不带会话一律 401").toBe(401);
    const res = await started.get(VERIFY_PATH);
    expect(res.status).toBe(200);
    const body = await envelopeOf(res);
    expect(body["ok"]).toBe(true);
    expect(body["exit_code"]).toBe(0);
    expect(argvsOf(started.report), "读路由交出的 argv").toEqual([["plugins", "verify", "--json"]]);
    expect(body["command"]).toEqual(["plugins", "verify", "--json"]);
    expect(dataOf(body)["plugins_root_link"]).toBe(false);
  });

  it("带合法 id：argv 恰为 plugins verify <id> --json", async () => {
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(verifyJson());
    started = await startApp();
    const res = await started.get(`${VERIFY_PATH}?id=example-plugin`);
    expect(res.status).toBe(200);
    const body = await envelopeOf(res);
    expect(body["ok"]).toBe(true);
    expect(body["exit_code"]).toBe(0);
    expect(argvsOf(started.report), "读路由交出的 argv").toEqual([["plugins", "verify", "example-plugin", "--json"]]);
    expect(body["command"]).toEqual(["plugins", "verify", "example-plugin", "--json"]);
  });

  it("登记字段：合格值与 null 原样到达", async () => {
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(verifyJson());
    started = await startApp();
    const body = await envelopeOf(await started.get(VERIFY_PATH));
    const data = dataOf(body);
    expect(data["ok"]).toBe(false);
    expect(data["plugins_root_link"]).toBe(false);
    expect(data["not_installed"]).toEqual(["ghost-plugin"]);
    expect(data["problems"]).toEqual([]);
    const plugins = data["plugins"] as Record<string, unknown>[];
    expect(plugins).toHaveLength(3);
    expect(plugins[0]).toEqual({ id: "decisions", lock: "一致", resource: "一致", problems: [] });
    expect(plugins[1]).toEqual({ id: "code-change", lock: "漂移", resource: "不一致", problems: ["lock.json：锁与内容不一致"] });
    expect(plugins[2]).toEqual({ id: "docs-checks", lock: "无效", resource: null, problems: ["manifest.json：不是普通文件"] });
  });

  it("id 不合格（大写、斜杠、超长、空串）：400 且不起内核", async () => {
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(verifyJson());
    started = await startApp();
    const targets = [
      `${VERIFY_PATH}?id=Bad`,
      `${VERIFY_PATH}?id=a/b`,
      `${VERIFY_PATH}?id=${"a".repeat(65)}`,
      `${VERIFY_PATH}?id=`,
    ];
    for (const target of targets) {
      const res = await started.get(target);
      expect(res.status, target).toBe(400);
      const body = await envelopeOf(res);
      expect(body["ok"], target).toBe(false);
      expect(body["exit_code"], target).toBe(null);
      expect(body["messages"], target).toEqual(["ERROR: 插件 ID 不合法"]);
    }
    expect(argvsOf(started.report), "id 不合格不起内核").toEqual([]);
  });

  it("越界的枚举、不合形状的 id 与凭据形状的 problems 一律遮成 <redacted>", async () => {
    const row = verifyJson();
    (row["plugins"] as Record<string, unknown>[])[0] = { id: TOKEN, lock: "没事", resource: "大概一致", problems: [`api_key: ${TOKEN}`] };
    (row["plugins"] as Record<string, unknown>[])[1] = { id: "decisions", lock: "一致", resource: "一致", problems: [] };
    row["not_installed"] = [TOKEN];
    row["ok"] = "yes";
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(row);
    started = await startApp();
    const body = await envelopeOf(await started.get(VERIFY_PATH));
    const plugins = dataOf(body)["plugins"] as Record<string, unknown>[];
    const bogus = plugins[0] as Record<string, unknown>;
    expect(bogus["id"], "凭据形状的插件 id 应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["lock"], "越界的锁应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["resource"], "越界的资源应遮成 <redacted>").toBe("<redacted>");
    expect(bogus["problems"], "凭据形状的问题应遮成 <redacted>").toEqual(["<redacted>"]);
    // 同一份数据里合格的行没被牵连
    expect(plugins[1]).toEqual({ id: "decisions", lock: "一致", resource: "一致", problems: [] });
    expect(dataOf(body)["not_installed"], "凭据形状的未安装 id 应遮成 <redacted>").toEqual(["<redacted>"]);
    expect(dataOf(body)["ok"], "不是布尔应遮成 <redacted>").toBe("<redacted>");
    const text = JSON.stringify(body);
    expect(text, "凭据形状的值整个正文都不出现").not.toContain(TOKEN);
  });

  it("内核退出 1 且 stdout 不是 JSON：data 为 null、messages 里有 ERROR 行", async () => {
    process.env["FAKE_KERNEL_JSON"] = "{ 不是合法的 JSON";
    process.env["FAKE_KERNEL_EXIT"] = "1";
    process.env["FAKE_KERNEL_STDERR"] = "ERROR: 读不出插件的锁";
    started = await startApp();
    const res = await started.get(VERIFY_PATH);
    expect(res.status, "内核退出非 0 也回 200").toBe(200);
    const body = await envelopeOf(res);
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(1);
    expect(body["data"]).toBeNull();
    expect(body["messages"]).toEqual(["ERROR: 读不出插件的锁"]);
  });

  it("内核退出 1 但 stdout 是合法 JSON：HTTP 200、ok 为假、exit_code 1、data 照给", async () => {
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(verifyJson());
    process.env["FAKE_KERNEL_EXIT"] = "1";
    started = await startApp();
    const res = await started.get(VERIFY_PATH);
    expect(res.status, "退出 1 但 stdout 是 JSON 也回 200").toBe(200);
    const body = await envelopeOf(res);
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(1);
    const plugins = dataOf(body)["plugins"] as Record<string, unknown>[];
    expect(plugins).toHaveLength(3);
    expect(plugins.map((p) => p["id"])).toEqual(["decisions", "code-change", "docs-checks"]);
    expect(plugins.every((p) => PLUGIN_ID_RE.test(String(p["id"])))).toBe(true);
  });
});
