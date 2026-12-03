// smoke 路由进程内用例的内核替身；只记录 argv，不联网、不调用模型。
import { appendFileSync, existsSync } from "node:fs";
const raw = process.argv.slice(2);
const at = raw.indexOf("--repo");
const argv = at >= 0 ? [...raw.slice(0, at), ...raw.slice(at + 2)] : [...raw];
const note = (event, extra = {}) => {
  const path = process.env["FAKE_KERNEL_REPORT"];
  if (path !== undefined) appendFileSync(path, `${JSON.stringify({ event, argv, pid: process.pid, ...extra })}\n`);
};
note("begin");
const number = (name, fallback = null) => process.env[name] === undefined ? fallback : Number(process.env[name]);
const value = (name, fallback = null) => process.env[name] ?? fallback;
const option = (name) => argv.find((part) => part.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const provider = option("provider");
const model = option("model");
const thinking = option("thinking");
const timeout = Number(option("timeout"));
const dry = argv.includes("--dry-run");
const gate = process.env["FAKE_SMOKE_GATE"];
if (gate !== undefined) {
  const wait = () => new Int32Array(new SharedArrayBuffer(4));
  const sleeper = wait();
  while (!existsSync(gate)) Atomics.wait(sleeper, 0, 0, 50);
}
if (process.env["FAKE_SMOKE_SILENT"] === "1") {
  process.stderr.write("ERROR: 找不到 pi\n");
  process.exit(number("FAKE_KERNEL_EXIT", 1));
}
const preview = {
  schema_version: "smoke.v1", dry_run: true, provider, model, thinking, timeout,
  steps: ["no_tools", "tools"], credential_env: ["DEMO_API_KEY"],
  max_seconds: timeout * 2, notice: `会联网、会花钱，最长 ${timeout * 2} 秒`, extra: "不应透出",
};
const step = (name, ok, cost) => ({
  name, ok, wall_seconds: 1.25, exit_code: ok ? 0 : 1, timed_out: false,
  reasons: ok ? [] : ["认证失败：原始原因，不翻译", "第二行原因"], cost_usd: cost,
  prompt_tokens: 12345678901234567890n, cache_read_tokens: 0, output_tokens: 7,
});
const result = {
  schema_version: "smoke.v1", dry_run: false, provider, model, thinking, timeout,
  pi_version: "0.0.0-fake", ok: true, exit_code: 0, wall_seconds: 2.5,
  cost_usd: 0.02, prompt_tokens: 12345678901234567890n, cache_read_tokens: 0,
  output_tokens: 7, workspace: "/private/workspace", extra: "不应透出",
  steps: [step("no_tools", true, 0.01), step("tools", false, null)],
};
let data = dry ? preview : result;
if (process.env["FAKE_SMOKE_EXIT"] !== undefined) {
  const exit = Number(process.env["FAKE_SMOKE_EXIT"]);
  data = { ...data, ok: exit === 0, exit_code: exit };
  if (!dry) data.steps = data.steps.map((s) => exit === 0 ? s : { ...s, ok: false, reasons: ["内核失败原文"] });
}
const stdout = process.stdout.write(`${process.env["FAKE_SMOKE_STDOUT"] ?? JSON.stringify(data, (_key, val) => typeof val === "bigint" ? Number(val) : val)}\n`);
if (process.env["FAKE_SMOKE_STDERR"] !== undefined) process.stderr.write(`${process.env["FAKE_SMOKE_STDERR"]}\n`);
process.exit(number("FAKE_SMOKE_EXIT", 0));
