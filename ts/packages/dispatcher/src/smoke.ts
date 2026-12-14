import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BrokerKernel } from "@themis/broker";
import type { V2ThinkingLevel } from "@themis/contracts/quizs/v2-launch-manifest";
import { utcNow } from "@themis/base/clock";
import { type PyOut, pyGet, pyRound, pySum, pyTruthy } from "@themis/base/pyfmt";
import { pyReadText } from "@themis/base/pyio";
import { type PyDict, type PyValue, dumps, loads } from "@themis/base/pyjson";
import { purePathStr } from "@themis/base/pypath";
import { pyStrip } from "@themis/base/pyre";
import { pyGettempdir, pyMkdtemp } from "@themis/base/pytempfile";
import { redactObj } from "@themis/base/secrets";
import { MODEL_TOKEN_RE } from "./contract.ts";
import { repoConfig } from "./kernel-config.ts";
import { safeOutputPath } from "./metrics.ts";
import { FALLBACK_THINKING_LEVELS, childEnv, runCapture } from "./process-env.ts";
import {
  QUIZS_PROFILE_IDS, buildQuizsProviderBundle, buildQuizsRunnerProfiles, quizsCacheRoot, quizsLiveFiles,
  quizsNativeExecutables, resolveQuizsCommand,
} from "./quizs.ts";
import { DispatchError, EXIT_FAIL, EXIT_OK, EXIT_USAGE, Repo } from "./repo.ts";

const WIN = process.platform === "win32";
const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);

const STEPS: readonly string[] = ["no_tools", "tools"];
const SMOKE_SCHEMA = "smoke.v1";

export interface SmokeArgs {
  readonly repo: string | null;
  readonly provider: string;
  readonly model: string;
  readonly thinking: string;
  readonly timeout: bigint | number;
  readonly out: string | null;
  readonly keep: boolean;
  readonly json?: boolean;
  readonly dry_run?: boolean;
}

function mapThinking(level: string): V2ThinkingLevel {
  if (level === "xhigh" || level === "max") return "max";
  if (level === "minimal" || level === "off") return "off";
  if (level === "low" || level === "medium" || level === "high") return level;
  return "high";
}

function discoverOrNull(repoArg: string | null): Repo | null {
  try {
    return Repo.discover(repoArg);
  } catch (error) {
    if (error instanceof DispatchError) return null;
    throw error;
  }
}

/** cmd_smoke: verify quizs binary, native binaries, provider profile/credentials, and two Broker v2 smoke steps. */
export async function cmdSmoke(args: SmokeArgs, out: PyOut): Promise<number> {
  smokeMode(args);
  const outPath = safeOutputPath(args.out, args.repo);
  const executor: PyDict = new Map<string, PyValue>([["provider", args.provider], ["model", args.model], ["thinking", args.thinking]]);
  for (const field of ["provider", "model"] as const) {
    if (!MODEL_TOKEN_RE.test(args[field])) throw new DispatchError(`无效的 ${field}：${args[field]}`, EXIT_USAGE);
  }
  if (!FALLBACK_THINKING_LEVELS.includes(args.thinking)) throw new DispatchError(`无效的思考级别：${args.thinking}`, EXIT_USAGE);
  const quizsCmd = resolveQuizsCommand();
  if (args.dry_run === true) {
    out.print(dumps(redactObj(smokePlan(args)), { ensureAscii: false, indent: 2 }));
    return EXIT_OK;
  }

  const [rtCode, rtOut, rtErr] = await runCapture([...quizsCmd, "runtime"], { timeout: 30 });
  const runtimeText = pyStrip(rtOut || rtErr);
  const native = quizsNativeExecutables(quizsCmd);
  const workspace = purePathStr(pyMkdtemp("quizs-smoke-", pyGettempdir()));
  const repo = discoverOrNull(args.repo);
  const mailbox = repo ? purePathStr(repo.root, ".agent", "mailbox") : null;
  const [env] = childEnv(new Map());
  const envRecord = Object.fromEntries(env);
  const steps: PyDict[] = [];
  const results: PyDict[] = [];
  let allOk = true;

  const isWin = process.platform === "win32";
  const preflightProblems: string[] = [];
  if (rtCode !== 0) preflightProblems.push(`quizs runtime 失败（退出码 ${rtCode}）：${runtimeText}`);
  if (isWin && native === null) preflightProblems.push("找不到 worktree-runner.exe / worktree-fs.exe");
  else if (isWin && native !== null && native.brokerPipeExe === null) preflightProblems.push("找不到 broker-pipe.exe");
  if (!Object.hasOwn(QUIZS_PROFILE_IDS, args.provider)) {
    preflightProblems.push(`Quizs 不支持提供方 ${args.provider}`);
  }
  const [live, liveErr] = quizsLiveFiles(mailbox, args.provider);
  if (live === null) preflightProblems.push(liveErr ?? `缺少 ${args.provider} 的 live 文件与凭据`);

  if (preflightProblems.length > 0 || (isWin && native === null) || live === null) {
    allOk = false;
    results.push(
      new Map<string, PyValue>([
        ["name", "no_tools"],
        ["ok", false],
        ["wall_seconds", 0],
        ["exit_code", null],
        ["timed_out", false],
        ["reasons", preflightProblems],
        ["cost_usd", null],
        ["prompt_tokens", null],
        ["cache_read_tokens", null],
        ["output_tokens", null],
      ]),
    );
  } else {
    const inputsDir = purePathStr(workspace, "inputs");
    const draftDir = purePathStr(workspace, "draft");
    const buildDir = purePathStr(workspace, "build");
    const tmpDir = purePathStr(workspace, "tmp");
    mkdirSync(inputsDir, { recursive: true });
    mkdirSync(draftDir, { recursive: true });
    mkdirSync(buildDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });
    const [cacheRoot] = mailbox ? await quizsCacheRoot(mailbox, "exec") : [purePathStr(workspace, "cache"), null];
    const runnerProfiles = await buildQuizsRunnerProfiles(workspace, cacheRoot, envRecord, "exec");
    const kernel = await BrokerKernel.open({
      repoRoot: workspace,
      dbPath: purePathStr(workspace, "control.db"),
      stateDir: purePathStr(workspace, "broker"),
      quizsCommand: quizsCmd,
      ...(native ? { worktreeRunnerExe: native.worktreeRunnerExe, worktreeFsExe: native.worktreeFsExe } : {}),
      ...(native?.brokerPipeExe ? { brokerPipeExe: native.brokerPipeExe } : {}),
      importLegacy: false,
    });
    try {
      const taskId = `smoke-${Date.now()}`;
      kernel.ensureTask({ taskId, phase: "EXECUTE" });
      for (const name of STEPS) {
        const startMs = Date.now();
        const turnPlan = JSON.parse(readFileSync(live.get("--live-plan") as string, "utf-8")) as Record<string, unknown>;
        turnPlan["plan_id"] = `${String(turnPlan["plan_id"] ?? "smoke")}.${taskId}.${name}`;
        const providerBundle = buildQuizsProviderBundle(mailbox ?? workspace, args.provider, live, turnPlan);
        const promptText = name === "no_tools"
          ? "Reply with QUIZS_SMOKE_OK and finalize with mail_send (disposition='DELIVERED', summary='QUIZS_SMOKE_OK')."
          : "Use fs_write to create src/smoke.txt containing QUIZS_TOOL_OK, read it back with fs_read, then call mail_send (disposition='DELIVERED', summary='QUIZS_TOOL_OK').";
        const timeoutMs = Number(args.timeout) > 0 ? Number(args.timeout) * 1000 : 120_000;
        let outcome: Awaited<ReturnType<BrokerKernel["launchWorker"]>> | null = null;
        let runError: string | null = null;
        try {
          outcome = await kernel.launchWorker({
            taskId,
            workerName: "exec-step",
            role: "executor",
            attemptPurpose: "STAGE",
            phase: "EXECUTE",
            promptText,
            roleTools: name === "no_tools" ? ["mail_send"] : ["fs_read", "fs_write", "mail_send"],
            readRoots: ["src", "inputs", "draft"],
            writeRules: [
              { root: "src", pattern: "**", actions: ["create", "modify", "delete"] },
              { root: "draft", pattern: "**", actions: ["create", "modify", "delete"] },
            ],
            backendProfile: "TOOLS_ONLY",
            providerRef: args.provider,
            modelId: args.model,
            requestedThinkingLevel: mapThinking(args.thinking),
            degradationPolicy: "allow_explicit",
            limits: { timeout_ms: timeoutMs, command_timeout_ms: 30_000, max_tool_calls: 20, max_inference_calls: 20 },
            runnerProfiles,
            providerBundle,
            roots: { src: workspace, inputs: inputsDir, draft: draftDir, build: buildDir, tmp: tmpDir },
            requireRoleSchemaValidation: false,
          });
        } catch (error) {
          runError = (error as Error).message;
        }
        const wall = Number(((Date.now() - startMs) / 1000).toFixed(3));
        const content = name === "no_tools" ? null : smokeContent(workspace);
        const stepReasons: string[] = [];
        if (runError) stepReasons.push(runError);
        if (outcome && !outcome.finalized) stepReasons.push(`worker exited with normalized code ${outcome.normalizedCode}`);
        if (name === "tools" && content !== "QUIZS_TOOL_OK") {
          stepReasons.push(content === null ? "没有写出 smoke.txt" : "smoke.txt 的内容不是 QUIZS_TOOL_OK");
        }
        const ok = runError === null && outcome?.finalized === true && stepReasons.length === 0;
        allOk = allOk && ok;
        const exitCode = outcome?.rawExitCode !== null && outcome?.rawExitCode !== undefined ? BigInt(outcome.rawExitCode) : null;
        steps.push(new Map<string, PyValue>([
          ["name", name], ["ok", ok], ["exit_code", exitCode], ["normalized_code", outcome ? BigInt(outcome.normalizedCode) : null],
          ["wall_seconds", wall], ["problems", stepReasons],
        ]));
        results.push(new Map<string, PyValue>([
          ["name", name], ["ok", ok], ["wall_seconds", wall], ["exit_code", exitCode], ["timed_out", outcome?.normalizedCode === 15],
          ["reasons", stepReasons], ["cost_usd", null], ["prompt_tokens", null], ["cache_read_tokens", null], ["output_tokens", null],
        ]));
        if (!ok) break;
      }
    } finally {
      await kernel.close();
    }
  }

  let versionVal: string | null = runtimeText || null;
  try {
    if (runtimeText) {
      const parsed = loads(runtimeText);
      if (parsed instanceof Map && typeof parsed.get("version") === "string") versionVal = parsed.get("version") as string;
    }
  } catch {
    // keep raw runtimeText
  }

  const report: PyDict = new Map<string, PyValue>([
    ["at", utcNow()],
    ["executor", executor],
    ["quizs_version", versionVal],
    ["workspace", workspace],
    ["steps", steps],
    ["ok", allOk],
  ]);
  const document = args.json === true ? smokeDocument(args, report, results) : report;
  const text = dumps(redactObj(document), { ensureAscii: false, indent: 2 });
  if (outPath !== null) writeTextMode(outPath, text + LF);
  out.print(text);
  if (allOk && !args.keep) removeQuietly(workspace);
  return allOk ? EXIT_OK : EXIT_FAIL;
}

function removeQuietly(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

function smokeContent(workspace: string): string | null {
  const smokeFile = purePathStr(workspace, "smoke.txt");
  return existsSync(smokeFile) ? pyStrip(pyReadText(smokeFile)) : null;
}

function smokeMode(args: SmokeArgs): void {
  if (args.dry_run === true && args.json !== true) throw new DispatchError("--dry-run 只输出 JSON：加 --json", EXIT_USAGE);
  if (args.dry_run === true && pyTruthy(args.out)) throw new DispatchError("--dry-run 与 --out 不能一起用", EXIT_USAGE);
}

function smokePlan(args: SmokeArgs): PyDict {
  const timeout = BigInt(args.timeout);
  const maxSeconds = timeout !== 0n ? BigInt(STEPS.length) * (timeout > 0n ? timeout : 0n) : null;
  const notice = `会联网、会花钱，${maxSeconds !== null ? `最长 ${maxSeconds} 秒` : "不限时"}`;
  return new Map<string, PyValue>([
    ["schema_version", SMOKE_SCHEMA], ["dry_run", true], ["provider", args.provider], ["model", args.model], ["thinking", args.thinking],
    ["timeout", timeout], ["steps", [...STEPS]], ["credential_env", smokeCredentialEnv(args)], ["max_seconds", maxSeconds],
    ["notice", notice],
  ]);
}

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
    if (!matched || !(runtime instanceof Map) || runtime.get("adapter") !== "quizs" || !Array.isArray(listed)) continue;
    for (const name of listed) {
      if (typeof name === "string" && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

function smokeDocument(args: SmokeArgs, report: PyDict, steps: readonly PyDict[]): PyDict {
  const total = (key: string, digits: number | null = null): PyValue => {
    const known = steps.map((step) => step.get(key) ?? null).filter((value) => value !== null);
    if (known.length === 0) return null;
    return digits !== null ? pyRound(pySum(known), digits) : pySum(known);
  };
  const ok = report.get("ok") === true;
  return new Map<string, PyValue>([
    ["schema_version", SMOKE_SCHEMA], ["dry_run", false], ["provider", args.provider], ["model", args.model], ["thinking", args.thinking],
    ["timeout", BigInt(args.timeout)], ["quizs_version", pyGet(report, "quizs_version")], ["ok", ok], ["exit_code", BigInt(ok ? EXIT_OK : EXIT_FAIL)],
    ["wall_seconds", pyRound(pySum(steps.map((step) => step.get("wall_seconds") ?? null)), 3)], ["cost_usd", total("cost_usd", 6)],
    ["prompt_tokens", total("prompt_tokens")], ["cache_read_tokens", total("cache_read_tokens")], ["output_tokens", total("output_tokens")],
    ["steps", [...steps]], ["workspace", ok && !args.keep ? null : (report.get("workspace") ?? null)],
  ]);
}

function writeTextMode(file: string, text: string): void {
  writeFileSync(file, Buffer.from(WIN ? text.replaceAll(LF, CRLF) : text, "utf8"));
}
