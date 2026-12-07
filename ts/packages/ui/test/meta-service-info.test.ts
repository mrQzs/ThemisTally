// meta 路由新加的两个键（T105）：服务进程的 pid 与启动时刻（ISO 8601 秒级）。
// meta 路由没有登记 allow 白名单，走 redactJsonPlain：按键名形状遮蔽像凭据的值，pid 与 started_at 原样带出，
// 键也不丢（白名单不是键过滤器）。
import { afterEach, describe, expect, it } from "vitest";
import { envelopeOf, startApp, type StartedApp } from "./support.ts";

let started: StartedApp | null = null;

afterEach(async () => {
  await started?.dispose();
  started = null;
});

describe("meta 的服务信息（T105）", () => {
  it("data 带 pid 与 started_at：pid 是服务进程的 pid，started_at 是秒级 ISO 8601 时刻", async () => {
    started = await startApp();
    const body = await envelopeOf(await started.get("/api/v1/meta"));
    const data = body["data"] as Record<string, unknown>;
    expect(Object.keys(data)).toEqual(["version", "repo_name", "pid", "started_at"]);
    expect(data["pid"]).toBe(process.pid);
    expect(data["started_at"]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);
  });

  it("两个键没有被白名单或脱敏改写：两次请求给的是同一个 pid 与同一个启动时刻", async () => {
    started = await startApp();
    const first = (await envelopeOf(await started.get("/api/v1/meta")))["data"] as Record<string, unknown>;
    const second = (await envelopeOf(await started.get("/api/v1/meta")))["data"] as Record<string, unknown>;
    expect(second["pid"]).toBe(first["pid"]);
    expect(second["started_at"]).toBe(first["started_at"]);
    expect(first["pid"]).not.toBe("<redacted>");
    expect(first["started_at"]).not.toBe("<redacted>");
  });

  it("启动时刻不晚于现在、也不是很久以前（服务刚起）", async () => {
    started = await startApp();
    const body = await envelopeOf(await started.get("/api/v1/meta"));
    const data = body["data"] as Record<string, unknown>;
    const at = Date.parse(String(data["started_at"]));
    expect(Number.isNaN(at)).toBe(false);
    expect(at).toBeLessThanOrEqual(Date.now());
    expect(at).toBeGreaterThan(Date.now() - 24 * 3600 * 1000);
  });
});
