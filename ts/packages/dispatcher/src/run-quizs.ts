// 执行端在 Quizs 上的一次运行（第 212 轮，执行端迁 Quizs 阶段 D4；Python 那一份在 pi_dispatch.py 的“Quizs 执行端的运行”一节）：按角色
// 写的合同、版本记录的 adapter 是 quizs 时，run.ts 拿到执行模型之后转到 runQuizs：领取之前的预检（阶段 D 设计第 6 节），领取之后写进
// <run>/quizs/ 的文件与 quizs worker turn 的参数（第 2 节），起进程；collect 照常收，事件流换 summarizeQuizsEvents。pi 的路一字不动。
// live 文件、名额库（quizs-state）与缓存根都在 hub 的信箱里，与 hub 共用。写出的证据与 Python 逐字节相同：整数是 bigint，整除照 Python
// 向下取整。领取与异常类名用 run.ts 自己的写法（经 QuizsRun 交进来，这里不 import run.ts）。
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, openSync, readFileSync, statSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { BrokerKernel } from "@themis/broker";
import type { V2ThinkingLevel } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS, type V2ToolName } from "@themis/contracts/quizs/v2-tools";
import { isApiKeyAccountProvider } from "@themis/quizs-auth/account-registry";
import { AccountStore, computeAccountStatus } from "@themis/quizs-auth/accounts";
import { CredentialVault } from "@themis/quizs-auth/credentials";
import { DEFAULT_SUBSCRIPTION_CONCURRENCY, ProviderPermitStore } from "@themis/quizs-base/permits";
import {
  SUBSCRIPTION_ROUTES,
  type SubscriptionProviderId,
} from "@themis/quizs-providers/subscription-routes";
import { utcNow } from "@themis/base/clock";
import { type PyOut, pyFloatOf, pyGet, pyItem, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { parseIsoUtc } from "@themis/base/pydatetime";
import { pyOSErrorOf, pyReadBytes } from "@themis/base/pyio";
import { PyJsonError, type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { pathMkdir } from "@themis/base/pyos";
import { purePathParent, purePathStr } from "@themis/base/pypath";
import { codePoints, pyStrip } from "@themis/base/pyre";
import { redactObj, redactSecrets } from "@themis/base/secrets";
import { ensureArgvSafe } from "./argv.ts";
import { copyfile } from "./check-commands.ts";
import { attemptProtectedPaths, collect } from "./collect.ts";
import { QUIZS_IN_FLIGHT_NOTE, QUIZS_RELEASE_HINT, quizsInFlight } from "./events-quizs.ts";
import { logEvent, setState, sha256File, writeJson, writeText } from "./evidence.ts";
import { ignoredInventory, mainRepoFingerprint } from "./gitops.ts";
import { measuredCheckSeconds, previousAttemptText } from "./instruction.ts";
import { quizsSystemMd, renderQuizsInstruction } from "./instruction-quizs.ts";
import { sameDir } from "./kernel-config.ts";
import { runCapture } from "./process-env.ts";
import { contextFileIn } from "./preflight.ts";
import { effectiveAllowKernelConfig } from "./contract-plan.ts";
import { budgetUsage } from "./prepare.ts";
import {
  QUIZS_CERT_MARGIN, QUIZS_PROFILE_IDS, QUIZS_STATE_DIR, QUIZS_STATUS_TIMEOUT,
  QUIZS_TURN_PLAN, buildQuizsProviderBundle, buildQuizsRunnerProfiles, isSubscriptionRouteProvider,
  quizsCacheRoot, quizsLiveFiles, quizsLivePlan, quizsNativeExecutables, quizsWorktreeUnready,
  resolveQuizsCommand, resolveSubscriptionRouteProvider, subscriptionPermitScope,
} from "./quizs.ts";
import { DispatchError, EXIT_FAIL, EXIT_OK, type Repo, readJsonOr } from "./repo.ts";
import type { RunContext } from "./run.ts";
import type { SessionFactory } from "./run-health.ts";
import type { SummaryContext } from "./summary.ts";

const LF = String.fromCharCode(10);

/** 直接写的合法对象报告拼成最后一个完整 JSON 块；坏输入不覆盖执行端正文。 */
export function appendDirectExecutorReportBlock(reportText: string, rawJson: string | null): string {
  if (rawJson === null || rawJson.trim() === "") return reportText;
  try {
    if (!(loads(rawJson) instanceof Map)) return reportText;
  } catch {
    return reportText;
  }
  const block = "```json\n" + rawJson.trim() + "\n```\n";
  return reportText.trim() === "" ? block : reportText + "\n\n" + block;
}

/** Quizs 工作区模式的七个工具（worktree-tools.ts）：执行器的 tools 只能从这里挑（pi 的 powershell 没有对应）。 */
export const QUIZS_WORKTREE_TOOLS: readonly string[] = ["bash", "read", "grep", "find", "ls", "edit", "write"];
/** Quizs 认的思考档位（worker turn 的 --thinking）；还要在提供方档案的 thinking 里，不认的 Quizs 当场拒绝（不给 --on-unsupported）。 */
export const QUIZS_THINKING_LEVELS: readonly string[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
/** 执行端每回合的预算（设计第 2 节）：pi 上 142 次执行工具调用中位 74、p90 139、最多 214，单次请求的输入最大约 53 万 token。
 *  实际上限取它与 live plan 的较小者。 */
export const QUIZS_EXEC_BUDGETS: readonly (readonly [string, string])[] = [
  ["--max-requests", "600"], ["--max-tool-calls", "512"], ["--max-input-bytes", "4194304"], ["--max-response-bytes", "8388608"], ["--max-object-bytes", "8388608"],
];
/** 心跳间隔：status 与 run-health 按上次工具调用之后的心跳数算空闲（第 D5 轮），40 个是 10 分钟。 */
export const QUIZS_EXEC_HEARTBEAT: readonly [string, string] = ["--heartbeat-ms", "15000"];
/** Quizs 的 plan_id 至多这么多个字符（live-plan.ts 的 pattern）：基础 id 接上 attempt_id 超过时，基础 id 换成它的摘要。 */
export const QUIZS_PLAN_ID_MAX = 128;
/** 时间够不够（设计第 6 节第 6 条）：交给 Quizs 的截止扣掉 live plan 收回工具的预留，至少还要这么多秒与时限的四分之一里小的那个。 */
export const QUIZS_EXEC_MIN_WORK_SECONDS = 300n;
/** quizs live status 带 --provider-state-dir 时会开名额库（库不在就建）：信箱里已经有这个库才带。 */
export const QUIZS_PERMIT_DB = "provider-permits.sqlite";
/** 纪元时刻在 parseIsoUtc 的刻度上（0001-01-01 起的微秒数）。 */
const EPOCH_MICROS = parseIsoUtc("1970-01-01T00:00:00Z") as bigint;

export interface QuizsRun {
  readonly repo: Repo;
  readonly runDir: string;
  readonly meta: PyValue;
  readonly contract: PyDict;
  readonly executor: PyDict;
  readonly binding: PyDict | null;
  readonly config: PyDict;
  readonly env: Map<string, string>;
  readonly removed: string[];
  /** run 的 --timeout。 */
  readonly requested: number | null;
  /** 任务锁里重新核算预算、预留本轮时限、建 claim/，交回本轮时限（秒）。 */
  readonly claim: () => bigint;
  /** type(exc).__name__ 的对应。 */
  readonly exceptionName: (error: unknown) => string;
}

const LEGACY_TO_V2_TOOL: Readonly<Record<string, V2ToolName>> = {
  read: "fs_read",
  grep: "fs_search",
  find: "fs_list",
  ls: "fs_list",
  write: "fs_write",
  edit: "fs_patch",
  bash: "bash_exec",
  fs_read: "fs_read",
  fs_list: "fs_list",
  fs_search: "fs_search",
  fs_write: "fs_write",
  fs_patch: "fs_patch",
  bash_exec: "bash_exec",
  state_record: "state_record",
  mail_send: "mail_send",
};

function mapExecutorTools(tools: readonly string[]): V2ToolName[] {
  const mapped = new Set<V2ToolName>();
  for (const tool of tools) {
    const v2 = LEGACY_TO_V2_TOOL[tool];
    if (v2) mapped.add(v2);
  }
  mapped.add("state_record");
  mapped.add("mail_send");
  return [...mapped];
}

function mapThinkingLevel(level: string): V2ThinkingLevel {
  if (level === "xhigh" || level === "max") return "max";
  if (level === "minimal" || level === "off") return "off";
  if (level === "low" || level === "medium" || level === "high") return level;
  return "high";
}

/** a // b（向下取整）。 */
const floorDiv = (a: bigint, b: bigint): bigint => (a % b !== 0n && (a < 0n) !== (b < 0n) ? a / b - 1n : a / b);
const minOf = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const firstChars = (text: string, count: number): string => codePoints(text).slice(0, count).join("");
const dictOf = (value: PyValue | undefined): PyDict | null => (value instanceof Map ? value : null);

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function reclaimDeadQuizsPermits(mailbox: string): number {
  const stateDir = purePathStr(mailbox, QUIZS_STATE_DIR);
  if (!isFile(purePathStr(stateDir, QUIZS_PERMIT_DB))) return 0;
  let permitStore: ProviderPermitStore | null = null;
  try {
    permitStore = new ProviderPermitStore(stateDir);
    return permitStore.reclaimDeadUnknownRemote().length;
  } catch {
    return 0;
  } finally {
    try {
      permitStore?.close();
    } catch {
      // ignore close error
    }
  }
}

/** run_quizs：cmd_run 的 Quizs 分支：预检、领取、写文件、起 quizs worker turn、collect。状态、输出与退出码同 pi 的 run。 */
export async function runQuizs(run: QuizsRun, out: PyOut, context: RunContext, sessions: SessionFactory, summary: SummaryContext): Promise<number> {
  const { repo, runDir, meta, contract, executor, env } = run;
  const workDir = purePathStr(pyItem(meta, "worktree") as string);
  const mailbox = purePathStr(repo.root, ".agent", "mailbox");
  const reclaimedPre = reclaimDeadQuizsPermits(mailbox);
  if (reclaimedPre > 0) {
    out.print(`NOTE  已自动回收 ${reclaimedPre} 条已退出进程遗留的 unknown_remote 许可`);
  }
  const quizsCmd = quizsExecCommand(repo, run.config, run.binding === null ? null : pyGet(run.binding, "runtime"), context);
  ensureArgvSafe(quizsCmd);
  const budget = pyItem(contract, "budget");
  const estimate = quizsTimeLimit(budget, budgetUsage(repo, pyItem(meta, "task_id") as string, runDir).wall_seconds_used, run.requested);
  const [preflight, live, plan, evidence] = await quizsPreflight(quizsCmd, workDir, executor, mailbox, path.join(runDir, "preflight"), estimate, env, run.binding);
  writeJson(path.join(runDir, "preflight", "context-files.json"), evidence);
  if (!pyTruthy(pyItem(preflight, "ok"))) {
    logEvent(runDir, "preflight_failed", [["problems", pyItem(preflight, "problems")]]);
    for (const problem of pyItem(preflight, "problems") as string[]) out.print(`PREFLIGHT ${problem}`);
    throw new DispatchError("预检失败：attempt 保持 PREPARED，未计入尝试次数。修正环境后可再次 run。");
  }
  for (const note of pyItem(preflight, "notes") as string[]) out.print(`NOTE  ${note}`);
  const native = quizsNativeExecutables(quizsCmd);
  if (process.platform === "win32" && native === null) {
    throw new DispatchError("找不到 Quizs 原生组件（worktree-runner.exe、worktree-fs.exe、broker-pipe.exe）");
  }
  const ignoredBefore = ignoredInventory(workDir);
  const mainBefore = mainRepoFingerprint(repo.root, runDir);
  const timeout = run.claim();
  const turn = plan as PyDict;
  const deadline = quizsDeadlineSeconds(timeout, pyItem(turn, "turn_timeout_ms") as bigint);
  const deadlineMs = BigInt(Date.now()) + deadline * 1000n;
  const runInfo: PyDict = new Map<string, PyValue>([
    ["command", [...quizsCmd, "worker", "run", "--launch-fd", "<broker>"]],
    ["cwd", workDir],
    ["timeout_seconds", timeout],
    ["carrier", "quizs"],
    ["deadline_seconds", deadline],
    ["deadline_ms", deadlineMs],
    ["env_removed", run.removed],
    ["started_at", utcNow()],
    ["main_repo_before", mainBefore],
  ]);
  let launchPrep: QuizsTurnLaunchPrep;
  try {
    const late = quizsTimeProblem(timeout, deadline, pyItem(turn, "final_response_reserve_ms") as bigint);
    if (late !== null) throw new DispatchError(late);
    writeJson(path.join(runDir, "executor.json"), executor);
    launchPrep = await prepareQuizsBrokerLaunch(run, mailbox, live as Map<string, string>, turn, deadline, out);
    writeJson(path.join(runDir, "ignored-before.json"), ignoredBefore);
    writeJson(path.join(runDir, "run-started.json"), runInfo);
    setState(runDir, "RUNNING");
  } catch (error) {
    const spawnError = `领取后、启动前失败：${run.exceptionName(error)}: ${(error as Error).message}`;
    runInfo.set("spawn_error", spawnError).set("exit_code", null).set("wall_seconds", 0).set("ended_at", utcNow());
    writeJson(path.join(runDir, "run.json"), runInfo);
    setState(runDir, "INFRA_FAILURE", [["reason", spawnError]]);
    throw error;
  }

  const attemptId = pyItem(meta, "attempt_id") as string;
  const taskId = pyItem(meta, "task_id") as string;
  out.print(`RUNNING ${attemptId}（时限 ${timeout}s）`, { flush: true });
  for (const name of ["events.jsonl", "stderr.log"]) writeText(path.join(runDir, name), "", false);

  const protectedDeny = attemptProtectedPaths(run.config, meta);
  const scopeRaw = pyGet(contract, "scope");
  const scopeList = (key: string): string[] => {
    const raw = scopeRaw instanceof Map ? pyGet(scopeRaw, key) : null;
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
  };
  const contractForbidden = scopeList("forbidden_paths");
  const writeDenyRules = [...new Set([...protectedDeny, ...contractForbidden])];
  const srcWriteRules: Array<{ root: "src"; pattern: string; actions: Array<"create" | "modify" | "delete"> }> = [
    ...scopeList("allowed_modified_files").map((pattern) => ({ root: "src" as const, pattern, actions: ["create" as const, "modify" as const] })),
    ...scopeList("allowed_new_files").map((pattern) => ({ root: "src" as const, pattern, actions: ["create" as const, "modify" as const] })),
    ...scopeList("allowed_deleted_files").map((pattern) => ({ root: "src" as const, pattern, actions: ["delete" as const] })),
  ];
  const effectiveSrcWriteRules =
    srcWriteRules.length > 0
      ? srcWriteRules
      : [{ root: "src" as const, pattern: "**", actions: ["create" as const, "modify" as const, "delete" as const] }];
  const kitRoot = path.resolve(import.meta.dirname, "../../../..");
  const protectKernelTs = sameDir(repo.root, kitRoot) && !(pyGet(meta, "allow_kernel_self_modify") === true && effectiveAllowKernelConfig(repo));
  const registeredProfiles = Object.entries(launchPrep.runnerProfiles)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, spec]) => `${id}(${spec.allow_script ? "argv|script" : "argv"})`)
    .join(", ");
  const v2PathHint =
    `[v2 工具路径提示] 调用 fs_read / fs_list / fs_search / fs_write / fs_patch 时，所有仓库文件路径必须以 src/ 开头（例如 src/desktop/web/src/pages/RolesPage.tsx）；写草稿或报告用 draft/<文件名>；调用 bash_exec 时 cwd 必须设为 build/ 或 tmp/（不得用 src/），runner_profile 只能使用已注册项：${registeredProfiles || "无"}（未列出的如 bash/npm/npx/cmd 均会被拒绝）。` +
    `[沙箱只读提示] bash_exec 运行在低完整性（Low IL）沙箱下，src/ 对子进程物理只读（防止命令篡改源码/门禁）；凡需要向 src/ 内写临时文件或产物的工具（例如 Vite/Vitest 写入 vite.config.ts.timestamp-*.mjs 或 build 写入 dist/）报 EPERM 属预期安全隔离，绝非环境阻塞——切勿因此报告 BLOCKED。请用 fs_patch / fs_write 完成修改后直接写 draft/report.md 并调用 mail_send(disposition="DELIVERED")，交付后内核会以完整权限自动运行全套验收检查（check --fresh）。\n\n`;

  const startMs = Date.now();
  const kernel = await BrokerKernel.open({
    repoRoot: repo.root,
    quizsCommand: quizsCmd,
    ...(native ? { worktreeRunnerExe: native.worktreeRunnerExe, worktreeFsExe: native.worktreeFsExe } : {}),
    ...(native?.brokerPipeExe ? { brokerPipeExe: native.brokerPipeExe } : {}),
    hubSchemasDir: path.join(repo.root, "scripts", "hub", "schemas"),
    importLegacy: false,
    rebuildLegacyMailboxProjections: false,
  });
  let brokerOutcome: Awaited<ReturnType<BrokerKernel["launchWorker"]>> | null = null;
  let brokerError: string | null = null;
  let execBudgetExhausted = false;
  try {
    kernel.ensureTask({ taskId, phase: "EXECUTE" });
    kernel.reopenTaskIfWaitingOrBlocked(taskId, "dispatcher:run-quizs");
    brokerOutcome = await kernel.launchWorker({
      taskId,
      workerName: "exec-step",
      role: "executor",
      attemptPurpose: "STAGE",
      phase: "EXECUTE",
      sessionId: `exec-${attemptId}`,
      promptText: `${v2PathHint}${launchPrep.promptText}`,
      roleTools: mapExecutorTools(pyItem(executor, "tools") as string[]),
      readRoots: ["src", "inputs", "deps", "build", "tmp", "draft"],
      writeRules: [
        ...effectiveSrcWriteRules,
        { root: "draft", pattern: "**", actions: ["create", "modify", "delete"] },
        { root: "tmp", pattern: "**", actions: ["create", "modify", "delete"] },
      ],
      denyRules: [],
      writeDenyRules,
      backendProfile: "TOOLS_ONLY",
      providerRef: pyItem(executor, "provider") as string,
      modelId: pyItem(executor, "model") as string,
      requestedThinkingLevel: mapThinkingLevel(pyItem(executor, "thinking") as string),
      degradationPolicy: "reject",
      limits: {
        timeout_ms: Number(deadline) * 1000,
        command_timeout_ms: 120_000,
        max_tool_calls: 512,
        max_inference_calls: 600,
        max_denials: 12,
      },
      runnerProfiles: launchPrep.runnerProfiles,
      providerBundle: launchPrep.providerBundle,
      roots: {
        src: workDir,
        inputs: launchPrep.inputsDir,
        draft: launchPrep.draftDir,
        build: launchPrep.buildDir,
        tmp: launchPrep.tmpDir,
      },
      protectKernelTs,
      requireRoleSchemaValidation: false,
    });
    const brokerLogDir = path.join(kernel.stateDir, "logs", brokerOutcome.attemptId);
    const brokerStderr = path.join(brokerLogDir, "stderr.log");
    let stderrText = "";
    if (existsSync(brokerStderr)) {
      copyFileSync(brokerStderr, path.join(runDir, "stderr.log"));
      try {
        stderrText = readFileSync(brokerStderr, "utf8");
      } catch {
        stderrText = "";
      }
    }
    let eventLinesCount = 0n;
    const stdoutTelemetryLines: Array<Record<string, unknown>> = [];
    const brokerStdout = path.join(brokerLogDir, "stdout.log");
    if (existsSync(brokerStdout)) {
      const rawStdout = readFileSync(brokerStdout, "utf8");
      if (rawStdout.length > 0) {
        const redactedLines = rawStdout
          .split(/\r?\n/u)
          .filter((line) => line.trim().length > 0)
          .map((line) => redactSecrets(line));
        eventLinesCount = BigInt(redactedLines.length);
        for (const line of redactedLines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("{")) continue;
          try {
            const parsed = JSON.parse(trimmed) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              stdoutTelemetryLines.push(parsed as Record<string, unknown>);
            }
          } catch {
            // ignore non-JSON line
          }
        }
        if (redactedLines.length > 0) {
          writeFileSync(path.join(runDir, "events.jsonl"), `${redactedLines.join(LF)}${LF}`, "utf8");
        }
      }
    }
    runInfo.set("broker_attempt_id", brokerOutcome.attemptId);
    runInfo.set("broker_launch_id", brokerOutcome.launchId);
    runInfo.set("broker_fence", BigInt(brokerOutcome.fence));
    runInfo.set("broker_finalized", brokerOutcome.finalized);
    runInfo.set("logical_disposition", brokerOutcome.logicalDisposition);
    runInfo.set("normalized_code", BigInt(brokerOutcome.normalizedCode));
    runInfo.set("cleanup_status", brokerOutcome.cleanupStatus);

    const toolRows = kernel.controlDb.listAttemptToolCalls(brokerOutcome.attemptId);
    const toolCallsMap: PyDict = new Map();
    let toolErrors = 0n;
    for (const row of toolRows) {
      const prev = (toolCallsMap.get(row.tool_name) as bigint | undefined) ?? 0n;
      toolCallsMap.set(row.tool_name, prev + 1n);
      if (row.status !== "SUCCEEDED") toolErrors += 1n;
    }
    const draftReportPath = path.join(launchPrep.draftDir, "report.md");
    const draftReportText = existsSync(draftReportPath) ? readFileSync(draftReportPath, "utf8") : "";
    const directReportPath = path.join(launchPrep.draftDir, "executor-report.json");
    let directRaw: string | null = null;
    try {
      directRaw = existsSync(directReportPath)
        ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(directReportPath))
        : null;
    } catch {
      directRaw = null;
    }
    const outboxRow = kernel.controlDb.getTerminalOutboxMessage(brokerOutcome.attemptId);
    const adjudication = kernel.controlDb.summarizeAttemptAdjudication(brokerOutcome.attemptId);

    const rejectedCallsMap: PyDict = new Map(
      Object.entries(adjudication.rejectedCalls).map(([k, v]) => [k, BigInt(v)] as [string, PyValue]),
    );
    const schemaRejectionsMap: PyDict = new Map(
      Object.entries(adjudication.schemaRejections).map(([k, v]) => [k, BigInt(v)] as [string, PyValue]),
    );
    let formatRejections = 0n;
    let compactions = 0n;
    const warningsList: string[] = [...adjudication.warnings];

    const bumpCount = (map: PyDict, key: string): void => {
      map.set(key, ((map.get(key) as bigint | undefined) ?? 0n) + 1n);
    };

    for (const obj of stdoutTelemetryLines) {
      const evType = obj["type"];
      if (evType === "tool_batch_rejected") {
        const reason = typeof obj["reason"] === "string" && obj["reason"].length > 0 ? obj["reason"] : "BATCH_REJECTED";
        const tool = typeof obj["tool"] === "string" && obj["tool"].length > 0 ? obj["tool"] : reason;
        if (reason === "ARGUMENT_SCHEMA") {
          bumpCount(schemaRejectionsMap, tool);
        } else {
          bumpCount(rejectedCallsMap, reason);
        }
      } else if (evType === "format_rejected") {
        formatRejections += 1n;
      } else if (evType === "compaction" || evType === "context_compaction") {
        compactions += 1n;
      } else if (evType === "warning" && typeof obj["message"] === "string" && obj["message"].length > 0) {
        warningsList.push(redactSecrets(obj["message"]));
      }
    }

    const telemetry = brokerOutcome.telemetry;
    const requestedProvider = pyItem(executor, "provider") as string;
    const requestedModel = pyItem(executor, "model") as string;
    const requestedThinking = pyItem(executor, "thinking") as string;
    const mappedThinking = telemetry?.thinking.mapped ?? mapThinkingLevel(requestedThinking);
    const effectiveThinking = telemetry?.thinking.effective ?? null;
    const actualModels: PyDict[] = (telemetry?.actual_models ?? []).map((item) =>
      new Map<string, PyValue>([
        ["provider", item.provider],
        ["model", item.model],
      ]),
    );
    const responseModels: string[] = telemetry?.response_models ?? [];
    const modelMatch =
      telemetry !== null &&
      telemetry.model_verification_status === "verified" &&
      telemetry.model_match === true &&
      telemetry.actual_models.length > 0 &&
      telemetry.actual_models.every((item) => item.provider === requestedProvider && item.model === requestedModel);
    const providerThinkingLevels = effectiveThinking !== null ? [effectiveThinking] : [];
    const thinkingEvidence =
      effectiveThinking !== null ? "provider_reported" : (telemetry?.thinking.verification_status ?? "unreported");
    const physicalAttempts = telemetry ? telemetry.physical_attempts : (brokerOutcome.rawExitCode !== null || toolRows.length > 0 ? 1 : 0);
    const usageUnknownAttempts = BigInt(telemetry ? telemetry.usage.unknown_attempts : physicalAttempts);

    let usageMap: PyDict;
    if (telemetry && telemetry.usage.total_input !== null && telemetry.usage.total_input !== undefined) {
      const totalInput = BigInt(telemetry.usage.total_input);
      const cacheReadVal = telemetry.usage.cache_read !== null ? BigInt(telemetry.usage.cache_read) : null;
      const cacheWriteVal = telemetry.usage.cache_write !== null ? BigInt(telemetry.usage.cache_write) : null;
      const outputVal = telemetry.usage.output !== null ? BigInt(telemetry.usage.output) : null;
      const inputVal = totalInput - (cacheReadVal ?? 0n) - (cacheWriteVal ?? 0n);
      const totalTokensVal = outputVal !== null ? totalInput + outputVal : totalInput;
      usageMap = new Map<string, PyValue>([
        ["input", inputVal],
        ["output", outputVal],
        ["cacheRead", cacheReadVal],
        ["cacheWrite", cacheWriteVal],
        ["totalTokens", totalTokensVal],
      ]);
    } else {
      usageMap = new Map<string, PyValue>([
        ["input", null],
        ["output", null],
        ["cacheRead", null],
        ["cacheWrite", null],
        ["totalTokens", null],
      ]);
    }

    let costMap: PyDict;
    if (
      telemetry?.usage.cost_microusd !== null &&
      telemetry?.usage.cost_microusd !== undefined &&
      /^-?[0-9]+$/u.test(telemetry.usage.cost_microusd)
    ) {
      costMap = new Map<string, PyValue>([
        ["total", Number(telemetry.usage.cost_microusd) / 1_000_000],
        ["status", telemetry.usage.cost_source],
        ["known", true],
      ]);
    } else {
      costMap = new Map<string, PyValue>([
        ["total", null],
        ["status", "unknown"],
        ["known", false],
      ]);
    }

    const brokerProblems: string[] = [];
    if (!brokerOutcome.finalized) {
      brokerProblems.push(`worker run 未终结交差（normalized_code=${brokerOutcome.normalizedCode}）`);
    }
    if (telemetry === null) {
      brokerProblems.push("缺少 worker 遥测（未记录 result 遥测）");
    } else {
      if (!modelMatch) {
        const seen = actualModels.map((item) => `${pyStrValue(item.get("provider") ?? null)}/${pyStrValue(item.get("model") ?? null)}`).join("、") || "无";
        brokerProblems.push(`实际模型 ${seen} 与要求 ${requestedProvider}/${requestedModel} 不一致或未核验（${telemetry.model_verification_status}）`);
      }
      if (effectiveThinking !== null && effectiveThinking !== requestedThinking && effectiveThinking !== mappedThinking) {
        brokerProblems.push(`提供商报告的思考级别 ${effectiveThinking} 与要求的 ${requestedThinking} 不一致`);
      }
      if (brokerOutcome.finalized && telemetry.usage.total_input === null) {
        brokerProblems.push("终结交付缺少 token 用量统计（usage.total_input 为空）");
      }
    }

    const isolationState = brokerOutcome.cleanupStatus === "COMPLETE" ? "restored" : "unknown";
    const stopReason = telemetry?.stop_reason ?? (brokerOutcome.finalized ? "stop" : "error");
    const stderrBudgetExhausted = /worker run stopped:\s*BUDGET_EXHAUSTED/u.test(stderrText);
    const errorClass =
      telemetry?.error_class
      ?? (brokerOutcome.normalizedCode === 15 && stderrBudgetExhausted
        ? "BUDGET_EXHAUSTED"
        : (brokerOutcome.finalized ? null : (brokerOutcome.subReason ?? `EXIT_${brokerOutcome.normalizedCode}`)));
    const isExecBudgetExhausted = brokerOutcome.normalizedCode === 15 && errorClass === "BUDGET_EXHAUSTED";
    execBudgetExhausted = isExecBudgetExhausted;
    const cancelSource =
      brokerOutcome.normalizedCode === 15
        ? (isExecBudgetExhausted ? "budget_exhausted" : brokerOutcome.leaseExpired ? "lease_expired" : "deadline")
        : brokerOutcome.normalizedCode === 16
          ? "cancelled"
          : null;
    const quizsBlock: PyDict = new Map<string, PyValue>([
      ["exit_code", brokerOutcome.rawExitCode !== null ? BigInt(brokerOutcome.rawExitCode) : null],
      ["normalized_code", BigInt(brokerOutcome.normalizedCode)],
      ["stop_reason", stopReason],
      ["error_class", errorClass],
      ["reason", outboxRow ? null : "worker_run"],
      ["cancel_source", cancelSource],
      ["deadline_reached", brokerOutcome.normalizedCode === 15 && !isExecBudgetExhausted],
      ["deadline_ms", deadlineMs],
      ["thinking", new Map<string, PyValue>([
        ["requested", telemetry?.thinking.requested ?? requestedThinking],
        ["mapped", mappedThinking],
        ["effective", effectiveThinking],
      ])],
      ["physical_attempts", BigInt(physicalAttempts)],
      ["usage_unknown_attempts", usageUnknownAttempts],
      ["rejected_calls", rejectedCallsMap],
      ["schema_rejections", schemaRejectionsMap],
      ["format_rejections", formatRejections],
      ["isolation", new Map<string, PyValue>([["state", isolationState], ["source", "broker"]])],
      ["request_in_flight_at_end", false],
      ["warnings", warningsList],
    ]);
    const brokerSummary: PyDict = new Map<string, PyValue>([
      ["ok", brokerOutcome.finalized && brokerProblems.length === 0],
      ["problems", brokerProblems],
      ["warnings", warningsList],
      ["complete", brokerOutcome.finalized],
      ["terminal_event", brokerOutcome.finalized ? "mail_send" : null],
      ["lines", eventLinesCount],
      ["final_stop_reason", telemetry?.stop_reason ?? (brokerOutcome.finalized ? "stop" : null)],
      ["auto_retries", []],
      ["compactions", compactions],
      ["assistant_messages", BigInt(telemetry ? telemetry.physical_attempts : (brokerOutcome.finalized || toolRows.length > 0 ? 1 : 0))],
      ["tool_calls", toolCallsMap],
      ["tool_errors", toolErrors],
      ["requested_model", new Map<string, PyValue>([
        ["provider", requestedProvider],
        ["model", requestedModel],
        ["thinking", requestedThinking],
      ])],
      ["actual_models", actualModels],
      ["response_models", responseModels],
      ["model_match", modelMatch],
      ["provider_thinking_levels", providerThinkingLevels],
      ["thinking_evidence", thinkingEvidence],
      ["usage", usageMap],
      ["cost", costMap],
      ["command_evidence", "broker_ipc"],
      ["carrier", "quizs"],
      ["quizs", quizsBlock],
    ]);
    runInfo.set("broker_summary", brokerSummary);
    runInfo.set("broker_final_text", appendDirectExecutorReportBlock(draftReportText, directRaw));
  } catch (error) {
    brokerError = `${run.exceptionName(error)}: ${(error as Error).message}`;
    runInfo.set("spawn_error", brokerError);
  } finally {
    await kernel.close();
    reclaimDeadQuizsPermits(mailbox);
  }

  const wallSeconds = Number(((Date.now() - startMs) / 1000).toFixed(3));
  const rawExit = brokerOutcome?.rawExitCode ?? (brokerError ? null : 1);
  runInfo.set("exit_code", rawExit !== null ? BigInt(rawExit) : null);
  runInfo.set(
    "timed_out",
    brokerOutcome?.normalizedCode === 15 && !execBudgetExhausted,
  );
  runInfo.set("wall_seconds", wallSeconds);
  runInfo.set("ended_at", utcNow());
  writeJson(path.join(runDir, "run.json"), runInfo);
  setState(runDir, "COLLECTING");
  const finalState = await collect(repo, runDir, meta, contract, executor, runInfo, sessions, summary);
  out.print(`${finalState} ${attemptId}`);
  out.print(`Summary: ${path.join(runDir, "summary.md")}`);
  const events = readJsonOr(path.join(runDir, "events-summary.json"), new Map());
  if (quizsInFlight(events)) out.print(`NOTE  ${QUIZS_IN_FLIGHT_NOTE}`);
  return finalState === "NEEDS_REVIEW" && (brokerOutcome?.finalized === true || pyTruthy(pyGet(events, "ok"))) ? EXIT_OK : EXIT_FAIL;
}

/** _quizs_exec_command：起 quizs 的命令：QUIZS_CMD；按角色写的合同再看本机文件里 runtime 的命令；
 *  最后 PATH 上的 quizs。 */
function quizsExecCommand(repo: Repo, config: PyDict, runtime: PyValue, context: RunContext): string[] {
  if (!process.env["THEMIS_QUIZS_CMD"] && !process.env["QUIZS_CMD"] && runtime !== null) {
    const local = context.localCommand(repo, config, runtime);
    if (local !== null) return local;
  }
  return resolveQuizsCommand();
}

/** quizs_time_limit：领取之前估这一轮的时限，算法同 run.ts 的 claim（每轮上限与剩余墙钟预算取小、截掉小数，再照 --timeout 收紧），不建 claim/。 */
export function quizsTimeLimit(budget: PyValue, used: number, requested: number | null): bigint {
  const remaining = pyFloatOf(pyItem(budget, "max_wall_seconds_total")) - used;
  const perAttempt = pyItem(budget, "max_wall_seconds_per_attempt") as bigint;
  let timeout = remaining < Number(perAttempt) ? BigInt(Math.trunc(remaining)) : perAttempt;
  if (requested) {
    timeout = minOf(timeout, BigInt(requested));
    if (timeout < 1n) timeout = 1n;
  }
  return timeout;
}

/** quizs_deadline_seconds：交给 Quizs 的截止 E（秒，设计第 2 节）：E = min(T − m, ⌊turn_timeout_ms/1000⌋)，余量 m = min(60, max(5, ⌊T/10⌋))。
 *  Quizs 到截止时自己收尾、写 result；调度器的时限 T（先 CTRL_BREAK、再杀）留在后面兜底。 */
export function quizsDeadlineSeconds(timeout: bigint, turnTimeoutMs: bigint): bigint {
  const tenth = floorDiv(timeout, 10n);
  const margin = minOf(60n, tenth > 5n ? tenth : 5n);
  return minOf(timeout - margin, floorDiv(turnTimeoutMs, 1000n));
}

/** quizs_time_problem：时间够不够（设计第 6 节第 6 条）：截止 E 扣掉 live plan 收回工具的预留之后，至少还要 min(QUIZS_EXEC_MIN_WORK_SECONDS, ⌊T/4⌋) 秒。 */
export function quizsTimeProblem(timeout: bigint, deadline: bigint, reserveMs: bigint): string | null {
  const need = minOf(QUIZS_EXEC_MIN_WORK_SECONDS, floorDiv(timeout, 4n));
  const left = deadline * 1000n - reserveMs;
  if (left >= need * 1000n) return null;
  return `时间不够：这一轮的时限 ${timeout} 秒，交给 Quizs 的截止 ${deadline} 秒，扣掉 live plan 收回工具的预留 ${reserveMs} 毫秒只剩 ${left} 毫秒，至少要 ${need} 秒`
    + `（${QUIZS_EXEC_MIN_WORK_SECONDS} 秒与时限的四分之一取小）`;
}

/** quizs_plan_id：这一轮自己的 plan_id（Quizs 只认没用过的 plan，见 QUIZS_TURN_PLAN）：基础 id 接上 attempt_id；超过 QUIZS_PLAN_ID_MAX 个字符时
 *  基础 id 换成它的 sha256 前 16 位，attempt_id 照旧接在后面。 */
export function quizsPlanId(base: string, attemptId: string): string {
  const name = `${base}.${attemptId}`;
  if (codePoints(name).length <= QUIZS_PLAN_ID_MAX) return name;
  return `${createHash("sha256").update(base, "utf8").digest("hex").slice(0, 16)}.${attemptId}`;
}

function executorAccount(executor: PyDict, binding: PyDict | null = null): string | null {
  const fromExec = pyGet(executor, "account");
  if (typeof fromExec === "string" && fromExec.trim().length > 0) return fromExec.trim();
  const fromBinding = binding ? pyGet(binding, "account") : null;
  if (typeof fromBinding === "string" && fromBinding.trim().length > 0) return fromBinding.trim();
  return null;
}

function buildSubscriptionTurnPlan(provider: SubscriptionProviderId, accountId: string, model: string, timeoutSeconds: bigint): PyDict {
  const route = SUBSCRIPTION_ROUTES[provider];
  const timeoutMs = BigInt(Math.max(120_000, Number(timeoutSeconds > 0n ? timeoutSeconds : 1800n) * 1000));
  return new Map<string, PyValue>([
    ["schema_version", "quizs.live-plan.v1"],
    ["plan_id", `sub-${provider}-${accountId}`],
    ["purpose", "qualified"],
    ["endpoint", route.endpoint],
    ["model", model],
    ["credential_ref", `quizs:account:${accountId}`],
    ["turn_timeout_ms", timeoutMs],
    ["final_response_reserve_ms", 15_000n],
    ["queue_timeout_ms", BigInt(route.defaultQueueTimeoutMs)],
  ]);
}

async function subscriptionAccountReadiness(
  provider: string,
  accountId: string,
  model: string,
  mailbox: string,
): Promise<{ problems: string[]; status: PyDict }> {
  const subProvider: SubscriptionProviderId = resolveSubscriptionRouteProvider(provider);
  const route = SUBSCRIPTION_ROUTES[subProvider];
  const isApiKey = isApiKeyAccountProvider(subProvider);
  const acctKind = isApiKey ? "API 账号" : "订阅账号";
  const problems: string[] = [];
  const vault = new CredentialVault();
  const store = new AccountStore({ vault });
  const record = await store.get(accountId);
  const hasSecret = await store.hasSecret(accountId);
  const accountStatus = record ? computeAccountStatus(record, hasSecret) : (hasSecret ? "active" : "missing_secret");
  if (record === null && !hasSecret) {
    problems.push(
      `${acctKind} ${accountId} 未登录或未登记（运行 themis auth login --provider ${subProvider} --account ${accountId}${isApiKey ? " --mode api_key" : ""}）`,
    );
  } else if (accountStatus === "missing_secret" || accountStatus === "expired") {
    problems.push(
      `${acctKind} ${accountId} 状态不可用（${accountStatus}，${isApiKey ? `运行 themis auth login --provider ${subProvider} --account ${accountId} --mode api_key` : "运行 themis auth refresh 或重新登录"}）`,
    );
  }

  let permitsDict: PyDict | null = null;
  const stateDir = purePathStr(mailbox, QUIZS_STATE_DIR);
  if (isFile(purePathStr(stateDir, QUIZS_PERMIT_DB))) {
    const permitStore = new ProviderPermitStore(stateDir);
    try {
      const occ = permitStore.occupancy(subscriptionPermitScope(subProvider, accountId), DEFAULT_SUBSCRIPTION_CONCURRENCY);
      permitsDict = new Map<string, PyValue>([
        ["capacity", BigInt(occ.capacity)],
        ["occupied", BigInt(occ.occupied)],
        ["orphaned", BigInt(occ.orphaned)],
      ]);
    } finally {
      permitStore.close();
    }
  }

  const status: PyDict = new Map<string, PyValue>([
    ["schema_version", "quizs.live-status.v1"],
    ["auth_mode", isApiKey ? "api" : "subscription"],
    ["account_id", accountId],
    ["account_status", accountStatus],
    ["state", problems.length === 0 ? "ready" : "invalid"],
    ["problem", problems[0] ?? null],
    ["profile", new Map<string, PyValue>([
      ["id", route.profileId],
      ["model", model],
      ["thinking", [...route.thinking]],
      ["valid_until", null],
      ["concurrency_limit", BigInt(DEFAULT_SUBSCRIPTION_CONCURRENCY)],
    ])],
    ["plan", new Map<string, PyValue>([
      ["credential_ref", `quizs:account:${accountId}`],
      ["final_response_policy", "v2_mail_send"],
    ])],
    ["permits", permitsDict],
  ]);
  return { problems, status };
}

/**
 * quizs_preflight：领取之前的预检（设计第 6 节）；timeout 是领取之前估的时限。交回 [preflight.json 的内容, live 文件, live plan,
 * context-files.json 的内容]，预检不过时 live 文件与 plan 可能是 null。quizs live status 的回答另写 quizs-live-status.json。
 */
async function quizsPreflight(quizsCmd: readonly string[], workDir: string, executor: PyDict, mailbox: string, outDir: string, timeout: bigint,
  env: Map<string, string>, binding: PyDict | null = null): Promise<[PyDict, Map<string, string> | null, PyDict | null, PyDict]> {
  pathMkdir(outDir, true, true);
  const problems = carrierProblems(executor);
  const notes: string[] = [];
  const provider = pyItem(executor, "provider") as string;
  const model = pyItem(executor, "model") as string;
  const account = executorAccount(executor, binding);
  const isSub = isSubscriptionRouteProvider(provider, account);

  let live: Map<string, string> | null = null;
  let plan: PyDict | null = null;
  if (isSub) {
    const subProvider: SubscriptionProviderId = resolveSubscriptionRouteProvider(provider);
    const accountId = account ?? `${subProvider}-default`;
    const subReady = await subscriptionAccountReadiness(subProvider, accountId, model, mailbox);
    problems.push(...subReady.problems);
    plan = buildSubscriptionTurnPlan(subProvider, accountId, model, timeout);
    writeJson(path.join(outDir, "quizs-live-status.json"), redactObj(new Map<string, PyValue>([["exit_code", 0n], ["status", subReady.status], ["error", null]])));
  } else {
    const [foundLive, liveProblem] = quizsLiveFiles(mailbox, provider);
    live = foundLive;
    let problem = liveProblem;
    if (live !== null) {
      const [read, readProblem] = quizsLivePlan(live.get("--live-plan") as string);
      plan = read;
      problem = read === null ? readProblem : planProblem(read);
    }
    if (problem) problems.push(problem);
    if (live !== null) {
      const [code, status, error] = await quizsLiveStatus(quizsCmd, live, purePathStr(mailbox, QUIZS_STATE_DIR), workDir, env);
      writeJson(path.join(outDir, "quizs-live-status.json"), redactObj(new Map<string, PyValue>([["exit_code", code], ["status", status], ["error", error]])));
      problems.push(...statusProblems(status, code, error, executor, timeout, notes));
    }
  }
  if (plan !== null && !isSub) {
    const turnMs = plan.get("turn_timeout_ms") as bigint;
    const late = quizsTimeProblem(timeout, quizsDeadlineSeconds(timeout, turnMs), plan.get("final_response_reserve_ms") as bigint);
    if (late !== null) problems.push(late);
  }
  const unready = quizsWorktreeUnready("exec", quizsCmd);
  if (unready !== null) problems.push(unready);
  if (process.platform === "win32") {
    const preflightNative = quizsNativeExecutables(quizsCmd);
    if (preflightNative !== null && preflightNative.brokerPipeExe === null) {
      problems.push(`找不到 Broker 管道组件 broker-pipe.exe（位于 ${preflightNative.dir}）`);
    }
  }
  const contextMode = pyItem(executor, "context_files") as string;
  const evidence = quizsContextEvidence(workDir, contextMode);
  try {
    quizsSystemMd(workDir, contextMode);
  } catch (error) {
    if (!(error instanceof DispatchError)) throw error;
    problems.push(error.message);
  }
  const result = redactObj(new Map<string, PyValue>([
    ["checked_at", utcNow()], ["carrier", "quizs"], ["quizs_command", [...quizsCmd]], ["live_files", live === null ? null : new Map<string, PyValue>(live)],
    ["time_limit_seconds", timeout], ["problems", problems], ["notes", notes], ["ok", problems.length === 0],
  ])) as PyDict;
  writeJson(path.join(outDir, "preflight.json"), result);
  return [result, live, plan, evidence];
}

/**
 * quizs_readiness（第 214 轮，执行端迁 Quizs 阶段 D6）：config doctor 的 quizs 就绪，即 quizsPreflight 里与 attempt 无关的那几条，用同样的 helper：
 * 路由与档位（工具看合同，这里不查）、live 文件与 plan、live status（ready、模型、档位、交差策略、名额）、到期（没有这一轮，见 expiryProblems）、
 * 工作区模式。时间够不够要这一轮的时限，system.md 与上下文文件要工作树，都不查。executor 只要 provider、model、thinking（可选 account）。交回 [问题, 说明, live status 的回答]。
 */
export async function quizsReadiness(quizsCmd: readonly string[], executor: PyDict, mailbox: string, cwd: string,
  env: ReadonlyMap<string, string>): Promise<[string[], string[], PyDict | null]> {
  const problems = carrierProblems(new Map([...executor, ["tools", []]]));
  const notes: string[] = [];
  const provider = pyItem(executor, "provider") as string;
  const model = pyItem(executor, "model") as string;
  const account = executorAccount(executor);
  let status: PyDict | null = null;
  if (isSubscriptionRouteProvider(provider, account)) {
    const subProvider: SubscriptionProviderId = resolveSubscriptionRouteProvider(provider);
    const accountId = account ?? `${subProvider}-default`;
    const subReady = await subscriptionAccountReadiness(subProvider, accountId, model, mailbox);
    problems.push(...subReady.problems);
    status = subReady.status;
  } else {
    const [live, liveProblem] = quizsLiveFiles(mailbox, provider);
    let problem = liveProblem;
    if (live !== null) {
      const [plan, readProblem] = quizsLivePlan(live.get("--live-plan") as string);
      problem = plan === null ? readProblem : planProblem(plan);
    }
    if (problem) problems.push(problem);
    if (live !== null) {
      const [code, answer, error] = await quizsLiveStatus(quizsCmd, live, purePathStr(mailbox, QUIZS_STATE_DIR), cwd, env);
      status = answer;
      problems.push(...statusProblems(answer, code, error, executor, 0n, notes, false));
    }
  }
  const unready = quizsWorktreeUnready("exec", quizsCmd);
  if (unready !== null) problems.push(unready);
  if (process.platform === "win32") {
    const readinessNative = quizsNativeExecutables(quizsCmd);
    if (readinessNative !== null && readinessNative.brokerPipeExe === null) {
      problems.push(`找不到 Broker 管道组件 broker-pipe.exe（位于 ${readinessNative.dir}）`);
    }
  }
  return [problems, notes, status];
}

/** _quizs_carrier_problems：预检第 1 条：provider 是 Quizs 的路由（或订阅路由/账号），工具都在工作区模式的七个里，档位 Quizs 认。 */
function carrierProblems(executor: PyDict): string[] {
  const problems: string[] = [];
  const provider = pyItem(executor, "provider") as string;
  const account = executorAccount(executor);
  if (!isSubscriptionRouteProvider(provider, account) && !Object.hasOwn(QUIZS_PROFILE_IDS, provider)) {
    problems.push(`Quizs 没有 ${provider} 这条路由（认的是 ${Object.keys(QUIZS_PROFILE_IDS).join("、")} 及全部账号提供方）`);
  }
  const allowedTools = new Set<string>([...QUIZS_WORKTREE_TOOLS, ...V2_TOOLS]);
  const extra = (pyItem(executor, "tools") as string[]).filter((tool) => !allowedTools.has(tool));
  if (extra.length) problems.push(`Quizs 的工作区模式没有这些工具：${extra.join("、")}`);
  const thinking = pyItem(executor, "thinking") as string;
  if (!QUIZS_THINKING_LEVELS.includes(thinking)) problems.push(`思考级别 ${thinking} 不在 Quizs 认的范围里（${QUIZS_THINKING_LEVELS.join("、")}）`);
  return problems;
}

/** _quizs_plan_problem：live plan 里执行端要用的两个时长：turn_timeout_ms 定截止 E，final_response_reserve_ms 写进执行说明；都要是正整数毫秒。 */
function planProblem(plan: PyDict): string | null {
  for (const key of ["turn_timeout_ms", "final_response_reserve_ms"]) {
    const value = plan.get(key) ?? null;
    if (!(typeof value === "bigint" && value > 0n)) return `live plan 里没有 ${key}（正整数毫秒）：执行端定截止、写执行说明都要它，续证时补上`;
  }
  return null;
}

/** quizs_live_status：问 Quizs 这套 live 文件现在能不能用（quizs live status，不用凭据、不发请求），交回 [退出码, 回答, 读不出时的原因]。 */
async function quizsLiveStatus(quizsCmd: readonly string[], live: Map<string, string>, stateDir: string, cwd: string,
  env: ReadonlyMap<string, string>): Promise<[bigint, PyDict | null, string | null]> {
  const cmd = [...quizsCmd, "live", "status", "--live-dir", purePathParent(live.get("--qualification") as string)];
  if (isFile(purePathStr(stateDir, QUIZS_PERMIT_DB))) cmd.push("--provider-state-dir", stateDir);
  const [code, out, err] = await runCapture(cmd, { cwd, env, timeout: QUIZS_STATUS_TIMEOUT });
  const lines = out.split(LF).filter((line) => pyStrip(line) !== "");
  let status: PyValue = null;
  try {
    status = code === 0 && lines.length > 0 ? loads(lines[lines.length - 1] as string) : null;
  } catch (error) {
    if (!(error instanceof PyJsonError)) throw error;
  }
  if (status instanceof Map) return [BigInt(code), status, null];
  return [BigInt(code), null, firstChars(redactSecrets(pyStrip(err || out)), 300) || null];
}

/** _quizs_status_problems：预检第 4、5、8 条：live status 报 ready，档案的模型与档位对得上，plan 用代码块交差，证书、plan 与档案撑得过这一轮；
 *  名额被已退出进程的请求堵住是问题，被活着的回合占满只记一条 NOTE。attempt 见 expiryProblems（第 214 轮）。 */
function statusProblems(status: PyDict | null, code: bigint, error: string | null, executor: PyDict, timeout: bigint, notes: string[], attempt = true): string[] {
  if (status === null) return [`quizs live status 没有能读的回答（退出码 ${code}）：${error ?? "没有输出"}`];
  const problems: string[] = [];
  if (status.get("state") !== "ready") {
    problems.push(`Quizs 的 live 文件现在不能用（live status 报 ${pyStrValue(status.get("state") ?? null)}，${pyStrValue(status.get("problem") ?? null)}）：续证或重新认证之后再 run`);
  }
  const [profile, plan, certificate] = ["profile", "plan", "certificate"].map((key) => dictOf(status.get(key))) as [PyDict | null, PyDict | null, PyDict | null];
  const model = pyItem(executor, "model") as string;
  const thinking = pyItem(executor, "thinking") as string;
  if (profile !== null) {
    if (profile.get("model") !== model) problems.push(`Quizs 的提供方档案是 ${pyStrValue(profile.get("model") ?? null)} 的，执行模型是 ${model}`);
    const listed = profile.get("thinking");
    const levels = Array.isArray(listed) ? listed : [];
    if (!levels.includes(thinking)) problems.push(`思考级别 ${thinking} 不在提供方档案认的 ${levels.map((level) => pyStrValue(level)).join("、") || "（空）"} 里`);
  }
  if (plan !== null) {
    const policy = plan.get("final_response_policy");
    if (policy !== "broker_v2" && policy !== "v2_mail_send") {
      problems.push(`live plan 的交差策略是 ${pyStrValue(policy ?? null)}，仅支持 broker_v2 / v2_mail_send`);
    }
  }
  problems.push(...expiryProblems(profile, plan, certificate, timeout, attempt));
  const permits = status.get("permits");
  const counts = permits instanceof Map ? ["capacity", "occupied", "orphaned"].map((key) => permits.get(key) ?? null) : [];
  if (counts.length > 0 && counts.every((value) => typeof value === "bigint")) {
    const [capacity, occupied, orphaned] = counts as [bigint, bigint, bigint];
    if (occupied >= capacity && orphaned > 0n && occupied - orphaned < capacity) {
      problems.push(`这一档的并发名额被已退出进程留下的结果不明请求堵住了（容量 ${capacity}、占用 ${occupied}、其中已退出 ${orphaned}），这一轮排不上。${QUIZS_RELEASE_HINT}`);
    } else if (occupied >= capacity) {
      notes.push(`这一档的并发名额现在都被活着的 quizs 回合占着（容量 ${capacity}、占用 ${occupied}）：这一轮要排队，排不上会以 QUEUE_TIMEOUT 结束`);
    }
  }
  return problems;
}

/** _quizs_expiry_problems：预检第 5 条（同 hub 的 quizsUnready）：资格证书、live plan 的到期时刻与提供方档案的 valid_until 都至少在
 *  现在 + 时限 + QUIZS_CERT_MARGIN 秒之后。live status 没报出来的项不查（state 不是 ready 已经算了问题）。第 214 轮：attempt 为假时没有这一轮
 *  （config doctor，timeout 给 0）：只要撑过 现在 + QUIZS_CERT_MARGIN 秒，说法里不提这一轮。 */
function expiryProblems(profile: PyDict | null, plan: PyDict | null, certificate: PyDict | null, timeout: bigint, attempt = true): string[] {
  const need = (BigInt(Math.floor(Date.now() / 1000)) + timeout + BigInt(QUIZS_CERT_MARGIN)) * 1000n;
  const problems: string[] = [];
  const span = attempt ? "撑不完这一轮" : `已经到期或不到 ${QUIZS_CERT_MARGIN} 秒就到期`;
  const suffix = attempt ? `：这一轮的时限 ${timeout} 秒再加 ${QUIZS_CERT_MARGIN} 秒` : "";
  const parts: [string, PyDict | null][] = [[`资格证书${span}（%d 毫秒时到期）`, certificate], [`live plan ${span}（%d 毫秒时到期）`, plan]];
  for (const [message, part] of parts) {
    const expires = part !== null ? (part.get("expires_at_ms") ?? null) : null;
    if (typeof expires === "bigint" && expires < need) problems.push(message.replace("%d", String(expires)) + suffix);
  }
  if (profile !== null) {
    const text = profile.get("valid_until") ?? null;
    const valid = parseIsoUtc(text);
    if (valid === null) problems.push(`提供方档案的 valid_until 读不出：${pyStrValue(text)}`);
    else if (valid < EPOCH_MICROS + need * 1000n) problems.push(`提供方档案${span}（valid_until ${pyStrValue(text)}）${suffix}`);
  }
  return problems;
}

/** quizs_context_evidence：context-files.json 的 Quizs 版：Quizs 自己不读上下文文件，执行器看得到的规则只有 system.md 里附上的工作区规则文件
 *  （quizsSystemMd），记下它的路径与哈希。 */
function quizsContextEvidence(workDir: string, contextMode: string): PyDict {
  const rules = contextMode !== "project" ? null : contextFileIn(workDir);
  const files: PyDict[] = rules === null ? [] : [new Map<string, PyValue>([["scope", "worktree"], ["path", rules], ["sha256", sha256File(rules)],
    ["bytes", BigInt(statSync(rules).size)]])];
  return new Map<string, PyValue>([["context_mode", contextMode], ["carrier", "quizs"], ["context_files", files]]);
}

/** with open(file, "xb") 再 write(produce())：文件已存在就失败；先建出文件再求内容。 */
function writeNewBytes(file: string, produce: () => Buffer): void {
  let fd: number;
  try {
    fd = openSync(file, "wx");
  } catch (error) {
    throw pyOSErrorOf(error, file) ?? error;
  }
  try {
    const data = produce();
    let offset = 0;
    while (offset < data.length) offset += writeSync(fd, data, offset);
  } finally {
    closeSync(fd);
  }
}

interface QuizsTurnLaunchPrep {
  readonly inputsDir: string;
  readonly draftDir: string;
  readonly buildDir: string;
  readonly tmpDir: string;
  readonly promptText: string;
  readonly runnerProfiles: Awaited<ReturnType<typeof buildQuizsRunnerProfiles>>;
  readonly providerBundle: ReturnType<typeof buildQuizsProviderBundle>;
}

/** Prepare runDir/quizs inputs, prompt, runner_profiles, and provider_bundle for BrokerKernel.launchWorker. */
async function prepareQuizsBrokerLaunch(
  run: QuizsRun,
  mailbox: string,
  live: Map<string, string>,
  plan: PyDict,
  deadline: bigint,
  out: PyOut,
): Promise<QuizsTurnLaunchPrep> {
  const { runDir, meta, contract, executor, config } = run;
  const workDir = purePathStr(pyItem(meta, "worktree") as string);
  const folder = purePathStr(runDir, "quizs");
  pathMkdir(folder, true, false);
  const previous = previousAttemptText(runDir);
  const checks = measuredCheckSeconds(purePathParent(runDir), pyItem(contract, "checks"));
  const instruction = renderQuizsInstruction(
    meta,
    contract,
    executor,
    deadline,
    pyItem(plan, "final_response_reserve_ms") as bigint,
    attemptProtectedPaths(config, meta),
    readJsonOr(path.join(runDir, "setup.json"), []),
    checks,
    previous,
  );
  writeText(path.join(runDir, "instruction.md"), instruction, false);
  const inputs = purePathStr(folder, "inputs");
  pathMkdir(inputs, true, false);
  for (const name of ["plan.md", "instruction.md"]) copyfile(path.join(runDir, name), purePathStr(inputs, name));
  const coordinatorBriefPath = path.join(runDir, "coordinator-brief.md");
  let coordinatorBriefSection = "";
  if (isFile(coordinatorBriefPath)) {
    const rawBrief = readFileSync(coordinatorBriefPath, "utf8").trim();
    if (rawBrief.length > 0) {
      copyfile(coordinatorBriefPath, purePathStr(inputs, "coordinator-brief.md"));
      coordinatorBriefSection = formatCoordinatorBriefPromptSection(rawBrief);
    }
  }
  const draftDir = purePathStr(folder, "draft");
  const buildDir = purePathStr(folder, "build");
  const tmpDir = purePathStr(folder, "tmp");
  pathMkdir(draftDir, true, false);
  pathMkdir(buildDir, true, false);
  pathMkdir(tmpDir, true, false);
  const promptBuf = Buffer.concat([pyReadBytes(path.join(runDir, "plan.md")), Buffer.from(LF), pyReadBytes(path.join(runDir, "instruction.md"))]);
  writeNewBytes(purePathStr(folder, "prompt.md"), () => promptBuf);
  const systemText = quizsSystemMd(workDir, pyItem(executor, "context_files") as string);
  writeText(purePathStr(folder, "system.md"), systemText, false);
  const planId = quizsPlanId(pyItem(plan, "plan_id") as string, pyItem(meta, "attempt_id") as string);
  const turnPlanMap = new Map([...plan, ["plan_id", planId]]);
  writeJson(purePathStr(folder, QUIZS_TURN_PLAN), turnPlanMap);
  const [cacheRoot, cacheProblem] = await quizsCacheRoot(mailbox, "exec");
  if (cacheProblem !== null) out.print(`NOTE  ${cacheProblem}`);
  const runnerProfiles = await buildQuizsRunnerProfiles(workDir, cacheRoot, Object.fromEntries(run.env), "exec");
  const turnPlanRaw = JSON.parse(readFileSync(purePathStr(folder, QUIZS_TURN_PLAN), "utf-8")) as Record<string, unknown>;
  const account = executorAccount(executor, run.binding);
  const providerBundle = buildQuizsProviderBundle(mailbox, pyItem(executor, "provider") as string, live, turnPlanRaw, {
    account,
    model: pyItem(executor, "model") as string,
  });
  const basePrompt = systemText ? `${systemText}${LF}${LF}${promptBuf.toString("utf8")}` : promptBuf.toString("utf8");
  const promptText = coordinatorBriefSection ? `${coordinatorBriefSection}${basePrompt}` : basePrompt;
  return { inputsDir: inputs, draftDir, buildDir, tmpDir, promptText, runnerProfiles, providerBundle };
}

/** Format coordinator-brief.md as a top-level section prepended to the executor prompt. */
export function formatCoordinatorBriefPromptSection(briefText: string): string {
  const trimmed = briefText.trim();
  if (!trimmed) return "";
  return `## 协调人本轮指示（inputs/coordinator-brief.md）${LF}${LF}${trimmed}${LF}${LF}---${LF}${LF}`;
}
