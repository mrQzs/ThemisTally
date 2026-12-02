// smoke（迁移第 ④b7d 片）：最小连通性试跑，会调用执行模型、产生费用。两步：先做无工具的一问一答，再在临时目录里写一个
// 文件并读回；两步都通过，才说明模型、凭据与工具调用可用。
//   - 契约只用 stub_pi（PI_DISPATCH_PI_CMD）；真跑 smoke 要站主在对话里明确要求。
//   - 都通过且没有 --keep 时删掉临时目录（删不掉不报错）；没通过时留着，路径在报告的 workspace 里。
//   - 第 238 轮（界面里起冒烟）：--json 交 smoke.v1（每一步的结果与合计），--dry-run --json 只交将要跑什么（不起 pi、不花钱）。
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { utcNow } from "@themis/base/clock";
import { type PyOut, pyGet, pyRound, pySum, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyReadText } from "@themis/base/pyio";
import { type PyDict, type PyValue, dumps } from "@themis/base/pyjson";
import { purePathStr } from "@themis/base/pypath";
import { codePoints, pyStrip } from "@themis/base/pyre";
import { pyGettempdir, pyMkdtemp } from "@themis/base/pytempfile";
import { redactObj, redactSecrets } from "@themis/base/secrets";
import { runSupervised } from "@themis/base/supervise";
import { ensureArgvSafe } from "./argv.ts";
import { supervisedRecord } from "./command-runner.ts";
import { MODEL_TOKEN_RE } from "./contract.ts";
import { summarizeEvents } from "./events.ts";
import { resolvePiCommand } from "./executor.ts";
import { safeOutputPath } from "./metrics.ts";
import { FALLBACK_THINKING_LEVELS, RESOURCE_FLAGS, childEnv, expectsSettled, runCapture } from "./pi-cli.ts";
import { repoConfig } from "./kernel-config.ts";
import { DispatchError, EXIT_FAIL, EXIT_OK, EXIT_USAGE, Repo } from "./repo.ts";

const WIN = process.platform === "win32";
const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);

const STEPS: readonly (readonly [string, readonly string[]])[] = [
  ["no_tools", ["--no-tools", "Reply with exactly PI_SMOKE_OK and nothing else."]],
  ["tools", ["--tools", "read,write", "Use the write tool to create a file named smoke.txt whose entire " +
    "content is PI_TOOL_OK. Then use the read tool to read it back. Finally reply with DONE."]],
];
/** pi_dispatch.SMOKE_SCHEMA（第 238 轮）。 */
const SMOKE_SCHEMA = "smoke.v1";

export interface SmokeArgs {
  readonly repo: string | null;
  readonly provider: string;
  readonly model: string;
  readonly thinking: string;
  readonly timeout: bigint | number;
  readonly out: string | null;
  readonly keep: boolean;
  /** 第 238 轮：交 smoke.v1。 */
  readonly json?: boolean;
  /** 第 238 轮：只交将要跑什么，要和 json 一起给。 */
  readonly dry_run?: boolean;
}

/** cmd_smoke：两步都通过时退出码 0，否则 1；参数不合法是用法错误。 */
export async function cmdSmoke(args: SmokeArgs, out: PyOut): Promise<number> {
  smokeMode(args);
  const outPath = safeOutputPath(args.out, args.repo);
  const piCmd = resolvePiCommand();
  const executor: PyDict = new Map<string, PyValue>([["provider", args.provider], ["model", args.model], ["thinking", args.thinking]]);
  for (const field of ["provider", "model"] as const) {
    if (!MODEL_TOKEN_RE.test(args[field])) throw new DispatchError(`无效的 ${field}：${args[field]}`, EXIT_USAGE);
  }
  if (!FALLBACK_THINKING_LEVELS.includes(args.thinking)) throw new DispatchError(`无效的思考级别：${args.thinking}`, EXIT_USAGE);
  if (args.dry_run === true) {
    out.print(dumps(redactObj(smokePlan(args)), { ensureAscii: false, indent: 2 }));
    return EXIT_OK;
  }
  const versionText = (await runCapture([...piCmd, "--version"], { timeout: 60 }))[1];
  const settled = expectsSettled(versionText);
  const baseFlags = ["--provider", args.provider, "--model", args.model, "--thinking", args.thinking, "--no-session", ...RESOURCE_FLAGS,
    "--no-context-files", "--mode", "json"];
  const workspace = purePathStr(pyMkdtemp("pi-smoke-", pyGettempdir()));
  const [env] = childEnv(new Map());
  const steps: PyDict[] = [];
  const report: PyDict = new Map<string, PyValue>([
    ["at", utcNow()], ["executor", executor], ["pi_version", pyStrip(versionText)], ["workspace", workspace], ["steps", steps],
  ]);
  const results: PyDict[] = [];
  let allOk = true;
  for (const [name, extra] of STEPS) {
    const cmd = [...piCmd, ...baseFlags, ...extra];
    ensureArgvSafe(cmd);
    const eventsPath = purePathStr(workspace, `${name}.events.jsonl`);
    const stderrPath = purePathStr(workspace, `${name}.stderr.log`);
    const result = new Map(supervisedRecord(await runSupervised(cmd, {
      cwd: workspace,
      env: [...env],
      stdout: { path: eventsPath, how: "create-new" },
      stderr: { path: stderrPath, how: "create-new" },
      timeout: Number(args.timeout),
      grace: 15,
    })));
    const [summary, finalText] = summarizeEvents(eventsPath, workspace, executor, { stderrPath, expectsSettled: settled });
    const content = name === "no_tools" ? null : smokeContent(workspace);
    const passed = stepPassed(name, content, summary, finalText);
    const ok = result.get("exit_code") === 0n && summary.get("ok") === true && passed;
    allOk = allOk && ok;
    steps.push(new Map<string, PyValue>([
      ["name", name], ["ok", ok], ["exit_code", result.get("exit_code") ?? null], ["spawn_error", result.get("spawn_error") ?? null],
      ["wall_seconds", result.get("wall_seconds") ?? null], ["timed_out", result.get("timed_out") ?? null],
      ["final_text", codePoints(redactSecrets(finalText)).slice(0, 500).join("")], ["problems", pyGet(summary, "problems")],
      ["actual_models", pyGet(summary, "actual_models")], ["provider_thinking_levels", pyGet(summary, "provider_thinking_levels")],
      ["thinking_evidence", pyGet(summary, "thinking_evidence")], ["usage", pyGet(summary, "usage")], ["cost", pyGet(summary, "cost")],
    ]));
    results.push(smokeStep(name, ok, result, summary, smokeReasons(name, result, summary, finalText, content, args.timeout)));
    if (!ok) break;
  }
  report.set("ok", allOk);
  const document = args.json === true ? smokeDocument(args, report, results) : report;
  const text = dumps(redactObj(document), { ensureAscii: false, indent: 2 });
  if (outPath !== null) writeTextMode(outPath, text + LF);
  out.print(text);
  if (allOk && !args.keep) removeQuietly(workspace);
  return allOk ? EXIT_OK : EXIT_FAIL;
}

/** shutil.rmtree(ignore_errors=True)。 */
function removeQuietly(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // 删不掉的留着
  }
}

/** tools 那一步写出的 smoke.txt（去掉首尾空白；不在是 null）。照 Python 先读，读的时候不看前面是否已经失败。 */
function smokeContent(workspace: string): string | null {
  const smokeFile = purePathStr(workspace, "smoke.txt");
  return existsSync(smokeFile) ? pyStrip(pyReadText(smokeFile)) : null;
}

/**
 * 每一步自己的判定：no_tools 的回复里有 PI_SMOKE_OK；tools 写出的 smoke.txt 内容是 PI_TOOL_OK、没有工具错误、write 与 read
 * 各至少调用一次。
 */
function stepPassed(name: string, content: string | null, summary: PyDict, finalText: string): boolean {
  if (name === "no_tools") return finalText.includes("PI_SMOKE_OK");
  const calls = (tool: string): bigint => pyGet(pyGet(summary, "tool_calls"), tool, 0n) as bigint;
  return content === "PI_TOOL_OK" && pyGet(summary, "tool_errors") === 0n && calls("write") >= 1n && calls("read") >= 1n;
}

/** pi_dispatch.smoke_mode（第 238 轮）：--dry-run 只输出 JSON、不写文件；在找仓库、找 pi 之前报。 */
function smokeMode(args: SmokeArgs): void {
  if (args.dry_run === true && args.json !== true) throw new DispatchError("--dry-run 只输出 JSON：加 --json", EXIT_USAGE);
  if (args.dry_run === true && pyTruthy(args.out)) throw new DispatchError("--dry-run 与 --out 不能一起用", EXIT_USAGE);
}

/**
 * pi_dispatch.smoke_plan（第 238 轮，界面的确认框用）：将要跑什么，不起 pi、不建临时目录、不花钱。max_seconds 只算两步各自的 --timeout
 * （0 是不限时，照 run_supervised；负数是一开跑就超时），不算 pi --version 与超时之后结束进程树的宽限。
 */
function smokePlan(args: SmokeArgs): PyDict {
  const timeout = BigInt(args.timeout);
  const maxSeconds = timeout !== 0n ? BigInt(STEPS.length) * (timeout > 0n ? timeout : 0n) : null;
  const notice = `会联网、会花钱，${maxSeconds !== null ? `最长 ${maxSeconds} 秒` : "不限时"}`;
  return new Map<string, PyValue>([
    ["schema_version", SMOKE_SCHEMA], ["dry_run", true], ["provider", args.provider], ["model", args.model], ["thinking", args.thinking],
    ["timeout", timeout], ["steps", STEPS.map(([name]) => name)], ["credential_env", smokeCredentialEnv(args)], ["max_seconds", maxSeconds],
    ["notice", notice],
  ]);
}

/**
 * pi_dispatch.smoke_credential_env：dispatch.config.json 里模型就是 --provider/--model、runtime 的 adapter 是 pi 的档案写明的 credential_env，
 * 照档案在配置里的次序、去重，只交名字。smoke 自己不读配置，pi 按提供方自己找凭据（它的 models.json 内核不读）：这里交的是 TT 知道的
 * 那一份。真跑不要仓库，所以找不到仓库、配置读不了时交空的，不报错。
 */
function smokeCredentialEnv(args: SmokeArgs): string[] {
  let config: PyDict;
  try {
    config = repoConfig(Repo.discover(args.repo));
  } catch (error) {
    if (error instanceof DispatchError) return [];
    throw error;
  }
  const mapOf = (value: PyValue | undefined): PyDict => (value instanceof Map ? value : new Map());
  const runtimes = mapOf(config.get("runtimes"));
  const names: string[] = [];
  for (const spec of mapOf(config.get("profiles")).values()) {
    if (!(spec instanceof Map) || !(spec.get("model") instanceof Map) || typeof spec.get("runtime") !== "string") continue;
    const model = spec.get("model") as PyDict;
    const runtime = runtimes.get(spec.get("runtime") as string);
    const matched = model.get("provider") === args.provider && model.get("id") === args.model;
    const listed = spec.get("credential_env");
    if (!matched || !(runtime instanceof Map) || runtime.get("adapter") !== "pi" || !Array.isArray(listed)) continue;
    for (const name of listed) {
      if (typeof name === "string" && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

/**
 * pi_dispatch.smoke_reasons：一步没过的原因（smoke.v1 的 reasons），正好是这一步判失败的那几条，过了的一步是空的。进程那一条只在退出码
 * 不是 0 时有（起不来照 spawn_error 原文，超时，其余写退出码）；事件流的问题照 summarizeEvents 的原文；再是这一步自己的判定。
 */
function smokeReasons(name: string, result: PyDict, summary: PyDict, finalText: string, content: string | null, timeout: bigint | number): string[] {
  const reasons: string[] = [];
  const exitCode = result.get("exit_code") ?? null;
  if (exitCode !== 0n) {
    const spawnError = result.get("spawn_error") ?? null;
    reasons.push(pyTruthy(spawnError) ? pyStrValue(spawnError)
      : result.get("timed_out") === true ? `超时（--timeout ${BigInt(timeout)} 秒）` : `pi 退出码 ${pyStrValue(exitCode)}`);
  }
  reasons.push(...(pyGet(summary, "problems") as string[]));
  if (name === "no_tools") {
    if (!finalText.includes("PI_SMOKE_OK")) reasons.push("回复里没有 PI_SMOKE_OK");
    return reasons;
  }
  if (content !== "PI_TOOL_OK") reasons.push(content === null ? "没有写出 smoke.txt" : "smoke.txt 的内容不是 PI_TOOL_OK");
  const toolErrors = pyGet(summary, "tool_errors") as bigint;
  if (toolErrors !== 0n) reasons.push(`工具调用出错 ${toolErrors} 次`);
  for (const tool of ["write", "read"]) {
    if ((pyGet(pyGet(summary, "tool_calls"), tool, 0n) as bigint) < 1n) reasons.push(`没有调用 ${tool} 工具`);
  }
  return reasons;
}

/**
 * pi_dispatch.smoke_step：smoke.v1 的一步。花费照 summarizeEvents（Pi 按模型目录价格估算，没回报是 null）；token 同 config hub turns 的三项
 * （提示 = input + cacheRead + cacheWrite），四项都是 0 算没回报、都是 null。
 */
function smokeStep(name: string, ok: boolean, result: PyDict, summary: PyDict, reasons: string[]): PyDict {
  const usage = pyGet(summary, "usage") as PyDict;
  const use = (key: string): PyValue => usage.get(key) ?? null;
  const reported = ["input", "output", "cacheRead", "cacheWrite"].some((key) => pyTruthy(use(key)));
  return new Map<string, PyValue>([
    ["name", name], ["ok", ok], ["wall_seconds", result.get("wall_seconds") ?? null], ["exit_code", result.get("exit_code") ?? null],
    ["timed_out", result.get("timed_out") ?? null], ["reasons", reasons], ["cost_usd", pyGet(pyGet(summary, "cost"), "total")],
    ["prompt_tokens", reported ? pySum([use("input"), use("cacheRead"), use("cacheWrite")]) : null],
    ["cache_read_tokens", reported ? use("cacheRead") : null], ["output_tokens", reported ? use("output") : null],
  ]);
}

/**
 * pi_dispatch.smoke_document：smoke --json 交的 smoke.v1（第 238 轮，界面里起冒烟）：跑了的每一步（没过就停，后面的不列）与合计。合计的花费与
 * token 只加回报了的步，一步都没回报是 null（同 config hub metrics 的“没回报不计”）；workspace 是留下的临时目录（没过或 --keep），删了是 null。
 */
function smokeDocument(args: SmokeArgs, report: PyDict, steps: readonly PyDict[]): PyDict {
  const total = (key: string, digits: number | null = null): PyValue => {
    const known = steps.map((step) => step.get(key) ?? null).filter((value) => value !== null);
    if (known.length === 0) return null;
    return digits !== null ? pyRound(pySum(known), digits) : pySum(known);
  };
  const ok = report.get("ok") === true;
  return new Map<string, PyValue>([
    ["schema_version", SMOKE_SCHEMA], ["dry_run", false], ["provider", args.provider], ["model", args.model], ["thinking", args.thinking],
    ["timeout", BigInt(args.timeout)], ["pi_version", report.get("pi_version") ?? null], ["ok", ok], ["exit_code", BigInt(ok ? EXIT_OK : EXIT_FAIL)],
    ["wall_seconds", pyRound(pySum(steps.map((step) => step.get("wall_seconds") ?? null)), 3)], ["cost_usd", total("cost_usd", 6)],
    ["prompt_tokens", total("prompt_tokens")], ["cache_read_tokens", total("cache_read_tokens")], ["output_tokens", total("output_tokens")],
    ["steps", [...steps]], ["workspace", ok && !args.keep ? null : (report.get("workspace") ?? null)],
  ]);
}

/** Path.write_text(text, encoding="utf-8")：文本模式，Windows 上换行写成 CRLF。 */
function writeTextMode(file: string, text: string): void {
  writeFileSync(file, Buffer.from(WIN ? text.replaceAll(LF, CRLF) : text, "utf8"));
}
