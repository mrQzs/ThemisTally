// quizs 载体（第 137 轮，P1：名册没换，协调人照旧走 pi；换载体要站主同意）：kit_hub.py 的 resolve_quizs_command、fenced_json、
// quizs_snapshot、audit_quizs_stream。交付是最后回答里的一个 json 代码块（Quizs 的 v1 交付：result 的 final_text 就是这段回答），
// 内核再按岗位 schema 核验；输入目录交 quizs snapshot capture 冻成只读快照，建 git 树的事在 Quizs 里做一次。
// 第 209 轮：live 文件、命令、工作区模式的原生组件与命令档案、代码块交付下沉到调度器（@themis/dispatcher/quizs），这里照旧以同名导出；
// 命令（报 HubError）、命令档案（用内核的环境）与工作区参数（接门禁的预装）各留一层包装。第 210 轮：Quizs 写的错误原因（quizsErrorReason）
// 也下沉过去，执行端的事件流摘要共用。
import { findBunOnPath } from "@themis/base/native";
import { pyCaught } from "@themis/base/pyexc";
import { pyGet, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyDecodeUtf8 } from "@themis/base/pyio";
import { PyJsonError, type PyDict, type PyKey, type PyValue, loads } from "@themis/base/pyjson";
import { jsonlLines } from "@themis/base/jsonl";
import { purePathStr } from "@themis/base/pypath";
import { pyStrip } from "@themis/base/pyre";
import { pyWhich } from "@themis/base/pyshutil";
import { type SuperviseResult, runSupervised } from "@themis/base/supervise";
import { QUIZS_ISOLATION_TIMEOUT } from "@themis/dispatcher/events-quizs";
import { runCapture } from "@themis/dispatcher/pi-cli";
import {
  QUIZS_NATIVE_ENV, QUIZS_NATIVE_FILES, QUIZS_OUTPUT_FILE, QUIZS_TURN_PLAN,
  fencedJson, quizsCacheRoot, quizsCommandProfile as commandProfile, quizsErrorReason, quizsLiveFiles, quizsLivePlan, quizsNativeDir,
  quizsWorktreeArgs as worktreeArgs, quizsWorktreeUnready, resolveQuizsCommand as quizsCommand,
} from "@themis/dispatcher/quizs";
import { DispatchError, readJsonOr } from "@themis/dispatcher/repo";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import {
  EXIT_BLOCKED, QUIZS_BEHAVIOR_ERRORS, QUIZS_CANCELLED, QUIZS_CERT_MARGIN, QUIZS_CONTRACT_OUTPUT_CUT, QUIZS_DOWN_FILE, QUIZS_OUTPUT_CUT, QUIZS_OUTPUT_STOP, QUIZS_PERMIT_HELD,
  QUIZS_FORMAT_NOTE, QUIZS_SCHEMA_NOTES, QUIZS_STATE_DIR, QUIZS_PREPARE_TIMEOUT, QUIZS_STATUS_TIMEOUT, QUIZS_DRAFT_TOOLS, QUIZS_WORKTREE_ROLES,
  ROSTER, THROTTLE_RESET_MARGIN,
  type RosterSpec,
} from "./constants.ts";
import { type HubBindings, boundSpec } from "./bindings.ts";
import { streamEvents } from "./audit.ts";
import { HubError } from "./errors.ts";
import { kernelEnv } from "./runpd.ts";

export { fencedJson, quizsCacheRoot, quizsLiveFiles, quizsLivePlan, quizsNativeDir, quizsWorktreeUnready };

const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);

/** 第 145 轮：这一回合实际用的名册配置与退回的原因：quizs 岗位起不了就换成替补的字段。提示与起回合都按它，交差方式才对得上。
 *  hubRoot 给了信箱目录，才看得到“刚才自己没起来”的标记（第 150 轮）。
 *  第 154 轮：bindings 是配置中心里各岗位的绑定（hubBindings），给了就先叠到名册上。 */
export function effectiveSpec(agent: string, now: number, hubRoot: string | null = null, bindings: HubBindings | null = null): [RosterSpec, string | null] {
  const { fallback: substitute, ...listed } = boundSpec(agent, bindings?.get(String((ROSTER[agent] as RosterSpec).role)));
  const stateDir = hubRoot === null ? null : join(hubRoot, QUIZS_STATE_DIR);
  // 第 198 轮：工作区模式的岗位另要原生组件与命令档案的程序
  const reason = listed.adapter === "quizs" && substitute
    ? (quizsUnready(now, listed.timeout ?? 1800, stateDir, pyStrValue(listed.provider ?? null))
      ?? (QUIZS_WORKTREE_ROLES.includes(String(listed.role)) ? quizsWorktreeUnready() : null))
    : null;
  return [reason === null ? listed : { ...listed, ...substitute }, reason];
}

/** kit_hub.quizs_live_tree（第 241 轮）：这个岗位在 quizs 上走不走工作区模式：门禁一律走，合同端在原生组件与命令档案的程序都在时走。 */
export function quizsLiveTree(role: string): boolean {
  return QUIZS_WORKTREE_ROLES.includes(role) || (Object.hasOwn(QUIZS_DRAFT_TOOLS, role) && quizsWorktreeUnready() === null);
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** 歇息标记（第 150 轮）还没到点时交回（到点的纪元秒, 原因）；没有、读不出或已经到点是 null。 */
export function quizsDownMark(path: string, now: number): [bigint, string] | null {
  let mark: PyValue;
  try {
    mark = loads(readFileSync(path, "utf-8"));
  } catch (error) {
    if (!(error instanceof PyJsonError) && !(error instanceof Error && "code" in error)) throw error;
    return null;
  }
  const [until, reason] = mark instanceof Map ? [pyGet(mark, "until"), pyGet(mark, "reason")] : [null, null];
  if (typeof until !== "bigint" || typeof reason !== "string" || BigInt(now) >= until) return null;
  return [until, reason];
}

/** 第 150 轮：这个提供方的 quizs 刚才自己没起来、还在歇着时的原因；没有标记、标记读不出或已经到点是 null。 */
export function quizsDown(now: number, stateDir: string | null, provider: string): string | null {
  const mark = stateDir === null ? null : quizsDownMark(join(stateDir, QUIZS_DOWN_FILE.replace("%s", provider)), now);
  return mark === null ? null : `quizs 刚才自己没起来（${mark[1]}），到纪元秒 ${mark[0]} 为止用替补`;
}

/** 第 204 轮：status 的“Quizs 改用替补”一行：还没到点的歇息标记，每个提供方一条（到点的 UTC 时刻与原因的头一句）。 */
export function quizsResting(stateDir: string, now: number): string[] {
  let names: string[];
  try {
    names = readdirSync(stateDir).filter((name) => name.startsWith("down-") && name.endsWith(".json")).sort();
  } catch (error) {
    if (!(error instanceof Error && "code" in error)) throw error;
    return [];
  }
  const shown: string[] = [];
  for (const name of names) {
    const mark = quizsDownMark(join(stateDir, name), now);
    if (mark === null) continue;
    const at = `${new Date(Number(mark[0]) * 1000).toISOString().slice(11, 19)}Z`;
    shown.push(`${name.slice("down-".length, -".json".length)} 到 ${at}（${[...(mark[1].split("。")[0] as string)].slice(0, 100).join("")}）`);
  }
  return shown;
}

/** 第 204 轮：这个提供方的名额是不是被已退出进程的请求堵住了。Quizs 的 live status 报出的 permits 里有已退出的（orphaned），
 *  去掉它们之后占用小于容量，交回 {capacity, occupied, orphaned}；不是这样、或查不到（没有 live 文件、Quizs 不认这个选项、
 *  命令出错、输出读不出）都是 null，调用方照旧按名额被占处理。 */
export async function quizsOrphanBlock(hubRoot: string, provider: string): Promise<Map<string, bigint> | null> {
  const [files] = quizsLiveFiles(hubRoot, provider);
  if (files === null) return null;
  const [code, out] = await runCapture([...resolveQuizsCommand(), "live", "status", "--live-dir", dirname(files.get("--qualification") as string),
    "--provider-state-dir", join(hubRoot, QUIZS_STATE_DIR)], { timeout: QUIZS_STATUS_TIMEOUT });
  const lines = jsonlLines(out).filter((line) => pyStrip(line) !== "");
  let permits: PyValue = null;
  try {
    const last = code === 0 && lines.length > 0 ? loads(lines[lines.length - 1] as string) : null;
    permits = last instanceof Map ? pyGet(last, "permits") : null;
  } catch (error) {
    if (!(error instanceof PyJsonError)) throw error;
  }
  if (!(permits instanceof Map)) return null;
  const counts = new Map<string, bigint>();
  for (const key of ["capacity", "occupied", "orphaned"]) {
    const value = pyGet(permits, key);
    if (typeof value !== "bigint") return null;
    counts.set(key, value);
  }
  const [capacity, occupied, orphaned] = ["capacity", "occupied", "orphaned"].map((key) => counts.get(key) as bigint) as [bigint, bigint, bigint];
  return orphaned > 0n && occupied - orphaned < capacity ? counts : null;
}

/** 第 143 轮：quizs 回合起不了的原因（命令没设，这个提供方没有 live 文件，证书读不出或撑不完这一回合，live plan 读不出，
 *  刚才自己没起来还在歇着）；起得了是 null。第 156 轮：按这一回合的提供方找（stateDir 的上一层是信箱目录）。 */
export function quizsUnready(now: number, timeout: number, stateDir: string | null, provider: string): string | null {
  if (!process.env["QUIZS_CMD"]) return "没有设 QUIZS_CMD";
  const [files, problem] = quizsLiveFiles(stateDir === null ? null : dirname(stateDir), provider);
  if (files === null) return problem;
  const path = files.get("--qualification") as string;
  let data: PyValue;
  try {
    data = loads(readFileSync(path, "utf-8"));
  } catch (error) {
    if (!(error instanceof PyJsonError) && !(error instanceof Error && "code" in error)) throw error;
    return `读不出资格证书 ${path}`;
  }
  const expires = data instanceof Map ? pyGet(data, "expires_at_ms") : null;
  if (typeof expires !== "bigint") return "资格证书里没有到期时刻";
  if (expires < BigInt((now + timeout + QUIZS_CERT_MARGIN) * 1000)) return `资格证书撑不完这一回合（${expires} 毫秒时到期）`;
  return quizsLivePlan(files.get("--live-plan") as string)[1] ?? quizsDown(now, stateDir, provider);
}

/** 第 198 轮：kit_hub.quizs_command_profile：门禁在 quizs 上的命令档案（第 209 轮起是调度器那一份，找 Bun 用内核的环境）。 */
export async function quizsCommandProfile(workspace: string, cacheRoot: string): Promise<PyDict> {
  return commandProfile(workspace, cacheRoot, Object.fromEntries(kernelEnv()));
}

/** 第 198 轮：kit_hub.quizs_gate_prepare：开 quizs 上的门禁回合之前在 Medium 预装 ts/node_modules（11-19 实测三：执行域的低完整性令牌建不了
 *  symlink，门禁流水线里的 bun install 只在已经装好时才是空操作）。没有 ts/package.json 就不装；装不好只写进回合记录，照常开回合。 */
export async function quizsGatePrepare(workspace: string): Promise<string | null> {
  if (!isFile(purePathStr(workspace, "ts", "package.json"))) return null;
  const bun = findBunOnPath(Object.fromEntries(kernelEnv()));
  if (bun === null) return "找不到 Bun，门禁工作目录的 ts 依赖没有预装：执行域里门禁流水线的 bun install 会失败";
  const dir = mkdtempSync(join(tmpdir(), "themis-gate-prepare-"));
  let result: SuperviseResult;
  try {
    result = await runSupervised([bun, "install", "--frozen-lockfile"], {
      cwd: purePathStr(workspace, "ts"), env: [...kernelEnv()], stdout: { path: join(dir, "output"), how: "create-new" }, stderr: "stdout",
      timeout: QUIZS_PREPARE_TIMEOUT,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (result.exit_code === 0 && !result.timed_out) return null;
  return `门禁工作目录的 ts 依赖没装好（bun install 退出码 ${result.exit_code === null ? "None" : result.exit_code}${result.timed_out ? "，超时" : ""}）：`
    + "执行域里门禁流水线的 bun install 会失败";
}

/** 第 198 轮：kit_hub.quizs_worktree_args：工作区模式的参数（Quizs M11），交回 [参数, 起不了的原因]：调度器那一份写命令档案与两份上限、
 *  备好缓存根，门禁再预装 ts 依赖（第 241 轮：合同端没有 bash、不跑命令，不装）；备不好的写进 notes（回合记录的 warnings），照常开回合。 */
export async function quizsWorktreeArgs(hubRoot: string, workspace: string, turnDir: string, notes: string[], role = "gate"): Promise<[string[], string | null]> {
  const [args, unready, problem] = await worktreeArgs(hubRoot, workspace, turnDir, Object.fromEntries(kernelEnv()));
  if (unready !== null) return [[], unready];
  const prepared = role === "gate" ? await quizsGatePrepare(workspace) : null;
  notes.push(...[problem, prepared].filter((note): note is string => note !== null && note !== ""));
  return [args, null];
}

/** quizs 的命令：QUIZS_CMD 是 JSON 的字符串列表（测试与开发时指向源码入口），缺省是 PATH 里的 quizs。第 209 轮起是调度器那一份，
 *  它的 DispatchError 照原文转成 HubError。 */
export function resolveQuizsCommand(): string[] {
  try {
    return quizsCommand();
  } catch (error) {
    if (error instanceof DispatchError) throw new HubError(error.message, EXIT_BLOCKED);
    throw error;
  }
}

/** 第 156 轮：kit_hub.workspace_tree：工作目录此刻的整棵树（已跟踪的改动与没被忽略的新文件都算），交回 [树的 id, 问题]。用一份临时索引：
 *  先抄工作目录自己的索引（git add 只重算变了的文件），工作目录与它的索引都不动。 */
export async function workspaceTree(gitExe: string, workspace: string, index: string): Promise<[string | null, string | null]> {
  const [found, out] = await runCapture([gitExe, "-C", workspace, "rev-parse", "--git-path", "index"], { timeout: 60 });
  const named = pyStrip(out);
  const own = isAbsolute(named) ? named : join(workspace, named);
  const env = new Map(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  env.set("GIT_INDEX_FILE", index);
  let code = found;
  let tree = "";
  try {
    if (code === 0 && isFile(own)) copyFileSync(own, index);
    [code] = await runCapture([gitExe, "-C", workspace, "add", "-A"], { env, timeout: 300 });
    if (code === 0) [code, tree] = await runCapture([gitExe, "-C", workspace, "write-tree"], { env, timeout: 120 });
  } finally {
    rmSync(index, { force: true });
  }
  if (code !== 0 || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(pyStrip(tree))) {
    return [null, `算不出工作目录的树（git add 或 write-tree 退出码 ${code}），quizs 冻结不了这一回合的仓库，没有起这一回合`];
  }
  return [pyStrip(tree), null];
}

/** 这一回合的输入目录交给 quizs snapshot capture 冻成只读快照：交回（manifest_ref, 问题）。
 *  第 156 轮：给了 view（读仓库的岗位的工作目录）就冻那个目录此刻的整棵树，输入目录叠在上面（index 是算树用的临时索引）。 */
export async function quizsSnapshot(quizsCmd: readonly string[], sessionsDir: string, inputs: string, env: Map<string, string>,
  view: string | null = null, index: string | null = null): Promise<[string | null, string | null]> {
  const gitExe = pyWhich("git");
  if (gitExe === null) return [null, "找不到 git，quizs 冻结不了这一回合的输入，没有起这一回合"];
  let source = ["--dir", inputs];
  if (view !== null && index !== null) {
    const [tree, problem] = await workspaceTree(gitExe, view, index);
    if (tree === null) return [null, problem];
    source = ["--repository", view, "--oid", tree, "--all-files", "--overlay-dir", inputs];
  }
  const [code, out] = await runCapture([...quizsCmd, "snapshot", "capture", "--session-dir", sessionsDir, ...source, "--git-executable", gitExe],
    { env, timeout: 180 });
  const lines = jsonlLines(out).filter((line) => pyStrip(line) !== ""); // 输出以换行结尾：最后一个是空串
  let last: PyValue = null;
  try {
    last = lines.length > 0 ? loads(lines[lines.length - 1] as string) : null;
  } catch (error) {
    if (!(error instanceof PyJsonError)) throw error;
  }
  if (code !== 0 || !(last instanceof Map) || typeof last.get("manifest_ref") !== "string") {
    const reason = last instanceof Map ? pyGet(last, "error_class") : null;
    return [null, `quizs 冻结不了这一回合的输入（snapshot capture 退出码 ${code}，${pyTruthy(reason) ? pyStrValue(reason) : "读不出结果"}），没有起这一回合`];
  }
  return [last.get("manifest_ref") as string, null];
}

/**
 * quizs 回合的审计：逐行读 Quizs 的 JSONL。init 与 tool_call 里名册之外的工具算越权；result 给出退出码、模型、思考档位、用量与
 * 最后的回答（交付是其中一个 json 代码块）。退出码 3 带 retry_at 时直接扣到那时，不带时照第 38 轮的限流退避。
 */
export function auditQuizsStream(lines: readonly string[], spec: PyValue): PyDict {
  const allowed = new Set((pyGet(spec, "tools") as PyValue[]).map((tool) => pyStrValue(tool)));
  const violations: string[] = [];
  const warnings: string[] = [];
  const toolCalls: PyDict = new Map();
  const audit: PyDict = new Map<string, PyValue>([["violations", violations], ["tool_calls", toolCalls], ["models", []], ["effective_levels", []],
    ["usage", null], ["cost_usd", null], ["delivered", null], ["delivery_error", null], ["api_error", null], ["terminal", false], ["warnings", warnings],
    ["deliver_refusals", []], ["deliver_last_refusal", null], ["thinking_chars", null], ["thinking_tokens", null], ["rate_limited_until", null]]);
  let result: PyDict | null = null;
  // 第 175 轮：与 pi、claude 的审计一样用 streamEvents：空行不算（事件流以换行结尾，原来每个 Quizs 回合都报一条读不出，候选 #48），
  // 读不出的非空行（回合被收掉时最后一行没写完）记个数
  const [events, unreadable] = streamEvents(lines);
  if (unreadable) warnings.push(`quizs 的事件流里有 ${unreadable} 行读不出`);
  for (const event of events) {
    const kind = event.get("type");
    if (kind === "init") {
      const tools = pyGet(event, "tools");
      for (const tool of pyTruthy(tools) ? (tools as PyValue[]) : []) {
        const name = tool instanceof Map ? pyGet(tool, "name") : null;
        if (!allowed.has(name as string)) violations.push(`quizs 给模型的工具里有名册之外的 ${pyStrValue(name)}`);
      }
    } else if (kind === "tool_call") {
      const name = pyGet(event, "name");
      toolCalls.set(name as string, ((toolCalls.get(name as string) as bigint | undefined) ?? 0n) + 1n);
      if (!allowed.has(name as string)) violations.push(`调了名册之外的工具 ${pyStrValue(name)}`);
    } else if (kind === "final_schema_rejected" && typeof event.get("action") === "string" && Object.hasOwn(QUIZS_SCHEMA_NOTES, event.get("action") as string)) { // 第 175 轮
      const errors = Array.isArray(event.get("errors")) ? (event.get("errors") as PyValue[]) : [];
      const text = errors.slice(0, 3).map((error) => pyStrValue(error)).join("；");
      warnings.push((QUIZS_SCHEMA_NOTES[event.get("action") as string] as string).replace("%s", () => text));
    } else if (kind === "final_format_rejected") { // 第 177 轮
      const errors = Array.isArray(event.get("errors")) ? (event.get("errors") as PyValue[]) : [];
      const text = errors.slice(0, 3).map((error) => pyStrValue(error)).join("；");
      warnings.push(QUIZS_FORMAT_NOTE.replace("%s", () => text));
    } else if (kind === "result") {
      result = event;
    }
  }
  if (result === null) {
    audit.set("api_error", "quizs 没有交回 result 事件（看这一回合的 stderr.log）");
    return audit;
  }
  audit.set("terminal", true);
  if (pyTruthy(pyGet(result, "actual_model"))) audit.set("models", [pyGet(result, "actual_model")]);
  const thinking = pyGet(result, "thinking");
  const effective = thinking instanceof Map ? pyGet(thinking, "effective") : null;
  if (pyTruthy(effective)) audit.set("effective_levels", [effective]);
  // 第 168 轮：Quizs 照提供方档案把要求的档位映射成实际发出的那一档（档案不支持时封顶），生效要提供方回报了才有
  const mapped = thinking instanceof Map ? pyGet(thinking, "mapped") : null;
  audit.set("mapped_level", pyTruthy(mapped) ? mapped : null);
  const usage = pyGet(result, "usage");
  if (usage instanceof Map && pyGet(usage, "total_input") !== null) {
    const count = (key: string): bigint => (pyTruthy(pyGet(usage, key)) ? (pyGet(usage, key) as bigint) : 0n);
    audit.set("usage", new Map<string, PyValue>([["input", (pyGet(usage, "total_input") as bigint) - count("cache_read") - count("cache_write")],
      ["cacheRead", count("cache_read")], ["cacheWrite", count("cache_write")], ["output", count("output")]]));
  }
  const code = pyGet(result, "exit_code");
  if (code !== 0n) {
    const errorClass = pyStrValue(pyGet(result, "error_class"));
    const reason = quizsErrorReason(result); // 第 152 轮：具体原因接在错误类别后面，带给重交的回合与站主
    const shown = reason ? `${errorClass}，${reason}` : errorClass;
    const kind = reason === QUIZS_OUTPUT_CUT ? QUIZS_OUTPUT_CUT : errorClass;
    if (Object.hasOwn(QUIZS_BEHAVIOR_ERRORS, kind)) {
      const advice = kind === QUIZS_OUTPUT_CUT && pyGet(spec, "role") === "contract" ? QUIZS_CONTRACT_OUTPUT_CUT // 第 241 轮（候选 #127）
        : QUIZS_BEHAVIOR_ERRORS[kind] as string;
      audit.set("delivery_error", `quizs 退出码 ${pyStrValue(code)}（${shown}）：${advice}`);
      return audit;
    }
    audit.set("api_error", errorClass === "QUEUE_TIMEOUT" ? QUIZS_PERMIT_HELD : `quizs 退出码 ${pyStrValue(code)}（${shown}）`);
    audit.set("quizs_down", code === 2n); // 第 150 轮：配置类问题，请求没有发出去
    const retryAt = pyGet(result, "retry_at");
    if (code === 3n && typeof retryAt === "string") audit.set("rate_limited_until", BigInt(Math.floor(Date.parse(retryAt) / 1000) + THROTTLE_RESET_MARGIN));
    return audit;
  }
  const text = pyGet(result, "final_text");
  audit.set("delivered", fencedJson(pyTruthy(text) ? pyStrValue(text) : ""));
  if (audit.get("delivered") === null) audit.set("delivery_error", "最后的回答里没有恰好一个能解析成 JSON 对象的 json 代码块（quizs 用代码块交差）");
  return audit;
}

/**
 * 第 229 轮：kit_hub 的 quizs_budget_stop。quizs 回合是不是撞上这一回合自己的预算结束的（QUIZS_CANCELLED、QUIZS_OUTPUT_STOP）：是就交回 kind、
 * reason、source 与 usage；别的报错、数读不出来（回合目录里没有 live-plan.json 或 output-limits.json、值不是正整数、用时不是数）时 null。
 * 时限的上限取 live plan 的 turn_timeout_ms 与名册时限的较小者（Quizs 的截止时刻是 --deadline 与起跑加 turn_timeout_ms 里早的那个），跑满 95% 才算。
 */
export function quizsBudgetStop(turnDir: string, apiError: string, wallSeconds: PyValue, usage: PyValue, toolCalls: PyDict, timeout: number): PyDict | null {
  const wall = typeof wallSeconds === "number" ? wallSeconds : typeof wallSeconds === "bigint" ? Number(wallSeconds) : null;
  if ((apiError !== QUIZS_CANCELLED && apiError !== QUIZS_OUTPUT_STOP) || wall === null) return null;
  const isInt = (value: PyValue): value is bigint => typeof value === "bigint";
  const output = usage instanceof Map ? (usage.get("output") ?? null) : null;
  let stop: PyDict;
  if (apiError === QUIZS_CANCELLED) {
    const plan = readJsonOr(join(turnDir, QUIZS_TURN_PLAN), null);
    const given = plan instanceof Map ? (plan.get("turn_timeout_ms") ?? null) : null;
    if (!isInt(given) || given <= 0n) return null;
    const limit = Math.min(Number(given), timeout * 1000);
    if (wall * 20000 < limit * 19) return null;
    stop = new Map<string, PyValue>([["kind", "timeout"], ["reason", `回合时限用尽：跑了 ${Math.trunc(wall)} 秒，上限 ${Math.floor(limit / 1000)} 秒`],
      ["source", "上限取这一回合 live plan 的 turn_timeout_ms 与名册时限的较小者"]]);
  } else {
    const limits = readJsonOr(join(turnDir, QUIZS_OUTPUT_FILE), null);
    const raw = limits instanceof Map ? (limits.get("raw_bytes") ?? null) : null;
    if (!isInt(raw) || raw <= 0n) return null;
    stop = new Map<string, PyValue>([["kind", "output"],
      ["reason", `命令输出超过上限：一条命令的原始输出超过 ${raw} 字节，Quizs 结束了回合${isInt(output) ? `（本回合模型输出 ${output} token）` : ""}`],
      ["source", "上限是这一回合 output-limits.json 的 raw_bytes（内核给门禁回合定的命令输出上限）"]]);
  }
  const counts = [...toolCalls].filter((entry): entry is [PyKey, bigint] => isInt(entry[1]));
  const listed = counts.length ? `（${counts.map(([name, n]) => `${pyStrValue(name)} ${n}`).join("、")}）` : "";
  stop.set("usage", `跑了 ${Math.trunc(wall)} 秒，工具调用 ${counts.reduce((sum, [, n]) => sum + n, 0n)} 次${listed}，模型输出${isInt(output) ? ` ${output} token` : "没有回报"}`);
  return stop;
}

/**
 * kit_hub.isolation_ask（第 235 轮，候选 #118）：问一次 Quizs 的原生 runner（worktree-runner.exe <flag> --cwd <工作区>），交回（退出码, 标准输出）；
 * 找不到原生组件时 null。runner 照 quizsNativeDir，时限同执行端的隔离探针。
 */
export async function isolationAsk(flag: string, workspace: string): Promise<[number, string] | null> {
  const native = quizsNativeDir();
  if (native === null) return null;
  const [code, out] = await runCapture([purePathStr(native, QUIZS_NATIVE_FILES[0]), flag, "--cwd", workspace], { timeout: QUIZS_ISOLATION_TIMEOUT });
  return [code, out];
}

/** kit_hub.isolation_event：runner 输出里最后一条 isolation 事件，读法同 quizsIsolationVerdict（读到第一行读不出的为止）；没有是空的。 */
export function isolationEvent(out: string): PyDict {
  let found: PyDict = new Map();
  for (const raw of out.split(LF)) {
    const line = raw.endsWith(CR) ? raw.slice(0, -1) : raw;
    if (!line) continue;
    let event: PyValue;
    try {
      event = loads(line);
    } catch (error) {
      if (error instanceof PyJsonError && error.kind !== "RecursionError") break;
      throw error;
    }
    if (event instanceof Map && event.get("type") === "isolation") found = event;
  }
  return found;
}

/**
 * kit_hub.repair_isolation（第 235 轮，候选 #118）：照 Quizs 自己的做法修工作区的隔离（nativeWorktreeIsolation(..., repair=true) 与
 * acceptRestoration，同站主手修用的 ui/quizs_repair_isolation.py）：先只读问一次；只在 isolation_unrestored 时 --repair-isolation，它说 restored
 * 就删掉它点名的快照（删不掉算没修好），再问一次要是 restored。问之前已经是 restored 的照修好了办。交回（没修好时卡在哪一步的说明, 各步的状态）。
 * ask 是 isolationAsk（用例照记录注入）。
 */
export async function repairIsolation(workspace: string, ask: (flag: string, workspace: string) => Promise<[number, string] | null>): Promise<[string | null, PyDict]> {
  const record: PyDict = new Map();
  const shown = (code: number | null): string => (code === null ? "None" : String(code));
  const asked = async (flag: string): Promise<[number | null, string]> => (await ask(flag, workspace)) ?? [null, ""];
  const first = await ask("--isolation-status", workspace);
  if (first === null) {
    return [`找不到 Quizs 的原生 runner（${QUIZS_NATIVE_FILES[0]}）：设 ${QUIZS_NATIVE_ENV} 指向放它的目录，或让 QUIZS_CMD 指向 Quizs 源码入口`, record];
  }
  let [code, out]: [number | null, string] = first;
  record.set("before", isolationEvent(out).get("state") ?? null);
  if (code === 0 && record.get("before") === "restored") return [null, record];
  if (record.get("before") !== "isolation_unrestored") return [`查隔离（worktree-runner --isolation-status）没给出结论：退出码 ${shown(code)}`, record];
  [code, out] = await asked("--repair-isolation");
  const event = isolationEvent(out);
  record.set("repair", event.get("state") ?? null);
  if (code !== 0 || record.get("repair") !== "restored") {
    return [`修隔离（worktree-runner --repair-isolation）没成：退出码 ${shown(code)}、状态 ${pyStrValue(record.get("repair") ?? null)}`
      + "（runner 独占打开隔离日志，还有活的回合拿着它时修不了，什么也不动）", record];
  }
  const encoded = event.get("snapshot_path_base64") ?? null;
  record.set("snapshot_deleted", false);
  if (typeof encoded === "string" && encoded) {
    try {
      unlinkSync(pyDecodeUtf8(Buffer.from(encoded, "base64")));
    } catch (error) {
      if (!pyCaught(error, ["ValueError", "OSError"])) throw error;
      return ["删不掉 runner 点名的快照（照 Quizs 的规矩仍算没修好）", record];
    }
    record.set("snapshot_deleted", true);
  }
  [code, out] = await asked("--isolation-status");
  record.set("after", isolationEvent(out).get("state") ?? null);
  if (code !== 0 || record.get("after") !== "restored") {
    return [`修完再查（worktree-runner --isolation-status）仍不是 restored：退出码 ${shown(code)}、状态 ${pyStrValue(record.get("after") ?? null)}`, record];
  }
  return [null, record];
}
