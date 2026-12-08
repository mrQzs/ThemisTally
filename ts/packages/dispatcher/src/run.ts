// run（迁移第 ④b7c2 片）：核对 attempt 与 worktree（G0），解析执行模型与 pi 的命令，预检与上下文取证；在任务锁里重新核算
// 预算、预留本轮时限并领取；写执行说明与运行前的证据，在 worktree 里运行 Pi（runSupervised），最后 collect。
//   - 能失败又不需要领取的准备都放在领取之前，避免留下“已领取却无法运行”的 attempt。
//   - 合同与执行说明从中性的临时目录（pi-attach-*）附上：附件名会原样出现在发给执行器的消息里，放在运行目录下会暴露主仓库
//     的绝对路径（KitExperiment 实机，2.3.0）。两份副本与运行目录里的文件逐字节相同，跑完删掉。
//   - 领取之后、启动之前出错：补一份 run.json（spawn_error），状态记 INFRA_FAILURE，错误照样抛出去。
import { statSync } from "node:fs";
import path from "node:path";
import { utcNow } from "@themis/base/clock";
import { PyCrash, type PyOut, pyFixed, pyFloatOf, pyGet, pyItem, pyPercentD } from "@themis/base/pyfmt";
import { PyOSError, pyOSErrorType, pyReadBytes } from "@themis/base/pyio";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { isFileExists, pathMkdir } from "@themis/base/pyos";
import { pyExists, purePathStr } from "@themis/base/pypath";
import { verifyPlannerPublication } from "./contract-plan.ts";
import { loadAttempt, logEvent, writeJson } from "./evidence.ts";
import { resolveBoundExecutor, resolveExecutor, withTaskLock } from "./executor-resolve.ts";
import { verifyInputs } from "./gates.ts";
import { repoConfig } from "./kernel-config.ts";
import { frozenExecutorClass } from "./metrics.ts";
import { childEnv } from "./process-env.ts";
import { budgetUsage } from "./prepare.ts";
import { DispatchError, Repo, gitChecked, gitText, readJsonOr } from "./repo.ts";
import type { SessionFactory } from "./run-health.ts";
import { type QuizsRun, runQuizs } from "./run-quizs.ts";
import { getState, resolveRunDir } from "./status.ts";
import type { SummaryContext } from "./summary.ts";
/** bytes.strip() 去掉的 ASCII 空白。 */
const ASCII_SPACE = new Set([9, 10, 11, 12, 13, 32]);

export interface RunArgs {
  readonly repo: string | null;
  readonly run_dir: string;
  readonly timeout: number | null;
}

export interface RunContext {
  /** kit_roles.local_command：本机文件里 runtime 的命令（提示行由它打到标准错误），没有或不可用时为 null。 */
  readonly localCommand: (repo: Repo, config: PyDict, runtime: PyValue) => string[] | null;
}

/** cmd_run：只运行未领取的 PREPARED attempt。最终状态是 NEEDS_REVIEW 且事件流正常时退出码 0，否则 1。 */
export async function cmdRun(args: RunArgs, out: PyOut, context: RunContext, sessions: SessionFactory, summary: SummaryContext): Promise<number> {
  const repo = Repo.discover(args.repo);
  const runDir = resolveRunDir(repo, args.run_dir);
  const [meta, contract] = loadAttempt(runDir);
  const state = getState(runDir);
  if (state !== "PREPARED" || pyExists(path.join(runDir, "claim"))) {
    const claimed = pyExists(path.join(runDir, "claim")) ? "（已领取）" : "";
    throw new DispatchError(`attempt 状态为 ${state}${claimed}，只能运行未领取的 PREPARED attempt；返工请重新 prepare。`);
  }
  const workDir = refuseInconsistentInputs(repo, runDir, meta);
  void workDir;
  const config = repoConfig(repo);
  // 按冻结合同的类别决定：按角色写时模型取自版本记录，verify_inputs 已核对它与记录逐项相同
  const bindingValue = frozenExecutorClass(runDir) === "role" ? pyGet(meta, "executor_binding") : null;
  const binding = bindingValue instanceof Map ? bindingValue : null;
  if (binding !== null && pyGet(binding, "adapter") !== null && pyGet(binding, "adapter") !== "quizs") {
    throw new DispatchError(`执行器适配器 ${String(pyGet(binding, "adapter"))} 已下线：请重新绑定为 quizs 角色`);
  }
  const executor =
    binding !== null
      ? resolveBoundExecutor(contract, binding, config)
      : resolveExecutor(new Map([...contract, ["_raw_executor", loadRawExecutor(runDir)]]), config);
  const taskId = pyItem(meta, "task_id") as string;
  const budget = pyItem(contract, "budget");
  checkAttempts(repo, taskId, runDir, budget);
  const [env, removed] = childEnv(config);
  const quizs: QuizsRun = {
    repo,
    runDir,
    meta,
    contract,
    executor,
    binding,
    config,
    env,
    removed,
    requested: args.timeout,
    claim: () => withTaskLock(repo, taskId, () => claim(repo, taskId, runDir, budget, args.timeout)),
    exceptionName,
  };
  return runQuizs(quizs, out, context, sessions, summary);
}

/** G0：输入与 prepare 时一致，planner-v2 的固定合同字节对得上，worktree 还在基线上且没有未忽略的变更。交回 worktree 的路径。 */
function refuseInconsistentInputs(repo: Repo, runDir: string, meta: PyValue): string {
  const problems = verifyInputs(runDir, meta, repo);
  const attemptContract = readJsonOr(path.join(runDir, "contract.json"), new Map());
  if (attemptContract instanceof Map && attemptContract.get("contract_family") === "planner-v2") {
    try {
      const planKey = pyItem(meta, "plan_key") as string;
      problems.push(...verifyPlannerPublication(repo, planKey, pyReadBytes(path.join(runDir, "plan.md")), pyReadBytes(path.join(runDir, "contract.json"))));
    } catch (error) {
      if (!(error instanceof PyOSError)) throw error;
      problems.push(`planner-v2 固定合同字节读取失败：${error.message}`);
    }
  }
  const workDir = purePathStr(pyItem(meta, "worktree") as string);
  if (!isDir(workDir)) {
    problems.push(`worktree 不存在：${workDir}`);
  } else {
    if (gitText(["rev-parse", "HEAD"], workDir) !== pyItem(meta, "base_sha")) problems.push("worktree HEAD 已不是基线提交");
    if ([...gitChecked(["status", "--porcelain=v1"], workDir).stdout].some((byte) => !ASCII_SPACE.has(byte))) problems.push("worktree 在运行前已有未忽略的变更");
  }
  if (problems.length) {
    logEvent(runDir, "run_refused", [["problems", problems]]);
    throw new DispatchError(`输入不一致（G0）：${problems.join("；")}`);
  }
  return workDir;
}

/** load_raw_executor：冻结合同里原样的 executor 字段。 */
function loadRawExecutor(runDir: string): PyValue {
  const raw = readJsonOr(path.join(runDir, "contract.json"), new Map());
  return raw instanceof Map ? (raw.get("executor") ?? new Map()) : new Map();
}

function checkAttempts(repo: Repo, taskId: string, runDir: string, budget: PyValue): number {
  const usage = budgetUsage(repo, taskId, runDir);
  const limit = pyItem(budget, "max_attempts_total");
  if (BigInt(usage.attempts_started) >= (limit as bigint)) throw new DispatchError(`BUDGET_EXCEEDED：已达到 max_attempts_total=${pyPercentD(limit)}。`);
  return usage.wall_seconds_used;
}

/** 临界区（任务锁里）：重新核算预算，预留本轮时限，建 claim/ 领取。交回本轮时限（秒）。 */
function claim(repo: Repo, taskId: string, runDir: string, budget: PyValue, requested: number | null): bigint {
  const used = checkAttempts(repo, taskId, runDir, budget);
  const remaining = pyFloatOf(pyItem(budget, "max_wall_seconds_total")) - used;
  if (remaining < 60) throw new DispatchError(`BUDGET_EXCEEDED：剩余墙钟预算 ${pyFixed(remaining, 0)}s，不足 60s。`);
  const perAttempt = pyItem(budget, "max_wall_seconds_per_attempt") as bigint;
  // int(min(每轮上限, 剩余))：剩余更小时截掉小数
  let timeout = remaining < Number(perAttempt) ? BigInt(Math.trunc(remaining)) : perAttempt;
  if (requested) {
    const cap = BigInt(requested);
    timeout = cap < timeout ? cap : timeout;
    if (timeout < 1n) timeout = 1n;
  }
  try {
    pathMkdir(path.join(runDir, "claim"), false, false);
  } catch (error) {
    if (isFileExists(error)) throw new DispatchError("该 attempt 已被领取，不能重复运行。");
    throw error;
  }
  writeJson(path.join(runDir, "claim", "reservation.json"), new Map<string, PyValue>([["timeout_seconds", timeout], ["pid", BigInt(process.pid)], ["at", utcNow()]]), true);
  return timeout;
}

/** type(exc).__name__ 的对应。 */
function exceptionName(error: unknown): string {
  if (error instanceof PyOSError) return pyOSErrorType(error);
  if (error instanceof PyCrash) return error.kind;
  if (error instanceof DispatchError) return "DispatchError";
  return error instanceof Error ? error.name : "Exception";
}

function isDir(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}
