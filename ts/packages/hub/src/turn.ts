// 回合（迁移第 ⑤d 片，kit_hub.py 的 TurnRunner）：起一个工人回合——会话代数、命令行（claude 与 pi）、环境、起之前的核对、
// launcher（缺省经 base 的 runSupervised，Job Object 监督）、审计、接口报错、限流退避、交差输出、花费、会话记录、result.json、turn.finished。
// run() 是 async（launcher 与 pi 的 --help 探测都是异步），一个 runner 内严格串行 await。不确定的几样（回合号用的时刻与两个随机字节、
// claude 的会话号、限流退避用的当前秒数）由构造参数注入，缺省取真的；契约两边注入同一组值，路径与会话号逐字节可比。
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { utcCompact, utcNow } from "@themis/base/clock";
import { readText } from "@themis/base/fsutil";
import { jsonlLines } from "@themis/base/jsonl";
import { PyCrash, pyGet, pyIntOf, pyItem, pyLenValue, pyRepr, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, dumps } from "@themis/base/pyjson";
import { purePathName, purePathStr } from "@themis/base/pypath";
import { pyLen } from "@themis/base/pyre";
import { FLAG_IGNORECASE, compilePy } from "@themis/base/pyregex";
import { pyWhich } from "@themis/base/pyshutil";
import { pyWinErrorMessage, runSupervised } from "@themis/base/supervise";
import { pyEq } from "@themis/base/pyvalue";
import { resolvePiCommand } from "@themis/dispatcher/executor";
import { writeJson } from "@themis/dispatcher/evidence";
import { configWithBytes } from "@themis/dispatcher/kernel-config";
import { RESOURCE_FLAGS } from "@themis/dispatcher/pi-cli";
import { DispatchError, Repo } from "@themis/dispatcher/repo";
import { globPaths } from "@themis/dispatcher/instruction";
import {
  auditClaudeStream, auditPiStream, claudePathRule, claudeSessionEffort, guardConfig, piFlagsProblem, sessionCutShort, turnCostUsd,
} from "./audit.ts";
import {
  CLAUDE_SETTINGS, CLAUDE_WORKER_ENV, DELIVER_TOOL, DEPENDENCY_DIRS, INPUTS_INDEX, MAX_INLINE_PROMPT, ROSTER, type RosterSpec, STRUCTURED_TOOL,
  QUIZS_DRAFT_TOOLS, QUIZS_WORKTREE_BUDGETS, QUIZS_ORPHAN_DOWN_SECONDS, QUIZS_PERMIT_HELD, QUIZS_PERMIT_ORPHANED,
  EXIT_BLOCKED, QUIZS_DOWN_FILE, QUIZS_DOWN_SECONDS, QUIZS_REPO_VIEW_ROLES, QUIZS_STATE_DIR, QUIZS_TURN_BUDGETS, QUIZS_TURN_PLAN, QUIZS_FENCED_POLICY, QUIZS_FINAL_SCHEMA, QUIZS_TOOL_PREVIEW, QUIZS_VIEW_BUDGETS, QUIZS_VIEW_INDEX, THROTTLE_BACKOFF_MAX, THROTTLE_BACKOFF_SECONDS, THROTTLE_MAX_HOLDS, TRANSIENT_HOLD_REASON, TRANSIENT_MAX_HOLDS, OVERLOAD_HOLD_REASON, OVERLOAD_MAX_HOLDS, QUIZS_OVERLOADED, QUIZS_UPSTREAM, QUIZS_UPSTREAM_CONNECTION, THROTTLE_RESET_HORIZON, THROTTLE_RESET_MARGIN, THROTTLE_RESET_OFFSET, TOOL_SCHEMA_FILE,
} from "./constants.ts";
import { boundSpec, hubBindings } from "./bindings.ts";
import { DELIVERY_SHA256, deliveredOutput, deliveryProblem, interfaceProblem, toolSchema, workerEnv, workerFileProblem } from "./delivery.ts";
import { HubError } from "./errors.ts";
import { DELIVER_EXTENSION, GUARD_EXTENSION, HUB_SHA256, hubImpl } from "./kernel.ts";
import type { Hub } from "./mailbox.ts";
import {
  auditQuizsStream, effectiveSpec, quizsBudgetStop, quizsLiveFiles, quizsLivePlan, quizsLiveTree, quizsOrphanBlock, quizsSnapshot, quizsWorktreeArgs, resolveQuizsCommand,
} from "./quizs.ts";

const BS = String.fromCharCode(92);
const LF = String.fromCharCode(10);
/** 第 38 轮：pi 的模型接口限流（429、throttling、rate limit……）。 */
const THROTTLE = compilePy(`${BS}b429${BS}b|throttl|rate[ _-]?limit|too many requests|quota`, FLAG_IGNORECASE);
/**
 * 第 158 轮：模型接口的临时报错（请求超时、Cloudflare 的拦截页、5xx、连接断开），只看 pi 与 claude 的报错。quizs 的报错不走文字匹配，归进这一类的
 * 按记号认：第 202 轮的上游连接错、第 204 轮的孤儿名额、第 225 轮的单纯上游错，见 TurnRunner 里的 quizsTransient。
 */
const TRANSIENT = compilePy(`timed ?out|timeout|attention required|cloudflare|${BS}b50[0234]${BS}b|econnreset|socket hang up|fetch failed`, FLAG_IGNORECASE);
/** 第 179 轮：提供方集群过载（529、overloaded_error）单独一类，见 OVERLOAD_MAX_HOLDS；quizs 看 Quizs 回报的 provider_code（第 181 轮）。 */
const OVERLOAD = compilePy(`${BS}b529${BS}b|overloaded`, FLAG_IGNORECASE);
const THROTTLE_RESET = /([0-9]{4})-([0-9]{2})-([0-9]{2})[ T]([0-9]{2}):([0-9]{2}):([0-9]{2})/u;

/**
 * 限流报错里的重置时刻（北京时间，见 THROTTLE_RESET_OFFSET）加上余量，换成秒；没写、不是真日期、已经过去或在 24 小时以外时为 null。
 * 不是真日期（2 月 30 日、25 点）照 Python 的 datetime 报 ValueError 那样不认，不让 Date.UTC 进位成别的日子。
 */
export function throttleReset(error: string, now: number): number | null {
  const match = THROTTLE_RESET.exec(error);
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [number, number, number, number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  const reset = date.getTime() / 1000 - THROTTLE_RESET_OFFSET;
  return now < reset && reset <= now + THROTTLE_RESET_HORIZON ? reset + THROTTLE_RESET_MARGIN : null;
}

/**
 * 模型接口的临时报错与过载（第 158、179 轮）照限流扣信：同一会话连着撞上同一类，从 THROTTLE_BACKOFF_SECONDS 起加倍、最长 THROTTLE_BACKOFF_MAX，扣信
 * 不写信给站主；连着 limit 次还不好才按接口报错交给站主，计数随之清零，站主回信“照原样重发”之后重新起算。这一类没撞上就清零。
 */
function holdInterfaceError(session: PyDict, audit: PyDict, key: string, hit: boolean, limit: number, reason: string, kind: string, seconds: () => number): void {
  if (!hit) {
    session.delete(key);
    return;
  }
  const count = pyIntOf(pyGet(session, key, 0n)) + 1n;
  session.set(key, count);
  if (count <= BigInt(limit)) {
    audit.set("rate_limited_until", BigInt(seconds() + Math.min(THROTTLE_BACKOFF_SECONDS * 2 ** Number(count - 1n), THROTTLE_BACKOFF_MAX)));
    audit.set("hold_reason", reason);
  } else {
    session.delete(key);
    audit.set("api_error", `${pyStrValue(pyItem(audit, "api_error"))}（${kind}，内核已经连着扣信重试过 ${limit} 次）`);
  }
}

/**
 * 起一个工人进程：照 pd.run_supervised 的形状，(命令, 工作目录, 环境, 标准输出的文件, 标准错误的文件, 时限秒) → 结果（exit_code、timed_out、
 * wall_seconds……）。两个文件 TurnRunner 已经以 wx 建好（Python 的 xb），launcher 往里追加。
 */
export type Launcher = (cmd: readonly string[], cwd: string, env: ReadonlyMap<string, string>, out: string, err: string, timeout: number) => Promise<PyDict>;

/** 缺省的 launcher：base 的 runSupervised（Job Object 监督），结果照 Python 的 dict（整数是 int）。 */
export const superviseLauncher: Launcher = async (cmd, cwd, env, out, err, timeout) => {
  const result = await runSupervised(cmd, { cwd, env: [...env], stdout: { path: out, how: "append" }, stderr: { path: err, how: "append" }, timeout });
  return new Map(Object.entries(result).map(([key, value]): [string, PyValue] => [key, typeof value === "number" && key !== "wall_seconds" ? BigInt(value) : value]));
};

/** 回合里不确定的几样；契约注入同一组值。 */
export interface TurnSources {
  /** utc_compact()：回合号的前一半。 */
  readonly compact: () => string;
  /** os.urandom(2).hex()：回合号的后一半。 */
  readonly random2: () => string;
  /** str(uuid.uuid4())：claude 的新会话号。 */
  readonly uuid4: () => string;
  /** int(time.time())：限流退避的起点。 */
  readonly seconds: () => number;
}

export const REAL_SOURCES: TurnSources = {
  compact: () => utcCompact(),
  random2: () => randomBytes(2).toString("hex"),
  uuid4: () => randomUUID(),
  seconds: () => Math.floor(Date.now() / 1000),
};

/** RosterSpec 照 Python 的 dict（整数是 int），键序照名册。 */
function specDict(spec: RosterSpec, tools?: readonly string[]): PyDict {
  return new Map(Object.entries({ ...spec, ...(tools ? { tools } : {}) }).map(([key, value]): [string, PyValue] => [key, pyValueOf(value)]));
}

function pyValueOf(value: unknown): PyValue {
  if (typeof value === "number") return Number.isInteger(value) ? BigInt(value) : value;
  if (Array.isArray(value)) return value.map(pyValueOf);
  return value as PyValue;
}

/** 启动一个工人回合：一个后台进程，Job Object 监督，事件流由内核截下。 */
export class TurnRunner {
  readonly hub: Hub;
  readonly launcher: Launcher;
  readonly sources: TurnSources;
  /** 第 241 轮（候选 #127）：Engine.redeliver 在当场重交那一回合期间设的时限（秒），回合的时限取它与名册时限的较小者；平时 null。 */
  turnLimit: number | null = null;

  constructor(hub: Hub, launcher: Launcher = superviseLauncher, sources: TurnSources = REAL_SOURCES) {
    this.hub = hub;
    this.launcher = launcher;
    this.sources = sources;
  }

  /**
   * fresh：不续接旧会话，开一个干净的新会话（返工时用）。inputs：这一回合的只读输入目录（第 88 轮）。
   * sessionId：续接这一个会话（第 93 轮：被打断的回合的会话，取自它的 result.json），不看记录里的是哪个。
   */
  async run(agent: string, sessionKey: string, workspace: string, rolePrompt: string, prompt: string,
    retryOf: string | null = null, fresh = false, inputs: string | null = null, sessionId: string | null = null): Promise<PyDict> {
    if (!Object.hasOwn(ROSTER, agent)) throw new PyCrash("KeyError", pyRepr(agent));
    // 第 143 轮：quizs 岗位起不了（证书过期、文件没设）就这一回合改用名册写的替补（pi），开新会话
    const bindings = hubBindings(this.hub.repo);
    const [listed, fallback] = effectiveSpec(agent, this.sources.seconds(), this.hub.root, bindings);
    // 截止时刻、启动器的时限、撞上时限的判断都照它（第 241 轮）
    const spec = this.turnLimit === null ? listed : { ...listed, timeout: Math.min(listed.timeout ?? 1800, this.turnLimit) };
    const claude = spec.adapter === "claude";
    const quizs = spec.adapter === "quizs";
    // 第 198 轮：门禁在 quizs 上走工作区模式（活的 worktree，不冻快照）；备不好的写进回合记录的 warnings
    const worktreeMode = quizs && inputs !== null && quizsLiveTree(spec.role); // 第 241 轮：合同端有原生组件时也走
    const notes: string[] = [];
    // 第 90 轮：用工具交差：pi 用 deliver 扩展；claude 用 --json-schema，CLI 自己加上 StructuredOutput 工具；quizs 用代码块（第 137 轮）
    const tools = [...(spec.tools ?? []), ...(quizs ? [] : [claude ? STRUCTURED_TOOL : DELIVER_TOOL])];
    if (worktreeMode) tools.push(...(QUIZS_DRAFT_TOOLS[spec.role] ?? []).filter((tool) => !tools.includes(tool))); // 第 241 轮（候选 #127）：合同端另有 edit、write
    const turnId = `${this.sources.compact()}-${this.sources.random2()}`;
    const turnDir = join(this.hub.root, "turns", agent, turnId);
    if (existsSync(turnDir)) throw new PyCrash("FileExistsError", pyWinErrorMessage(183, turnDir)); // Path.mkdir 走 os.mkdir，带路径
    mkdirSync(turnDir, { recursive: true });
    const rolePath = join(turnDir, "role.md");
    writeFileSync(rolePath, rolePrompt);
    writeFileSync(join(turnDir, "prompt.md"), prompt);
    const where = purePathStr(workspace);
    const record = this.hub.agentRecord(agent);
    let session: PyDict | null = (pyGet(pyItem(record, "sessions"), sessionKey) as PyDict | null) ?? null;
    let generation = pyIntOf(pyGet(session ?? new Map(), "generation", 0n));
    if (sessionId !== null) {
      if (!pyEq(pyGet(session ?? new Map(), "id"), sessionId)) {
        session = new Map<string, PyValue>([["id", sessionId], ["cwd", where], ["turns", 1n], ["created_at", utcNow()], ["generation", generation]]);
      }
    } else if (pyTruthy(session) && (fresh || !pyEq(pyGet(session, "cwd"), where))) {
      [session, generation] = [null, generation + 1n]; // 返工重开，或工作目录变了（claude 按目录找会话）
    }
    // 第 145 轮：开新会话也带上连着被限流的次数（退避照样加倍，太多次照样交给站主）
    // 第 158 轮：临时报错的次数也带上；第 179 轮：过载的次数也带上
    const carried = quizs || fallback !== null ? ["throttles", "transients", "overloads"].filter((key) => pyTruthy(pyGet(session ?? new Map(), key)))
      .map((key) => [key, pyGet(session as PyDict, key)] as const) : [];
    if (quizs || fallback !== null) session = null; // 第 137 轮：quizs 每回合一个新会话，不续接（Quizs 的最终回答策略只认新会话）；替补也一样
    const cut = session !== null && sessionCutShort(this.hub.root, agent, spec.adapter, pyStrValue(pyItem(session, "id"))) ? pyStrValue(pyItem(session, "id")) : null;
    if (cut !== null) {
      // 第 94 轮：要续接的会话停在半截：换新的一代，附上“接着做”的说明
      session = null;
      prompt = `## 换了新会话（内核）${LF}${LF}- 上一个会话（${cut}）停在半截：回合中途被打断，最后是还没有结果的工具调用。`
        + `工作目录里留着之前的改动，先看一遍，接着做，做完再交。${LF}${LF}${prompt}`;
      writeFileSync(join(turnDir, "prompt.md"), prompt);
      await this.hub.appendEvent("session.cut_short", [["agent", agent], ["session_key", sessionKey], ["session", cut]]);
    }
    const first = session === null;
    if (first && spec.adapter === "pi") {
      // 第 93 轮：pi 的会话号按代数定，新会话跳过已有会话文件的代（回合中途被收掉时那一代的会话文件已经留下了）
      const sessions = join(this.hub.root, "sessions", agent);
      while (globPaths(sessions, [`*_${sessionKey}-g${generation}.jsonl`]).length) generation += 1n;
    }
    if (first) {
      session = new Map<string, PyValue>([["id", claude ? this.sources.uuid4() : quizs ? `${sessionKey}-${turnId}` : `${sessionKey}-g${generation}`], ["cwd", where], ["turns", 0n],
        ["created_at", utcNow()], ["generation", generation]]);
      for (const [key, value] of carried) session.set(key, value as PyValue);
    }
    const current = session as PyDict;
    const id = pyStrValue(pyItem(current, "id"));
    let longPrompt = join(turnDir, "prompt.md");
    if (inputs !== null && pyLen(prompt) > MAX_INLINE_PROMPT) {
      longPrompt = purePathStr(inputs, `prompt-${turnId}.md`); // 第 88 轮：回合目录在主工作区里，工人读不到
      writeFileSync(longPrompt, prompt);
    }
    if (inputs !== null && statOrNull(join(inputs, INPUTS_INDEX))?.isFile()) copyFileSync(join(inputs, INPUTS_INDEX), join(turnDir, "inputs.json"));
    const inline = pyLen(prompt) <= MAX_INLINE_PROMPT ? prompt : `本回合的输入很长，已写在文件里，先完整读它再开始：${longPrompt}`;
    const [cmd, piCmd, quizsCmd, sessionsDir, worktreeProblem] = claude ? [this.claudeCommand(spec, rolePath, inputs, first, id, inline), null, [], "", null]
      : quizs ? await this.quizsCommand(spec, agent, tools, rolePath, turnDir, id, inputs, where, worktreeMode, notes)
      : [...this.piCommand(spec, agent, tools, rolePath, turnDir, id), [], "", null];
    const started = utcNow();
    const env = workerEnv(this.config());
    if (claude) for (const [name, value] of Object.entries(CLAUDE_WORKER_ENV)) env.set(name, value);
    else if (!quizs) {
      env.set("THEMIS_DELIVER_SCHEMA", purePathStr(turnDir, TOOL_SCHEMA_FILE)); // 第 169 轮：英文键的那份，没被挡下才写
      env.set("THEMIS_GUARD", guardConfig(where, this.hub.repo));
    }
    let blocked: string | null;
    if (quizs) {
      const view = QUIZS_REPO_VIEW_ROLES.includes(spec.role) ? where : null; // 第 156 轮：读仓库的岗位冻工作目录的整棵树，输入叠在上面
      const [ref, problem] = inputs === null || worktreeMode ? [null, null]
        : await quizsSnapshot(quizsCmd, sessionsDir, inputs, env, view, join(turnDir, QUIZS_VIEW_INDEX));
      blocked = deliveryProblem(spec.role) || worktreeProblem || problem;
      if (ref !== null) cmd.push("--read-snapshot", ref);
    } else {
      blocked = claude ? deliveryProblem(spec.role)
        : (await piFlagsProblem(piCmd as string[], cmd.slice((piCmd as string[]).length), env)) || workerFileProblem(GUARD_EXTENSION) || deliveryProblem(spec.role);
    }
    if (!claude && !quizs && !blocked) {
      writeFileSync(join(turnDir, TOOL_SCHEMA_FILE), dumps(toolSchema(spec.role), { ensureAscii: false, separators: [",", ":"] }));
    }
    const out = join(turnDir, "stream.jsonl");
    const err = join(turnDir, "stderr.log");
    for (const path of [out, err]) closeSync(openSync(path, "wx"));
    const result: PyDict = blocked
      ? new Map<string, PyValue>([["exit_code", null], ["timed_out", false], ["wall_seconds", 0]])
      : await this.launcher(cmd, where, env, out, err, spec.timeout ?? 1800);
    const lines = jsonlLines(readText(out));
    const audit = claude ? auditClaudeStream(lines, specDict(spec, tools), where, this.hub.repo)
      : quizs ? auditQuizsStream(lines, specDict(spec, tools)) : auditPiStream(lines, specDict(spec, tools), where, this.hub.repo);
    if (notes.length > 0) {
      const existing = audit.get("warnings");
      audit.set("warnings", [...notes, ...(Array.isArray(existing) ? existing : [])]);
    }
    if (blocked) audit.set("api_error", blocked); // 按接口报错走：不重试，阶段标为 failed，直接交给站主
    else if (!pyTruthy(pyGet(audit, "api_error"))) audit.set("api_error", interfaceProblem(specDict(spec), audit, result));
    if (claude) {
      audit.set("effort_requested", spec.effort ?? null);
      audit.set("effort_effective", claudeSessionEffort(id));
    } else {
      audit.set("effort_requested", spec.thinking ?? null);
      const levels = pyGet(audit, "effective_levels");
      audit.set("effort_effective", (Array.isArray(levels) ? levels : []).map((level) => level as string).join(",") || null);
    }
    let output: PyValue = null;
    let outputError: string | null = null;
    const apiError = pyGet(audit, "api_error");
    let error = pyTruthy(apiError) ? pyStrValue(apiError) : "";
    // 第 156 轮：有没有替补看叠上配置中心绑定之后的名册（配置里绑到 quizs 的岗位，替补写在绑定里）
    const substitute = boundSpec(agent, bindings.get(String((ROSTER[agent] as RosterSpec).role))).fallback;
    // 第 204 轮（候选 #86）：排队超时又有替补时问 Quizs 名额被谁占着；被已退出进程的请求堵住就换成说明这件事的报错、记一小时
    // 的歇息标记（下面 turn.finished 之前那一段照第 150 轮写），按临时报错扣信，重办时走替补
    // 没有替补：名册里没写，或写成 null（Python 的 bool(substitute) 两种都算没有）
    const hasSubstitute = (substitute ?? null) !== null;
    const orphans = quizs && error === QUIZS_PERMIT_HELD && hasSubstitute ? await quizsOrphanBlock(this.hub.root, spec.provider as string) : null;
    if (orphans !== null) {
      error = QUIZS_PERMIT_ORPHANED.replace("%d", String(orphans.get("capacity"))).replace("%d", String(orphans.get("occupied")))
        .replace("%d", String(orphans.get("orphaned"))).replace("%d", String(Math.floor(QUIZS_ORPHAN_DOWN_SECONDS / 60)));
      audit.set("api_error", error);
      audit.set("quizs_down", true);
      audit.set("quizs_down_seconds", BigInt(QUIZS_ORPHAN_DOWN_SECONDS));
      await this.hub.appendEvent("quizs.permits_orphaned", [["agent", agent], ["session_key", sessionKey], ["provider", spec.provider as string],
        ["rest_seconds", pyGet(audit, "quizs_down_seconds")], ...[...orphans.entries()]]);
    }
    // 第 181 轮：Quizs 回报的提供方过载归第 179 轮的过载一类（同样从 5 分钟起加倍，扣信不写信给站主），不按限流扣
    const quizsOverloaded = quizs && pyGet(audit, "rate_limited_until") === null && error.includes(QUIZS_OVERLOADED);
    // 第 202 轮：Quizs 回报的上游连接错归第 158 轮的临时报错一类（扣信 5 分钟起加倍，连着 3 次再交站主），与过载各算各的
    // 第 225 轮：单纯的上游错（QUIZS_UPSTREAM，11-25 T074 的合同端）也归这一类，照样看错误类别的记号，不走 TRANSIENT 的文字匹配。
    // 重跑没有外部副作用：走 quizs 的协调人、合同、审核、门禁回合只经交差交付（最后回答里的 json 代码块），报错的回合什么也没交上，
    // 信件与状态由内核在回合之后照交差改（门禁工作区里留下的改动下一回合接着看得到，与第 158、202 轮的扣信重做一样）；执行端走调度器，不经这里
    const quizsTransient = quizs && pyGet(audit, "rate_limited_until") === null && !quizsOverloaded
      && (error.includes(QUIZS_UPSTREAM_CONNECTION) || error.includes(QUIZS_UPSTREAM) || orphans !== null);
    // quizs 退出码 3 带了 retry_at 的，审计已经给出解除时刻（第 137 轮），不再走限流正则
    const throttled = !quizsOverloaded && !claude && pyGet(audit, "rate_limited_until") === null && THROTTLE.search(error) !== null;
    if (throttled) {
      // 第 38 轮：同一会话连着被限流就加倍退避，扣信到点再办；连着限流太多次照旧按接口报错交给站主。报错写了重置时刻就扣到那时
      const throttles = pyIntOf(pyGet(current, "throttles", 0n)) + 1n;
      current.set("throttles", throttles);
      if (throttles <= BigInt(THROTTLE_MAX_HOLDS)) {
        const now = this.sources.seconds();
        const reset = throttleReset(pyStrValue(apiError), now);
        audit.set("rate_limited_until", BigInt(reset ?? now + Math.min(THROTTLE_BACKOFF_SECONDS * 2 ** Number(throttles - 1n), THROTTLE_BACKOFF_MAX)));
      } else {
        current.delete("throttles"); // 第 179 轮：交给站主时清零，站主回信“照原样重发”之后重新起算
      }
    } else {
      current.delete("throttles");
    }
    const loose = !quizs && pyGet(audit, "rate_limited_until") === null;
    const overloaded = quizsOverloaded || (loose && OVERLOAD.search(error) !== null);
    const seconds = (): number => this.sources.seconds();
    holdInterfaceError(current, audit, "overloads", overloaded, OVERLOAD_MAX_HOLDS, OVERLOAD_HOLD_REASON, "过载", seconds);
    holdInterfaceError(current, audit, "transients", quizsTransient || (loose && !overloaded && TRANSIENT.search(error) !== null), TRANSIENT_MAX_HOLDS, TRANSIENT_HOLD_REASON, "临时报错", seconds);
    // 第 229 轮：撞上这一回合自己的预算（时限、门禁的命令输出）结束的，output_error 与阻塞信写明是哪一项、数是多少，不写“模型接口报错”
    const stop = quizs && pyTruthy(pyGet(audit, "api_error")) && pyGet(audit, "rate_limited_until") === null
      ? quizsBudgetStop(turnDir, pyStrValue(pyItem(audit, "api_error")), pyGet(result, "wall_seconds"), pyGet(audit, "usage"), pyItem(audit, "tool_calls") as PyDict,
        spec.timeout ?? 1800)
      : null;
    if (stop !== null) outputError = `${pyStrValue(pyItem(stop, "reason"))}（这一回合的预算，不是模型接口报错）；${pyStrValue(pyItem(audit, "api_error"))}`;
    else if (pyTruthy(pyGet(audit, "api_error"))) outputError = `模型接口报错（环境问题，不是工人的输出问题）：${pyStrValue(pyItem(audit, "api_error"))}`;
    else if (!pyTruthy(pyItem(audit, "violations"))) {
      [output, outputError] = pyTruthy(pyGet(audit, "delivery_error")) ? [null, pyStrValue(pyGet(audit, "delivery_error"))]
        : deliveredOutput(spec.role, pyGet(audit, "delivered"), spec.adapter, audit);
    }
    const [turnCost, sessionCost] = turnCostUsd(spec.adapter, current, pyGet(audit, "cost_usd"));
    current.set("turns", pyIntOf(pyGet(current, "turns", 0n)) + 1n);
    current.set("last_turn", turnId);
    if (sessionCost !== null) current.set("cost_usd_total", sessionCost);
    await this.hub.saveAgentSession(agent, sessionKey, current);
    const refusals = pyGet(audit, "deliver_refusals");
    const refused = Array.isArray(refusals) ? refusals : [];
    const summary = new Map<string, PyValue>([
      ["turn_id", turnId], ["agent", agent], ["session_key", sessionKey], ["session_id", id],
      ["first_turn", first], ["retry_of", retryOf], ["started_at", started], ["finished_at", utcNow()],
      ["exit_code", pyGet(result, "exit_code")], ["timed_out", pyTruthy(pyGet(result, "timed_out"))],
      ["wall_seconds", pyGet(result, "wall_seconds")], ["workspace", where],
      // 第 168 轮：这一回合实际的载体（退回替补时是 pi）与 quizs 映射的档位，config hub show 给每个岗位显示最近一回合拿到了什么
      ["adapter", spec.adapter], ["model_requested", spec.model ?? null], ["models", pyGet(audit, "models")],
      ["binding_profile", spec.binding_profile ?? null],
      ["effort_requested", pyItem(audit, "effort_requested")], ["effort_mapped", pyGet(audit, "mapped_level")],
      ["effort_effective", pyItem(audit, "effort_effective")],
      ["tool_calls", pyItem(audit, "tool_calls")], ["violations", pyItem(audit, "violations")], ["cost_usd", turnCost],
      ["session_cost_usd", sessionCost], ["usage", pyGet(audit, "usage")], ["terminal", pyGet(audit, "terminal")], ["output_error", outputError],
      ["api_error", pyGet(audit, "api_error")], ["warnings", pyTruthy(pyGet(audit, "warnings")) ? pyItem(audit, "warnings") : []],
      ["role_prompt_sha256", createHash("sha256").update(rolePrompt, "utf8").digest("hex")], ["hub_sha256", HUB_SHA256], ["hub_impl", hubImpl()],
      // 第 90 轮：怎么交差的，记下这个岗位的 schema（pi 还有扩展）的哈希；第 110 轮起一律是 "tool"
      ["delivery", quizs ? "final_json" : "tool"],
      ["delivery_sha256", new Map((claude || quizs ? [] : [purePathName(DELIVER_EXTENSION), purePathName(GUARD_EXTENSION)]).concat(`${spec.role}.json`).map((name) => [name, DELIVERY_SHA256.get(name) ?? null]))],
      // 第 102 轮：交差被工具退回几次、报错多长；思考的证据（第 103 轮分开记）
      ["deliver_refusals", BigInt(pyLenValue(refused))], ["deliver_refusal_chars", refused.reduce<bigint>((sum, chars) => sum + pyIntOf(chars), 0n)],
      ["thinking_chars", pyGet(audit, "thinking_chars")], ["thinking_tokens", pyGet(audit, "thinking_tokens")],
    ]);
    if (fallback !== null) summary.set("quizs_fallback", fallback);
    writeJson(join(turnDir, "result.json"), summary, true);
    // 标记按提供方记（第 156 轮）；被孤儿名额堵住的歇一小时（第 204 轮），别的配置类问题歇 15 分钟
    const down = quizs && pyGet(audit, "quizs_down") === true && hasSubstitute;
    if (down) { // 第 150 轮：记下标记，调用方（协调人回合）当场换替补重办
      const rest = pyGet(audit, "quizs_down_seconds");
      writeJson(join(this.hub.root, QUIZS_STATE_DIR, QUIZS_DOWN_FILE.replace("%s", spec.provider as string)),
        new Map<string, PyValue>([["until", BigInt(this.sources.seconds()) + (typeof rest === "bigint" && rest !== 0n ? rest : BigInt(QUIZS_DOWN_SECONDS))],
          ["reason", pyGet(audit, "api_error")]]));
    }
    await this.hub.appendEvent("turn.finished", [["turn_id", turnId], ["agent", agent], ["session_key", sessionKey],
      ["exit_code", pyItem(summary, "exit_code")], ["timed_out", pyItem(summary, "timed_out")], ["violations", BigInt(pyLenValue(pyItem(audit, "violations")))],
      ["output_ok", output !== null], ["effort_requested", pyItem(summary, "effort_requested")], ["effort_effective", pyItem(summary, "effort_effective")],
      ["cost_usd", turnCost], ["wall_seconds", pyItem(summary, "wall_seconds")], ["hub_impl", hubImpl()]]);
    summary.set("output", output);
    summary.set("turn_dir", turnDir);
    summary.set("rate_limited_until", pyGet(audit, "rate_limited_until"));
    if (pyTruthy(pyGet(audit, "hold_reason"))) summary.set("hold_reason", pyItem(audit, "hold_reason"));
    if (down) summary.set("quizs_down", true);
    if (stop !== null) summary.set("budget_stop", stop); // 第 229 轮：阶段标 failed 时记下（Engine.workerJob），重做的输入照它写
    return summary;
  }

  /** pd.Repo(hub.repo).config()；读不出（DispatchError）时是空的。 */
  private config(): PyDict {
    try {
      return configWithBytes(new Repo(this.hub.repo))[0];
    } catch (error) {
      if (error instanceof DispatchError) return new Map(); // 第 154 轮：这个类没有设 name，原来按名字比永远比不上
      throw error;
    }
  }

  private claudeCommand(spec: RosterSpec, rolePath: string, inputs: string | null, first: boolean, id: string, inline: string): string[] {
    const cmd = ["claude", "-p", "--model", spec.model ?? "", "--effort", spec.effort ?? "", "--output-format", "stream-json", "--verbose",
      "--setting-sources", "project", "--settings", dumps(new Map<string, PyValue>(Object.entries(CLAUDE_SETTINGS))),
      "--strict-mcp-config", "--disable-slash-commands", "--tools", (spec.tools ?? []).join(",")];
    if (spec.allowed_rules?.length) cmd.push("--allowedTools", ...spec.allowed_rules);
    // 第 88 轮：不再 --add-dir 主工作区；合同、信箱、长输入与执行证据由内核复制进只读输入目录，主工作区里只给已经装好的依赖
    const extras = [...(inputs !== null ? [inputs] : []), ...DEPENDENCY_DIRS.map((dep) => purePathStr(this.hub.repo, dep)).filter((path) => statOrNull(path)?.isDirectory())];
    for (const extra of extras) cmd.push("--add-dir", purePathStr(extra));
    const writes = ["Edit", "Write"].filter((tool) => (spec.tools ?? []).includes(tool));
    if (writes.length) {
      // 没有人能答权限提示：工作目录里的写入自动放行，主工作区与输入目录的写入一律拒绝（拒绝规则优先）
      cmd.push("--permission-mode", "acceptEdits", "--disallowedTools",
        ...writes.flatMap((tool) => [this.hub.repo, ...(inputs !== null ? [inputs] : [])].map((root) => `${tool}(${claudePathRule(root)})`)));
    }
    cmd.push("--permission-prompts", "none", "--append-system-prompt-file", rolePath);
    cmd.push("--json-schema", dumps(toolSchema(spec.role), { ensureAscii: false, separators: [",", ":"] }));
    cmd.push(...(first ? ["--session-id", id] : ["--resume", id]), inline);
    cmd[0] = pyWhich("claude") ?? "claude";
    return cmd;
  }

  /** 第 137 轮：quizs 回合的命令（不含 --read-snapshot：快照冻好了才知道），交回（命令, quizs 命令, 会话目录）。
   *  第 198 轮：工作区模式另交回起不了的原因；备不好的写进 notes。 */
  private async quizsCommand(spec: RosterSpec, agent: string, tools: readonly string[], rolePath: string, turnDir: string, id: string,
    inputs: string | null, where: string, worktreeMode: boolean, notes: string[]): Promise<[string[], null, string[], string, string | null]> {
    const sessionsDir = join(this.hub.root, "sessions", agent);
    const stateDir = join(this.hub.root, QUIZS_STATE_DIR);
    for (const folder of [sessionsDir, stateDir]) mkdirSync(folder, { recursive: true });
    const quizsCmd = resolveQuizsCommand();
    const deadlineMs = (this.sources.seconds() + (spec.timeout ?? 1800)) * 1000; // 取到秒：与 Python 的 int(time.time()) 一致
    const cmd = [...quizsCmd, "worker", "turn", "--provider", spec.provider ?? "", "--model", spec.model ?? "", "--thinking", spec.thinking ?? "",
      "--tools", inputs !== null ? tools.join(",") : "none",
      // Quizs 的 worker turn 要 --cwd 与 --readonly-root（已有的目录，记进会话的固定前缀；只读快照照样要）
      "--cwd", where, "--readonly-root", inputs ?? where,
      "--system-append", rolePath, "--prompt", `@${join(turnDir, "prompt.md")}`,
      "--session-dir", sessionsDir, "--session-id", id, "--deadline", String(deadlineMs), "--provider-state-dir", stateDir,
      // 第 156 轮：读仓库的岗位用自己的预算；live 文件按这一回合的提供方找。第 198 轮：工作区模式的岗位另有一套。
      // 第 241 轮：读仓库的岗位先认（合同端走工作区模式，预算照旧用读仓库的一份）
      ...(QUIZS_REPO_VIEW_ROLES.includes(spec.role) ? QUIZS_VIEW_BUDGETS : worktreeMode ? QUIZS_WORKTREE_BUDGETS : QUIZS_TURN_BUDGETS).flat()];
    cmd.push(...QUIZS_TOOL_PREVIEW); // 第 187 轮：工具结果整页进对话（见 QUIZS_TOOL_PREVIEW）
    let worktreeProblem: string | null = null;
    if (worktreeMode) {
      const [extra, problem] = await quizsWorktreeArgs(this.hub.root, where, turnDir, notes, spec.role);
      cmd.push(...extra);
      worktreeProblem = problem;
    }
    const [live] = quizsLiveFiles(this.hub.root, spec.provider as string);
    for (const [flag, path] of live ?? []) cmd.push(flag, path);
    if (live !== null) { // 第 148 轮：这一回合自己的 plan（见 QUIZS_TURN_PLAN）
      const [plan, problem] = quizsLivePlan(live.get("--live-plan") as string);
      if (plan === null) throw new HubError(problem ?? "", EXIT_BLOCKED);
      const turnPlan = join(turnDir, QUIZS_TURN_PLAN);
      writeJson(turnPlan, new Map([...plan, ["plan_id", `${pyGet(plan, "plan_id") as string}.${purePathName(turnDir)}`]]));
      cmd[cmd.indexOf("--live-plan") + 1] = turnPlan;
      if (pyGet(plan, "final_response_policy") === QUIZS_FENCED_POLICY) { // 第 175 轮：交差 schema 交给 Quizs（见 QUIZS_FINAL_SCHEMA）
        writeJson(join(turnDir, QUIZS_FINAL_SCHEMA), toolSchema(spec.role));
        cmd.push("--final-schema", join(turnDir, QUIZS_FINAL_SCHEMA));
      }
    }
    return [cmd, null, quizsCmd, sessionsDir, worktreeProblem];
  }

  private piCommand(spec: RosterSpec, agent: string, tools: readonly string[], rolePath: string, turnDir: string, id: string): [string[], string[]] {
    const sessionsDir = join(this.hub.root, "sessions", agent);
    mkdirSync(sessionsDir, { recursive: true });
    // pi 的输入一律用 @文件 附上，命令行只放一句话；交差扩展与守卫扩展显式加载（--no-extensions 只关掉自动发现）
    const piCmd = resolvePiCommand();
    const cmd = [...piCmd, "--provider", spec.provider ?? "", "--model", spec.model ?? "", "--thinking", spec.thinking ?? "", "--mode", "json",
      ...RESOURCE_FLAGS, "--extension", DELIVER_EXTENSION, "--extension", GUARD_EXTENSION,
      "--no-context-files", "--tools", tools.join(","), "--append-system-prompt", rolePath, "--session-dir", sessionsDir,
      "--session-id", id, `@${join(turnDir, "prompt.md")}`, "按附件里的本回合输入办事。"];
    return [cmd, piCmd];
  }
}


function statOrNull(path: string): ReturnType<typeof statSync> | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}
