// Quizs 载体的公用件（第 209 轮，执行端迁 Quizs 阶段 C1，从 hub 下沉；Python 那一份在 pi_dispatch.py 的“Quizs 载体”一节）：信箱里各家的
// live 文件、quizs 的命令、工作区模式的原生组件、缓存根与命令档案、代码块交付。hub 经 @themis/hub/quizs 与 @themis/hub/constants 照旧取到
// 同名的东西；调度器的执行端分支（阶段 D）直接用这里。第 210 轮（阶段 D2）加上 Quizs 在 result 里写的错误原因：hub 的回合审计与执行端的
// 事件流摘要（events-quizs.ts）共用。第 212 轮（阶段 D4）：工作区模式按用途分开（门禁照旧、执行端另有一套），执行端用的几个 hub 常量
// 也下沉到这里。
import { utcNow } from "@themis/base/clock";
import { findBunOnPath } from "@themis/base/native";
import { pyGet, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { PyJsonError, type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { osPathJoin, purePathParent, purePathStr } from "@themis/base/pypath";
import { pyLower, pyStrip } from "@themis/base/pyre";
import { pyWhich } from "@themis/base/pyshutil";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path, { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import type { V2ProviderBundle, V2RunnerProfileSpec } from "@themis/contracts/quizs/v2-launch-manifest";
import {
  isApiKeyAccountProvider,
  isOAuthAccountProvider,
  resolveAccountProviderId,
} from "@themis/quizs-auth/account-registry";
import { AccountStore } from "@themis/quizs-auth/accounts";
import { providerPermitScope } from "@themis/quizs-base/permit-scope";
import { DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS, resolveSubscriptionCapacity } from "@themis/quizs-base/permits";
import {
  SUBSCRIPTION_ROUTES,
  type SubscriptionProtocol,
  type SubscriptionProviderId,
  makeSubscriptionProfile,
  resolveEndpointForProtocol,
} from "@themis/quizs-providers/subscription-routes";
import { writeJson } from "./evidence.ts";
import { QUIZS_EXEC_COMMAND_DENIALS, QUIZS_EXEC_FORMAT_RECOVERIES, QUIZS_EXEC_RAW_OUTPUT_BYTES } from "./instruction-quizs.ts";
import { runCapture } from "./process-env.ts";
import { DispatchError } from "./repo.ts";

const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const BS = String.fromCharCode(92);

/**
 * 第 137 轮：quizs 载体（P1：名册没换，协调人照旧走 pi；换载体要站主同意）。命令取 QUIZS_CMD（JSON 的字符串列表），缺省是 PATH 里的 quizs；
 * Quizs 的提供方状态放在信箱的 quizs-state 下。交付是最后回答里的一个 json 代码块。
 */
export const QUIZS_STATE_DIR = "quizs-state";
/** 第 141 轮：真实请求要的三份文件（Quizs 的 live plan、提供方档案与资格证书）由环境给路径；测试与 fake 提供方都不设。 */
export const QUIZS_LIVE_FILES: readonly (readonly [string, string])[] = [
  ["--live-plan", "QUIZS_LIVE_PLAN"], ["--provider-profile", "QUIZS_PROVIDER_PROFILE"], ["--qualification", "QUIZS_QUALIFICATION"],
];
/** 第 198 轮：被拒的命令回反馈、第 6 次才结束回合；参数格式错可以重来 2 次。命令输出：原始 4 MiB、摘要 4 KiB、交给模型的信封 8 KiB
 *  （QUIZS_TOOL_PREVIEW 装得下）；作业对象 128 个进程、8 GiB（11-19 实测三：T047 门禁的 npm ci 与 vitest 在这里面 51 秒跑完）。
 *  第 230 轮：原始输出从 256 KiB 放到与执行端相同的 4 MiB。11-26 T077 的门禁热修补回合一条 bash 的输出超过 262144 字节，Quizs 以
 *  OUTPUT_BUDGET_EXCEEDED 结束了整个回合。Quizs 起回合时要 ceil(raw/3)×4＋4096 不超过这一回合的 max_object_bytes（command-output.ts
 *  的 validateOutputLimits；取 --max-object-bytes、live plan 与会话库的较小者，门禁三样都是 8388608），4 MiB 是 5596504。 */
export const QUIZS_WORKTREE_LIMITS: readonly (readonly [string, string])[] = [["--max-format-recoveries", "2"], ["--max-command-denials", "5"]];
export const QUIZS_OUTPUT_LIMITS: Readonly<Record<string, number>> = { raw_bytes: 4194304, summary_bytes: 4096, envelope_bytes: 8192 };
export const QUIZS_JOB_LIMITS: Readonly<Record<string, number | string>> = { activeProcessLimit: 128, memoryLimitBytes: 8589934592, basis: "tt-gate" };
/** 第 212 轮（执行端迁 Quizs 阶段 D4）：执行端的工作区模式另有一套上限。被拒的命令、参数格式错与一条命令的原始输出用执行说明里写的
 *  那几个数（QUIZS_EXEC_COMMAND_DENIALS、QUIZS_EXEC_FORMAT_RECOVERIES、QUIZS_EXEC_RAW_OUTPUT_BYTES，只此一处来源；格式错第 220 轮从 4 次放到 16 次）。 */
export const QUIZS_EXEC_WORKTREE_LIMITS: readonly (readonly [string, string])[] = [
  ["--max-format-recoveries", String(QUIZS_EXEC_FORMAT_RECOVERIES)], ["--max-command-denials", String(QUIZS_EXEC_COMMAND_DENIALS)],
];
export const QUIZS_EXEC_OUTPUT_LIMITS: Readonly<Record<string, number>> = { raw_bytes: QUIZS_EXEC_RAW_OUTPUT_BYTES, summary_bytes: 4096, envelope_bytes: 8192 };
/** 第 212 轮：工作区模式的一种用途（键也是缓存根 quizs-cache/ 下的目录名）：说明里的叫法、每回合上限、输出上限、作业上限。 */
interface QuizsPurpose {
  readonly label: string;
  readonly limits: readonly (readonly [string, string])[];
  readonly output: Readonly<Record<string, number>>;
  readonly job: Readonly<Record<string, number | string>>;
}
/** 第 212 轮：hub 的门禁回合（"gate"，缺省）照旧，调度器起的执行回合是 "exec"。 */
export const QUIZS_PURPOSES: Readonly<Record<string, QuizsPurpose>> = {
  gate: { label: "门禁", limits: QUIZS_WORKTREE_LIMITS, output: QUIZS_OUTPUT_LIMITS, job: QUIZS_JOB_LIMITS },
  exec: { label: "执行端", limits: QUIZS_EXEC_WORKTREE_LIMITS, output: QUIZS_EXEC_OUTPUT_LIMITS, job: { ...QUIZS_JOB_LIMITS, basis: "tt-exec" } },
};
/** 第 198 轮：Quizs 原生组件（工作区模式的 runner 与文件后端）。QUIZS_NATIVE 是放它们的目录；没设时从 QUIZS_CMD 里的源码入口
 *  （…/ts/packages/quizs/cli/src/main.ts）往上推出 Quizs 根、拼 dist/native。 */
export const QUIZS_NATIVE_ENV = "QUIZS_NATIVE";
export const THEMIS_NATIVE_ENV = "THEMIS_NATIVE_DIR";
export const THEMIS_LIVE_ENV_ALIASES: Readonly<Record<string, string>> = {
  QUIZS_LIVE_PLAN: "THEMIS_LIVE_PLAN",
  QUIZS_PROVIDER_PROFILE: "THEMIS_PROVIDER_PROFILE",
  QUIZS_QUALIFICATION: "THEMIS_QUALIFICATION",
};
export const QUIZS_NATIVE_FILES: readonly [string, string] = ["worktree-runner.exe", "worktree-fs.exe"];
export const BROKER_PIPE_FILE = "broker-pipe.exe";
export const QUIZS_ALL_NATIVE_FILES: readonly [string, string, string] = ["worktree-runner.exe", "worktree-fs.exe", "broker-pipe.exe"];
export const QUIZS_MAIN_TAIL = "ts/packages/quizs-cli/src/main.ts";
/** 第 198 轮：回合目录里交给 Quizs 的三份文件；门禁的 npm、bun 缓存根在信箱下，跨回合保留，第一次用时打上 Low 标签。 */
export const QUIZS_PROFILE_FILE = "command-profile.json";
export const QUIZS_OUTPUT_FILE = "output-limits.json";
export const QUIZS_JOB_FILE = "job-limits.json";
export const QUIZS_CACHE_DIR = "quizs-cache";
export const QUIZS_CACHE_MARK = ".low-labelled";
/** 第 156 轮：每个提供方一套 live 文件，放在信箱的 quizs-live/<提供方>/ 下（续期脚本写的三个文件名）。三份不全时退回环境变量给的那一套
 *  （第 141 轮协调人原来的做法），但那一套的提供方档案认得出是别家的就不用（键是 Quizs 的 --provider，值是它的档案 id）。 */
export const QUIZS_LIVE_ROOT = "quizs-live";
export const QUIZS_LIVE_NAMES: readonly (readonly [string, string])[] = [
  ["--live-plan", "plan.json"], ["--provider-profile", "profile.json"], ["--qualification", "qualification.json"],
];
export const QUIZS_PROFILE_IDS: Readonly<Record<string, string>> = { deepseek: "deepseek-api", minimax: "minimax-m-plan", stepfun: "stepfun-cn-step-plan", glm: "glm-coding-plan" };
/** 第 152 轮：Quizs 把“写到单次输出上限被截断”报成 UPSTREAM，error_details 的 provider_code 是这个字面量。 */
export const QUIZS_OUTPUT_CUT = "OUTPUT_TOKEN_LIMIT";
/** 第 181 轮：Quizs 回合撞上提供方集群过载（MiniMax 的 HTTP 529），error_details 的 provider_code 是这个字面量；归过载一类。 */
export const QUIZS_OVERLOADED = "overloaded_error";
// 以下第 212 轮（阶段 D4）从 hub 下沉（@themis/hub/constants 照旧以同名导出），执行端的预检与参数也用。
/** 第 143 轮：证书至少还要撑过这一回合的时限再加这么多秒，不然这一回合退回名册写的替补（fallback）。 */
export const QUIZS_CERT_MARGIN = 60;
/** 第 187 轮：每个 quizs 回合里单个工具结果放进对话的上限。Quizs 默认 4096 字节，超过的只放前 4 KiB 的预览（外加模型取不回的
 *  对象引用）；只读工具自己按 64 KiB 分页（与 pi 的 read 一页相同），4 KiB 把这一页截在中间，读文件时连 next_offset 也截掉了
 *  （键按字母排，content 在前）。放到与工具自己的上限相同，一页整页进对话 */
export const QUIZS_TOOL_PREVIEW: readonly [string, string] = ["--tool-preview-bytes", "65536"];
/** 第 204 轮：quizs live status 的时限（秒）。 */
export const QUIZS_STATUS_TIMEOUT = 30;
/** 第 148 轮：Quizs 的交差策略只认没用过的 plan（一份 plan 只给一个回合，用过再用按 USAGE 退出）：内核照环境给的那份每回合
 *  另写一份放进回合目录，plan_id 接上回合号。P2b 重放时同一份 plan 的第二个回合就起不来，才发现 */
export const QUIZS_TURN_PLAN = "live-plan.json";

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** 第 156 轮：pi_dispatch.quizs_live_files：这个提供方的三份 live 文件，交回 [{旗标: 路径}, 问题]。先找信箱的 quizs-live/<提供方>/，三份都在就用；
 *  不全时退回环境变量给的那一套（第 141 轮），它的提供方档案认得出是别家的就不用。 */
export function quizsLiveFiles(hubRoot: string | null, provider: string): [Map<string, string> | null, string | null] {
  if (hubRoot !== null) {
    const folder = join(hubRoot, QUIZS_LIVE_ROOT, provider);
    const found = new Map(QUIZS_LIVE_NAMES.map(([flag, name]) => [flag, join(folder, name)] as [string, string]));
    if ([...found.values()].every((path) => isFile(path))) return [found, null];
  }
  const liveEnvValue = (legacyName: string): string | undefined => {
    const alias = THEMIS_LIVE_ENV_ALIASES[legacyName];
    return (alias ? process.env[alias] : undefined) || process.env[legacyName];
  };
  for (const [, name] of QUIZS_LIVE_FILES) {
    const alias = THEMIS_LIVE_ENV_ALIASES[name];
    if (alias && process.env[alias]) continue;
    if (!process.env[name]) return [null, `没有设 ${name}`];
  }
  let owner: PyValue = null;
  try {
    const profile = loads(readFileSync(liveEnvValue("QUIZS_PROVIDER_PROFILE") as string, "utf-8"));
    owner = profile instanceof Map ? (profile.get("id") ?? null) : null;
  } catch (error) {
    if (!(error instanceof PyJsonError) && !(error instanceof Error && "code" in error)) throw error;
  }
  if (typeof owner === "string" && Object.values(QUIZS_PROFILE_IDS).includes(owner) && owner !== QUIZS_PROFILE_IDS[provider]) {
    return [null, `环境给的 live 文件是 ${owner} 的，没有 ${provider} 的（信箱的 ${QUIZS_LIVE_ROOT}/${provider}/ 不全）`];
  }
  return [new Map(QUIZS_LIVE_FILES.map(([flag, name]) => [flag, liveEnvValue(name) as string] as [string, string])), null];
}

/** 第 148 轮：这个提供方的那份 live plan（第 156 轮起不只看环境），交回 [plan, 问题]。 */
export function quizsLivePlan(path: string): [PyDict | null, string | null] {
  let plan: PyValue;
  try {
    plan = loads(readFileSync(path, "utf-8"));
  } catch (error) {
    if (!(error instanceof PyJsonError) && !(error instanceof Error && "code" in error)) throw error;
    return [null, `读不出 live plan ${path}`];
  }
  if (!(plan instanceof Map) || typeof pyGet(plan, "plan_id") !== "string") return [null, "live plan 里没有 plan_id"];
  return [plan, null];
}

/** 第 198 轮：pi_dispatch.ICACLS_EXE（给缓存根打 Low 标签；用绝对路径起，同 codekit.secrets）。 */
const ICACLS_EXE = osPathJoin(process.env["SystemRoot"] || "C:\\Windows", "System32", "icacls.exe");

/** 第 198 轮：pi_dispatch.quizs_native_dir：Quizs 原生组件所在的目录（QUIZS_NATIVE_FILES 都在才算），找不到是 null。第 212 轮：
 *  given 是实际起 quizs 的命令（执行端的命令可能来自本机文件）；不给时照 QUIZS_CMD 或 PATH。 */
export function quizsNativeDir(given: readonly string[] | null = null): string | null {
  if (process.platform !== "win32") return null;
  const raw = process.env[THEMIS_NATIVE_ENV] || process.env[QUIZS_NATIVE_ENV];
  const candidates: string[] = [];
  if (raw) {
    candidates.push(raw);
  } else {
    let command: readonly string[] = given ?? [];
    if (given === null) {
      try {
        command = resolveQuizsCommand();
      } catch (error) {
        if (!(error instanceof DispatchError) && !(error instanceof PyJsonError)) throw error;
      }
    }
    const exeDir = dirname(process.execPath);
    candidates.push(join(exeDir, "service"), join(exeDir, "native"), exeDir);
    if (command.length > 0 && (command[0]!.includes("/") || command[0]!.includes(BS))) {
      const cmdDir = dirname(command[0]!);
      candidates.push(cmdDir, join(cmdDir, "native"), join(cmdDir, "service"));
    }
    for (const part of command) {
      const normalized = part.split(BS).join("/");
      if (normalized.endsWith(QUIZS_MAIN_TAIL) || normalized.endsWith("ts/packages/quizs/cli/src/main.ts")) {
        let root = part;
        for (let step = 0; step < 5; step++) root = purePathParent(root);
        candidates.push(purePathStr(root, "dist", "native"));
        candidates.push(purePathStr(purePathParent(root), "dist", "native"));
      }
    }
    const repoNative = path.resolve(import.meta.dirname, "../../../../dist/native");
    candidates.push(repoNative);
  }
  return candidates.find((folder) => QUIZS_NATIVE_FILES.every((name) => isFile(purePathStr(folder, name)))) ?? null;
}

export interface QuizsNativeExecutables {
  readonly dir: string;
  readonly worktreeRunnerExe: string;
  readonly worktreeFsExe: string;
  readonly brokerPipeExe: string | null;
}

/** Resolve native executable paths for BrokerKernel (worktree-runner.exe, worktree-fs.exe, broker-pipe.exe). */
export function quizsNativeExecutables(given: readonly string[] | null = null): QuizsNativeExecutables | null {
  const dir = quizsNativeDir(given);
  if (dir === null) return null;
  const worktreeRunnerExe = purePathStr(dir, QUIZS_NATIVE_FILES[0]);
  const worktreeFsExe = purePathStr(dir, QUIZS_NATIVE_FILES[1]);
  const pipeCandidate = purePathStr(dir, BROKER_PIPE_FILE);
  return {
    dir,
    worktreeRunnerExe,
    worktreeFsExe,
    brokerPipeExe: isFile(pipeCandidate) ? pipeCandidate : null,
  };
}

/** 第 198 轮：pi_dispatch.quizs_worktree_unready：工作区模式起不了的原因（原生组件找不到，命令档案要的程序不在 PATH 上）；起得了是 null。
 *  第 212 轮：purpose 见 QUIZS_PURPOSES，command 见 quizsNativeDir。 */
export function quizsWorktreeUnready(purpose = "gate", command: readonly string[] | null = null): string | null {
  if (process.platform !== "win32") return null;
  if (quizsNativeDir(command) === null) {
    return `找不到 Quizs 的原生组件（${QUIZS_NATIVE_FILES.join("、")}）：设 ${THEMIS_NATIVE_ENV} / ${QUIZS_NATIVE_ENV} 指向放它们的目录，或让 THEMIS_QUIZS_CMD / QUIZS_CMD 指向 Quizs 源码入口`;
  }
  const missing = ["git"].filter((name) => !pyWhich(name));
  return missing.length > 0 ? `${(QUIZS_PURPOSES[purpose] as QuizsPurpose).label}的命令档案缺程序：${missing.join("、")} 不在 PATH 上` : null;
}

/** 第 198 轮：pi_dispatch.quizs_cache_root：门禁的 npm、bun 缓存根（信箱下 quizs-cache/gate，跨回合保留）。第一次用时建好、用 icacls 打上
 *  Low 标签（执行域的低完整性子进程才写得进），打好了留个标记；打不上照常开回合，问题写进回合记录。第 212 轮：执行端（purpose "exec"）
 *  用自己的 quizs-cache/exec。 */
export async function quizsCacheRoot(hubRoot: string, purpose = "gate"): Promise<[string, string | null]> {
  const root = purePathStr(hubRoot, QUIZS_CACHE_DIR, purpose);
  if (process.platform !== "win32") {
    mkdirSync(root, { recursive: true });
    return [root, null];
  }
  if (isFile(purePathStr(root, QUIZS_CACHE_MARK))) return [root, null];
  mkdirSync(root, { recursive: true });
  const [code] = await runCapture([ICACLS_EXE, root, "/setintegritylevel", "(OI)(CI)low"], { timeout: 60 });
  const label = (QUIZS_PURPOSES[purpose] as QuizsPurpose).label;
  if (code !== 0) return [root, `${label}的缓存根打不上 Low 标签（icacls 退出码 ${code === null ? "None" : code}）：执行域里 npm、bun 写不了缓存`];
  writeFileSync(purePathStr(root, QUIZS_CACHE_MARK), utcNow() + LF, "utf-8");
  return [root, null];
}

/** 第 198 轮：pi_dispatch.quizs_command_profile：门禁在 quizs 上的命令档案（Quizs M11）：python 脚本与 node，node、bun、git 的目录进 PATH，
 *  npm、bun 的缓存指到缓存根；git 照工作目录实际的 core.autocrlf 钉住（Quizs 藏起了系统与全局的 git 配置）。env 是找 Bun 用的环境。 */
export async function quizsCommandProfile(workspace: string, cacheRoot: string, env: Readonly<Record<string, string>>): Promise<PyDict> {
  const python = pyWhich("python") ?? pyWhich("python3");
  const git = pyWhich("git");
  const node = pyWhich("node");
  const bun = findBunOnPath(env);
  const [code, out] = git !== null
    ? await runCapture([git, "-C", workspace, "config", "--get", "core.autocrlf"], { timeout: 60 })
    : [1, ""];
  const autocrlf = pyLower(pyStrip(out));
  const folders = [node, bun, git].filter((item): item is string => item !== null).map((item) => purePathParent(item));
  const gitConfig: PyDict = code === 0 && ["true", "false", "input"].includes(autocrlf) ? new Map([["core.autocrlf", autocrlf]]) : new Map();
  return new Map<string, PyValue>([
    ["python", python],
    ["git", git],
    ["gitConfig", gitConfig],
    ["pythonScripts", python !== null],
    ["node", node],
    ["pathEntries", [...new Set(folders)]],
    ["cacheRoot", cacheRoot],
  ]);
}

/** 第 198 轮：pi_dispatch.quizs_worktree_args：工作区模式的参数（Quizs M11），交回 [参数, 起不了的原因, 缓存根的问题]：写命令档案与两份上限进
 *  回合目录、备好缓存根。第 209 轮下沉时拆开：hub 的门禁回合在后面接上 ts 依赖的预装。第 212 轮：purpose 选缓存根与上限（见
 *  QUIZS_PURPOSES），command 见 quizsNativeDir。 */
export async function quizsWorktreeArgs(hubRoot: string, workspace: string, turnDir: string, env: Readonly<Record<string, string>>,
  purpose = "gate", command: readonly string[] | null = null): Promise<[string[], string | null, string | null]> {
  const native = quizsNativeDir(command);
  if (native === null) return [[], quizsWorktreeUnready(purpose, command), null];
  const [cache, problem] = await quizsCacheRoot(hubRoot, purpose);
  const { limits, output, job } = QUIZS_PURPOSES[purpose] as QuizsPurpose;
  writeJson(purePathStr(turnDir, QUIZS_PROFILE_FILE), await quizsCommandProfile(workspace, cache, env));
  // 整数照 Python 写成整数（PyValue 的整数是 bigint；常量表里是数字，常量对照用 JSON.stringify 取它）
  const asPy = (table: Readonly<Record<string, number | string>>): PyDict =>
    new Map<string, PyValue>(Object.entries(table).map(([key, value]) => [key, typeof value === "number" ? BigInt(value) : value]));
  writeJson(purePathStr(turnDir, QUIZS_OUTPUT_FILE), asPy(output));
  writeJson(purePathStr(turnDir, QUIZS_JOB_FILE), asPy(job));
  return [["--worktree", "--worktree-runner", purePathStr(native, QUIZS_NATIVE_FILES[0]), "--worktree-fs", purePathStr(native, QUIZS_NATIVE_FILES[1]),
    "--command-profile", purePathStr(turnDir, QUIZS_PROFILE_FILE), "--output-limits", purePathStr(turnDir, QUIZS_OUTPUT_FILE),
    "--job-limits", purePathStr(turnDir, QUIZS_JOB_FILE), ...limits.flat()], null, problem];
}

/** Resolve quizs command: THEMIS_QUIZS_CMD / QUIZS_CMD JSON array/path -> sibling quizs.exe -> repo quizs-cli/src/main.ts -> PATH quizs. */
export function resolveQuizsCommand(): string[] {
  const raw = process.env["THEMIS_QUIZS_CMD"] || process.env["QUIZS_CMD"];
  if (raw) {
    let value: PyValue;
    try {
      value = loads(raw);
    } catch (error) {
      if (!(error instanceof PyJsonError) || error.kind === "RecursionError") throw error;
      value = [raw];
    }
    if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === "string" && item !== "")) {
      throw new DispatchError("THEMIS_QUIZS_CMD / QUIZS_CMD 要是非空的字符串列表（JSON）或可执行文件路径");
    }
    return value as string[];
  }
  const exeName = process.platform === "win32" ? "quizs.exe" : "quizs";
  const siblingExe = join(dirname(process.execPath), exeName);
  if (isFile(siblingExe)) return [siblingExe];
  const repoMain = path.resolve(import.meta.dirname, "../../quizs-cli/src/main.ts");
  if (existsSync(repoMain) && isFile(repoMain)) {
    const bunBin = findBunOnPath(Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))) ?? process.execPath;
    return [bunBin, repoMain];
  }
  return [pyWhich("quizs") ?? "quizs"];
}

/** Synthesize Broker v2 LaunchManifest.runner_profiles for workspace command execution. */
export async function buildQuizsRunnerProfiles(
  workspace: string,
  cacheRoot: string,
  env: Readonly<Record<string, string>>,
  purpose: "gate" | "exec" = "exec",
): Promise<Record<string, V2RunnerProfileSpec>> {
  const profileMap = await quizsCommandProfile(workspace, cacheRoot, env);
  const commandProfile = Object.fromEntries(
    [...profileMap].map(([k, v]) => [k, v instanceof Map ? Object.fromEntries(v) : v]),
  );
  const { output, job } = QUIZS_PURPOSES[purpose] as QuizsPurpose;
  const bunBin = findBunOnPath(env);
  const nodeBin = pyWhich("node");
  const pyBin = pyWhich("python") ?? pyWhich("python3");
  const gitBin = pyWhich("git");
  return {
    pytest: {
      id: "pytest",
      kind: "pytest",
      executable: pyBin,
      allow_script: false,
      max_timeout_ms: 600_000,
      command_profile: commandProfile,
      output_limits: { ...output },
      job_limits: { ...job },
    },
    python: {
      id: "python",
      kind: "python",
      executable: pyBin,
      allow_script: true,
      max_timeout_ms: 600_000,
      command_profile: commandProfile,
      output_limits: { ...output },
      job_limits: { ...job },
    },
    bun: {
      id: "bun",
      kind: "bun",
      executable: bunBin,
      allow_script: false,
      allowed_subcommands: ["test", "run", "x", "install", "--version"],
      max_timeout_ms: 600_000,
      command_profile: commandProfile,
      output_limits: { ...output },
      job_limits: { ...job },
    },
    node: {
      id: "node",
      kind: "node",
      executable: nodeBin,
      allow_script: true,
      max_timeout_ms: 600_000,
      command_profile: commandProfile,
      output_limits: { ...output },
      job_limits: { ...job },
    },
    "git-ro": {
      id: "git-ro",
      kind: "git-ro",
      executable: gitBin,
      allow_script: false,
      allowed_subcommands: ["status", "diff", "log", "show", "rev-parse", "ls-files"],
      max_timeout_ms: 120_000,
      command_profile: commandProfile,
      output_limits: { ...output },
      job_limits: { ...job },
    },
    "npm-view": {
      id: "npm-view",
      kind: "npm-view",
      executable: pyWhich("npm"),
      allow_script: false,
      allowed_subcommands: ["view", "ls", "explain"],
      max_timeout_ms: 120_000,
      command_profile: commandProfile,
      output_limits: { ...output },
      job_limits: { ...job },
    },
  };
}

export interface QuizsBundleOptions {
  readonly account?: string | null | undefined;
  readonly model?: string | null | undefined;
  readonly concurrencyLimit?: number | undefined;
  readonly queueTimeoutMs?: number | undefined;
  readonly loopbackEndpoint?: string | undefined;
  readonly testMode?: boolean | undefined;
}

export function isSubscriptionRouteProvider(provider: string, account?: string | null): boolean {
  const rawAccount = typeof account === "string" && account.trim().length > 0 ? account.trim() : null;
  if (rawAccount !== null) return true;
  const normalized = provider.trim().toLowerCase();
  if (isOAuthAccountProvider(normalized) || isApiKeyAccountProvider(normalized)) return true;
  return (
    normalized === "openai" ||
    normalized === "anthropic" ||
    normalized === "custom" ||
    normalized === "openai-compatible" ||
    normalized === "anthropic-compatible"
  );
}

export function resolveSubscriptionRouteProvider(provider: string): SubscriptionProviderId {
  return resolveAccountProviderId(provider) ?? "claude-sub";
}

function sha256Digest(label: string, value: string): string {
  return `sha256:${createHash("sha256").update(`${label}:${value}`, "utf8").digest("hex")}`;
}

export function subscriptionPermitScope(provider: SubscriptionProviderId, accountId: string): string {
  const route = SUBSCRIPTION_ROUTES[provider];
  return providerPermitScope({
    id: route.profileId,
    concurrency_scope: route.concurrencyScope,
    account_id: accountId,
  });
}

/** Construct a V2ProviderBundle from mailbox live files or subscription account config. */
export function buildQuizsProviderBundle(
  mailbox: string,
  provider: string,
  liveFiles?: ReadonlyMap<string, string> | null,
  turnPlanObj?: Record<string, unknown> | null,
  options?: QuizsBundleOptions,
): V2ProviderBundle {
  const stateDir = purePathStr(mailbox, QUIZS_STATE_DIR);
  const rawAccount = typeof options?.account === "string" && options.account.trim().length > 0 ? options.account.trim() : null;
  if (isSubscriptionRouteProvider(provider, rawAccount)) {
    const subProvider: SubscriptionProviderId = resolveSubscriptionRouteProvider(provider);
    const route = SUBSCRIPTION_ROUTES[subProvider];
    const accountId = rawAccount ?? `${subProvider}-default`;
    let accountRecord: ReturnType<AccountStore["getSync"]> = null;
    try {
      accountRecord = new AccountStore().getSync(accountId);
    } catch {
      accountRecord = null;
    }
    const effectiveProtocol: SubscriptionProtocol = accountRecord?.api_format ?? route.protocol;
    const effectiveEndpoint = accountRecord?.base_url
      ? resolveEndpointForProtocol(accountRecord.base_url, effectiveProtocol)
      : route.endpoint;
    const model =
      (typeof options?.model === "string" && options.model.trim().length > 0 ? options.model.trim() : undefined) ??
      (typeof turnPlanObj?.["model"] === "string" && turnPlanObj["model"].length > 0 ? turnPlanObj["model"] : undefined) ??
      accountRecord?.default_model ??
      accountRecord?.models?.[0] ??
      route.defaultModels[0]!;
    const concurrencyLimit = resolveSubscriptionCapacity(options?.concurrencyLimit);
    const providerProfile = makeSubscriptionProfile({
      provider: subProvider,
      accountId,
      model,
      endpoint: effectiveEndpoint,
      protocol: effectiveProtocol,
      concurrencyLimit,
    });
    const credentialRef = `quizs:account:${accountId}`;
    const queueTimeoutMs = Math.max(
      DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
      options?.queueTimeoutMs ??
        (typeof turnPlanObj?.["queue_timeout_ms"] === "number" ? turnPlanObj["queue_timeout_ms"] : route.defaultQueueTimeoutMs),
    );
    const turnTimeoutMs =
      typeof turnPlanObj?.["turn_timeout_ms"] === "number" && turnPlanObj["turn_timeout_ms"] > 0
        ? turnPlanObj["turn_timeout_ms"]
        : 1_800_000;
    const planId =
      typeof turnPlanObj?.["plan_id"] === "string" && turnPlanObj["plan_id"].length > 0
        ? turnPlanObj["plan_id"]
        : `sub.${subProvider}.${accountId}.${Date.now()}`;
    const livePlan: Record<string, unknown> = {
      ...(turnPlanObj ?? {}),
      schema_version: "quizs.live-plan.v1",
      plan_id: planId,
      purpose: "qualified",
      endpoint: effectiveEndpoint,
      model,
      credential_ref: credentialRef,
      account_partition: sha256Digest("account", accountId),
      authorization_digest: sha256Digest("auth", `${subProvider}:${accountId}`),
      expires_at_ms:
        typeof turnPlanObj?.["expires_at_ms"] === "number" && turnPlanObj["expires_at_ms"] > Date.now()
          ? turnPlanObj["expires_at_ms"]
          : Date.now() + 86_400_000,
      max_requests: typeof turnPlanObj?.["max_requests"] === "number" ? turnPlanObj["max_requests"] : 600,
      max_attempts: typeof turnPlanObj?.["max_attempts"] === "number" ? turnPlanObj["max_attempts"] : 600,
      cost_policy: "user_unbounded",
      max_cost_microusd: null,
      max_tool_calls: typeof turnPlanObj?.["max_tool_calls"] === "number" ? turnPlanObj["max_tool_calls"] : 512,
      max_input_bytes: typeof turnPlanObj?.["max_input_bytes"] === "number" ? turnPlanObj["max_input_bytes"] : 4_194_304,
      max_response_bytes: typeof turnPlanObj?.["max_response_bytes"] === "number" ? turnPlanObj["max_response_bytes"] : 8_388_608,
      max_object_bytes: typeof turnPlanObj?.["max_object_bytes"] === "number" ? turnPlanObj["max_object_bytes"] : 8_388_608,
      max_output_tokens: typeof turnPlanObj?.["max_output_tokens"] === "number" ? turnPlanObj["max_output_tokens"] : route.outputLimitTokens,
      context_limit_tokens:
        typeof turnPlanObj?.["context_limit_tokens"] === "number" ? turnPlanObj["context_limit_tokens"] : route.contextLimitTokens,
      window_policy: "accept_unverified_window",
      queue_timeout_ms: queueTimeoutMs,
      turn_timeout_ms: turnTimeoutMs,
      cache: { mode: "automatic_prefix", max_ttl_seconds: null, max_storage_microusd: "0" },
    };
    return {
      mode: "subscription",
      provider_state_dir: stateDir,
      live_plan: livePlan,
      provider_profile: providerProfile as unknown as Record<string, unknown>,
      account_id: accountId,
      subscription_mode: true,
      ...(options?.loopbackEndpoint !== undefined ? { loopback_endpoint: options.loopbackEndpoint } : {}),
      ...(options?.testMode !== undefined ? { test_mode: options.testMode } : {}),
    };
  }
  const files = liveFiles ?? quizsLiveFiles(mailbox, provider)[0];
  if (!files) {
    throw new DispatchError(`找不到提供方 ${provider} 的 live 文件（${QUIZS_LIVE_ROOT}/${provider}/）`);
  }
  const readObj = (filePath: string): Record<string, unknown> => {
    const raw = JSON.parse(readFileSync(filePath, "utf-8"));
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      throw new DispatchError(`live 文件格式无效：${filePath}`);
    }
    return raw as Record<string, unknown>;
  };
  const livePlan = turnPlanObj ?? readObj(files.get("--live-plan") as string);
  const providerProfile = readObj(files.get("--provider-profile") as string);
  const qualPath = files.get("--qualification");
  const qualification = qualPath && isFile(qualPath) ? readObj(qualPath) : undefined;
  return {
    mode: "live",
    provider_state_dir: stateDir,
    live_plan: livePlan,
    provider_profile: providerProfile,
    ...(qualification !== undefined ? { qualification } : {}),
  };
}

/** 第 152 轮：pi_dispatch.quizs_error_reason：Quizs 在 result 的 error_details 里写的具体原因，都是 Quizs 自己的固定字面量：provider_code 的
 *  OUTPUT_TOKEN_LIMIT 与 overloaded_error（第 181 轮）、format_reason（回应完整之后哪一项检查没过，可带出问题的工具名）、decoder_reason（流解码
 *  出的毛病）。没有就是空串。 */
export function quizsErrorReason(result: PyValue): string {
  const details = pyGet(result, "error_details");
  if (!(details instanceof Map)) return "";
  const code = pyGet(details, "provider_code");
  if (code === QUIZS_OUTPUT_CUT || code === QUIZS_OVERLOADED) return code;
  const reason = pyTruthy(pyGet(details, "format_reason")) ? pyGet(details, "format_reason") : pyGet(details, "decoder_reason");
  if (typeof reason !== "string") return "";
  const tool = pyGet(details, "tool_name");
  const named = typeof tool === "string";
  return named ? `${reason}，工具 ${tool}` : reason;
}
