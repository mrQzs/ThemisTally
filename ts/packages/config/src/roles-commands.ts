// kit_roles.py 的配置中心命令（迁移第 ③c 片）：runtime list|add|remove、profile show|add|edit|remove、role show|set、
// preset list|show|save|use|diff|remove。写入都经写入事务（配置锁、整份校验、D8 的确认、历史与审计）；读命令先整份校验，
// 不合法就只报错误。输出照 Python 的 print 与 "%-Ns" 逐字。runtime scan|probe、models、doctor 在 roles-probe（第 ③d 片）。
// 找仓库（kit_config._repo）放在 Python 调它的那一步：参数错与“不在 Git 仓库里”同时出现时，先报哪一个照 Python。
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { type PyOut, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { PyOSError, PyUnicodeDecodeError, pyDecodeUtf8, pyReadBytes } from "@themis/base/pyio";
import { type PyDict, PyJsonError, type PyValue, dumps, loads } from "@themis/base/pyjson";
import { ci, cmpCodePoints, pyLen, pyLower, pyStrip } from "@themis/base/pyre";
import { pyLstatStrerror } from "@themis/base/pyos";
import { pyEq } from "@themis/base/pyvalue";
import { TASK_ID_RE, secretLikePaths } from "@themis/base/secrets";
import { DEFAULT_THINKING, allowedExecutorCheck, executorClass, loadBindingRecord } from "@themis/dispatcher/executor";
import { DispatchError, EXIT_FAIL, EXIT_OK, EXIT_USAGE } from "@themis/dispatcher/repo";
import { joinPath } from "./decisions.ts";
import { resolveTargetForCommand } from "./commands.ts";
import { isGlobalRepo, resolveGlobalConfigHome } from "./global-store.ts";
import {
  DEFAULT_MATCH_ANSWERS,
  MATCH_QUESTIONNAIRE,
  type MatchAnswers,
  applyMatchRecommendationsToConfig,
  extractCandidateProfilesFromConfig,
  parseMatchAnswers,
  recommendModels,
} from "./matcher.ts";
import { HUB_TASK_RE, bindingTuple, effectiveBinding, hubLastTurn, hubStatusTasks, hubTaskLetters, hubUnread } from "./roles-binding.ts";
import {
  ADAPTERS, HUB_BINDING_KEYS, HUB_DEFAULTS, HUB_POSTS, HUB_POST_ADAPTERS, HUB_RECIPIENTS, HUB_STAGES, HUB_TURN_LIMITS, QUIZS_TURN_BUDGETS, QUIZS_VIEW_BUDGETS, QUIZS_VIEW_POSTS,
  QUIZS_DRAFT_TOOLS, QUIZS_WORKTREE_BUDGETS, QUIZS_WORKTREE_POSTS, ROLES,
  adapterOf, entries, hubBinding, hubSide, idOk, shownValue,
} from "./roles-check.ts";
import { hubReportStages, hubReports, hubReportsExist, printHubReports } from "./roles-reports.ts";
import { LOCAL_NAME, LOCAL_REL, type LocalRepo, checkLocal, lexists, localErrors, readLocal, runtimeCommand, shownCommand } from "./roles-local.ts";
import { type ConfigTransaction, type WriteContext, withConfigTransaction, withConfigTransactions } from "./transaction.ts";
import { ConfigError, loadConfig, validateConfig } from "./validate.ts";

/** 转交来的参数（argparse 的 Namespace）。runtime add 的 --command 在 Namespace 里与子命令同名，转交时叫 command_option。 */
export interface RolesArgs {
  readonly command: readonly string[];
  readonly repo?: string | null;
  readonly global?: boolean;
  readonly json?: boolean;
  readonly yes?: boolean;
  readonly force?: boolean;
  readonly runtime_id?: string;
  readonly adapter?: string;
  readonly command_option?: string | null;
  readonly profile_id?: string | null;
  readonly runtime?: string | null;
  readonly model?: string | null;
  readonly thinking?: string | null;
  readonly credential_env?: string[] | null;
  readonly account?: string | null;
  readonly role?: string;
  readonly target?: string;
  /** role match / role apply-all options */
  readonly answers?: string | null;
  readonly scope?: string | null;
  readonly include_all_dispatcher?: boolean;
  readonly apply?: boolean;
  /** hub set|unset 的岗位、profile 与替补 */
  readonly post?: string;
  readonly profile?: string;
  readonly fallback?: string | null;
  /** hub letters 的 --task（主任务号）、--to（收件人）、--unread 与 --last（argparse 交来的原样字符串），r3 第 222、227 轮 */
  readonly task?: string | null;
  readonly to?: string | null;
  readonly unread?: boolean;
  readonly last?: string | null;
  /** hub reply 的选项（r3 第 231 轮）：--reply-to、--body-b64（原样字符串）、--decision、--no-decision、--rework、--carry、--facts-checked，加预览与令牌 */
  readonly reply_to?: string;
  readonly body_b64?: string;
  readonly decision?: boolean;
  readonly no_decision?: boolean;
  readonly rework?: string | null;
  readonly carry?: string | null;
  readonly facts_checked?: boolean;
  readonly dry_run?: boolean;
  readonly expect_state?: string | null;
  /** hub budget 的 --attempts（argparse 的 int）与 --reason-b64（原样字符串），r3 第 234 轮；hub stop 只用 --task、--body-b64 与预览、令牌 */
  readonly attempts?: bigint | number;
  readonly reason_b64?: string;
  /** hub recheck 的 --attempt（attempt 的目录名，没给是 null），r3 第 239 轮 */
  readonly attempt?: string | null;
  /** hub reports 的 --stage（阶段的全名，没给是 null），r3 第 240 轮 */
  readonly stage?: string | null;
  /** 启动器的 context：hub budget 与 hub recheck 另带 executable（pi_dispatch.TS_CONFIG_PYTHON：追加、重新核验时跑调度器用的 Python） */
  readonly context?: { readonly executable?: unknown };
  readonly host?: string | null;
  readonly cadence_seconds?: bigint | number | null;
  readonly name?: string;
  readonly description?: string | null;
  readonly roles?: string | null;
  readonly a?: string;
  readonly b?: string;
  /** runtime scan --add */
  readonly add?: boolean;
  /** doctor --record TASK.vN */
  readonly record?: string | null;
}

/**
 * config hub metrics（r3 第 228 轮）与 config hub turns（第 236 轮）要的 hub 统计：hub 包依赖 config，config 不能反过来引它，由启动器（@themis/cli）
 * 交来 @themis/hub 的 HUB_METRICS_SOURCE。repoRoot 是找到的仓库根。
 */
export interface HubMetricsSource {
  /** kit_hub.hub_metrics：hub-metrics.v1 的汇总 */
  readonly summary: (repoRoot: string) => PyDict;
  /** kit_hub.print_metrics：kit_hub.py metrics 的文字表 */
  readonly table: (repoRoot: string, out: PyOut) => void;
  /** kit_hub.hub_turns：hub-turns.v1（task 已核过，last 是 null 或 1 到 1000） */
  readonly turns: (repoRoot: string, task: string, last: bigint | null) => PyDict;
  /** kit_hub.print_turns：hub-turns.v1 的文字表 */
  readonly printTurns: (payload: PyDict, out: PyOut) => void;
}

export interface RolesEnv {
  readonly args: RolesArgs;
  readonly out: PyOut;
  /** kit_config._repo 加上 kit 与等锁的秒数。 */
  readonly open: () => WriteContext;
  /** 只有 config hub metrics 与 config hub turns 用到；启动器只在这两条命令上交来，别的时候是 null */
  readonly hubMetrics: HubMetricsSource | null;
}

/**
 * config hub reply（r3 第 231 轮）：校验与落信是 hub 包的 ownerLetter、ownerSend（kit_hub.py send 用的同一份），config 引不到它们，由启动器交来
 * @themis/hub 的 hubReply（kit_roles.cmd_hub_reply 的 TS 一份）。第 234 轮的 config hub stop、config hub budget 同样由启动器交来 hubStop、hubBudget。
 */
export type HubReplyCommand = (env: RolesEnv) => Promise<number>;

const MODE_WORDS = ["manual", "disabled", "interactive_host"];

const isDict = (value: PyValue | undefined): value is PyDict => value instanceof Map;
export const text = (value: PyValue | undefined): string => pyStrValue(value ?? null);
const json = (value: PyValue): string => dumps(value, { ensureAscii: false });
/** "%-Ns"：按码点补齐。 */
export const padRight = (value: string, width: number): string => value + " ".repeat(Math.max(0, width - pyLen(value)));
/** json.loads(json.dumps(value))。 */
const deepCopy = (value: PyValue): PyValue => loads(dumps(value));

export function printJson(out: PyOut, payload: PyValue): number {
  out.print(dumps(payload, { ensureAscii: false, indent: 2 }));
  return EXIT_OK;
}

/** _open：读命令的开头先整份校验；不合法就只报错误、退出 1，不显示取值、不解析命令。 */
export function openChecked(env: RolesEnv): { ctx: WriteContext; config: PyDict } {
  const ctx = env.open();
  const config = loadConfig(ctx.repo);
  const errors = validateConfig(config, ctx.repo, ctx.kit);
  if (errors.length) throw new ConfigError(`配置无效，先修好（config validate）：${errors.slice(0, 5).join("；")}`);
  return { ctx, config };
}

/** 配置里一个对象键：缺省或 null 是空对象，其他类型报错。 */
export function mapping(config: PyDict, key: string): PyDict {
  const value = config.get(key) ?? null;
  if (value === null) return new Map();
  if (!isDict(value)) throw new ConfigError(`${key} 不是对象：先修好配置（config validate）`);
  return value;
}

// --- runtime -------------------------------------------------------------------------------------

function runtimeList(env: RolesEnv): number {
  const { ctx, config } = openChecked(env);
  const rows = entries(mapping(config, "runtimes")).map(([runtimeId, spec]) => {
    const { command, source, lines } = runtimeCommand(ctx.repo, config, runtimeId);
    return new Map<string, PyValue>([
      ["id", runtimeId],
      ["adapter", isDict(spec) ? (spec.get("adapter") ?? null) : null],
      ["source", source],
      ["command", shownCommand(command)],
      ["notes", lines],
    ]);
  });
  if (env.args.json) return printJson(env.out, new Map([["runtimes", rows]]));
  if (!rows.length) env.out.print("还没有登记 runtime：config runtime scan --add，或 config runtime add <id> --adapter <适配器>");
  for (const row of rows) {
    const command = row.get("command") as string[] | null;
    env.out.print(`${padRight(text(row.get("id")), 16)} ${padRight(text(row.get("adapter")), 12)} ${padRight(text(row.get("source")), 8)} ${command ? command.join(" ") : "（找不到命令）"}`);
    for (const line of row.get("notes") as string[]) env.out.print(`  ${line}`);
  }
  return EXIT_OK;
}

/** --command 的值：非空的 JSON 字符串数组，不含疑似凭据（嵌套太深的 RecursionError 照抛）。 */
function parseCommand(value: string): string[] {
  let parsed: PyValue = null;
  try {
    parsed = loads(value);
  } catch (error) {
    if (!(error instanceof PyJsonError) || error.kind === "RecursionError") throw error;
  }
  if (!Array.isArray(parsed) || !parsed.length || !parsed.every((part) => typeof part === "string" && part !== "")) {
    throw new ConfigError('--command 必须是非空的 JSON 字符串数组，例如 ["/usr/local/bin/quizs"]', EXIT_USAGE);
  }
  if (secretLikePaths(parsed).length) throw new ConfigError("--command 里有疑似凭据：命令里不写凭据，凭据用 config secret set 存", EXIT_USAGE);
  return parsed as string[];
}

/**
 * 写（command 为 null 时删）本机文件里 runtime 的命令：写之前做同样的三项检查，形状与凭据前后各查一次；经写入事务（resource
 * local，历史只存哈希），与配置那一步在同一把锁里。返回是否有变化。
 */
function writeLocal(repo: LocalRepo, open: (resource: string) => ConfigTransaction, runtimeId: string, command: string[] | null): boolean {
  const problems = checkLocal(repo);
  if (problems.length) throw new ConfigError(problems.join("；"));
  const txn = open("local");
  const data = txn.config;
  const before = data.size ? localErrors(data) : [];
  if (before.length) throw new ConfigError(`${before.join("；")}：先修好本机文件`);
  const runtimes = new Map(data.has("runtimes") ? (data.get("runtimes") as PyDict) : new Map());
  if (command === null) {
    if (!runtimes.has(runtimeId)) return false;
    runtimes.delete(runtimeId);
  } else {
    runtimes.set(runtimeId, new Map([["command", [...command]]]));
  }
  const after = new Map(data);
  after.set("runtimes", runtimes);
  const errors = localErrors(after);
  if (errors.length) throw new ConfigError(errors.join("；"));
  return txn.publish(after);
}

function runtimeAdd(env: RolesEnv): number {
  const { args, out } = env;
  const ctx = env.open();
  const runtimeId = args.runtime_id as string;
  const adapter = args.adapter as string;
  if (!idOk(runtimeId)) throw new ConfigError(`runtime ID 不合法（小写字母、数字与连字符）：${shownValue(runtimeId)}`, EXIT_USAGE);
  if (!Object.hasOwn(ADAPTERS, adapter)) throw new ConfigError(`--adapter 必须是 ${Object.keys(ADAPTERS).join("、")} 之一`, EXIT_USAGE);
  const command = args.command_option != null ? parseCommand(args.command_option) : null;
  const resources = command !== null ? ["config", "local"] : ["config"];
  withConfigTransactions(ctx, "runtime.add", runtimeId, { confirm: Boolean(args.yes), resources }, (open) => {
    const txn = open("config");
    const config = txn.config;
    const runtimes = new Map(mapping(config, "runtimes"));
    const current = runtimes.get(runtimeId);
    if (isDict(current) && !pyEq(current.get("adapter") ?? null, adapter) && !args.force) {
      throw new ConfigError(`runtime ${runtimeId} 已登记为 ${shownValue(current.get("adapter") ?? null)}；改 adapter 要加 --force`);
    }
    // 原有的说明键留着，adapter 放在它们之后
    const spec: PyDict = new Map(isDict(current) ? [...current].filter(([key]) => String(key).startsWith("_")) : []);
    spec.set("adapter", adapter);
    runtimes.set(runtimeId, spec);
    config.set("runtimes", runtimes);
    const changed = txn.publish(config);
    out.print(`${changed ? "已登记" : "没有变化："} runtime ${runtimeId}（adapter ${adapter}）`);
    if (command !== null) {
      writeLocal(ctx.repo, open, runtimeId, command);
      out.print(`命令写进了 ${isGlobalRepo(ctx.repo) ? LOCAL_NAME : LOCAL_REL}（本机文件，不进提交）`);
    }
  });
  return EXIT_OK;
}

function runtimeRemove(env: RolesEnv): number {
  const { args, out } = env;
  const ctx = env.open();
  const runtimeId = args.runtime_id as string;
  withConfigTransactions(ctx, "runtime.remove", runtimeId, { confirm: Boolean(args.yes) }, (open) => {
    const txn = open("config");
    const config = txn.config;
    const runtimes = new Map(mapping(config, "runtimes"));
    if (!runtimes.has(runtimeId) || runtimeId.startsWith("_")) throw new ConfigError(`没有登记 runtime ${shownValue(runtimeId)}`);
    const users = entries(mapping(config, "profiles"))
      .filter(([, spec]) => isDict(spec) && pyEq(spec.get("runtime") ?? null, runtimeId))
      .map(([profileId]) => profileId);
    if (users.length) throw new ConfigError(`runtime ${runtimeId} 被 profile ${users.join("、")} 引用：先改或删这些 profile`);
    runtimes.delete(runtimeId);
    if (runtimes.size) config.set("runtimes", runtimes);
    else config.delete("runtimes");
    txn.publish(config);
    out.print(`已删除 runtime ${runtimeId}`);
    let exists: boolean;
    const localLabel = isGlobalRepo(ctx.repo) ? LOCAL_NAME : LOCAL_REL;
    try {
      exists = lexists(joinPath(ctx.repo.agentDir, LOCAL_NAME));
    } catch (error) {
      throw new ConfigError(`${localLabel} 看不了（${pyLstatStrerror(error)}）：其中 ${runtimeId} 的命令没有删`);
    }
    if (!exists) return;
    const { commands, errors } = readLocal(ctx.repo, config);
    if (errors.length) throw new ConfigError(`${errors.join("；")}：其中 ${runtimeId} 的命令没有删`);
    if (commands?.has(runtimeId) && writeLocal(ctx.repo, open, runtimeId, null)) out.print(`也删去了 ${localLabel} 里的命令`);
  });
  return EXIT_OK;
}

// --- profile -------------------------------------------------------------------------------------

function splitModel(value: string): [string, string] {
  const slash = value.indexOf("/");
  const provider = slash < 0 ? value : value.slice(0, slash);
  const model = slash < 0 ? "" : value.slice(slash + 1);
  if (!provider || !model) throw new ConfigError(`--model 写成 <provider>/<模型 ID>：${shownValue(value)}`, EXIT_USAGE);
  return [provider, model];
}

function profileShow(env: RolesEnv): number {
  const { config } = openChecked(env);
  const wanted = env.args.profile_id ?? null;
  const items = entries(mapping(config, "profiles")).filter(([profileId]) => wanted === null || profileId === wanted);
  if (wanted !== null && !items.length) throw new ConfigError(`没有 profile ${shownValue(wanted)}`);
  const rows = items.map(([profileId, raw]) => {
    const spec: PyDict = isDict(raw) ? raw : new Map();
    const model = isDict(spec.get("model")) ? (spec.get("model") as PyDict) : new Map();
    const options = isDict(spec.get("options")) ? (spec.get("options") as PyDict) : new Map();
    return new Map<string, PyValue>([
      ["id", profileId],
      ["runtime", spec.get("runtime") ?? null],
      ["adapter", adapterOf(config, spec.get("runtime"))],
      ["provider", model.get("provider") ?? null],
      ["model", model.get("id") ?? null],
      ["options", options],
      ["credential_env", spec.has("credential_env") ? (spec.get("credential_env") as PyValue) : []],
      ["account", spec.get("account") ?? null],
    ]);
  });
  if (env.args.json) return printJson(env.out, new Map([["profiles", rows]]));
  if (!rows.length) env.out.print("还没有 profile：config profile add <id> --runtime <r> --model <provider/模型>");
  for (const row of rows) {
    const options = row.get("options") as PyDict;
    const adapter = row.get("adapter") as string | null;
    const thinking = options.has("thinking") ? (options.get("thinking") as PyValue) : adapter === "quizs" ? DEFAULT_THINKING : null;
    const credentials = (row.get("credential_env") as PyValue[]).map((name) => text(name)).join("、");
    const account = row.get("account");
    env.out.print(
      `${padRight(text(row.get("id")), 16)} runtime ${text(row.get("runtime"))}（${adapter || "未登记"}）  ${text(row.get("provider"))}/${text(row.get("model"))}` +
        `${pyTruthy(thinking) ? ` · thinking ${text(thinking)}` : ""}${typeof account === "string" && account ? ` · 账号 ${account}` : ""}  凭据变量 ${credentials || "无"}`,
    );
  }
  return EXIT_OK;
}

function profileAdd(env: RolesEnv): number {
  const { args, out } = env;
  const ctx = env.open();
  const profileId = args.profile_id as string;
  if (!idOk(profileId)) throw new ConfigError(`profile ID 不合法（小写字母、数字与连字符）：${shownValue(profileId)}`, EXIT_USAGE);
  const [provider, model] = splitModel(args.model as string);
  withConfigTransaction(ctx, "profile.add", profileId, { confirm: Boolean(args.yes) }, (txn) => {
    const config = txn.config;
    const profiles = new Map(mapping(config, "profiles"));
    if (profiles.has(profileId)) throw new ConfigError(`profile ${profileId} 已存在：改用 config profile edit`);
    const spec: PyDict = new Map<string, PyValue>([
      ["runtime", args.runtime ?? null],
      ["model", new Map([["provider", provider], ["id", model]])],
    ]);
    if (args.thinking != null) spec.set("options", new Map([["thinking", args.thinking]]));
    if (args.credential_env?.length) spec.set("credential_env", [...args.credential_env]);
    if (args.account != null && args.account !== "") spec.set("account", args.account);
    profiles.set(profileId, spec);
    config.set("profiles", profiles);
    txn.publish(config); // 整份校验（D1）；不运行任何 CLI（M9）
  });
  out.print(`已添加 profile ${profileId}`);
  return EXIT_OK;
}

function profileEdit(env: RolesEnv): number {
  const { args, out } = env;
  if (args.model == null && args.thinking == null && args.credential_env == null && args.runtime == null && args.account == null) {
    throw new ConfigError("profile edit 至少给一项：--model、--thinking、--credential-env、--runtime 或 --account", EXIT_USAGE);
  }
  const ctx = env.open();
  const profileId = args.profile_id as string;
  const changed = withConfigTransaction(ctx, "profile.edit", profileId, { confirm: Boolean(args.yes) }, (txn) => {
    const config = txn.config;
    const profiles = new Map(mapping(config, "profiles"));
    const current = profiles.get(profileId);
    if (!isDict(current) || profileId.startsWith("_")) throw new ConfigError(`没有 profile ${shownValue(profileId)}`);
    const spec = deepCopy(current) as PyDict;
    if (args.runtime != null) spec.set("runtime", args.runtime);
    if (args.model != null) {
      const [provider, model] = splitModel(args.model);
      spec.set("model", new Map([["provider", provider], ["id", model]]));
    }
    if (args.thinking != null) {
      const options = new Map(isDict(spec.get("options")) ? (spec.get("options") as PyDict) : new Map());
      options.set("thinking", args.thinking);
      spec.set("options", options);
    }
    if (args.credential_env != null) spec.set("credential_env", [...args.credential_env]);
    if (args.account !== undefined && args.account !== null) {
      if (args.account === "") spec.delete("account");
      else spec.set("account", args.account);
    }
    profiles.set(profileId, spec);
    config.set("profiles", profiles);
    return txn.publish(config); // 非法的修改整份校验不过，不写（M4）；改变生效绑定时按 D8 要确认
  });
  out.print(`${changed ? "已修改" : "没有变化："} profile ${profileId}`);
  return EXIT_OK;
}

/** 引用这个 profile 的角色绑定与方案里的绑定。 */
function profileUsers(config: PyDict, profileId: string): string[] {
  const users = entries(mapping(config, "roles"))
    .filter(([, binding]) => isDict(binding) && pyEq(binding.get("profile") ?? null, profileId))
    .map(([role]) => `roles.${role}`);
  for (const [post, binding] of entries(mapping(config, "hub_roles"))) {
    for (const field of HUB_BINDING_KEYS) {
      if (isDict(binding) && pyEq(binding.get(field) ?? null, profileId)) users.push(`hub_roles.${post}.${field}`);
    }
  }
  for (const [name, spec] of entries(mapping(config, "presets"))) {
    const roles = isDict(spec) && isDict(spec.get("roles")) ? (spec.get("roles") as PyDict) : new Map();
    for (const [role, binding] of entries(roles)) {
      if (isDict(binding) && pyEq(binding.get("profile") ?? null, profileId)) users.push(`presets.${name}.roles.${role}`);
    }
  }
  return users;
}

function profileRemove(env: RolesEnv): number {
  const { args, out } = env;
  const ctx = env.open();
  const profileId = args.profile_id as string;
  withConfigTransaction(ctx, "profile.remove", profileId, { confirm: Boolean(args.yes) }, (txn) => {
    const config = txn.config;
    const profiles = new Map(mapping(config, "profiles"));
    if (!profiles.has(profileId) || profileId.startsWith("_")) throw new ConfigError(`没有 profile ${shownValue(profileId)}`);
    const users = profileUsers(config, profileId);
    if (users.length) throw new ConfigError(`profile ${profileId} 被 ${users.join("、")} 引用：先改这些绑定或方案`);
    profiles.delete(profileId);
    if (profiles.size) config.set("profiles", profiles);
    else config.delete("profiles");
    txn.publish(config);
  });
  out.print(`已删除 profile ${profileId}`);
  return EXIT_OK;
}

// --- role ----------------------------------------------------------------------------------------

function activePreset(config: PyDict): string | null {
  const active = config.get("active_preset");
  return typeof active === "string" ? active : null;
}

export function roleRows(config: PyDict): PyDict[] {
  const explicit = mapping(config, "roles");
  const active = activePreset(config);
  const presets = mapping(config, "presets");
  const spec = active ? presets.get(active) : undefined;
  const listed = isDict(spec) ? (spec.has("roles") ? spec.get("roles") : new Map()) : new Map();
  const presetRoles: PyDict = isDict(listed) ? listed : new Map();
  return ROLES.map((role) => {
    const binding = effectiveBinding(config, role);
    const row = new Map<string, PyValue>([
      ["role", role],
      ["explicit", explicit.has(role)],
      ["binding", binding],
      ["differs_from_preset", presetRoles.has(role) && !pyEq(presetRoles.get(role) ?? null, explicit.get(role) ?? null)],
    ]);
    if (binding !== null && binding.get("mode") === "headless") {
      const [, profileId, runtime, adapter, provider, model, thinking, account] = bindingTuple(config, role) as (string | null)[];
      row.set("profile", profileId ?? null);
      row.set("runtime", runtime ?? null);
      row.set("adapter", adapter ?? null);
      row.set("provider", provider ?? null);
      row.set("model", model ?? null);
      row.set("thinking", thinking ?? null);
      row.set("account", account ?? null);
      row.set("connected", adapter != null && Boolean(ADAPTERS[adapter]?.headless_roles.includes(role)));
    }
    return row;
  });
}

export function roleText(row: PyDict): string {
  const binding = row.get("binding");
  if (!isDict(binding)) return `由合同决定（没有写 roles.${text(row.get("role"))}）`;
  const mode = binding.get("mode") ?? null;
  if (mode === "headless") {
    return (
      `headless · profile ${text(row.get("profile"))}（runtime ${text(row.get("runtime"))}，${(row.get("adapter") as string | null) || "未登记"}）` +
      `${text(row.get("provider"))}/${text(row.get("model"))} · thinking ${text(row.get("thinking"))}${row.get("connected") ? "" : " · 本轮未接通"}`
    );
  }
  if (mode === "interactive_host") {
    const host = binding.get("host") ?? null;
    return `interactive_host${pyTruthy(host) ? ` · ${text(host)}` : ""}（交互宿主的模型不由 Themis 切换）`;
  }
  return text(mode);
}

function roleShow(env: RolesEnv): number {
  const { config } = openChecked(env);
  const rows = roleRows(config);
  const active = activePreset(config);
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["active_preset", active], ["roles", rows]]));
  env.out.print(`当前方案：${active || "无"}`);
  for (const row of rows) {
    env.out.print(`${padRight(text(row.get("role")), 16)} ${roleText(row)}${row.get("differs_from_preset") ? `  ← 与方案 ${text(active)} 不一致` : ""}`);
  }
  return EXIT_OK;
}

/** role set 之后的提示（不阻止写入）：适配器本轮没有接通这个角色；执行模型不在 allowed_executors 里。 */
function bindingWarnings(config: PyDict, role: string): string[] {
  const binding = effectiveBinding(config, role);
  if (binding === null || binding.get("mode") !== "headless") return [];
  const [, profileId, , adapter, provider, model, thinking] = bindingTuple(config, role) as (string | null)[];
  const warnings: string[] = [];
  if (adapter == null || !ADAPTERS[adapter]?.headless_roles.includes(role)) {
    warnings.push(`${role} 绑定到 ${adapter || "未登记的 runtime"}：这个适配器本轮没有接通 ${role}，按角色写的合同不会派遣`);
  }
  // 与内核同一个判定（闸二总复核 S3）
  const problem = role === "execution" || role === "contract" ? allowedExecutorCheck(config, provider ?? null, model ?? null, thinking ?? null) : null;
  if (problem !== null && problem[0] === "missing") {
    warnings.push(`profile ${text(profileId)} 的 ${text(provider)}/${text(model)} 不在 allowed_executors 里，prepare 会拒绝`);
  } else if (problem !== null) {
    warnings.push(`allowed_executors 把 ${text(provider)}/${text(model)} 的思考级别固定为 ${text(problem[1])}，profile ${text(profileId)} 是 ${text(thinking)}，prepare 会拒绝`);
  }
  return warnings;
}

function roleBinding(args: RolesArgs): PyDict {
  const role = args.role as string;
  const target = args.target as string;
  if (MODE_WORDS.includes(target)) {
    const binding: PyDict = new Map([["mode", target]]);
    if (args.host != null) {
      if (target !== "interactive_host") throw new ConfigError("--host 只用于 interactive_host", EXIT_USAGE);
      binding.set("host", args.host);
    }
    if (args.cadence_seconds != null) throw new ConfigError("--cadence-seconds 只用于 scheduler_agent 的 headless 绑定", EXIT_USAGE);
    return binding;
  }
  if (args.host != null) throw new ConfigError("--host 只用于 interactive_host", EXIT_USAGE);
  const binding: PyDict = new Map([["mode", "headless"], ["profile", target]]);
  if (args.cadence_seconds != null) {
    if (role !== "scheduler_agent") throw new ConfigError("--cadence-seconds 只用于 scheduler_agent", EXIT_USAGE);
    binding.set("cadence_seconds", BigInt(args.cadence_seconds));
  }
  return binding;
}

function roleSet(env: RolesEnv): number {
  const { args, out } = env;
  const role = args.role as string;
  if (!ROLES.includes(role)) throw new ConfigError(`角色只能是 ${ROLES.join("、")} 之一`, EXIT_USAGE);
  const binding = roleBinding(args);
  const ctx = env.open();
  let config: PyDict = new Map();
  const changed = withConfigTransaction(ctx, "role.set", role, { confirm: Boolean(args.yes) }, (txn) => {
    config = txn.config;
    const roles = new Map(mapping(config, "roles"));
    roles.set(role, binding);
    config.set("roles", roles);
    return txn.publish(config); // 模式与角色是否相配、profile 是否登记都在整份校验里（D1）
  });
  out.print(`${changed ? "已设置" : "没有变化："} roles.${role} = ${json(binding)}`);
  for (const warning of bindingWarnings(config, role)) out.print(`WARN  ${warning}`);
  return EXIT_OK;
}

// --- preset --------------------------------------------------------------------------------------

/** 方案里列出的 {角色: 绑定}；没有这个方案（或它的 roles 不是对象）报错。 */
function presetRoles(presets: PyDict, name: string): Map<string, PyValue> {
  const spec = name.startsWith("_") ? null : (presets.get(name) ?? null);
  if (!isDict(spec) || !isDict(spec.get("roles"))) throw new ConfigError(`没有方案 ${shownValue(name)}`);
  return new Map(entries(spec.get("roles") as PyDict));
}

// --- hub（七端的岗位绑定，r3 第 154 轮）------------------------------------------------------------

export function hubRows(config: PyDict, agentDir: string): PyDict[] {
  return HUB_POSTS.map((post) => {
    const binding = hubBinding(config, post);
    const row = new Map<string, PyValue>([
      ["post", post],
      ["source", binding === null ? "default" : "config"],
      ["allowed_adapters", [...(HUB_POST_ADAPTERS[post] ?? [])]],
    ]);
    const preset = HUB_DEFAULTS[post];
    if (binding !== null) {
      for (const [key, value] of binding) row.set(key as string, value);
    } else if (preset !== undefined) {
      row.set("adapter", preset.adapter);
      row.set("provider", preset.provider);
      row.set("model", preset.model);
      row.set("thinking", preset.thinking);
      row.set("fallback", preset.fallback === null ? null : new Map<string, PyValue>([
        ["adapter", preset.fallback.adapter],
        ["provider", preset.fallback.provider],
        ["model", preset.fallback.model],
        ["thinking", preset.fallback.thinking],
      ]));
      row.set("profile", null);
      row.set("runtime", null);
      row.set("account", null);
    }
    row.set("turn", hubTurn(post, row.get("adapter") ?? null));
    row.set("last_turn", hubLastTurn(agentDir, post));
    return row;
  });
}

/** kit_roles._hub_turn：这个岗位一回合拿到的（模型配置 §6 第二条，r3 第 168 轮）：时限、工具面，绑在 quizs 上时还有每回合的预算。执行端是 null。 */
function hubTurn(post: string, adapter: PyValue): PyDict | null {
  const limits = HUB_TURN_LIMITS[post];
  if (limits === undefined) return null;
  // r3 第 200 轮：门禁端在 quizs 上走工作区模式，预算是工作区那一份
  const table = QUIZS_WORKTREE_POSTS.includes(post) ? QUIZS_WORKTREE_BUDGETS : QUIZS_VIEW_POSTS.includes(post) ? QUIZS_VIEW_BUDGETS : QUIZS_TURN_BUDGETS;
  const budgets = adapter === "quizs" ? new Map<string, PyValue>(table) : null;
  const extra = adapter === "quizs" ? (QUIZS_DRAFT_TOOLS[post] ?? []) : []; // 第 241 轮：合同端在 quizs 上另有 edit、write
  return new Map<string, PyValue>([["timeout_seconds", limits[0]], ["tools", [...limits[1], ...extra]], ["budgets", budgets]]);
}

function hubOne(spec: PyDict): string {
  const provider = spec.get("provider") ?? null;
  const model = pyTruthy(provider) ? `${text(provider)}/${text(spec.get("model"))}` : text(spec.get("model"));
  const profile = spec.get("profile") ?? null;
  const named = pyTruthy(profile) ? `profile ${text(profile)}，` : "";
  const adapter = spec.get("adapter") ?? null;
  return `${named}${pyTruthy(adapter) ? text(adapter) : "未登记"} ${model} · thinking ${text(spec.get("thinking"))}`;
}

export function hubText(row: PyDict): string {
  const fallback = row.get("fallback");
  const shown = hubOne(row) + (isDict(fallback) && fallback.size > 0 ? `；替补 ${hubOne(fallback)}` : "");
  return shown + (row.get("source") === "config" ? "" : "（内核缺省）");
}

function hubShow(env: RolesEnv): number {
  const { ctx, config } = openChecked(env);
  const rows = hubRows(config, ctx.repo.agentDir);
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["posts", rows]]));
  for (const row of rows) env.out.print(`${padRight(text(row.get("post")), 12)} ${hubText(row)}`);
  return EXIT_OK;
}

const HUB_STATUS_SCHEMA = "hub-status.v1";

/** kit_roles._hub_status（r3 第 218 轮）：hub 的主任务、各阶段与各收件人的未读；只读信箱的 state.json 与各 new/ 目录，不读配置、不拿锁。 */
function hubStatus(env: RolesEnv): number {
  const ctx = env.open();
  if (isGlobalRepo(ctx.repo)) throw new ConfigError("hub status 仅在 Git 仓库中可用（当前为全局配置模式）", EXIT_USAGE);
  const agentDir = ctx.repo.agentDir;
  const [tasks, problem] = hubStatusTasks(agentDir);
  if (problem !== null) throw new ConfigError(problem);
  const unread = hubUnread(agentDir);
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["schema_version", HUB_STATUS_SCHEMA], ["tasks", tasks], ["unread", unread]]));
  for (const task of tasks) env.out.print(hubTaskLine(task));
  const waiting = [...unread].filter(([, count]) => count !== 0n).map(([name, count]) => `${text(name)} ${text(count)}`);
  env.out.print(`未读：${waiting.join("、") || "无"}`);
  return EXIT_OK;
}

/** kit_roles._hub_task_line：“T071 <slug>（<status>）”接九个阶段的“阶段名 状态”，都用“ · ”隔开，null 写成 -。 */
function hubTaskLine(task: PyDict): string {
  const shown = (value: PyValue | undefined): string => (typeof value === "string" ? value : "-");
  const stages = (task.get("stages") as PyDict[]).map((stage) => `${shown(stage.get("stage"))} ${shown(stage.get("status"))}`);
  return [`${shown(task.get("task"))} ${shown(task.get("slug"))}（${shown(task.get("status"))}）`, ...stages].join(" · ");
}

const HUB_LETTERS_SCHEMA = "hub-letters.v1";
/** kit_roles.HUB_INBOX_SCHEMA、HUB_LAST_MAX、HUB_LAST_RE（r3 第 227 轮）：给了 --to 时的输出；--last 的上限与写法（整串是 ASCII 十进制数字）。 */
const HUB_INBOX_SCHEMA = "hub-inbox.v1";
const HUB_LAST_MAX = 1000;
const HUB_LAST_RE = /^[0-9]+$/u;

/**
 * kit_roles._hub_letter_list（r3 第 222、227 轮）：--task 给一个主任务的信件往来，--to 给一个收件人的信，两个都给取交集；只读各收件人的
 * new/ 与 cur/，不读配置、不拿锁、不移动信。
 */
function hubLetterList(env: RolesEnv): number {
  const { task, to, last } = hubLettersArgs(env.args);
  if (resolveTargetForCommand(env.args).mode === "global") throw new ConfigError("hub letters 仅在 Git 仓库中可用（当前为全局配置模式）", EXIT_USAGE);
  const agentDir = env.open().repo.agentDir;
  if (to !== null) return hubInbox(env, agentDir, to, task, last);
  const letters = hubTaskLetters(agentDir, HUB_RECIPIENTS, task);
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["schema_version", HUB_LETTERS_SCHEMA], ["task", task], ["letters", letters]]));
  for (const letter of letters) env.out.print(hubLetterLine(letter));
  if (letters.length === 0) env.out.print(`没有 ${task} 的信`);
  return EXIT_OK;
}

/**
 * kit_roles._hub_inbox（r3 第 227 轮，站主收件箱）：这个收件人 new/ 与 cur/ 里解析得出的信（给了 --task 再照同一条规则筛）是匹配的信，
 * total 与 unread 数的是它们；--unread 再只留未读，--last 再只留最后 N 封（最新的 N 封，仍按时间先后交出）。个数是 Python 的 int（bigint）。
 */
function hubInbox(env: RolesEnv, agentDir: string, to: string, task: string | null, last: bigint | null): number {
  const matched = hubTaskLetters(agentDir, [to], task);
  const unread = matched.filter((letter) => letter.get("unread") === true).length;
  let letters = matched.filter((letter) => letter.get("unread") === true || env.args.unread !== true);
  if (last !== null) letters = letters.slice(-Number(last));
  if (env.args.json) {
    return printJson(env.out, new Map<string, PyValue>([
      ["schema_version", HUB_INBOX_SCHEMA], ["to", to], ["task", task], ["unread_only", env.args.unread === true], ["last", last],
      ["total", BigInt(matched.length)], ["unread", BigInt(unread)], ["letters", letters],
    ]));
  }
  for (const letter of letters) env.out.print(hubLetterLine(letter));
  env.out.print(`${to}：共 ${matched.length} 封，未读 ${unread} 封`);
  return EXIT_OK;
}

/**
 * kit_roles._hub_metrics（r3 第 228 轮，界面的“用量按工人”）：hub 各工人、各主任务的回合用量与执行端的 attempt。统计用 hub 包的 turnMetrics、
 * execMetrics，--json 交 hubMetrics 的汇总，文字照 printMetrics 的表，不另写一份；只读回合记录与账本，不读配置、不拿锁。
 */
function hubMetrics(env: RolesEnv): number {
  const ctx = env.open();
  if (isGlobalRepo(ctx.repo)) throw new ConfigError("hub metrics 仅在 Git 仓库中可用（当前为全局配置模式）", EXIT_USAGE);
  const root = ctx.repo.root;
  if (env.hubMetrics === null) throw new ConfigError("内部错误：启动器没有交来 hub 的回合统计（config hub metrics）");
  if (env.args.json) return printJson(env.out, env.hubMetrics.summary(root));
  env.hubMetrics.table(root, env.out);
  return EXIT_OK;
}

/** kit_roles.HUB_TURNS_TASK_RE（r3 第 236 轮）：主任务号，或者主任务号接 - 与一个阶段（HUB_STAGES 的九个，含两个 JEV），整串匹配。 */
const HUB_TURNS_TASK_RE = new RegExp(`^T[0-9]{3,6}(?:-(?:${HUB_STAGES.map(([stage]) => stage).join("|")}))?$`, "u");

/**
 * kit_roles._hub_turns（r3 第 236 轮）：一个主任务（连同它九个阶段的）或一个阶段的逐回合记录与合计。逐回合的数照 hub 包的 turnMetrics（与 config hub
 * metrics 同一份），--json 交 hubTurns，文字照 printTurns；只读回合记录与账本，不读配置、不拿锁。用法错误（任务号、--last）在找仓库之前报。
 */
function hubTurns(env: RolesEnv): number {
  const task = env.args.task ?? "";
  if (!HUB_TURNS_TASK_RE.test(task)) throw new ConfigError(`任务号要是 T 加 3 到 6 位数字，或者再接一个阶段（例如 T087-3-gate-pre）：${task}`, EXIT_USAGE);
  const last = env.args.last ?? null;
  const count = last === null ? null : hubLastArg(last);
  const ctx = env.open();
  if (isGlobalRepo(ctx.repo)) throw new ConfigError("hub turns 仅在 Git 仓库中可用（当前为全局配置模式）", EXIT_USAGE);
  const repoRoot = ctx.repo.root;
  if (env.hubMetrics === null) throw new ConfigError("内部错误：启动器没有交来 hub 的回合统计（config hub turns）");
  const payload = env.hubMetrics.turns(repoRoot, task, count);
  if (env.args.json) return printJson(env.out, payload);
  env.hubMetrics.printTurns(payload, env.out);
  return EXIT_OK;
}

/**
 * kit_roles._hub_reports（r3 第 240 轮，路线图 C7）：一个主任务的基准测试、协调人与九个阶段的报告与断点、证据清单与变异摘要（roles-reports）。
 * 用法错误（任务号、--stage）在找仓库之前报；信箱里这个主任务一个目录也没有时退出 2。
 */
function hubReportsCommand(env: RolesEnv): number {
  const task = hubTaskArg(env.args.task ?? "");
  const stage = env.args.stage ?? null;
  if (stage !== null && !hubReportStages(task).includes(stage)) {
    throw new ConfigError(`--stage 要是 ${task} 的一个阶段的全名，例如 ${task}-6-gate-post：${stage}`, EXIT_USAGE);
  }
  const ctx = env.open();
  if (isGlobalRepo(ctx.repo)) throw new ConfigError("hub reports 仅在 Git 仓库中可用（当前为全局配置模式）", EXIT_USAGE);
  const { repo } = ctx;
  if (!hubReportsExist(repo.agentDir, task)) throw new ConfigError(`信箱里没有主任务 ${task} 的目录（tasks/${task} 与它的九个阶段都不在）`, EXIT_USAGE);
  const payload = hubReports(repo.root, repo.agentDir, task, stage);
  if (env.args.json) return printJson(env.out, payload);
  printHubReports(payload, env.out);
  return EXIT_OK;
}

/** kit_roles._hub_letters_args：先核组合（--task、--to 至少给一个；--unread、--last 要和 --to 一起用），再依次核任务号、收件人、封数，都在找仓库之前。 */
function hubLettersArgs(args: RolesArgs): { task: string | null; to: string | null; last: bigint | null } {
  const task = args.task ?? null;
  const to = args.to ?? null;
  const last = args.last ?? null;
  if (task === null && to === null) throw new ConfigError("要给 --task 或 --to（两个都给就取交集）", EXIT_USAGE);
  if (to === null && (args.unread === true || last !== null)) throw new ConfigError("--unread、--last 只能和 --to 一起用", EXIT_USAGE);
  const checkedTask = task === null ? null : hubTaskArg(task);
  const checkedTo = to === null ? null : hubToArg(to);
  return { task: checkedTask, to: checkedTo, last: last === null ? null : hubLastArg(last) };
}

/** kit_roles._hub_task_arg：--task 照 hub status 挑主任务的键（T 加 3 到 6 位 ASCII 数字、整串匹配）。 */
export function hubTaskArg(value: string): string {
  if (!HUB_TASK_RE.test(value)) throw new ConfigError(`任务号要是 T 加 3 到 6 位数字：${value}`, EXIT_USAGE);
  return value;
}

/** kit_roles._hub_to_arg：--to 逐字是 HUB_RECIPIENTS 里的一个（hub status 数未读用的同一份名单）。 */
function hubToArg(value: string): string {
  if (!HUB_RECIPIENTS.includes(value)) throw new ConfigError(`收件人只能是 ${HUB_RECIPIENTS.join("、")} 之一：${value}`, EXIT_USAGE);
  return value;
}

/**
 * kit_roles._hub_last_arg：--last 整串是 ASCII 十进制数字（前导 0 照算），值在 1 到 HUB_LAST_MAX 之间。Number 认得任意长的数字串（太大的成
 * Infinity），不用像 Python 那样先比位数。
 */
function hubLastArg(value: string): bigint {
  const count = HUB_LAST_RE.test(value) ? Number(value) : 0;
  if (!(count >= 1 && count <= HUB_LAST_MAX)) throw new ConfigError(`--last 要是 1 到 ${HUB_LAST_MAX} 的整数（只写 ASCII 数字）：${value}`, EXIT_USAGE);
  return BigInt(count);
}

/** kit_roles._hub_letter_line：“<at，没有就 msg_id> <from> → <to> <type> <task_id>”，null 写成 -，未读的末尾加“（未读）”。 */
function hubLetterLine(letter: PyDict): string {
  const shown = (value: PyValue | undefined): string => (typeof value === "string" ? value : "-");
  const at = letter.get("at");
  const line = `${typeof at === "string" ? at : shown(letter.get("msg_id"))} ${shown(letter.get("from"))} → ${shown(letter.get("to"))} ${shown(letter.get("type"))} ${shown(letter.get("task_id"))}`;
  return letter.get("unread") === true ? `${line}（未读）` : line;
}

function hubPost(args: RolesArgs): string {
  const post = args.post as string;
  if (!HUB_POSTS.includes(post)) throw new ConfigError(`岗位只能是 ${HUB_POSTS.join("、")} 之一`, EXIT_USAGE);
  return post;
}

/** kit_roles._hub_warnings：合同端与审核端用同一个模型时给一条警告，不拦（模型配置第 8 节第 2 条）；只在改的是这两个岗位之一时说。 */
function hubWarnings(config: PyDict, post: string): string[] {
  if (post !== "contract" && post !== "audit") return [];
  const contract = hubSide(config, "contract");
  const audit = hubSide(config, "audit");
  const sameModel = contract.get("provider") === audit.get("provider") && contract.get("model") === audit.get("model");
  const contractAcct = contract.get("account");
  const auditAcct = audit.get("account");
  const sameAccount = typeof contractAcct === "string" && contractAcct.length > 0 && contractAcct === auditAcct;
  if (!sameModel && !sameAccount) return [];
  const acctNote = sameAccount ? `、账号 ${String(contractAcct)}` : "";
  return [`合同端与审核端用的是同一个模型（${text(contract.get("provider"))}/${text(contract.get("model"))}${acctNote}）：审核少一层独立性；照样生效`];
}

function hubSet(env: RolesEnv): number {
  const { args, out } = env;
  const post = hubPost(args);
  const binding: PyDict = new Map<string, PyValue>([["profile", args.profile as string]]);
  if (args.fallback != null) binding.set("fallback", args.fallback);
  if (args.thinking != null) binding.set("thinking", args.thinking);
  const ctx = env.open();
  let after: PyDict = new Map();
  const changed = withConfigTransaction(ctx, "hub.set", post, { confirm: Boolean(args.yes) }, (txn) => {
    const config = txn.config;
    after = config;
    const hubRoles = new Map(mapping(config, "hub_roles"));
    hubRoles.set(post, binding);
    config.set("hub_roles", hubRoles);
    return txn.publish(config); // profile 是否登记、适配器许不许、替补合不合规都在整份校验里
  });
  out.print(`${changed ? "已设置" : "没有变化："} hub_roles.${post} = ${json(binding)}`);
  for (const warning of hubWarnings(after, post)) out.print(`WARN  ${warning}`);
  return EXIT_OK;
}

function hubUnset(env: RolesEnv): number {
  const { args, out } = env;
  const post = hubPost(args);
  const ctx = env.open();
  let after: PyDict = new Map();
  const changed = withConfigTransaction(ctx, "hub.unset", post, { confirm: Boolean(args.yes) }, (txn) => {
    const config = txn.config;
    after = config;
    const hubRoles = new Map(mapping(config, "hub_roles"));
    hubRoles.delete(post);
    if (hubRoles.size) config.set("hub_roles", hubRoles);
    else config.delete("hub_roles");
    return txn.publish(config);
  });
  out.print(`${changed ? "已取消" : "没有变化"}：hub_roles.${post} 回到内核缺省`);
  for (const warning of hubWarnings(after, post)) out.print(`WARN  ${warning}`);
  return EXIT_OK;
}

// --- preset --------------------------------------------------------------------------------------

function presetList(env: RolesEnv): number {
  const { config } = openChecked(env);
  const active = config.get("active_preset") ?? null;
  const rows = entries(mapping(config, "presets")).map(([name, spec]) => {
    const roles = isDict(spec) && isDict(spec.get("roles")) ? entries(spec.get("roles") as PyDict).map(([role]) => role).sort(cmpCodePoints) : [];
    return new Map<string, PyValue>([
      ["name", name],
      ["description", isDict(spec) ? (spec.get("description") ?? null) : null],
      ["roles", roles],
      ["active", pyEq(name, active)],
    ]);
  });
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["active_preset", active], ["presets", rows]]));
  if (!rows.length) env.out.print("还没有方案：config preset save <名>");
  for (const row of rows) {
    const description = row.get("description") ?? null;
    env.out.print(`${row.get("active") ? "*" : " "} ${padRight(text(row.get("name")), 16)} ${(row.get("roles") as string[]).join("、")}  ${pyTruthy(description) ? text(description) : ""}`);
  }
  return EXIT_OK;
}

function presetShow(env: RolesEnv): number {
  const { config } = openChecked(env);
  const name = env.args.name as string;
  const roles = presetRoles(mapping(config, "presets"), name);
  const current = mapping(config, "roles");
  const active = pyEq(config.get("active_preset") ?? null, name);
  const rows = [...roles]
    .sort(([left], [right]) => cmpCodePoints(left, right))
    .map(([role, binding]) => new Map<string, PyValue>([
      ["role", role],
      ["binding", binding],
      ["current", current.get(role) ?? null],
      ["differs", !pyEq(current.get(role) ?? null, binding)],
    ]));
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["name", name], ["active", active], ["roles", rows]]));
  env.out.print(`方案 ${name}${active ? "（当前在用）" : ""}`);
  for (const row of rows) {
    env.out.print(`  ${padRight(text(row.get("role")), 16)} ${json(row.get("binding") as PyValue)}${row.get("differs") && active ? "  ← 当前绑定与它不一致" : ""}`);
  }
  return EXIT_OK;
}

function presetSave(env: RolesEnv): number {
  const { args, out } = env;
  const name = args.name as string;
  if (!idOk(name)) throw new ConfigError(`方案名不合法（小写字母、数字与连字符）：${shownValue(name)}`, EXIT_USAGE);
  const ctx = env.open();
  let selected: string[] = [];
  withConfigTransaction(ctx, "preset.save", name, { confirm: Boolean(args.yes) }, (txn) => {
    const config = txn.config;
    const roles = mapping(config, "roles");
    selected = args.roles
      ? args.roles.split(",").map((role) => pyStrip(role)).filter(Boolean)
      : ROLES.filter((role) => roles.has(role));
    const unknown = selected.filter((role) => !ROLES.includes(role));
    if (unknown.length) throw new ConfigError(`未知角色：${unknown.map((role) => shownValue(role)).join("、")}（只有 ${ROLES.join("、")}）`, EXIT_USAGE);
    const missing = selected.filter((role) => !roles.has(role));
    if (missing.length) throw new ConfigError(`这些角色还没有写出绑定：${missing.join("、")}（先 config role set）`);
    if (!selected.length) throw new ConfigError("roles 里还没有绑定可存：先 config role set");
    const presets = new Map(mapping(config, "presets"));
    if (presets.has(name) && !args.force) throw new ConfigError(`方案 ${name} 已存在：要覆盖加 --force`);
    const spec: PyDict = new Map([["roles", new Map(selected.map((role) => [role, deepCopy(roles.get(role) as PyValue)]))]]);
    if (args.description != null) spec.set("description", args.description);
    presets.set(name, spec);
    config.set("presets", presets);
    txn.publish(config);
  });
  out.print(`已保存方案 ${name}：${selected.join("、")}`);
  return EXIT_OK;
}

/** Path(plans).glob("*.v*.json")：Windows 上不分大小写（re.IGNORECASE 下 s 还配 ſ），列目录被拒时为空。 */
const PLAN_NAME = process.platform === "win32" ? new RegExp(`^[^]*${ci(".v")}[^]*${ci(".json")}$`, "u") : /^[^]*\.v[^]*\.json$/u;

function planFiles(plans: string): string[] {
  let names: string[];
  try {
    names = readdirSync(plans);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM") return [];
    throw error;
  }
  // Windows 上 Path 的排序按小写比较
  const key = (name: string): string => (process.platform === "win32" ? pyLower(name) : name);
  return names.filter((name) => PLAN_NAME.test(name)).sort((left, right) => cmpCodePoints(key(left), key(right)));
}

/** 按角色写的合同版本与它们的记录状态（D8 的影响说明）：[(task.vN（角色）, 状态)]。只读合同与记录。 */
function roleContractVersions(repo: LocalRepo): [string, string][] {
  const plans = joinPath(repo.agentDir, "plans");
  const rows: [string, string][] = [];
  let names: string[];
  try {
    names = statSync(plans).isDirectory() ? planFiles(plans) : [];
  } catch {
    return rows;
  }
  for (const name of names) {
    let raw: PyValue;
    try {
      raw = loads(pyDecodeUtf8(pyReadBytes(joinPath(plans, name))));
    } catch (error) {
      if (error instanceof PyOSError || error instanceof PyUnicodeDecodeError || (error instanceof PyJsonError && error.kind !== "RecursionError")) continue;
      throw error;
    }
    const executor = isDict(raw) ? (raw.get("executor") ?? null) : null;
    const taskId = isDict(raw) ? (raw.get("task_id") ?? null) : null;
    const version = isDict(raw) ? (raw.get("plan_version") ?? null) : null;
    if (executorClass(executor) !== "role" || typeof taskId !== "string" || !TASK_ID_RE.test(taskId) || typeof version !== "bigint") continue;
    let status: string;
    try {
      status = loadBindingRecord(repo.root, taskId, version) !== null ? "沿用版本记录" : "还没有记录，会用新绑定";
    } catch (error) {
      if (!(error instanceof DispatchError)) throw error;
      status = "版本记录无效";
    }
    rows.push([`${taskId}.v${version}（${text((executor as PyDict).get("role"))}）`, status]);
  }
  return rows;
}

function presetUse(env: RolesEnv): number {
  const { args, out } = env;
  const ctx = env.open();
  const name = args.name as string;
  let config: PyDict = new Map();
  let listed = new Map<string, PyValue>();
  const changed = withConfigTransaction(ctx, "preset.use", name, { confirm: Boolean(args.yes) }, (txn) => {
    config = txn.config;
    listed = presetRoles(mapping(config, "presets"), name);
    const roles = new Map(mapping(config, "roles"));
    for (const [role, binding] of listed) roles.set(role, deepCopy(binding)); // 只覆盖方案里列出的角色（D8）
    config.set("roles", roles);
    config.set("active_preset", name);
    out.print("影响（写入之前）：运行中与已准备的 attempt 不受影响（执行模型在 prepare 时已固定）");
    for (const [version, status] of roleContractVersions(ctx.repo)) out.print(`  ${version}：${status}`);
    return txn.publish(config);
  });
  const sorted = [...listed.keys()].sort(cmpCodePoints);
  out.print(`${changed ? "已切换到" : "没有变化："} 方案 ${name}（覆盖 ${sorted.join("、")}）`);
  for (const role of sorted) for (const warning of bindingWarnings(config, role)) out.print(`WARN  ${warning}`); // 与 role set 相同的提示
  return EXIT_OK;
}

function presetDiff(env: RolesEnv): number {
  const { config } = openChecked(env);
  const presets = mapping(config, "presets");
  const [nameA, nameB] = [env.args.a as string, env.args.b as string];
  const left = presetRoles(presets, nameA);
  const right = presetRoles(presets, nameB);
  const rows = ROLES.filter((role) => left.has(role) || right.has(role)).map((role) => new Map<string, PyValue>([
    ["role", role],
    ["a", left.get(role) ?? null],
    ["b", right.get(role) ?? null],
    ["same", pyEq(left.get(role) ?? null, right.get(role) ?? null)],
  ]));
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["a", nameA], ["b", nameB], ["roles", rows]]));
  const shown = (value: PyValue): string => (value !== null ? json(value) : "未列出");
  for (const row of rows) {
    const difference = `${nameA}：${shown(row.get("a") as PyValue)}  |  ${nameB}：${shown(row.get("b") as PyValue)}`;
    env.out.print(`${padRight(text(row.get("role")), 16)} ${row.get("same") ? "相同" : difference}`);
  }
  return EXIT_OK;
}

function presetRemove(env: RolesEnv): number {
  const { args, out } = env;
  const ctx = env.open();
  const name = args.name as string;
  withConfigTransaction(ctx, "preset.remove", name, { confirm: Boolean(args.yes) }, (txn) => {
    const config = txn.config;
    const presets = new Map(mapping(config, "presets"));
    presetRoles(presets, name);
    if (pyEq(config.get("active_preset") ?? null, name)) throw new ConfigError(`方案 ${name} 正在用：先 preset use 别的方案，或 config unset active_preset`);
    presets.delete(name);
    if (presets.size) config.set("presets", presets);
    else config.delete("presets");
    txn.publish(config);
  });
  out.print(`已删除方案 ${name}`);
  return EXIT_OK;
}

function readAccountReadyMap(): Map<string, boolean> {
  const map = new Map<string, boolean>();
  const indexPath = joinPath(resolveGlobalConfigHome(), "accounts", "index.json");
  if (!existsSync(indexPath)) return map;
  try {
    const raw = JSON.parse(readFileSync(indexPath, "utf8")) as { accounts?: unknown };
    if (!Array.isArray(raw.accounts)) return map;
    const nowMs = Date.now();
    for (const item of raw.accounts) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = rec["account_id"];
      if (typeof id !== "string" || !id) continue;
      const exp = rec["expires_at"];
      const notExpired = typeof exp !== "string" || !Number.isFinite(Date.parse(exp)) || Date.parse(exp) > nowMs;
      map.set(id, notExpired);
    }
  } catch {
    // ignore unreadable account index
  }
  return map;
}

function parseAnswersArg(raw: string | null | undefined): MatchAnswers {
  if (!raw || raw.trim() === "") return { ...DEFAULT_MATCH_ANSWERS };
  const trimmed = raw.trim();
  let parsed: unknown;
  try {
    if (trimmed.startsWith("{")) {
      parsed = JSON.parse(trimmed);
    } else {
      parsed = JSON.parse(readFileSync(trimmed, "utf8"));
    }
    return parseMatchAnswers(parsed);
  } catch (error) {
    throw new ConfigError(`--answers 无效：${error instanceof Error ? error.message : String(error)}`, EXIT_USAGE);
  }
}

function parseScopeArg(raw: string | null | undefined): "all" | "hub" | "dispatcher" {
  const scope = (raw ?? "all").trim();
  if (scope !== "all" && scope !== "hub" && scope !== "dispatcher") {
    throw new ConfigError(`--scope 必须是 all、hub 或 dispatcher：${scope}`, EXIT_USAGE);
  }
  return scope;
}

function roleMatch(env: RolesEnv): number {
  const { args, out } = env;
  const answers = parseAnswersArg(args.answers);
  const scope = parseScopeArg(args.scope);
  const includeAllDispatcher = Boolean(args.include_all_dispatcher);
  const readyMap = readAccountReadyMap();

  if (args.apply) {
    const ctx = env.open();
    let appliedResult!: ReturnType<typeof recommendModels>;
    let applyChanges: ReturnType<typeof applyMatchRecommendationsToConfig>["changes"] = [];
    let configAfter: PyDict = new Map();
    const changed = withConfigTransaction(ctx, "role.match", null, { confirm: Boolean(args.yes) }, (txn) => {
      configAfter = txn.config;
      const candidates = extractCandidateProfilesFromConfig(configAfter, readyMap);
      if (candidates.length === 0) {
        throw new ConfigError("还没有配置 profile：先运行 config profile add 添加模型配置", EXIT_USAGE);
      }
      appliedResult = recommendModels(candidates, answers, {
        scope,
        includeAllDispatcher,
        currentConfig: configAfter,
      });
      const res = applyMatchRecommendationsToConfig(configAfter, appliedResult);
      applyChanges = res.changes;
      return txn.publish(configAfter);
    });
    const warnings = hubWarnings(configAfter, "contract");
    if (args.json) {
      out.print(
        JSON.stringify(
          {
            ok: true,
            status: "ok",
            applied: true,
            changed,
            scope,
            include_all_dispatcher: includeAllDispatcher,
            exec_anchor_profile: appliedResult.execAnchorProfile,
            answers,
            recommendations: appliedResult.recommendations,
            changes: applyChanges,
            warnings,
          },
          null,
          2,
        ),
      );
      return EXIT_OK;
    }
    out.print(`${changed ? "已应用自动匹配推荐" : "配置无变化"}（scope=${scope}，exec 主力=${appliedResult.execAnchorProfile ?? "无"}）`);
    for (const rec of appliedResult.recommendations) {
      if (rec.preserved) {
        out.print(`  ${padRight(rec.target, 24)} 保留现有默认模式`);
      } else {
        const top = rec.candidates[0];
        out.print(`  ${padRight(rec.target, 24)} → ${rec.recommendedProfile ?? "无"}（thinking=${rec.recommendedThinking}，score=${top?.score ?? 0}）`);
      }
    }
    for (const w of warnings) out.print(`WARN  ${w}`);
    return EXIT_OK;
  }

  const { config } = openChecked(env);
  const candidates = extractCandidateProfilesFromConfig(config, readyMap);
  const result = recommendModels(candidates, answers, {
    scope,
    includeAllDispatcher,
    currentConfig: config,
  });
  if (args.json) {
    out.print(
      JSON.stringify(
        {
          ok: true,
          status: "ok",
          applied: false,
          scope,
          include_all_dispatcher: includeAllDispatcher,
          exec_anchor_profile: result.execAnchorProfile,
          answers: result.answers,
          questionnaire: MATCH_QUESTIONNAIRE,
          recommendations: result.recommendations,
        },
        null,
        2,
      ),
    );
    return EXIT_OK;
  }
  out.print(`自动匹配推荐（scope=${scope}，exec 主力=${result.execAnchorProfile ?? "无"}）：`);
  for (const rec of result.recommendations) {
    if (rec.preserved) {
      out.print(`  ${padRight(rec.target, 24)} 保留默认（加 --include-all-dispatcher 可切换为 headless）`);
    } else {
      const top = rec.candidates[0];
      out.print(`  ${padRight(rec.target, 24)} ${rec.recommendedProfile ?? "无候选"}  thinking=${rec.recommendedThinking}  score=${top?.score ?? 0}`);
    }
  }
  return EXIT_OK;
}

function roleApplyAll(env: RolesEnv): number {
  const { args, out } = env;
  const profileId = args.profile ?? args.target ?? "";
  if (!profileId || !idOk(profileId)) {
    throw new ConfigError(`--profile 必须是合法的 profile ID：${shownValue(profileId)}`, EXIT_USAGE);
  }
  const includeAllDispatcher = Boolean(args.include_all_dispatcher);
  const ctx = env.open();
  let configAfter: PyDict = new Map();
  const updatedTargets: string[] = [];

  const changed = withConfigTransaction(ctx, "role.apply_all", profileId, { confirm: Boolean(args.yes) }, (txn) => {
    const config = txn.config;
    configAfter = config;
    const profiles = mapping(config, "profiles");
    const spec = profiles.get(profileId);
    if (!isDict(spec) || profileId.startsWith("_")) {
      throw new ConfigError(`没有 profile ${shownValue(profileId)}`);
    }
    const adapter = adapterOf(config, spec.get("runtime"));
    if (adapter !== "quizs") {
      throw new ConfigError(`profile ${profileId} 的适配器是 ${adapter ?? "未知"}；Hub 岗位与 execution 需要 quizs 适配器`, EXIT_USAGE);
    }

    const hubRoles = new Map(mapping(config, "hub_roles"));
    for (const post of HUB_POSTS) {
      const prev = hubRoles.get(post);
      const next = new Map<string, PyValue>([["profile", profileId]]);
      if (isDict(prev) && typeof prev.get("thinking") === "string") {
        next.set("thinking", prev.get("thinking") as PyValue);
      }
      hubRoles.set(post, next);
      updatedTargets.push(`hub_roles.${post}`);
    }
    config.set("hub_roles", hubRoles);

    const roles = new Map(mapping(config, "roles"));
    roles.set("execution", new Map<string, PyValue>([["mode", "headless"], ["profile", profileId]]));
    updatedTargets.push("roles.execution");

    if (includeAllDispatcher) {
      for (const role of ["planning_review", "contract", "scheduler_agent"] as const) {
        const prev = roles.get(role);
        const next = new Map<string, PyValue>([["mode", "headless"], ["profile", profileId]]);
        if (role === "scheduler_agent" && isDict(prev) && prev.has("cadence_seconds")) {
          next.set("cadence_seconds", prev.get("cadence_seconds") as PyValue);
        }
        roles.set(role, next);
        updatedTargets.push(`roles.${role}`);
      }
    }
    config.set("roles", roles);
    return txn.publish(config);
  });

  const warnings = hubWarnings(configAfter, "contract");
  if (args.json) {
    out.print(
      JSON.stringify(
        {
          ok: true,
          status: "ok",
          profile: profileId,
          include_all_dispatcher: includeAllDispatcher,
          changed,
          updated_targets: updatedTargets,
          warnings,
        },
        null,
        2,
      ),
    );
    return EXIT_OK;
  }
  out.print(`${changed ? "已将" : "保持"} ${updatedTargets.join("、")} 统一绑定到 profile ${profileId}`);
  for (const warning of warnings) out.print(`WARN  ${warning}`);
  return EXIT_OK;
}

const HANDLERS: Readonly<Record<string, (env: RolesEnv) => number>> = {
  "runtime list": runtimeList,
  "runtime add": runtimeAdd,
  "runtime remove": runtimeRemove,
  "profile show": profileShow,
  "profile add": profileAdd,
  "profile edit": profileEdit,
  "profile remove": profileRemove,
  "role show": roleShow,
  "role set": roleSet,
  "role match": roleMatch,
  "role apply-all": roleApplyAll,
  "hub show": hubShow,
  "hub status": hubStatus,
  "hub letters": hubLetterList,
  "hub metrics": hubMetrics,
  "hub turns": hubTurns,
  "hub reports": hubReportsCommand,
  "hub set": hubSet,
  "hub unset": hubUnset,
  "preset list": presetList,
  "preset show": presetShow,
  "preset save": presetSave,
  "preset use": presetUse,
  "preset diff": presetDiff,
  "preset remove": presetRemove,
};

/** 已移植的 kit_roles 子命令（config 之后的两段）。 */
export const ROLES_COMMANDS = Object.keys(HANDLERS);

/** kit_roles._run：调度器的错误转成配置中心的错误（一行 ERROR，不冒堆栈）。 */
export function runRolesCommand(path: string, env: RolesEnv): number {
  const handler = HANDLERS[path];
  if (handler === undefined) throw new ConfigError(`内部错误：TS 实现还没有 config ${path}`, EXIT_USAGE);
  try {
    return handler(env);
  } catch (error) {
    if (error instanceof DispatchError) throw new ConfigError(error.message, error.code === EXIT_FAIL || error.code === EXIT_USAGE ? error.code : EXIT_FAIL);
    throw error;
  }
}
