// 决策端配置的服务投影与逐字段白名单（替身内核 → GET /api/v1/config）。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowDecisionBaseUrl, allowDecisionModel, CONFIG_ALLOW, configDecisionsData } from "../src/redaction.ts";
import { envelopeOf, startApp, type StartedApp } from "./support.ts";

const TOKEN = "sk-abcdefghijklmnopqrstuvwxyz0123456789";
const ERROR = "decisions.model 里有疑似凭据（model）：配置里只写环境变量名，凭据的值用 config secret set 存";
let started: StartedApp | null = null;
const setJson = (payload: unknown): void => {
  process.env["FAKE_KERNEL_JSON"] = JSON.stringify(payload);
};

beforeEach(() => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  delete process.env["FAKE_KERNEL_STDERR"];
});

afterEach(async () => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  delete process.env["FAKE_KERNEL_STDERR"];
  await started?.dispose();
  started = null;
});

async function configData(payload: unknown): Promise<Record<string, any>> {
  started = await startApp();
  setJson(payload);
  const response = await started.get("/api/v1/config");
  expect(response.status).toBe(200);
  return (await envelopeOf(response))["data"] as Record<string, any>;
}

const full = () => ({
  decisions: {
    mode: "shadow", configured_mode: "shadow", reason: "configured", marker_present: false,
    model: "jev-1.13.0", base_url: "https://api.typesafe.ai:8443",
    points: ["report-screen", "mutation-equivalence", "run-health"], env_var_name: "TYPESAFE_API_KEY",
    battery_lock: null,
    secret: { name: "TYPESAFE_API_KEY", source: "credential_store", store_mode: "system", system_backend: "windows-credential-manager", file_dir: "C:/secret/dir" },
  },
  keys: [{ key: "decisions", value: { api_key_env: "TYPESAFE_API_KEY", model: "jev-1.13.0", timeout_seconds: 4.5, budget_seconds: 20, max_state_chars: 20000, points: ["report-screen"] }, source: "config", default: null, description: "决策端" }],
  version: "1.2.3",
  other: { keep: "yes", note: `token=${TOKEN}` },
});

describe("configDecisionsData 投影", () => {
  it("只留 decisions 11 键、secret 4 键，其它顶层键不动且不就地删键", () => {
    const payload = full() as any;
    const parsed = new Map<string, any>([["decisions", new Map<string, any>([
      ...Object.entries(payload.decisions).filter(([key]) => key !== "secret"),
      ["secret", new Map(Object.entries(payload.decisions.secret))], ["surplus", "多余"],
    ])], ["keys", payload.keys], ["version", "1.2.3"]]);
    const originalDecisions = parsed.get("decisions") as Map<string, any>;
    const originalSecret = originalDecisions.get("secret") as Map<string, any>;
    const out = configDecisionsData(parsed) as Map<string, any>;
    const decisions = out.get("decisions") as Map<string, any>;
    expect(out).not.toBe(parsed);
    expect(out.get("keys")).toBe(payload.keys);
    expect(out.get("version")).toBe("1.2.3");
    expect(Object.keys(Object.fromEntries(decisions)).sort()).toEqual(["mode", "configured_mode", "reason", "marker_present", "model", "base_url", "points", "env_var_name", "battery_lock", "secret"].sort());
    expect([...(decisions.get("secret") as Map<string, any>).keys()].sort()).toEqual(["name", "source", "store_mode", "system_backend"].sort());
    expect(originalDecisions.has("surplus")).toBe(true);
    expect(originalSecret.has("file_dir")).toBe(true);
  });

  it("缺键不补 null，secret 非 Map 原样；无 decisions 或 decisions 非 Map 原样返回", () => {
    const parsed = new Map<string, any>([["decisions", new Map<string, any>([["mode", "off"], ["secret", "原文"]])]]);
    const projected = configDecisionsData(parsed) as Map<string, any>;
    expect([...(projected.get("decisions") as Map<string, any>).keys()]).toEqual(["mode", "secret"]);
    expect((projected.get("decisions") as Map<string, any>).get("secret")).toBe("原文");
    for (const value of ["x", [1], new Map([["keys", []]]), new Map([["decisions", null]]), new Map([["decisions", "x"]])]) {
      expect(configDecisionsData(value)).toBe(value);
    }
  });
});

describe("决策端校验器与白名单", () => {
  it("model 用内核正则并拒令牌、空串、非法首字符与超长", () => {
    for (const value of ["jev-1.13.0", "openai/gpt-4", "a".repeat(100)]) expect(allowDecisionModel(value)).toBe(true);
    for (const value of [TOKEN, "", "-leading", "has space", "a".repeat(101), null, 7]) expect(allowDecisionModel(value)).toBe(false);
  });

  it("base_url 只放 https 主机与回环 http，拒路径、查询、片段、用户名、令牌与端口 0", () => {
    for (const value of ["https://api.typesafe.ai", "https://api.typesafe.ai/", "https://api.typesafe.ai:8443", "http://127.0.0.1:8080", "http://[::1]:8080", "http://localhost:3000"]) expect(allowDecisionBaseUrl(value), value).toBe(true);
    for (const value of ["http://example.com", "https://api.typesafe.ai/v1", "https://api.typesafe.ai/?x=1", "https://api.typesafe.ai#f", "https://u:p@api.typesafe.ai", "https://api.typesafe.ai:0", "https://" + TOKEN, "not a url", "", null, 7]) expect(allowDecisionBaseUrl(value)).toBe(false);
  });

  it("CONFIG_ALLOW 既有八条在前、九条追加在后，model/base_url 用新校验器", () => {
    const paths = CONFIG_ALLOW.map(([path]) => path.join(","));
    expect(paths.slice(0, 8)).toEqual(["decisions,env_var_name", "decisions,secret,name", "decisions,secret,source", "decisions,secret,store_mode", "decisions,secret,system_backend", "keys,[key=env_remove],value,*", "keys,[key=env_keep],value,*", "keys,[key=decisions],value,api_key_env"]);
    expect(paths.slice(8)).toEqual(["decisions,mode", "decisions,configured_mode", "decisions,reason", "decisions,marker_present", "decisions,model", "decisions,base_url", "decisions,points,*", "decisions,battery_lock", "decisions,error"]);
    expect(CONFIG_ALLOW.find(([path]) => path.join(",") === "decisions,model")?.[1]).toBe(allowDecisionModel);
    expect(CONFIG_ALLOW.find(([path]) => path.join(",") === "decisions,base_url")?.[1]).toBe(allowDecisionBaseUrl);
  });
});

describe("GET /api/v1/config", () => {
  it("合格摘要原样放行；多出的键与 file_dir 不出现；secret 四项与 keys 原样", async () => {
    const payload = full();
    const data = await configData(payload);
    const decisions = data["decisions"];
    expect(Object.keys(decisions).sort()).toEqual(["mode", "configured_mode", "reason", "marker_present", "model", "base_url", "points", "env_var_name", "battery_lock", "secret"].sort());
    expect(decisions).toMatchObject({ mode: "shadow", configured_mode: "shadow", reason: "configured", marker_present: false, model: "jev-1.13.0", base_url: "https://api.typesafe.ai:8443", points: ["report-screen", "mutation-equivalence", "run-health"], env_var_name: "TYPESAFE_API_KEY", battery_lock: null });
    expect(decisions["secret"]).toEqual({ name: "TYPESAFE_API_KEY", source: "credential_store", store_mode: "system", system_backend: "windows-credential-manager" });
    expect(data["keys"]).toEqual(payload.keys);
    expect(data["version"]).toBe("1.2.3");
    expect(data["other"]).toEqual({ keep: "yes", note: "token=<redacted>" });
    expect(JSON.stringify(data)).not.toContain("file_dir");
    expect(JSON.stringify(data)).not.toContain("C:/secret/dir");
    expect(JSON.stringify(data)).not.toContain(TOKEN);
  });

  it("越界 mode/reason/points 与令牌形状 model/base_url 都遮成 <redacted>", async () => {
    const data = await configData({ decisions: { mode: "turbo", configured_mode: "wrong", reason: "wrong", model: TOKEN, base_url: "https://" + TOKEN, points: ["report-screen", "wrong"] } });
    expect(data["decisions"]).toEqual({ mode: "<redacted>", configured_mode: "<redacted>", reason: "<redacted>", model: "<redacted>", base_url: "<redacted>", points: ["report-screen", "<redacted>"] });
  });

  it("error 的内核原文逐字出现，且没有其余摘要行", async () => {
    const data = await configData({ decisions: { error: ERROR, secret: { name: "KEY", source: "none", store_mode: "off", system_backend: null } }, keys: [] });
    expect(data["decisions"]).toEqual({ error: ERROR, secret: { name: "KEY", source: "none", store_mode: "off", system_backend: null } });
  });

  it("退出码非 0 但 stdout 是合法 JSON 时仍回 200 并投影、白名单", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_EXIT"] = "3";
    setJson({ decisions: { mode: "on", model: "jev-1.13.0" } });
    const response = await started.get("/api/v1/config");
    const body = await envelopeOf(response);
    expect(response.status).toBe(200);
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(3);
    expect(body["data"]).toEqual({ decisions: { mode: "on", model: "jev-1.13.0" } });
  });

  it("退出码 0 但 stdout 不是合法 JSON 时回 500", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_JSON"] = "not-json";
    const response = await started.get("/api/v1/config");
    expect(response.status).toBe(500);
    expect(JSON.stringify(await envelopeOf(response))).toContain("内核输出不是合法的 JSON");
  });
});
