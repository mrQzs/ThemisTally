// kit_roles.py 的生效绑定与运行中切换（迁移第 ③b 片 D8）、resolve_role_executor（第 ③c 片）。
// binding_tuple 是 D8 比较的元组：任何字段类型不对都按“没有这一项”处理，这里不抛异常（写入前的配置可能是手改坏的）。
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isLinkOrJunction } from "@themis/base/pypath";
import { pyLstatStrerror } from "@themis/base/pyos";
import { PyOSError, PyUnicodeDecodeError, pyDecodeUtf8, pyReadBytes } from "@themis/base/pyio";
import { type PyDict, PyJsonError, type PyValue, loads } from "@themis/base/pyjson";
import { cmpCodePoints, codePoints, pyLower, pyStrip } from "@themis/base/pyre";
import { pyStrValue } from "@themis/base/pyfmt";
import { pyEq } from "@themis/base/pyvalue";
import { TASK_ID_RE } from "@themis/base/secrets";
import { EXIT_BLOCKED, EXIT_USAGE } from "@themis/dispatcher/repo";
import { stateInFlight } from "@themis/dispatcher/status";
import { ADAPTERS, HUB_POST_AGENTS, HUB_RECIPIENTS, HUB_STAGES, adapterOf, configErrors, shownValue } from "./roles-check.ts";

/** 没写的角色取的默认值；execution 没写时由合同决定。 */
const DEFAULT_ROLES: Readonly<Record<string, PyDict | null>> = {
  planning_review: new Map([["mode", "interactive_host"]]),
  contract: new Map([["mode", "manual"]]),
  execution: null,
  scheduler_agent: new Map([["mode", "disabled"]]),
};
const DEFAULT_THINKING = "high";
/** pi_dispatch.ATTEMPT_DIR_RE（\d 认 Unicode 数字，$ 放过末尾换行）。 */
const ATTEMPT_DIR_RE = /^attempt-\p{Nd}{3,}(?=\n?$)/u;

const isDict = (value: PyValue | undefined): value is PyDict => value instanceof Map;
const text = (value: PyValue | undefined): string | null => (typeof value === "string" ? value : null);

/** 某个角色的生效绑定；execution 没写时是 null。 */
export function effectiveBinding(config: PyDict, role: string): PyDict | null {
  const roles = isDict(config.get("roles")) ? (config.get("roles") as PyDict) : new Map();
  const binding = roles.has(role) ? roles.get(role) : (DEFAULT_ROLES[role] ?? null);
  return isDict(binding) ? new Map(binding) : null;
}

/** D8 的元组 (mode, profile, runtime, adapter, provider, model, thinking, account)；没有绑定时 null。 */
export function bindingTuple(config: PyDict, role: string): (string | null)[] | null {
  const binding = effectiveBinding(config, role);
  if (binding === null) return null;
  const profileId = text(binding.get("profile"));
  const profiles = isDict(config.get("profiles")) ? (config.get("profiles") as PyDict) : new Map();
  const found = profileId !== null ? profiles.get(profileId) : undefined;
  const profile: PyDict = isDict(found) ? found : new Map();
  const model = isDict(profile.get("model")) ? (profile.get("model") as PyDict) : new Map();
  const options = isDict(profile.get("options")) ? (profile.get("options") as PyDict) : new Map();
  const runtime = text(profile.get("runtime"));
  const thinking = profile.size ? text(options.has("thinking") ? options.get("thinking") : DEFAULT_THINKING) : null;
  const account = profile.size ? text(profile.get("account")) : null;
  return [text(binding.get("mode")), profileId, runtime, adapterOf(config, runtime), text(model.get("provider")), text(model.get("id")), thinking, account];
}

/** 两个元组相等（Python 的 ==：None 与字符串逐项比）。 */
export function sameBinding(left: (string | null)[] | null, right: (string | null)[] | null): boolean {
  return pyEq(left, right);
}

interface Lstat {
  readonly isDir: boolean;
  /** stat.S_ISREG：普通文件（链接不算）。 */
  readonly isFile: boolean;
}

/** 不跟随链接的 stat；不存在（ENOENT、ENOTDIR）时 null，其余错误照抛。 */
function lstatOrNull(path: string): Lstat | null {
  try {
    const status = lstatSync(path);
    return { isDir: status.isDirectory(), isFile: status.isFile() };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

function plainDir(path: string): boolean {
  const status = lstatOrNull(path);
  return status !== null && status.isDir && !isLinkOrJunction(path);
}

/** "<路径>（<strerror>）"：Python 的 exc.strerror。 */
function unreadable(path: string, error: unknown): string {
  return `${path}（${pyLstatStrerror(error)}）`;
}

/** Windows 上 Path 的排序按小写比较。 */
const pathOrder = (left: string, right: string): number =>
  process.platform === "win32" ? cmpCodePoints(pyLower(left), pyLower(right)) : cmpCodePoints(left, right);

/** （是否在运行, 读不出来的说明）：state.json 只读一次；已领取的 PREPARED 才看 claim/。 */
function attemptStatus(runDir: string): [boolean, string | null] {
  const path = join(runDir, "state.json");
  let data: PyValue;
  try {
    if (lstatOrNull(path) === null) return [false, null];
    data = loads(pyDecodeUtf8(pyReadBytes(path)));
  } catch (error) {
    if (error instanceof PyOSError) return [false, `${path}（${error.strerror}）`];
    if (error instanceof PyUnicodeDecodeError) return [false, `${path}（UnicodeDecodeError）`];
    if (error instanceof PyJsonError && error.kind !== "RecursionError") return [false, `${path}（JSONDecodeError）`];
    throw error;
  }
  if (!isDict(data)) return [false, `${path}（不是对象）`];
  const state = pyStrValue(data.has("state") ? (data.get("state") as PyValue) : "UNKNOWN");
  if (state !== "PREPARED") return [stateInFlight(state, false), null];
  const claim = join(runDir, "claim");
  let status: Lstat | null;
  try {
    status = lstatOrNull(claim);
  } catch (error) {
    return [false, unreadable(claim, error)];
  }
  return [stateInFlight(state, status !== null && status.isDir), null];
}

/** 正在运行的 attempt（task/attempt-NNN）与扫描中列不出来的位置；列不出来的不当作“没有在运行”。 */
export function inFlightAttempts(runsDir: string): [string[], string[]] {
  const found: string[] = [];
  const problems: string[] = [];
  let tasks: string[];
  try {
    if (lstatOrNull(runsDir) === null) return [found, problems];
    tasks = readdirSync(runsDir).filter((name) => TASK_ID_RE.test(name)).sort(pathOrder);
  } catch (error) {
    return [found, [unreadable(runsDir, error)]];
  }
  for (const task of tasks) {
    const taskDir = join(runsDir, task);
    let attempts: string[];
    try {
      if (!plainDir(taskDir)) continue;
      attempts = readdirSync(taskDir).filter((name) => ATTEMPT_DIR_RE.test(name)).sort(pathOrder);
    } catch (error) {
      problems.push(unreadable(taskDir, error));
      continue;
    }
    for (const attempt of attempts) {
      const attemptDir = join(taskDir, attempt);
      let plain: boolean;
      try {
        plain = plainDir(attemptDir);
      } catch (error) {
        problems.push(unreadable(attemptDir, error));
        continue;
      }
      if (!plain) continue;
      const [running, why] = attemptStatus(attemptDir);
      if (why !== null) problems.push(why);
      else if (running) found.push(`${task}/${attempt}`);
    }
  }
  return [found, problems];
}

/** D8：这次写入改变了 execution 或 contract 的生效绑定时，返回（在运行的 attempt, 列不出来的位置）。 */
export function bindingSwitchInFlight(runsDir: string, oldConfig: PyDict, newConfig: PyDict): [string[], string[]] {
  if (["execution", "contract"].every((role) => sameBinding(bindingTuple(oldConfig, role), bindingTuple(newConfig, role)))) return [[], []];
  return inFlightAttempts(runsDir);
}

/**
 * kit_roles.hub_running_turns：改到的这些岗位此刻在跑的回合（模型配置 §3.3，r3 第 163 轮），返回（每个有回合在跑的岗位一句,
 * 列不出来的位置）。信箱的回合目录没有 result.json 的就是在跑；执行端不在 HUB_POST_AGENTS 里，不算；列不出来的不当作“没有”。
 */
export function hubRunningTurns(agentDir: string, posts: readonly string[]): [string[], string[]] {
  const found: string[] = [];
  const problems: string[] = [];
  for (const post of posts) {
    const spec = HUB_POST_AGENTS[post];
    if (spec === undefined) continue;
    const [agent, label] = spec;
    const where = join(agentDir, "mailbox", "turns", agent);
    let turns: string[];
    try {
      if (!plainDir(where)) continue;
      turns = readdirSync(where).sort(pathOrder);
    } catch (error) {
      problems.push(unreadable(where, error));
      continue;
    }
    let running = 0;
    for (const name of turns) {
      const turn = join(where, name);
      try {
        if (plainDir(turn) && lstatOrNull(join(turn, "result.json")) === null) running += 1;
      } catch (error) {
        problems.push(unreadable(turn, error));
      }
    }
    if (running > 0) found.push(`${label}（${post}）：${running} 个回合在跑`);
  }
  return [found, problems];
}

/**
 * kit_roles._hub_last_turn：这个岗位最近一个跑完的回合实际拿到了什么（r3 第 168 轮）：回合目录名以开始时刻开头，倒着找第一个有
 * result.json 的。档位照 Quizs 的写法分要求、映射（只有 quizs 回报）、生效三值；第 168 轮之前的记录没有 adapter 与 effort_mapped。
 * 没有信箱、没跑完过、读不出时 null；执行端不看。
 */
export function hubLastTurn(agentDir: string, post: string): PyDict | null {
  const spec = HUB_POST_AGENTS[post];
  if (spec === undefined) return null;
  const where = join(agentDir, "mailbox", "turns", spec[0]);
  let record: PyValue;
  try {
    if (!plainDir(where)) return null;
    const done = readdirSync(where).sort(pathOrder).reverse().map((name) => join(where, name, "result.json")).find((path) => lstatOrNull(path) !== null);
    if (done === undefined) return null;
    record = loads(pyDecodeUtf8(pyReadBytes(done)));
  } catch {
    return null; // OSError、UnicodeDecodeError、JSON 读不出：照 Python 的 (OSError, ValueError)
  }
  if (!isDict(record)) return null;
  const field = (key: string): PyValue => (record as PyDict).get(key) ?? null;
  const adapter = field("adapter");
  return new Map<string, PyValue>([
    ["at", field("finished_at")], ["adapter", adapter === "claude" ? "claude-code" : adapter], ["models", field("models")],
    ["profile", field("binding_profile")],
    ["thinking", new Map<string, PyValue>([["requested", field("effort_requested")], ["mapped", field("effort_mapped")], ["effective", field("effort_effective")]])],
    ["fallback", field("quizs_fallback")],
  ]);
}

/** kit_roles.HUB_TASK_RE：主任务的键是 T 加 3 到 6 位 ASCII 数字，整串匹配（hub letters 的 --task 也照它核）。 */
export const HUB_TASK_RE = /^T[0-9]{3,6}$/u;
/** kit_roles.HUB_TASK_FIELDS、HUB_STAGE_FIELDS：只给内核写的这几个短字段（note、fields、notes、contract 等里有自由文本与路径）。 */
const HUB_TASK_FIELDS = ["task", "slug", "title", "status", "created_at"];
const HUB_STAGE_FIELDS = ["status", "last_letter", "assigned_at", "delivered_at", "paused_at"];

const objectOf = (value: PyValue | undefined): PyDict => (isDict(value) ? value : new Map());

/**
 * kit_roles._hub_tasks（config hub status，r3 第 218 轮）：state.json 里键合 HUB_TASK_RE 的主任务，按 T 后面的数排（一样大时按键名），
 * 交回（行, 报错）。信箱、ledger 不是普通目录，state.json 不在或是链接时没有主任务；在却读不出、不是 JSON 对象、tasks 不是对象时
 * 交回报错，调用方照它报 ConfigError。
 */
export function hubStatusTasks(agentDir: string): [PyDict[], string | null] {
  const mailbox = join(agentDir, "mailbox");
  const path = join(mailbox, "ledger", "state.json");
  try {
    if (!plainDir(mailbox) || !plainDir(join(mailbox, "ledger")) || lstatOrNull(path) === null || isLinkOrJunction(path)) return [[], null];
  } catch (error) {
    return [[], `读不出 hub 的状态文件：${unreadable(path, error)}`];
  }
  let data: PyValue;
  try {
    data = loads(pyDecodeUtf8(pyReadBytes(path)));
  } catch (error) {
    if (error instanceof PyOSError) return [[], `读不出 hub 的状态文件：${path}（${error.strerror}）`];
    if (!(error instanceof PyUnicodeDecodeError || error instanceof PyJsonError)) throw error;
    data = null;
  }
  if (!isDict(data)) return [[], `hub 的状态文件不是合法的 JSON 对象：${path}`];
  const tasks = data.has("tasks") ? data.get("tasks") : new Map();
  if (!isDict(tasks)) return [[], `hub 的状态文件里的 tasks 不是对象：${path}`];
  const keys = [...tasks.keys()].filter((key): key is string => typeof key === "string" && HUB_TASK_RE.test(key));
  keys.sort((left, right) => Number(left.slice(1)) - Number(right.slice(1)) || cmpCodePoints(left, right));
  return [keys.map((key) => hubTaskRow(objectOf(tasks.get(key)))), null];
}

/** kit_roles._hub_task_row：HUB_TASK_FIELDS 与九个阶段（照 HUB_STAGES 的次序）；不是字符串的值、缺的阶段与字段都给 null。 */
function hubTaskRow(task: PyDict): PyDict {
  const stages = objectOf(task.get("stages"));
  const row = new Map<string, PyValue>(HUB_TASK_FIELDS.map((field) => [field, text(task.get(field))]));
  row.set("stages", HUB_STAGES.map(([stage, worker]) => {
    const found = objectOf(stages.get(stage));
    return new Map<string, PyValue>([["stage", stage], ["worker", worker], ...HUB_STAGE_FIELDS.map((field): [string, PyValue] => [field, text(found.get(field))])]);
  }));
  return row;
}

/** kit_roles._hub_unread：各收件人 new/ 里的信，次序照 HUB_RECIPIENTS；个数是 Python 的 int（bigint）。只数 new/：收信把信移到 cur/。 */
export function hubUnread(agentDir: string): PyDict {
  const mailbox = join(agentDir, "mailbox");
  return new Map<string, PyValue>(HUB_RECIPIENTS.map((name) => [name, BigInt(hubLetters(mailbox, name))]));
}

/** kit_roles._hub_letters：名字以 .md 结尾、不以点开头的普通文件；信箱到 new/ 的每一级都要是普通目录，不是的、看不了的记 0。 */
function hubLetters(mailbox: string, name: string): number {
  const inbox = join(mailbox, "inbox");
  const box = join(inbox, name, "new");
  try {
    if (![mailbox, inbox, join(inbox, name), box].every((folder) => plainDir(folder))) return 0;
    return readdirSync(box).filter((entry) => entry.endsWith(".md") && !entry.startsWith(".") && lstatOrNull(join(box, entry))?.isFile === true).length;
  } catch {
    return 0; // 照 Python 的 OSError：看不了的记 0
  }
}

/** kit_roles.BODY_LIMIT（config hub letters，r3 第 222 轮）：正文最多交出的码点数；与 Python 那份由 roles-commands 契约比对。 */
export const BODY_LIMIT = 16000;
/** kit_roles.HUB_LETTER_BOXES、HUB_LETTER_HEAD、HUB_LETTER_AT_RE：new/ 里的是未读；交出的键与它在头部的键；msg-id 开头的投递时刻。 */
const LETTER_BOXES = ["new", "cur"];
const LETTER_HEAD: readonly (readonly [string, string])[] = [["from", "from"], ["to", "to"], ["task_id", "task-id"], ["in_reply_to", "in-reply-to"], ["type", "type"]];
const LETTER_AT_RE = /^([0-9]{8})T([0-9]{6})/u;
const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);

/**
 * kit_roles._hub_task_letters（config hub letters，r3 第 222、227 轮）：names 里各收件人解析得出的信，次序照 letterFiles。给了 task 时只留
 * 头部的 task-id 是这个主任务（T072）或以它加 - 开头（T072-5-exec）的，T0721、T07 不算；task 是 null（只给了 --to）时不筛。
 */
export function hubTaskLetters(agentDir: string, names: readonly string[], task: string | null): PyDict[] {
  const found: PyDict[] = [];
  for (const [path, name, unread] of letterFiles(join(agentDir, "mailbox"), names)) {
    const letter = letterRow(path, name, unread);
    if (letter === null) continue;
    if (task === null || hubOfTask(letter.get("task_id"), task)) found.push(letter);
  }
  return found;
}

/** kit_roles._hub_of_task：头部的 task-id 是这个主任务或以它加 - 开头（config hub letters 的 --task、config hub reply 的 --reply-to 共用）。 */
export function hubOfTask(taskId: PyValue | undefined, task: string): boolean {
  return typeof taskId === "string" && (taskId === task || taskId.startsWith(`${task}-`));
}

/** kit_roles._hub_letter_index（config hub reply，r3 第 231 轮）：一个收件人 new/ 与 cur/ 里的信，文件名 → [路径, 未读]，规矩同 letterFiles，同名的 new 在 cur 前。 */
export function hubLetterIndex(agentDir: string, name: string): Map<string, [string, boolean]> {
  const index = new Map<string, [string, boolean]>();
  for (const [path, entry, unread] of letterFiles(join(agentDir, "mailbox"), [name])) if (!index.has(entry)) index.set(entry, [path, unread]);
  return index;
}

/** kit_roles._hub_named_letter：index 里这个文件名的信与它解析出的十个键（letterRow）；没有、解析不出的 null。 */
export function hubNamedLetter(index: ReadonlyMap<string, [string, boolean]>, fileName: string): [string, PyDict] | null {
  const found = index.get(fileName);
  if (found === undefined) return null;
  const letter = letterRow(found[0], fileName, found[1]);
  return letter === null ? null : [found[0], letter];
}

/** kit_roles._hub_letter_files：names 里各收件人的（路径, 文件名, 未读），按（文件名，收件人在 names 里的次序，new 在 cur 前）排。 */
function letterFiles(mailbox: string, names: readonly string[]): [string, string, boolean][] {
  const found: [string, number, number, string][] = [];
  names.forEach((name, rank) => {
    LETTER_BOXES.forEach((box, order) => {
      for (const entry of boxFiles(mailbox, name, box)) found.push([entry, rank, order, join(mailbox, "inbox", name, box, entry)]);
    });
  });
  found.sort((left, right) => cmpCodePoints(left[0], right[0]) || left[1] - right[1] || left[2] - right[2]);
  return found.map(([entry, , order, path]) => [path, entry, order === 0]);
}

/**
 * kit_roles._hub_box_files：一个收件人的 new/ 或 cur/ 里的信（文件名）。信箱、inbox、收件人目录与这一级都要是普通目录，信是名字以
 * 小写 .md 结尾、不以点开头的普通文件；不满足的、看不了的当作没有。
 */
function boxFiles(mailbox: string, name: string, box: string): string[] {
  const inbox = join(mailbox, "inbox");
  const folder = join(inbox, name, box);
  try {
    if (![mailbox, inbox, join(inbox, name), folder].every((level) => plainDir(level))) return [];
    return readdirSync(folder).filter((entry) => !entry.startsWith(".") && entry.endsWith(".md") && lstatOrNull(join(folder, entry))?.isFile === true);
  } catch {
    return []; // 照 Python 的 OSError：看不了的目录当作没有信
  }
}

/**
 * kit_roles._hub_letter：一封信交出的十个键。读不出、不是 UTF-8、第一行去掉首尾空白不是 ---、后面没有另一行 --- 的交回 null（跳过）。
 * 头部照 kit_hub.parse_letter，去空白照 Python 的 str.strip（JS 的 trim 认的空白不一样）；正文按码点截到 BODY_LIMIT。
 */
function letterRow(path: string, name: string, unread: boolean): PyDict | null {
  let raw: string;
  try {
    raw = pyDecodeUtf8(pyReadBytes(path));
  } catch {
    return null; // 照 Python 的 (OSError, UnicodeDecodeError)
  }
  const lines = raw.split(CR + LF).join(LF).split(LF);
  const end = lines.findIndex((line, index) => index > 0 && pyStrip(line) === "---");
  if (pyStrip(lines[0] ?? "") !== "---" || end === -1) return null;
  const meta = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    const colon = line.indexOf(":");
    if (colon !== -1) meta.set(pyStrip(line.slice(0, colon)), pyStrip(line.slice(colon + 1)));
  }
  const body = lines.slice(end + 1);
  while (body.length > 0 && pyStrip(body[body.length - 1] ?? "") === "") body.pop();
  const [kept, truncated] = cutBody(body.join(LF));
  const msgId = name.slice(0, -3);
  return new Map<string, PyValue>([
    ["msg_id", msgId], ["at", letterAt(msgId)], ...LETTER_HEAD.map(([field, key]): [string, PyValue] => [field, meta.get(key) ?? null]),
    ["unread", unread], ["body", kept], ["body_truncated", truncated],
  ]);
}

/** body[:BODY_LIMIT] 与截没截：按码点数（Python 的 str 下标），不按 UTF-16 码元数。 */
function cutBody(body: string): [string, boolean] {
  if (body.length <= BODY_LIMIT) return [body, false]; // 码元数不超过上限，码点数更不会超
  const chars = codePoints(body);
  return chars.length > BODY_LIMIT ? [chars.slice(0, BODY_LIMIT).join(""), true] : [body, false];
}

/** kit_roles._hub_letter_at：msg-id 开头的投递时刻写成 YYYY-MM-DDTHH:MM:SSZ（不核日历）；开头不是这样的给 null。 */
function letterAt(msgId: string): string | null {
  const match = LETTER_AT_RE.exec(msgId);
  if (match === null) return null;
  const day = match[1] ?? "";
  const clock = match[2] ?? "";
  return `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T${clock.slice(0, 2)}:${clock.slice(2, 4)}:${clock.slice(4)}Z`;
}

export interface RoleExecutorError {
  readonly message: string;
  readonly code: number;
}

/**
 * kit_roles.resolve_role_executor：按角色写的合同第一次建立版本记录时用的执行模型，返回（值, 错误），不抛异常（D4、D5）。
 * 值含 role、profile、runtime、adapter、active_preset、provider、model、thinking。混合期由 Python 的内核在进程内调用，
 * 两边对同一份配置必须逐字段一致（绑定解析契约）。
 */
export function resolveRoleExecutor(config: PyDict, role: PyValue): [PyDict | null, RoleExecutorError | null] {
  if (role !== "execution" && role !== "contract") return [null, { message: `executor.role 只能是 execution 或 contract：${shownValue(role)}`, code: EXIT_USAGE }];
  const errors = configErrors(config);
  if (errors.length) return [null, { message: `角色绑定的配置无效：${errors.slice(0, 3).join("；")}；先修好配置（config validate）`, code: EXIT_USAGE }];
  const binding = effectiveBinding(config, role);
  if (binding === null || binding.get("mode") !== "headless") {
    if (role === "contract" && binding !== null && binding.get("mode") === "manual") {
      return [null, { message: "contract 角色是 manual（规划审核端手写合同），合同却写了 role:contract：改绑定（config role set contract <profile>）或改合同", code: EXIT_USAGE }];
    }
    return [null, { message: `按角色写的合同需要 ${role} 角色的 headless 绑定：config role set ${role} <profile>`, code: EXIT_USAGE }];
  }
  const [, profileId, runtime, adapter, provider, model, thinking, account] = bindingTuple(config, role) as (string | null)[];
  if (adapter == null || !provider || !model) {
    return [null, { message: `${role} 角色绑定的 profile ${shownValue(profileId ?? null)} 无效：先修好配置（config validate）`, code: EXIT_USAGE }];
  }
  if (!ADAPTERS[adapter]?.headless_roles.includes(role)) {
    return [null, { message: `${role} 角色绑定到 ${adapter}（runtime ${runtime}）：这个适配器本轮没有接通 ${role}，不派遣`, code: EXIT_BLOCKED }];
  }
  const preset = config.get("active_preset");
  return [
    new Map<string, PyValue>([
      ["role", role],
      ["profile", profileId ?? null],
      ["runtime", runtime ?? null],
      ["adapter", adapter],
      ["active_preset", typeof preset === "string" ? preset : null],
      ["provider", provider],
      ["model", model],
      ["thinking", thinking ?? null],
      ["account", account ?? null],
    ]),
    null,
  ];
}
