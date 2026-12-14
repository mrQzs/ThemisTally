// 29 条只读数据路由（桌面端设计第 7 版 §5.3、D05/D11/D12/D13）：每条起一个内核子进程跑只读 CLI，全部 GET、全部要
// 会话（T17），查询参数与路径参数在起子进程之前校验，不合格回 400。命令行是 [python, kernel, "--repo", repo, ...argv]
// （组装在 kernel.ts），argv 是列表、不经 shell；选项的值一律写成 --opt=值；所有位置参数都由正则保证不以 - 开头。
// 响应先过 redactJson，再按路由登记的白名单做约束校验（redaction.ts）；file 路由给界面的是随机不透明句柄，内核
// 游标只存在服务内存里（cursors.ts）。合成的 /secrets 先跑 config show 与 config profile show 收名单，再逐条串行跑
// config secret check（每条 30 秒、整条 120 秒），任何一条失败就停下并回那一条子命令的信封。
import { basename } from "node:path";
import { dumps, type PyValue } from "@themis/base/pyjson";
import { ENV_NAME_RE, TASK_ID_RE, type AllowList, allowEnvName } from "@themis/base/secrets";
import { errorResponse } from "./envelope.ts";
import type { Route, RouteInput } from "./routes.ts";
import { CursorTable, validHandle } from "./cursors.ts";
import type { RunKernel, RunOutcome } from "./kernel.ts";
import {
  completedEnvelope,
  completedResponse,
  envelopeStatusResponse,
  parseJsonData,
  runResponse,
  statusEnvelope,
  timeoutEnvelope,
} from "./kernelenvelope.ts";
import {
  CONFIG_ALLOW,
  configDecisionsData,
  EVIDENCE_ALLOW,
  HUB_INBOX_ALLOW,
  HUB_LETTERS_ALLOW,
  HUB_METRICS_ALLOW,
  HUB_REPORTS_ALLOW,
  HUB_ROLES_ALLOW,
  HUB_TURNS_ALLOW,
  hubReportsData,
  hubTurnsData,
  PLUGINS_VERIFY_ALLOW,
  HUB_STATUS_ALLOW,
  PROFILES_ALLOW,
  QUIZS_LIVE_ALLOW,
  QUIZS_PROVIDERS_ALLOW,
  SECRETS_ALLOW,
  SECRET_SHOW_ALLOW,
  STATUS_ASSESS_ALLOW,
  statusAssessData,
} from "./redaction.ts";

/** meta 的时限（秒）。 */
export const META_TIMEOUT = 15;
/** 一般读路由的时限（秒）。 */
export const DEFAULT_TIMEOUT = 30;
/** status --assess 的时限（秒）：判断会调用决策模型，独立于缺省的 status 读取。 */
export const STATUS_ASSESS_TIMEOUT = 120;
/** file 路由（证据分页）的时限（秒）。 */
export const FILE_TIMEOUT = 60;
/** usage 路由的时限（秒）。 */
export const USAGE_TIMEOUT = 120;
/** 合成的 /secrets 里每一条 config secret check 的时限（秒）。 */
export const SECRET_ITEM_TIMEOUT = 30;
/** 合成的 /secrets 整条路由的时限（秒）。 */
export const SECRETS_TOTAL_TIMEOUT = 120;
/** quizs providers 的时限（秒）：内核每次调 Quizs 是 30 秒，这里比它长，内核自己的报错先回来。 */
export const QUIZS_PROVIDERS_TIMEOUT = 60;
/** quizs live 的时限（秒）：每套 live 各跑一次 quizs live status（每套 30 秒），所以比 providers 长。 */
export const QUIZS_LIVE_TIMEOUT = 150;

/** attempt 目录名：attempt- 加至少三位编号（内核的 ATTEMPT_DIR_RE）。 */
const ATTEMPT_RE = /^attempt-[0-9]{3,}$/u;
/** history 的编号：1 到 9 位数字，不以 0 开头。 */
const HISTORY_N_RE = /^[1-9][0-9]{0,8}$/u;
/** 插件 id（内核的 PLUGIN_ID_RE）。 */
const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{0,63}$/u;
/** 控制字符（含 NUL）。 */
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;
/** 内核报游标失效时的提示（stderr 里含它）。 */
export const STALE_CURSOR_TEXT = "游标对应的文件已变化";
/** file 路由 409 的提示原文。 */
export const CURSOR_409_MESSAGE = "游标无效或文件已变化，请从头读取";
/** 证据路径的长度上限（字符）。 */
const PATH_MAX_CHARS = 1024;
/** 跟随（follow=1）的轮询间隔下限（毫秒）：与 503 的 Retry-After: 2 一致；服务不强制下限（队列与 503 兜底）。 */
export const FOLLOW_MIN_INTERVAL_MS = 2000;
/** follow 取值不合格的 400 提示原文（只认字面 1，不回显请求里的值）。 */
export const FOLLOW_VALUE_MESSAGE = "follow 参数不合格（只接受 1）";
/** 非 JSONL 的跟随的 400 提示原文（普通文本不悄悄退化成从头读）。 */
export const FOLLOW_JSONL_MESSAGE = "只有 JSONL 文件支持跟随";

/** 读路由共用的状态：仓库（全局模式下为 null）、执行器、句柄表与用量路由的会话记录。 */
export interface ReadRoutesState<TRepo extends string | null = string> {
  readonly repo: TRepo;
  readonly configHome?: string | undefined;
  readonly runner: RunKernel;
  readonly cursors: CursorTable;
  readonly transcript: readonly string[];
}

/** 一条读路由的登记项（名字、示例路径、时限）：测试与被锁定的用例逐条对照用。 */
export interface ReadRouteSpec {
  readonly name: string;
  readonly path: string;
  readonly timeoutSeconds: number;
}

/**
 * 每条读路由的 argv 模板（示例参数填在里头）：真内核的 argv-templates 用例拿它逐条过内核真正的解析器，
 * kernel-runner 用例核对处理器实际交出的 argv 与它一致（ drift 会被用例抓住）。示例值——task=demo-task、
 * attempt=attempt-001、path=a/b.txt、history 编号=1、方案名=base 与 alt、插件 id=example-plugin、
 * 凭据名=EXAMPLE_KEY、游标=fake-cursor-0001、会话记录=transcript.jsonl。
 */
export const READ_ROUTE_ARGV: Readonly<Record<string, readonly string[]>> = {
  "api.meta.get": ["--version"],
  "api.status.get": ["status", "--json"],
  "api.attempts.list": ["logs", "list", "--json"],
  "api.attempts.list.task": ["logs", "list", "--json", "--task=demo-task"],
  "api.attempts.show": ["logs", "show", "demo-task/attempt-001", "--json"],
  "api.attempts.file": ["logs", "cat", "demo-task/attempt-001", "a/b.txt", "--json"],
  "api.attempts.file.cursor": ["logs", "cat", "demo-task/attempt-001", "a/b.txt", "--json", "--cursor=fake-cursor-0001"],
  "api.usage.get": ["logs", "usage", "--json", "--transcript=transcript.jsonl"],
  "api.config.get": ["config", "show", "--json"],
  "api.config.validate": ["config", "validate", "--json"],
  "api.config.history.list": ["config", "history", "--json"],
  "api.config.history.show": ["config", "history", "show", "1", "--json"],
  "api.roles.get": ["config", "role", "show", "--json"],
  "api.profiles.get": ["config", "profile", "show", "--json"],
  "api.presets.list": ["config", "preset", "list", "--json"],
  "api.presets.diff": ["config", "preset", "diff", "base", "alt", "--json"],
  "api.runtimes.get": ["config", "runtime", "list", "--json"],
  "api.plugins.list": ["plugins", "list", "--json"],
  "api.plugins.show": ["plugins", "show", "example-plugin", "--json"],
  "api.secrets.list": ["config", "show", "--json"],
  "api.secrets.list.profiles": ["config", "profile", "show", "--json"],
  "api.secrets.list.check": ["config", "secret", "check", "EXAMPLE_KEY"],
  "api.secrets.show": ["config", "secret", "check", "EXAMPLE_KEY"],
  "api.hub.roles.get": ["config", "hub", "show", "--json"],
  "api.quizs.providers.get": ["config", "quizs", "providers", "--json"],
  "api.quizs.live.get": ["config", "quizs", "live", "--json"],
  "api.hub.status.get": ["config", "hub", "status", "--json"],
  "api.hub.letters.get": ["config", "hub", "letters", "--task=T072", "--json"],
  "api.plugins.verify": ["plugins", "verify", "--json"],
  "api.plugins.verify.id": ["plugins", "verify", "example-plugin", "--json"],
  "api.hub.inbox.get": ["config", "hub", "letters", "--to=站主", "--last=200", "--json"],
  "api.hub.metrics.get": ["config", "hub", "metrics", "--json"],
  "api.hub.turns.get": ["config", "hub", "turns", "--task=T072", "--json"],
  "api.hub.turns.get.last": ["config", "hub", "turns", "--task=T072", "--last=20", "--json"],
  "api.hub.reports.get": ["config", "hub", "reports", "--task=T072", "--json"],
  "api.hub.reports.get.stage": ["config", "hub", "reports", "--task=T072", "--stage=T072-6-gate-post", "--json"],
};

/**
 * file 路由跟随（follow=1）的 argv 登记表：示例值照 READ_ROUTE_ARGV 的约定（task=demo-task、attempt=attempt-001、
 * path=events.jsonl、游标=fake-cursor-0001）。与翻页的差别只有 --complete-lines（内核只给已经写完的行）与
 * --cursor= 仍排最后。**不并进 READ_ROUTE_ARGV**：--complete-lines 是不含 = 的开关，并进去就破了 argv 模板的
 * 既有断言（A8）；替身与真内核的用例拿它逐条对照。
 */
export const FOLLOW_ARGV: Readonly<Record<string, readonly string[]>> = {
  "api.attempts.file.follow": ["logs", "cat", "demo-task/attempt-001", "events.jsonl", "--json", "--complete-lines"],
  "api.attempts.file.follow.cursor": ["logs", "cat", "demo-task/attempt-001", "events.jsonl", "--json", "--complete-lines", "--cursor=fake-cursor-0001"],
};

/**
 * 站主收件箱（unread=1）的 argv 登记表：与无参那条只差一个 --unread，写在 --json 之前。**不并进 READ_ROUTE_ARGV**：
 * --unread 是不含 = 的开关，并进去就破了 argv 模板的既有断言（VALUELESS_FLAGS 只有 --version 与 --json）；照 FOLLOW_ARGV
 * 另立一张表。替身用例拿两条逐项对照，真内核用例拿它们过内核真正的解析器。
 */
export const HUB_INBOX_ARGV: Readonly<Record<string, readonly string[]>> = {
  "api.hub.inbox.get": ["config", "hub", "letters", "--to=站主", "--last=200", "--json"],
  "api.hub.inbox.get.unread": ["config", "hub", "letters", "--to=站主", "--last=200", "--unread", "--json"],
};

/**
 * 待接的只读命令：空（都接了路由或作业）。pending-reads.test.ts 保留空表以核对以后新增的待接项。
 */
export const PENDING_READ_COMMAND_PATHS: readonly string[] = [];

/**
 * status 的运行健康判断（assess=task/attempt）：比缺省读取多一个 --assess 开关。**不并进 READ_ROUTE_ARGV**：
 * --assess 是不含 = 的开关，并进去就破了 argv 模板的既有断言（VALUELESS_FLAGS 只有 --version 与 --json）。
 */
export const STATUS_ASSESS_ARGV: Readonly<Record<string, readonly string[]>> = {
  "api.status.assess": ["status", "demo-task/attempt-001", "--json", "--assess"],
};

/** 一个字面路径的正则（路径里没有元字符，包起来就是精确匹配）。 */
function exact(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`);
}

/** 参数不合格：400，不起子进程（提示不给攻击者反馈，不回显请求里的值）。 */
function badParam(message: string): Response {
  return errorResponse(400, message);
}

/** file 路由的 409：句柄无效或文件已变化（提示同一句）。 */
function cursorConflict(): Response {
  return errorResponse(409, CURSOR_409_MESSAGE);
}

/** 证据路径：1 到 1024 个字符，不以 - 或 / 开头，不含控制字符与反斜杠。 */
function validPath(path: string): boolean {
  const length = [...path].length;
  if (length < 1 || length > PATH_MAX_CHARS) return false;
  if (path.startsWith("-") || path.startsWith("/")) return false;
  return !CONTROL_CHAR_RE.test(path) && !path.includes("\\");
}

/** 一条普通的 --json 路由：跑完照信封回（退出非 0 也回 200）。 */
async function jsonRoute(
  state: ReadRoutesState<string | null>,
  argv: readonly string[],
  timeoutSeconds: number,
  input: RouteInput,
  allow: AllowList | undefined,
): Promise<Response> {
  const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
  if (outcome.kind !== "completed") return runResponse(argv, outcome, timeoutSeconds);
  return completedResponse({
    argv,
    exitCode: outcome.result.exit_code,
    wallSeconds: outcome.result.wall_seconds,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    json: true,
    allow,
  });
}

/** config secret check 的一行 JSON → {name, source, store_mode, system_backend}（不带 file_dir）。 */
export function secretCheckData(parsed: PyValue): Map<string, PyValue> | null {
  if (!(parsed instanceof Map)) return null;
  const out = new Map<string, PyValue>();
  for (const key of ["name", "source", "store_mode", "system_backend"]) {
    if (parsed.has(key)) out.set(key, parsed.get(key) as PyValue);
  }
  return out;
}

/** config secret check 的响应（/secrets/<name> 与合成 /secrets 里逐条失败时共用）。 */
function secretCheckResponse(argv: readonly string[], outcome: Extract<RunOutcome, { kind: "completed" }>, timeoutSeconds: number): Response {
  const parsed = parseJsonData(outcome.stdout);
  let data: PyValue | null = null;
  if (parsed === undefined) {
    if (outcome.result.exit_code === 0) return errorResponse(500, "内核输出不是合法的 JSON");
  } else {
    data = secretCheckData(parsed);
  }
  return completedResponse({
    argv,
    exitCode: outcome.result.exit_code,
    wallSeconds: outcome.result.wall_seconds,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    json: false,
    synthetic: data,
    allow: SECRET_SHOW_ALLOW,
  });
}

/** 合成 /secrets 用的收集命令：跑完给出解析后的 data，或直接给出该回的响应。 */
type Collected = { readonly ok: true; readonly data: PyValue } | { readonly ok: false; readonly response: Response };

async function collect(state: ReadRoutesState<string | null>, argv: readonly string[], signal: AbortSignal): Promise<Collected> {
  const outcome = await state.runner.run(argv, SECRET_ITEM_TIMEOUT, signal);
  if (outcome.kind !== "completed") return { ok: false, response: runResponse(argv, outcome, SECRET_ITEM_TIMEOUT) };
  const parsed = parseJsonData(outcome.stdout);
  if (parsed === undefined) {
    if (outcome.result.exit_code === 0) return { ok: false, response: errorResponse(500, "内核输出不是合法的 JSON") };
    return {
      ok: false,
      response: completedResponse({
        argv,
        exitCode: outcome.result.exit_code,
        wallSeconds: outcome.result.wall_seconds,
        stdout: outcome.stdout,
        stderr: outcome.stderr,
        json: true,
      }),
    };
  }
  return { ok: true, data: parsed };
}

/** 合成 /secrets：先收名单（decisions 在前，再按 profile 次序），再逐条串行跑 config secret check。 */
async function secretsListRoute(state: ReadRoutesState<string | null>, input: RouteInput): Promise<Response> {
  const signal = input.request.signal;
  const started = Date.now();
  const deadline = started + SECRETS_TOTAL_TIMEOUT * 1000;
  const showArgv = ["config", "show", "--json"];
  const show = await collect(state, showArgv, signal);
  if (!show.ok) return show.response;
  const profileArgv = ["config", "profile", "show", "--json"];
  const profiles = await collect(state, profileArgv, signal);
  if (!profiles.ok) return profiles.response;

  // 名单：decisions 的名字在前，再按 profile 在 config profile show 里的次序收集 credential_env 的名字；
  // 只收过 allowEnvName 的名字，去重且保持出现次序。used_by 随收集一起记下。
  const order: string[] = [];
  const usedBy = new Map<string, PyValue[]>();
  const addUse = (name: string, entry: PyValue): void => {
    let list = usedBy.get(name);
    if (list === undefined) {
      list = [];
      usedBy.set(name, list);
      order.push(name);
    }
    // 同一个名字在两个位置都出现时只记一次（decisions 一条、每个 profile 一条）
    if (list.some((item) => dumps(item, { ensureAscii: false }) === dumps(entry, { ensureAscii: false }))) return;
    list.push(entry);
  };
  // 名单的第一处：config show 的决策摘要（decisions.env_var_name；摘要报错时退回 keys 里的
  // decisions.api_key_env——内核的 config show --json 两个位置都带这把 key 的名字）
  const decisions = show.data instanceof Map ? show.data.get("decisions") : undefined;
  const summaryName = decisions instanceof Map ? decisions.get("env_var_name") : undefined;
  if (typeof summaryName === "string" && allowEnvName(summaryName)) {
    addUse(summaryName, new Map<string, PyValue>([["kind", "decisions"]]));
  }
  const keyRows = show.data instanceof Map ? show.data.get("keys") : undefined;
  if (Array.isArray(keyRows)) {
    for (const row of keyRows) {
      if (!(row instanceof Map) || row.get("key") !== "decisions") continue;
      const value = row.get("value");
      const raw = value instanceof Map ? value.get("api_key_env") : undefined;
      if (typeof raw === "string" && allowEnvName(raw)) {
        addUse(raw, new Map<string, PyValue>([["kind", "decisions"]]));
      }
    }
  }
  const profileRows = profiles.data instanceof Map ? profiles.data.get("profiles") : undefined;
  if (Array.isArray(profileRows)) {
    for (const profile of profileRows) {
      if (!(profile instanceof Map)) continue;
      const id = profile.get("id");
      if (typeof id !== "string") continue;
      const names = profile.get("credential_env");
      if (!Array.isArray(names)) continue;
      for (const name of names) {
        if (typeof name !== "string" || !allowEnvName(name)) continue;
        addUse(name, new Map<string, PyValue>([["kind", "profile"], ["id", id]]));
      }
    }
  }

  const items: PyValue[] = [];
  for (const name of order) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      // 整条超时：504，N 是整条路由的时限
      const argv = ["config", "secret", "check", name];
      return envelopeStatusResponse(
        timeoutEnvelope(argv, SECRETS_TOTAL_TIMEOUT, (Date.now() - started) / 1000),
        504,
      );
    }
    const seconds = Math.min(SECRET_ITEM_TIMEOUT, Math.max(0.001, remainingMs / 1000));
    const argv = ["config", "secret", "check", name];
    const outcome = await state.runner.run(argv, seconds, signal);
    if (outcome.kind !== "completed") return runResponse(argv, outcome, Math.ceil(seconds));
    if (outcome.result.exit_code !== 0) return secretCheckResponse(argv, outcome, Math.ceil(seconds));
    const parsed = parseJsonData(outcome.stdout);
    if (parsed === undefined) return errorResponse(500, "内核输出不是合法的 JSON");
    const base = secretCheckData(parsed);
    if (base === null) return errorResponse(500, "内核输出不是合法的 JSON");
    const item = new Map<string, PyValue>(base);
    item.set("used_by", usedBy.get(name) ?? []);
    items.push(item);
  }
  const data = new Map<string, PyValue>([["secrets", items]]);
  return completedResponse({
    argv: [],
    exitCode: 0,
    wallSeconds: (Date.now() - started) / 1000,
    stdout: "",
    stderr: "",
    json: false,
    synthetic: data,
    allow: SECRETS_ALLOW,
    composed: true,
  });
}

/** 服务的启动时刻（ISO 8601 秒级）：模块加载时记一次，meta 路由原样带给前端（连接胶囊的「启动于」）。 */
const SERVICE_STARTED_AT = new Date().toISOString().replace(/\.\d{3}Z$/u, "Z");

function globalEmptyResponse(argv: readonly string[], synthetic: PyValue): Response {
  return completedResponse({
    argv,
    exitCode: 0,
    wallSeconds: 0,
    stdout: "",
    stderr: "",
    json: false,
    synthetic,
  });
}

/** meta 的 data 由服务合成：{version, repo_name, pid, started_at}（后两个是服务进程自己的两样）。 */
async function metaRoute(state: ReadRoutesState<string | null>, timeoutSeconds: number, input: RouteInput): Promise<Response> {
  const argv = ["--version"];
  const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
  if (outcome.kind !== "completed") return runResponse(argv, outcome, timeoutSeconds);
  const version = outcome.stdout.replace(/\r?\n$/u, "");
  const data = new Map<string, PyValue>([
    ["version", version],
    ["repo_name", state.repo === null ? "全局配置" : basename(state.repo)],
    ["pid", process.pid],
    ["started_at", SERVICE_STARTED_AT],
  ]);
  return completedResponse({
    argv,
    exitCode: outcome.result.exit_code,
    wallSeconds: outcome.result.wall_seconds,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    json: false,
    synthetic: data,
  });
}

/** file 路由：证据分页；next_cursor 换成句柄，内核游标只在服务内存里。follow=1 是跟随（只认字面 1）。 */
async function fileRoute(state: ReadRoutesState<string | null>, timeoutSeconds: number, params: readonly string[], input: RouteInput): Promise<Response> {
  const task = params[0] ?? "";
  const attempt = params[1] ?? "";
  const url = new URL(input.request.url);
  const path = url.searchParams.get("path") ?? "";
  const handle = url.searchParams.get("cursor");
  const follow = url.searchParams.get("follow");
  if (!TASK_ID_RE.test(task)) return badParam("任务 ID 不合法");
  if (!ATTEMPT_RE.test(attempt)) return badParam("attempt 编号不合法");
  if (!validPath(path)) return badParam("证据路径不合法");
  if (follow !== null && follow !== "1") return badParam(FOLLOW_VALUE_MESSAGE); // 只认字面 1：0、true、空串都不行
  const following = follow === "1";
  // 普通文本的跟随要么内核支持、要么明确拒绝：不悄悄退化成从头读（那样每次轮询都要整份脱敏）
  if (following && !path.toLowerCase().endsWith(".jsonl")) return badParam(FOLLOW_JSONL_MESSAGE);
  let cursor: string | null = null;
  if (handle !== null) {
    // 句柄格式不对、不在表里、绑定与本次请求不一致：409，不起子进程
    if (!validHandle(handle)) return cursorConflict();
    const binding = state.cursors.take(handle);
    if (binding === null) return cursorConflict();
    if (binding.task !== task || binding.attempt !== attempt || binding.path !== path) return cursorConflict();
    cursor = binding.cursor;
  }
  const argv = [
    "logs",
    "cat",
    `${task}/${attempt}`,
    path,
    "--json",
    ...(following ? ["--complete-lines"] : []),
    ...(cursor === null ? [] : [`--cursor=${cursor}`]),
  ];
  const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
  if (outcome.kind !== "completed") return runResponse(argv, outcome, timeoutSeconds);
  if (handle !== null && outcome.result.exit_code === 2 && outcome.stderr.includes(STALE_CURSOR_TEXT)) {
    state.cursors.drop(handle); // 内核报「游标对应的文件已变化」：丢掉这个句柄
    return cursorConflict();
  }
  const parsed = parseJsonData(outcome.stdout);
  if (parsed === undefined) {
    if (outcome.result.exit_code === 0) return errorResponse(500, "内核输出不是合法的 JSON");
    return completedResponse({
      argv,
      exitCode: outcome.result.exit_code,
      wallSeconds: outcome.result.wall_seconds,
      stdout: outcome.stdout,
      stderr: outcome.stderr,
      json: false,
      synthetic: null,
      allow: EVIDENCE_ALLOW,
    });
  }
  const data = withHandle(state, task, attempt, path, parsed, following ? { handle } : null);
  return completedResponse({
    argv,
    exitCode: outcome.result.exit_code,
    wallSeconds: outcome.result.wall_seconds,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    json: false,
    synthetic: data,
    allow: EVIDENCE_ALLOW,
  });
}

/** 一页证据是不是空页：内核的 lines 是空数组（位置没动、没有可给的内容）。 */
function emptyPage(page: PyValue): boolean {
  if (!(page instanceof Map)) return false;
  const lines = page.get("lines");
  return Array.isArray(lines) && lines.length === 0;
}

/** 跟随的 next_cursor：内核给了非空游标就发句柄（不看 done，末尾也要能继续要新行）；空页且请求带了句柄时原样回那个句柄（不发新句柄，表项数不变）。 */
function followCursor(state: ReadRoutesState<string | null>, task: string, attempt: string, path: string, page: PyValue, requested: string | null): string | null {
  const next = page instanceof Map ? page.get("next_cursor") : undefined;
  if (typeof next !== "string" || next === "") return requested; // 内核没给可接续的游标：界面拿不回比请求更旧的位置
  if (requested !== null && emptyPage(page)) return requested;
  return state.cursors.issue({ task, attempt, path, cursor: next });
}

/** 一页证据：next_cursor 换成句柄（没有下一页时是 null），其余字段原样；跟随时末尾追加 poll_after_ms。 */
function withHandle(state: ReadRoutesState<string | null>, task: string, attempt: string, path: string, page: PyValue, follow: { readonly handle: string | null } | null): PyValue {
  if (!(page instanceof Map)) return page;
  const out = new Map<string, PyValue>();
  for (const [key, value] of page) out.set(typeof key === "string" ? key : String(key), value);
  const next = page.get("next_cursor");
  if (follow !== null) {
    out.set("next_cursor", followCursor(state, task, attempt, path, page, follow.handle));
    out.set("poll_after_ms", FOLLOW_MIN_INTERVAL_MS);
    return out;
  }
  // 内核在最后一页也带回一个游标，但 done 为真时没有下一页：这时候给界面 null，不发句柄
  const hasNext = page.get("done") !== true && typeof next === "string" && next !== "";
  out.set("next_cursor", hasNext ? state.cursors.issue({ task, attempt, path, cursor: next as string }) : null);
  return out;
}

/**
 * 建 29 条读路由（server.ts 把它们接进 createApp 的 extraRoutes）。timeouts 是测试入口的时限覆盖
 * （路由名 → 秒），CLI 与环境变量碰不到。
 */
export function readRoutes(state: ReadRoutesState<string | null>, timeouts: Readonly<Record<string, number>> = {}): readonly Route[] {
  const at = (name: string, fallback: number): number => timeouts[name] ?? fallback;
  return [
    {
      name: "api.meta.get",
      method: "GET",
      pattern: exact("/api/v1/meta"),
      handle: (_state, _params, input) => metaRoute(state, at("api.meta.get", META_TIMEOUT), input),
    },
    {
      name: "api.status.get",
      method: "GET",
      pattern: exact("/api/v1/status"),
      // 与 SSE 共用 statusEnvelope：两条通道的信封逐字节一致（D03）。completed 照信封回 200，timeout 回 504，
      // 其余错误映射照旧走 runResponse；退出 0 却解析不了 stdout 回 500。
      handle: async (_state, _params, input) => {
        const values = new URL(input.request.url).searchParams.getAll("assess");
        if (values.length === 1 && values[0] !== "") {
          const parts = (values[0] ?? "").split("/");
          const task = parts[0] ?? "";
          const attempt = parts[1] ?? "";
          if (values.length !== 1 || parts.length !== 2) return badParam("判断参数不合格（只接受 task/attempt 一个）");
          if (!TASK_ID_RE.test(task)) return badParam("任务 ID 不合法");
          if (!ATTEMPT_RE.test(attempt)) return badParam("attempt 编号不合法");
          const argv = ["status", `${task}/${attempt}`, "--json", "--assess"];
          if (state.repo === null) return globalEmptyResponse(argv, new Map<string, PyValue>([["ok", false], ["mode", "global"]]));
          const timeoutSeconds = at("api.status.assess", STATUS_ASSESS_TIMEOUT);
          const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
          if (outcome.kind !== "completed") return runResponse(argv, outcome, timeoutSeconds);
          const parsed = parseJsonData(outcome.stdout);
          if (parsed === undefined && outcome.result.exit_code === 0) return errorResponse(500, "内核输出不是合法的 JSON");
          return completedResponse({
            argv,
            exitCode: outcome.result.exit_code,
            wallSeconds: outcome.result.wall_seconds,
            stdout: outcome.stdout,
            stderr: outcome.stderr,
            json: false,
            synthetic: parsed === undefined ? null : statusAssessData(parsed),
            allow: STATUS_ASSESS_ALLOW,
          });
        }
        if (values.length > 1) return badParam("判断参数不合格（只接受 task/attempt 一个）");
        const argv = ["status", "--json"];
        if (state.repo === null) return globalEmptyResponse(argv, []);
        const timeoutSeconds = at("api.status.get", DEFAULT_TIMEOUT);
        const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
        if (outcome.kind === "completed") {
          const built = statusEnvelope(outcome, argv);
          if (built.kind === "invalid-json") return errorResponse(500, "内核输出不是合法的 JSON");
          return envelopeStatusResponse(built.envelope, 200);
        }
        if (outcome.kind === "timeout") {
          return envelopeStatusResponse(timeoutEnvelope(argv, timeoutSeconds, outcome.result.wall_seconds), 504);
        }
        return runResponse(argv, outcome, timeoutSeconds);
      },
    },
    {
      name: "api.attempts.list",
      method: "GET",
      pattern: exact("/api/v1/attempts"),
      handle: async (_state, _params, input) => {
        const task = new URL(input.request.url).searchParams.get("task");
        if (task !== null && !TASK_ID_RE.test(task)) return badParam("任务 ID 不合法");
        const argv = ["logs", "list", "--json", ...(task === null ? [] : [`--task=${task}`])];
        if (state.repo === null) return globalEmptyResponse(argv, []);
        return jsonRoute(state, argv, at("api.attempts.list", DEFAULT_TIMEOUT), input, undefined);
      },
    },
    {
      name: "api.attempts.show",
      method: "GET",
      pattern: /^\/api\/v1\/attempts\/([^/]+)\/([^/]+)$/u,
      handle: async (_state, params, input) => {
        const task = params[0] ?? "";
        const attempt = params[1] ?? "";
        if (!TASK_ID_RE.test(task)) return badParam("任务 ID 不合法");
        if (!ATTEMPT_RE.test(attempt)) return badParam("attempt 编号不合法");
        const argv = ["logs", "show", `${task}/${attempt}`, "--json"];
        if (state.repo === null) return globalEmptyResponse(argv, new Map<string, PyValue>([["mode", "global"], ["evidence", []], ["summary", null]]));
        return jsonRoute(state, argv, at("api.attempts.show", DEFAULT_TIMEOUT), input, undefined);
      },
    },
    {
      name: "api.attempts.file",
      method: "GET",
      pattern: /^\/api\/v1\/attempts\/([^/]+)\/([^/]+)\/file$/u,
      handle: (_state, params, input) => state.repo === null
        ? globalEmptyResponse(["logs", "cat"], new Map<string, PyValue>([["lines", []], ["next_cursor", null], ["done", true]]))
        : fileRoute(state, at("api.attempts.file", FILE_TIMEOUT), params, input),
    },
    {
      name: "api.usage.get",
      method: "GET",
      pattern: exact("/api/v1/usage"),
      handle: (_state, _params, input) => {
        const argv = ["logs", "usage", "--json", ...state.transcript.map((item) => `--transcript=${item}`)];
        if (state.repo === null) return globalEmptyResponse(argv, new Map<string, PyValue>([["mode", "global"], ["totals", new Map()], ["entries", []]]));
        return jsonRoute(state, argv, at("api.usage.get", USAGE_TIMEOUT), input, undefined);
      },
    },
    {
      name: "api.config.get",
      method: "GET",
      pattern: exact("/api/v1/config"),
      handle: async (_state, _params, input) => {
        const argv = ["config", "show", "--json"];
        const timeoutSeconds = at("api.config.get", DEFAULT_TIMEOUT);
        const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
        if (outcome.kind !== "completed") return runResponse(argv, outcome, timeoutSeconds);
        const parsed = parseJsonData(outcome.stdout);
        if (parsed === undefined && outcome.result.exit_code === 0) return errorResponse(500, "内核输出不是合法的 JSON");
        return completedResponse({
          argv,
          exitCode: outcome.result.exit_code,
          wallSeconds: outcome.result.wall_seconds,
          stdout: outcome.stdout,
          stderr: outcome.stderr,
          json: false,
          synthetic: parsed === undefined ? null : configDecisionsData(parsed),
          allow: CONFIG_ALLOW,
        });
      },
    },
    {
      name: "api.config.validate",
      method: "GET",
      pattern: exact("/api/v1/config/validate"),
      handle: (_state, _params, input) => jsonRoute(state, ["config", "validate", "--json"], at("api.config.validate", DEFAULT_TIMEOUT), input, undefined),
    },
    {
      name: "api.config.history.list",
      method: "GET",
      pattern: exact("/api/v1/config/history"),
      handle: (_state, _params, input) => state.repo === null
        ? globalEmptyResponse(["config", "history", "--json"], [])
        : jsonRoute(state, ["config", "history", "--json"], at("api.config.history.list", DEFAULT_TIMEOUT), input, undefined),
    },
    {
      name: "api.config.history.show",
      method: "GET",
      pattern: /^\/api\/v1\/config\/history\/([^/]+)$/u,
      handle: async (_state, params, input) => {
        const n = params[0] ?? "";
        if (!HISTORY_N_RE.test(n)) return badParam("历史编号不合法");
        const argv = ["config", "history", "show", n, "--json"];
        if (state.repo === null) return globalEmptyResponse(argv, new Map<string, PyValue>([["mode", "global"], ["entry", null]]));
        return jsonRoute(state, argv, at("api.config.history.show", DEFAULT_TIMEOUT), input, undefined);
      },
    },
    {
      name: "api.roles.get",
      method: "GET",
      pattern: exact("/api/v1/roles"),
      handle: (_state, _params, input) => jsonRoute(state, ["config", "role", "show", "--json"], at("api.roles.get", DEFAULT_TIMEOUT), input, undefined),
    },
    {
      name: "api.profiles.get",
      method: "GET",
      pattern: exact("/api/v1/profiles"),
      handle: (_state, _params, input) => jsonRoute(state, ["config", "profile", "show", "--json"], at("api.profiles.get", DEFAULT_TIMEOUT), input, PROFILES_ALLOW),
    },
    {
      name: "api.presets.list",
      method: "GET",
      pattern: exact("/api/v1/presets"),
      handle: (_state, _params, input) => jsonRoute(state, ["config", "preset", "list", "--json"], at("api.presets.list", DEFAULT_TIMEOUT), input, undefined),
    },
    {
      name: "api.presets.diff",
      method: "GET",
      pattern: /^\/api\/v1\/presets\/([^/]+)\/diff\/([^/]+)$/u,
      handle: async (_state, params, input) => {
        const a = params[0] ?? "";
        const b = params[1] ?? "";
        if (!TASK_ID_RE.test(a) || !TASK_ID_RE.test(b)) return badParam("方案名不合法");
        const argv = ["config", "preset", "diff", a, b, "--json"];
        return jsonRoute(state, argv, at("api.presets.diff", DEFAULT_TIMEOUT), input, undefined);
      },
    },
    {
      name: "api.runtimes.get",
      method: "GET",
      pattern: exact("/api/v1/runtimes"),
      handle: (_state, _params, input) => jsonRoute(state, ["config", "runtime", "list", "--json"], at("api.runtimes.get", DEFAULT_TIMEOUT), input, undefined),
    },
    {
      name: "api.plugins.list",
      method: "GET",
      pattern: exact("/api/v1/plugins"),
      handle: (_state, _params, input) => state.repo === null
        ? globalEmptyResponse(["plugins", "list", "--json"], [])
        : jsonRoute(state, ["plugins", "list", "--json"], at("api.plugins.list", DEFAULT_TIMEOUT), input, undefined),
    },
    {
      name: "api.plugins.show",
      method: "GET",
      pattern: /^\/api\/v1\/plugins\/([^/]+)$/u,
      handle: async (_state, params, input) => {
        const id = params[0] ?? "";
        if (!PLUGIN_ID_RE.test(id)) return badParam("插件 ID 不合法");
        const argv = ["plugins", "show", id, "--json"];
        if (state.repo === null) return globalEmptyResponse(argv, new Map<string, PyValue>([["mode", "global"], ["plugin", null]]));
        return jsonRoute(state, argv, at("api.plugins.show", DEFAULT_TIMEOUT), input, undefined);
      },
    },
    {
      name: "api.secrets.list",
      method: "GET",
      pattern: exact("/api/v1/secrets"),
      handle: (_state, _params, input) => secretsListRoute(state, input),
    },
    {
      name: "api.secrets.show",
      method: "GET",
      pattern: /^\/api\/v1\/secrets\/([^/]+)$/u,
      handle: async (_state, params, input) => {
        const name = params[0] ?? "";
        if (!ENV_NAME_RE.test(name)) return badParam("凭据名不合法");
        const argv = ["config", "secret", "check", name];
        const timeoutSeconds = at("api.secrets.show", DEFAULT_TIMEOUT);
        const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
        if (outcome.kind !== "completed") return runResponse(argv, outcome, timeoutSeconds);
        return secretCheckResponse(argv, outcome, timeoutSeconds);
      },
    },
    {
      name: "api.hub.roles.get",
      method: "GET",
      pattern: exact("/api/v1/hub/roles"),
      handle: (_state, _params, input) => jsonRoute(state, ["config", "hub", "show", "--json"], at("api.hub.roles.get", DEFAULT_TIMEOUT), input, HUB_ROLES_ALLOW),
    },
    {
      name: "api.quizs.providers.get",
      method: "GET",
      pattern: exact("/api/v1/quizs/providers"),
      handle: (_state, _params, input) =>
        jsonRoute(state, ["config", "quizs", "providers", "--json"], at("api.quizs.providers.get", QUIZS_PROVIDERS_TIMEOUT), input, QUIZS_PROVIDERS_ALLOW),
    },
    {
      name: "api.quizs.live.get",
      method: "GET",
      pattern: exact("/api/v1/quizs/live"),
      handle: (_state, _params, input) =>
        jsonRoute(state, ["config", "quizs", "live", "--json"], at("api.quizs.live.get", QUIZS_LIVE_TIMEOUT), input, QUIZS_LIVE_ALLOW),
    },
    {
      name: "api.hub.status.get",
      method: "GET",
      pattern: exact("/api/v1/hub/status"),
      handle: (_state, _params, input) => state.repo === null
        ? globalEmptyResponse(["config", "hub", "status", "--json"], new Map<string, PyValue>([["schema_version", "hub-status.v1"], ["tasks", []]]))
        : jsonRoute(state, ["config", "hub", "status", "--json"], at("api.hub.status.get", DEFAULT_TIMEOUT), input, HUB_STATUS_ALLOW),
    },
    {
      name: "api.hub.letters.get",
      method: "GET",
      pattern: /^\/api\/v1\/hub\/letters\/([^/]+)$/u,
      handle: async (_state, params, input) => {
        const task = params[0] ?? "";
        if (!/^T[0-9]{3,6}$/u.test(task)) return badParam("任务号不合法");
        const argv = ["config", "hub", "letters", `--task=${task}`, "--json"];
        if (state.repo === null) return globalEmptyResponse(argv, new Map<string, PyValue>([["schema_version", "hub-letters.v1"], ["letters", []], ["total", 0]]));
        return jsonRoute(state, argv, at("api.hub.letters.get", DEFAULT_TIMEOUT), input, HUB_LETTERS_ALLOW);
      },
    },
    {
      // 路径不与 /api/v1/plugins/<id> 合流：合过去 verify 会被当成插件 id 抢走，这里用连字符路径。
      name: "api.plugins.verify",
      method: "GET",
      pattern: exact("/api/v1/plugins-verify"),
      handle: async (_state, _params, input) => {
        const id = new URL(input.request.url).searchParams.get("id");
        if (id !== null && !PLUGIN_ID_RE.test(id)) return badParam("插件 ID 不合法");
        const argv = id === null ? ["plugins", "verify", "--json"] : ["plugins", "verify", id, "--json"];
        if (state.repo === null) {
          return globalEmptyResponse(argv, new Map<string, PyValue>([
            ["ok", true],
            ["plugins_root_link", false],
            ["plugins", []],
            ["not_installed", []],
            ["problems", []],
          ]));
        }
        return jsonRoute(state, argv, at("api.plugins.verify", DEFAULT_TIMEOUT), input, PLUGINS_VERIFY_ALLOW);
      },
    },
    {
      // 路径不与 /api/v1/hub/letters/<T> 合流：收件人不开放成路径参数，只作查询参数 unread=1。
      name: "api.hub.inbox.get",
      method: "GET",
      pattern: exact("/api/v1/hub/inbox"),
      handle: async (_state, _params, input) => {
        const params = new URL(input.request.url).searchParams;
        const values = params.getAll("unread");
        const others = [...params.keys()].filter((key) => key !== "unread");
        // 只认两种：一个参数都没有（? 后为空也算没有），或恰好一个 unread=1；其余先 badParam 再返回，不起内核
        if (others.length > 0 || values.length > 1 || (values.length === 1 && values[0] !== "1")) {
          return badParam("收件箱参数不合格（只接受 unread=1）");
        }
        const unread = values.length === 1;
        const argv = unread
          ? ["config", "hub", "letters", "--to=站主", "--last=200", "--unread", "--json"]
          : ["config", "hub", "letters", "--to=站主", "--last=200", "--json"];
        if (state.repo === null) {
          return globalEmptyResponse(argv, new Map<string, PyValue>([
            ["schema_version", "hub-inbox.v1"],
            ["to", "站主"],
            ["task", null],
            ["unread_only", unread],
            ["last", 200],
            ["total", 0],
            ["unread", 0],
            ["letters", []],
          ]));
        }
        return jsonRoute(state, argv, at("api.hub.inbox.get", DEFAULT_TIMEOUT), input, HUB_INBOX_ALLOW);
      },
    },
    {
      name: "api.hub.metrics.get",
      method: "GET",
      pattern: exact("/api/v1/hub/metrics"),
      handle: async (_state, _params, input) => {
        // 这条路由不收任何参数：查询串非空（含一个光秃秃的 ?）在起子进程之前就 400
        if (input.request.url.includes("?") || new URL(input.request.url).search !== "") return badParam("这条路由不收参数");
        const argv = ["config", "hub", "metrics", "--json"];
        if (state.repo === null) {
          return globalEmptyResponse(argv, new Map<string, PyValue>([
            ["schema_version", "hub-metrics.v1"],
            ["agents", []],
            ["tasks", []],
            ["totals", new Map<string, PyValue>([
              ["turns", 0],
              ["seconds", 0],
              ["cost_usd", null],
              ["cost_turns", 0],
              ["prompt_tokens", null],
              ["output_tokens", null],
              ["exec_attempts", 0],
              ["exec_seconds", 0],
            ])],
          ]));
        }
        return jsonRoute(state, argv, at("api.hub.metrics.get", DEFAULT_TIMEOUT), input, HUB_METRICS_ALLOW);
      },
    },
    {
      name: "api.hub.turns.get",
      method: "GET",
      pattern: exact("/api/v1/hub/turns"),
      handle: async (_state, _params, input) => {
        const params = new URL(input.request.url).searchParams;
        if ([...params.keys()].some((key) => key !== "task" && key !== "last")) return badParam("参数不合格（只接受 task 与 last）");
        const tasks = params.getAll("task");
        const task = tasks[0] ?? "";
        if (tasks.length !== 1 || !/^T[0-9]{3,6}$/u.test(task)) return badParam("任务号不合法");
        const lasts = params.getAll("last");
        const last = lasts[0] ?? "";
        if (lasts.length > 1 || (lasts.length === 1 && !/^[1-9][0-9]{0,3}$/u.test(last))) return badParam("last 参数不合格（1 到 1000 的整数）");
        if (lasts.length === 1 && Number(last) > 1000) return badParam("last 参数不合格（1 到 1000 的整数）");
        const argv = ["config", "hub", "turns", `--task=${task}`, ...(lasts.length === 1 ? [`--last=${last}`] : []), "--json"];
        if (state.repo === null) return globalEmptyResponse(argv, new Map<string, PyValue>([["schema_version", "hub-turns.v1"], ["turns", []]]));
        const timeoutSeconds = at("api.hub.turns.get", DEFAULT_TIMEOUT);
        const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
        if (outcome.kind !== "completed") return runResponse(argv, outcome, timeoutSeconds);
        const parsed = parseJsonData(outcome.stdout);
        if (parsed === undefined && outcome.result.exit_code === 0) return errorResponse(500, "内核输出不是合法的 JSON");
        return completedResponse({
          argv,
          exitCode: outcome.result.exit_code,
          wallSeconds: outcome.result.wall_seconds,
          stdout: outcome.stdout,
          stderr: outcome.stderr,
          json: false,
          synthetic: parsed === undefined ? null : hubTurnsData(parsed),
          allow: HUB_TURNS_ALLOW,
        });
      },
    },
    {
      name: "api.hub.reports.get",
      method: "GET",
      pattern: exact("/api/v1/hub/reports"),
      handle: async (_state, _params, input) => {
        const params = new URL(input.request.url).searchParams;
        if ([...params.keys()].some((key) => key !== "task" && key !== "stage")) return badParam("参数不合格（只接受 task 与 stage）");
        const tasks = params.getAll("task");
        const task = tasks[0] ?? "";
        if (tasks.length !== 1 || !/^T[0-9]{3,6}$/u.test(task)) return badParam("任务号不合法");
        const stages = params.getAll("stage");
        const stage = stages[0] ?? "";
        if (stages.length > 1 || (stages.length === 1 && !/^T[0-9]{3,6}-(1-plan|2-contract|3-gate-pre|3j-jev|4-audit-pre|5-exec|6-gate-post|6j-jev|7-audit-post)$/u.test(stage))) return badParam("阶段不合法");
        const prefix = `${task}-`;
        if (stages.length === 1 && !stage.startsWith(prefix)) return badParam("阶段不合法");
        const argv = ["config", "hub", "reports", `--task=${task}`, ...(stages.length === 1 ? [`--stage=${stage}`] : []), "--json"];
        if (state.repo === null) return globalEmptyResponse(argv, new Map<string, PyValue>([["schema_version", "hub-reports.v1"], ["reports", []]]));
        const timeoutSeconds = at("api.hub.reports.get", DEFAULT_TIMEOUT);
        const outcome = await state.runner.run(argv, timeoutSeconds, input.request.signal);
        if (outcome.kind !== "completed") return runResponse(argv, outcome, timeoutSeconds);
        const parsed = parseJsonData(outcome.stdout);
        if (outcome.result.exit_code === 2) {
          const envelope = completedEnvelope(outcome, argv, undefined);
          return envelope.kind === "envelope" ? envelopeStatusResponse(envelope.envelope, 404) : errorResponse(500, "内核输出不是合法的 JSON");
        }
        if (parsed === undefined && outcome.result.exit_code === 0) return errorResponse(500, "内核输出不是合法的 JSON");
        return completedResponse({
          argv,
          exitCode: outcome.result.exit_code,
          wallSeconds: outcome.result.wall_seconds,
          stdout: outcome.stdout,
          stderr: outcome.stderr,
          json: false,
          synthetic: parsed === undefined ? null : hubReportsData(parsed),
          allow: HUB_REPORTS_ALLOW,
        });
      },
    },
  ];
}

/**
 * 29 条读路由的登记表：一条不多、一条不少（顺序即上面 readRoutes() 的路由表顺序）。api.hub.roles.get 是第 20 条
 * （追加在表末）：GET /api/v1/hub/roles → config hub show --json，时限 30 秒（DEFAULT_TIMEOUT）。后面两条是本片加的
 * Quizs 读路由（第 21、22 两条）：GET /api/v1/quizs/providers → config quizs providers --json（60 秒）与
 * GET /api/v1/quizs/live → config quizs live --json（150 秒）。本片加的 hub status 读路由（第 23 条）：GET /api/v1/hub/status → config hub status --json，时限 30 秒（DEFAULT_TIMEOUT）。本片加的 hub letters 读路由（第 24 条）：GET /api/v1/hub/letters/<T> → config hub letters --task=<T> --json，时限 30 秒（DEFAULT_TIMEOUT）。本片加的 plugins verify 读路由（第 25 条）：GET /api/v1/plugins-verify?id=<插件 id> → plugins verify [--id] --json，时限 30 秒（DEFAULT_TIMEOUT）。本片加的 hub inbox 读路由（第 26 条）：GET /api/v1/hub/inbox[?unread=1] → config hub letters --to=站主 --last=200 [--unread] --json，时限 30 秒（DEFAULT_TIMEOUT）。本片加的 hub metrics 读路由（第 27 条）：GET /api/v1/hub/metrics → config hub metrics --json，时限 30 秒（DEFAULT_TIMEOUT）。本片加的 hub turns 读路由（第 28 条）：GET /api/v1/hub/turns?task=<T>[&last=<N>] → config hub turns --task=<T> [--last=<N>] --json，时限 30 秒（DEFAULT_TIMEOUT）。本片加的 hub reports 读路由（第 29 条）：GET /api/v1/hub/reports?task=<T>[&stage=<S>] → config hub reports --task=<T> [--stage=<S>] --json，时限 30 秒（DEFAULT_TIMEOUT）。
 */
// Quizs 两条读路由的 argv 与时限见上。
export const READ_ROUTE_SPECS: readonly ReadRouteSpec[] = [
  { name: "api.meta.get", path: "/api/v1/meta", timeoutSeconds: META_TIMEOUT },
  { name: "api.status.get", path: "/api/v1/status", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.attempts.list", path: "/api/v1/attempts", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.attempts.show", path: "/api/v1/attempts/demo-task/attempt-001", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.attempts.file", path: "/api/v1/attempts/demo-task/attempt-001/file?path=a/b.txt", timeoutSeconds: FILE_TIMEOUT },
  { name: "api.usage.get", path: "/api/v1/usage", timeoutSeconds: USAGE_TIMEOUT },
  { name: "api.config.get", path: "/api/v1/config", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.config.validate", path: "/api/v1/config/validate", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.config.history.list", path: "/api/v1/config/history", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.config.history.show", path: "/api/v1/config/history/1", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.roles.get", path: "/api/v1/roles", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.profiles.get", path: "/api/v1/profiles", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.presets.list", path: "/api/v1/presets", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.presets.diff", path: "/api/v1/presets/base/diff/alt", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.runtimes.get", path: "/api/v1/runtimes", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.plugins.list", path: "/api/v1/plugins", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.plugins.show", path: "/api/v1/plugins/example-plugin", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.secrets.list", path: "/api/v1/secrets", timeoutSeconds: SECRETS_TOTAL_TIMEOUT },
  { name: "api.secrets.show", path: "/api/v1/secrets/EXAMPLE_KEY", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.hub.roles.get", path: "/api/v1/hub/roles", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.quizs.providers.get", path: "/api/v1/quizs/providers", timeoutSeconds: QUIZS_PROVIDERS_TIMEOUT },
  { name: "api.quizs.live.get", path: "/api/v1/quizs/live", timeoutSeconds: QUIZS_LIVE_TIMEOUT },
  { name: "api.hub.status.get", path: "/api/v1/hub/status", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.hub.letters.get", path: "/api/v1/hub/letters/T072", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.plugins.verify", path: "/api/v1/plugins-verify", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.hub.inbox.get", path: "/api/v1/hub/inbox", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.hub.metrics.get", path: "/api/v1/hub/metrics", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.hub.turns.get", path: "/api/v1/hub/turns?task=T072", timeoutSeconds: DEFAULT_TIMEOUT },
  { name: "api.hub.reports.get", path: "/api/v1/hub/reports?task=T072", timeoutSeconds: DEFAULT_TIMEOUT },
];
