// kit_roles.py 里会运行本机 CLI 的配置中心命令（迁移第 ③d 片）：runtime scan [--add]、runtime probe、models、
// doctor [--record]，以及 quizs providers、quizs live（r3 第 165 轮）。只运行只读探测（--version、--help、--list-models、auth check --no-refresh；
// 第 214 轮起 quizs 的 providers list 与 live status），不调用模型；子进程的环境是 child_env(config)，经 run_capture 起（@themis/dispatcher/process-env）。
// 输出照 Python 的 print 与 "%-Ns" 逐字。
import { readdirSync, statSync } from "node:fs";
import {
  canonicalRuntimeProviderId,
  isApiKeyAccountProvider,
  resolveAccountProviderId,
} from "@themis/quizs-auth/account-registry";
import { listProviders, listSubscriptionProviders } from "@themis/quizs-providers/registry";
import { SUBSCRIPTION_ROUTES } from "@themis/quizs-providers/subscription-routes";
import { pyTruthy } from "@themis/base/pyfmt";
import { pyEq } from "@themis/base/pyvalue";
import { type PyDict, PyJsonError, type PyValue, loads } from "@themis/base/pyjson";
import { osPathSplit, purePathName, purePathParent, purePathStr } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, pyRstrip, pySplitlines, pyStrip } from "@themis/base/pyre";
import { pyWhich } from "@themis/base/pyshutil";
import { redactSecrets } from "@themis/base/secrets";
import { ensureArgvSafe } from "@themis/dispatcher/argv";
import { allowedExecutorCheck, bindingRecordRel, loadBindingRecord } from "@themis/dispatcher/executor";
import { childEnv, runCapture } from "@themis/dispatcher/process-env";
import { isSubscriptionRouteProvider, resolveQuizsCommand } from "@themis/dispatcher/quizs";
import { DispatchError, EXIT_FAIL, EXIT_OK, EXIT_USAGE } from "@themis/dispatcher/repo";
import { PLAN_KEY_RE } from "@themis/dispatcher/status";
import { isGlobalRepo } from "./global-store.ts";
import { ADAPTERS, adapterOf, shownValue } from "./roles-check.ts";
import { GLOBAL_MODE_SKIP_GIT_NOTE, type LocalRepo, runtimeCommand, shownCommand } from "./roles-local.ts";
import { type RolesEnv, mapping, openChecked, padRight, printJson, roleRows, roleText, text } from "./roles-commands.ts";
import { withConfigTransaction } from "./transaction.ts";
import { ConfigError } from "./validate.ts";

const isDict = (value: PyValue | undefined): value is PyDict => value instanceof Map;
type Env = ReadonlyMap<string, string>;

async function probeVersion(command: readonly string[], env: Env): Promise<[number, string]> {
  ensureArgvSafe(command);
  const [code, out, err] = await runCapture([...command, "--version"], { env, timeout: 30 });
  const first = pySplitlines(redactSecrets(pyStrip(out || err)));
  return [code, first[0] ?? ""];
}

// --- runtime scan | probe ----------------------------------------------------------------------------

async function runtimeScan(env: RolesEnv): Promise<number> {
  const { ctx, config } = openChecked(env);
  const [childEnvironment] = childEnv(config);
  const found: PyDict[] = [];
  for (const [adapter, spec] of Object.entries(ADAPTERS)) {
    const path = pyWhich(spec.program); // D3 的既有残余：与 doctor 的查找相同
    const row = new Map<string, PyValue>([["adapter", adapter], ["program", spec.program], ["path", path], ["version", null], ["exit_code", null]]);
    if (path) {
      // 只运行 --version（M1）；第 214 轮：quizs 不认 --version，版本取 providers list 的 build_id
      const [code, version] = adapter === "quizs" ? await quizsVersion([path], childEnvironment) : await probeVersion([path], childEnvironment);
      row.set("exit_code", BigInt(code));
      row.set("version", version);
    }
    found.push(row);
  }
  const added: string[] = [];
  if (env.args.add) {
    withConfigTransaction(ctx, "runtime.scan", null, { confirm: Boolean(env.args.yes) }, (txn) => {
      const current = txn.config;
      const runtimes = new Map(mapping(current, "runtimes"));
      for (const row of found) {
        const adapter = row.get("adapter") as string;
        if (row.get("path") && !runtimes.has(adapter)) {
          runtimes.set(adapter, new Map([["adapter", adapter]]));
          added.push(adapter);
        }
      }
      if (added.length) {
        current.set("runtimes", runtimes);
        txn.publish(current);
      }
    });
  }
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["found", found], ["added", added]]));
  for (const row of found) {
    const path = row.get("path") as string | null;
    env.out.print(`${padRight(text(row.get("program")), 10)} ${path ? `${path}（${(row.get("version") as string | null) || "版本未知"}）` : "PATH 上没有"}`);
  }
  if (env.args.add) env.out.print(`已登记：${added.length ? added.join("、") : "没有新的"}`);
  return EXIT_OK;
}

async function runtimeProbe(env: RolesEnv): Promise<number> {
  const { ctx, config } = openChecked(env);
  const runtimeId = env.args.runtime_id as string;
  const adapter = adapterOf(config, runtimeId);
  if (adapter === null) throw new ConfigError(`没有登记 runtime ${shownValue(runtimeId)}（或它的 adapter 无效）`);
  const { command, source, lines } = runtimeCommand(ctx.repo, config, runtimeId);
  for (const line of lines) env.out.printErr(line);
  if (command === null) throw new ConfigError(`找不到 runtime ${runtimeId} 的命令`);
  const [childEnvironment] = childEnv(config);
  let problem: string | null = null;
  let [code, version] = [0, ""];
  if (adapter === "quizs") [code, version, problem] = await quizsVersion(command, childEnvironment);
  else [code, version] = await probeVersion(command, childEnvironment);
  const result = new Map<string, PyValue>([
    ["runtime", runtimeId],
    ["adapter", adapter],
    ["source", source],
    ["command", shownCommand(command)],
    ["version_exit_code", BigInt(code)],
    ["version", version],
  ]);
  if (adapter === "quizs") result.set("version_problem", problem);
  const ok = code === 0 && problem === null;
  if (env.args.json) {
    printJson(env.out, new Map([...result, ["ok", ok]]));
  } else {
    env.out.print(`${runtimeId}（${adapter}，来源 ${source}）：${version || "版本未知"}`);
    if (problem !== null) env.out.print(`  ${problem}`);
  }
  return ok ? EXIT_OK : EXIT_FAIL;
}

// --- models -------------------------------------------------------------------------------------------

async function models(env: RolesEnv): Promise<number> {
  const { config } = openChecked(env);
  const runtime = env.args.runtime as string;
  const adapter = adapterOf(config, runtime);
  if (adapter === null) throw new ConfigError(`没有登记 runtime ${shownValue(runtime)}（或它的 adapter 无效）`);
  if (adapter !== "quizs") throw new ConfigError(`${adapter} 适配器列不出模型（仅 quizs 支持提供方模型目录）`);
  const listed = config.get("allowed_executors");
  const allowed = Array.isArray(listed) ? listed.filter(isDict) : [];
  const apiRows = listProviders().map((item) => new Map<string, PyValue>([
    ["provider", item.provider],
    ["model", item.model],
    ["allowed", allowed.length ? allowed.some((entry) => entry.get("provider") === item.provider && entry.get("model") === item.model) : null],
  ]));
  const subRows = listSubscriptionProviders().flatMap((item) =>
    item.models.map((model) => new Map<string, PyValue>([
      ["provider", item.provider],
      ["model", model],
      ["allowed", allowed.length ? allowed.some((entry) => entry.get("provider") === item.provider && entry.get("model") === model) : null],
    ])),
  );
  const rows = [...apiRows, ...subRows];
  if (env.args.json) return printJson(env.out, new Map<string, PyValue>([["runtime", runtime], ["models", rows], ["allowed_executors_set", allowed.length > 0]]));
  if (!rows.length) env.out.print("没有可用的模型");
  for (const row of rows) {
    const mark = row.get("allowed") === null ? "不限制" : row.get("allowed") ? "在允许列表" : "不在允许列表";
    env.out.print(`${padRight(text(row.get("provider")), 20)} ${padRight(text(row.get("model")), 36)} ${mark}`);
  }
  return EXIT_OK;
}

// --- doctor -------------------------------------------------------------------------------------------

/** cwd_relative_parts：命令里不是绝对路径、却在当前目录下存在的部分（第一项不带路径分隔符时是程序名，按 PATH 找，不算）。 */
export function cwdRelativeParts(command: readonly string[]): string[] {
  return command.filter((part, index) => !pyIsAbs(part) && pathExists(part) && (index > 0 || osPathSplit(part)[0] !== ""));
}

/** Python 3.12 的 os.path.isabs：Windows 上前三个字符里的 / 换成 \ 之后以 \ 开头，或第二、三个字符是 :\。 */
function pyIsAbs(path: string): boolean {
  if (process.platform !== "win32") return path.startsWith("/");
  const head = codePoints(path).slice(0, 3).join("").replaceAll("/", "\\");
  return head.startsWith("\\") || codePoints(head).slice(1).join("") === ":\\";
}

/** os.path.exists：stat 成功（跟随链接）；任何错误都算不存在。 */
function pathExists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

const yesNo = (value: PyValue | undefined): string => (value == null ? "不适用" : value ? "是" : "否");

/** D9：名字出现在 child_env(config) 里（按大写比较）且值非空才算可用；只判断，不输出值。 */
function credentialReady(env: Env, names: PyValue | undefined): PyDict {
  const ready: PyDict = new Map();
  if (!Array.isArray(names)) return ready;
  const present = new Map([...env].map(([name, value]) => [name.toUpperCase(), value]));
  for (const name of names) if (typeof name === "string") ready.set(name, Boolean(present.get(name.toUpperCase())));
  return ready;
}

interface RuntimeProbe {
  readonly command: string[] | null;
  readonly source: string;
  readonly notes: string[];
  version: string | null;
  versionExitCode: number | null;
  /** 第 214 轮：quizs 读不出版本（providers list）的问题。 */
  versionProblem?: string | null;
}

interface Caches {
  readonly byRuntime: Map<string, RuntimeProbe>;
}

async function probeRuntime(repo: LocalRepo, config: PyDict, env: Env, runtime: string, adapter: string): Promise<RuntimeProbe> {
  const { command, source, lines } = runtimeCommand(repo, config, runtime, adapter);
  const probe: RuntimeProbe = { command, source, notes: lines, version: null, versionExitCode: null };
  if (command !== null && adapter === "quizs") {
    [, probe.version, probe.versionProblem] = await quizsVersion(command, env);
    probe.versionExitCode = 0;
  } else if (command !== null) {
    [probe.versionExitCode, probe.version] = await probeVersion(command, env);
  }
  return probe;
}

/** 一个 headless 绑定（当前绑定或版本记录）的就绪事实与问题（D10）。 */
async function headlessReadiness(repo: LocalRepo, config: PyDict, env: Env, caches: Caches, row: PyDict): Promise<PyDict> {
  const field = (key: string): PyValue => row.get(key) ?? null;
  const problems: string[] = [];
  const out = new Map<string, PyValue>([["role", field("role")], ["mode", "headless"], ["problems", problems]]);
  for (const key of ["profile", "runtime", "adapter", "provider", "model", "thinking", "connected"]) out.set(key, field(key));
  if (!pyTruthy(field("connected"))) problems.push(`适配器 ${(field("adapter") as string | null) || "未登记"} 本轮没有接通 ${text(field("role"))}`);
  const runtime = field("runtime");
  const quizsNotes: string[] = [];
  const profiles = mapping(config, "profiles");
  const profile = field("profile");
  const spec = typeof profile === "string" ? profiles.get(profile) : undefined;
  const accountVal = field("account") ?? (isDict(spec) ? (spec.get("account") ?? null) : null);
  const accountId = typeof accountVal === "string" && accountVal.length > 0 ? accountVal : null;
  const providerField = typeof field("provider") === "string" ? (field("provider") as string) : null;
  const isSub = providerField !== null ? isSubscriptionRouteProvider(providerField, accountId) : accountId !== null;
  const globalMode = isGlobalRepo(repo);

  let probe = runtime !== null ? caches.byRuntime.get(runtime as string) : undefined;
  if (probe === undefined && runtime !== null && field("adapter") !== null) {
    probe = await probeRuntime(repo, config, env, runtime as string, field("adapter") as string);
    caches.byRuntime.set(runtime as string, probe);
  }
  if (probe === undefined || probe.command === null) {
    problems.push(`找不到 runtime ${text(runtime)} 的命令`);
  } else {
    out.set("command", shownCommand(probe.command));
    out.set("source", probe.source);
    out.set("version", probe.version);
    const relative = cwdRelativeParts(probe.command);
    if (relative.length) {
      problems.push(
        `命令里有相对路径（${(shownCommand(relative) ?? []).join("、")}）：run 在 attempt 的 worktree 里运行它，这里在当前目录探测，结果代表不了 run；写成绝对路径`,
      );
    }
    if (probe.versionExitCode !== 0) problems.push(`${text(runtime)} --version 退出码 ${probe.versionExitCode}`);
    if (probe.versionProblem) problems.push(probe.versionProblem);
    if (field("adapter") === "quizs" && pyTruthy(field("provider")) && pyTruthy(field("model"))) {
      const providerStr = text(field("provider"));
      const canonicalProv = canonicalRuntimeProviderId(providerStr);
      const resolvedAccountProv = resolveAccountProviderId(providerStr);
      const modelStr = text(field("model"));
      const thinkingVal = field("thinking");
      let accountModelsForProbe: readonly string[] = [];
      let accountRecordExistsForProbe = false;
      let accountDefaultModelForProbe: string | null = null;
      if (isSub) {
        const probeAcctId = accountId ?? `${resolvedAccountProv ?? providerStr}-default`;
        try {
          const { AccountStore } = await import("@themis/quizs-auth/accounts");
          const rec = await new AccountStore().get(probeAcctId);
          if (rec) {
            accountRecordExistsForProbe = true;
            accountModelsForProbe = rec.models ?? [];
            accountDefaultModelForProbe = rec.default_model ?? null;
          }
        } catch {
          // ignore probe lookup errors; full account check runs below
        }
      }
      const providerPrefixes = new Set(
        [providerStr, canonicalProv, resolvedAccountProv ?? ""]
          .map((p) => p.trim().toLowerCase())
          .filter((p) => p.length > 0),
      );
      const declaredModelMatches = (candidate: string | null): boolean => {
        if (!candidate) return false;
        const trimmed = candidate.trim();
        if (trimmed === modelStr) return true;
        const slash = trimmed.indexOf("/");
        if (slash > 0) {
          const prefix = trimmed.slice(0, slash).toLowerCase();
          const rest = trimmed.slice(slash + 1).trim();
          if (providerPrefixes.has(prefix) && rest === modelStr) return true;
        }
        return false;
      };
      const isAccountDeclaredModel =
        accountModelsForProbe.some(declaredModelMatches) ||
        declaredModelMatches(accountDefaultModelForProbe) ||
        (resolvedAccountProv === "custom-api" && accountRecordExistsForProbe);
      if (globalMode) {
        quizsNotes.push(GLOBAL_MODE_SKIP_GIT_NOTE);
        const subEntry = isSub
          ? listSubscriptionProviders().find(
              (item) =>
                item.provider === resolvedAccountProv ||
                item.provider === providerStr ||
                item.provider === canonicalProv ||
                item.id === providerStr ||
                item.id === canonicalProv,
            )
          : undefined;
        const apiEntry = subEntry
          ? undefined
          : listProviders().find(
              (item) => item.provider === canonicalProv || item.id === providerStr || item.id === canonicalProv,
            );
        if (subEntry) {
          const modelListed = subEntry.models.includes(modelStr) || isAccountDeclaredModel;
          const thinkingSupported =
            typeof thinkingVal === "string"
              ? (subEntry.thinking as readonly string[]).includes(thinkingVal)
              : true;
          out.set("model_listed", modelListed);
          out.set("thinking_supported", thinkingSupported);
          if (!modelListed) {
            problems.push(`${providerStr}/${modelStr} 不在 Quizs 提供方模型列表里`);
          }
          if (!thinkingSupported) {
            problems.push(`思考级别 ${text(thinkingVal)} 不在 ${providerStr} 支持的档位里（${subEntry.thinking.join("、")}）`);
          }
        } else if (apiEntry) {
          const modelListed = apiEntry.model === modelStr;
          const thinkingSupported =
            typeof thinkingVal === "string"
              ? (apiEntry.thinking as readonly string[]).includes(thinkingVal)
              : true;
          out.set("model_listed", modelListed);
          out.set("thinking_supported", thinkingSupported);
          if (!modelListed) {
            problems.push(`${providerStr}/${modelStr} 不在 Quizs 提供方模型列表里`);
          }
          if (!thinkingSupported) {
            problems.push(`思考级别 ${text(thinkingVal)} 不在 ${providerStr} 支持的档位里（${apiEntry.thinking.join("、")}）`);
          }
        } else {
          out.set("model_listed", false);
          out.set("thinking_supported", false);
          problems.push(`Quizs 没有 ${providerStr} 这条路由`);
        }
      } else {
        // 第 214 轮：就绪是 run 的预检里与 attempt 无关的那几条（quizsReadiness，同样的 helper）；三项事实取 live status：档案的模型就是
        // 绑定的模型、state 是 ready、档位在档案的 thinking 里
        const executor = new Map<string, PyValue>(["provider", "model", "thinking", "account"].map((key) => [key, key === "account" ? accountId : field(key)]));
        // 惰性载入：run-quizs 牵着 run 的一整套模块，只有 doctor 探 quizs 时才要（每条 config 命令省下约 20 毫秒的载入）
        const { quizsReadiness } = await import("@themis/dispatcher/run-quizs");
        const [found, notes, status] = await quizsReadiness(probe.command, executor, purePathStr(repo.agentDir, "mailbox"), repo.root, env);
        const profileObj = status !== null && isDict(status.get("profile")) ? (status.get("profile") as PyDict) : null;
        const listed = profileObj?.get("thinking");
        const levels = Array.isArray(listed) ? listed : [];
        out.set("model_listed", profileObj === null ? null : pyEq(profileObj.get("model") ?? null, field("model")));
        out.set("auth_ready", status !== null && status.get("state") === "ready");
        out.set("thinking_supported", profileObj === null ? null : levels.some((level) => pyEq(level, field("thinking"))));
        problems.push(...found);
        quizsNotes.push(...notes);
        if (isSub && resolvedAccountProv !== null) {
          const route = SUBSCRIPTION_ROUTES[resolvedAccountProv];
          const modelListed = route.defaultModels.includes(modelStr) || isAccountDeclaredModel;
          const thinkingSupported =
            typeof thinkingVal === "string"
              ? (route.thinking as readonly string[]).includes(thinkingVal)
              : true;
          out.set("model_listed", modelListed);
          out.set("thinking_supported", thinkingSupported);
          if (!modelListed) {
            problems.push(`${providerStr}/${modelStr} 不在 Quizs 提供方模型列表里`);
          }
          if (!thinkingSupported) {
            problems.push(`思考级别 ${text(thinkingVal)} 不在 ${resolvedAccountProv} 支持的档位里（${route.thinking.join("、")}）`);
          }
        }
      }
    }
  }
  out.set("notes", [...(probe?.notes ?? []), ...quizsNotes]);
  if ((field("role") === "execution" || field("role") === "contract") && pyTruthy(config.get("allowed_executors"))) {
    // 与内核同一个判定，含固定的 thinking（闸二总复核 S3）
    const problem = allowedExecutorCheck(config, field("provider"), field("model"), field("thinking"));
    out.set("allowed", problem === null);
    if (problem !== null && problem[0] === "missing") {
      problems.push(`${text(field("provider"))}/${text(field("model"))} 不在 allowed_executors 里`);
    } else if (problem !== null) {
      problems.push(`allowed_executors 把 ${text(field("provider"))}/${text(field("model"))} 的思考级别固定为 ${text(problem[1])}，profile 是 ${text(field("thinking"))}`);
    }
  } else {
    out.set("allowed", null);
  }
  if (isSub) {
    const resolvedProv = providerField !== null ? resolveAccountProviderId(providerField) : null;
    const resolvedAccountId = accountId ?? `${resolvedProv ?? text(field("provider"))}-default`;
    const isApiKey = resolvedProv !== null && isApiKeyAccountProvider(resolvedProv);
    const acctKind = isApiKey ? "API 账号" : "订阅账号";
    const [{ AccountStore, computeAccountStatus }, { CredentialVault }] = await Promise.all([
      import("@themis/quizs-auth/accounts"),
      import("@themis/quizs-auth/credentials"),
    ]);
    const vault = new CredentialVault();
    const store = new AccountStore({ vault });
    const record = await store.get(resolvedAccountId);
    const hasSecret = await store.hasSecret(resolvedAccountId);
    const accountStatus = record ? computeAccountStatus(record, hasSecret) : (hasSecret ? "active" : "missing_secret");
    out.set("account", resolvedAccountId);
    out.set("account_status", accountStatus);
    const alreadyReported = problems.some((p) => p.includes(resolvedAccountId));
    if (record === null && !hasSecret) {
      out.set("auth_ready", false);
      if (!alreadyReported) {
        problems.push(
          `${acctKind} ${resolvedAccountId} 未登录或未登记（运行 themis auth login${resolvedProv ? ` --provider ${resolvedProv} --account ${resolvedAccountId}${isApiKey ? " --mode api_key" : ""}` : ""}）`,
        );
      }
    } else if (accountStatus === "missing_secret" || accountStatus === "expired") {
      out.set("auth_ready", false);
      if (!alreadyReported) {
        problems.push(
          `${acctKind} ${resolvedAccountId} 状态不可用（${accountStatus}，${isApiKey && resolvedProv ? `运行 themis auth login --provider ${resolvedProv} --account ${resolvedAccountId} --mode api_key` : "运行 themis auth refresh 或重新登录"}）`,
        );
      }
    } else {
      out.set("auth_ready", true);
    }
  } else {
    out.set("account", accountId);
  }
  const credentials = credentialReady(env, isDict(spec) ? (spec.has("credential_env") ? spec.get("credential_env") : []) : []);
  out.set("credentials", credentials);
  const missing = [...credentials].filter(([, ready]) => !ready).map(([name]) => String(name));
  if (missing.length) problems.push(`凭据变量不可用（被移除、没有设置或为空）：${missing.join("、")}`);
  out.set("ready", !problems.length);
  return out;
}

/** 一个合同版本的执行模型记录能不能跑：命令按 run 的顺序解析（runtime 不必仍在配置里登记），模型列表、登录与思考级别都用
 * 记录里的值与 child_env(config)；允许列表按当前配置判断。 */
async function recordReadiness(repo: LocalRepo, config: PyDict, env: Env, caches: Caches, planKey: string): Promise<PyDict> {
  if (isGlobalRepo(repo)) throw new ConfigError("--record 仅在 Git 仓库中可用（当前为全局配置模式）", EXIT_USAGE);
  const match = PLAN_KEY_RE.exec(planKey);
  if (match === null) throw new ConfigError(`--record 写成 <task-id>.v<N>：${shownValue(planKey)}`, EXIT_USAGE);
  const taskId = match.groups?.["task"] as string;
  const version = BigInt(match.groups?.["ver"] as string);
  const record = loadBindingRecord(repo.root, taskId, version);
  if (record === null) throw new ConfigError(`${planKey} 还没有版本记录：第一次 prepare 才会建立；核验当前绑定用 config doctor`);
  const entry: PyDict = new Map(["role", "profile", "runtime", "adapter", "provider", "model", "thinking", "account"].map((key) => [key, record.get(key) ?? null]));
  const adapter = ADAPTERS[record.get("adapter") as string];
  entry.set("connected", Object.hasOwn(ADAPTERS, record.get("adapter") as string) && Boolean(adapter?.headless_roles.includes(record.get("role") as string)));
  const out = await headlessReadiness(repo, config, env, caches, entry);
  out.set("record", bindingRecordRel(taskId, version));
  return out;
}

function printDoctor(env: RolesEnv, rows: PyDict[]): void {
  const ready = rows.every((row) => row.get("ready"));
  if (env.args.json) {
    printJson(env.out, new Map<string, PyValue>([["ready", ready], ["roles", rows]]));
    return;
  }
  for (const row of rows) {
    const get = (key: string): PyValue => row.get(key) ?? null;
    if (row.has("text")) {
      env.out.print(`${padRight(text(get("role")), 16)} ${text(get("text"))}`);
      continue;
    }
    if (pyTruthy(get("record"))) env.out.print(`版本记录 ${text(get("record"))}`);
    const command = (get("command") as string[] | null) ?? [];
    env.out.print(
      `${padRight(text(get("role")), 16)} ${get("ready") ? "就绪" : "未就绪"} · profile ${text(get("profile"))} · runtime ${text(get("runtime"))}` +
        `（${text(get("adapter"))}，${row.has("source") ? text(get("source")) : "missing"} ${command.join(" ")}）· ${(get("version") as string | null) || ""}`,
    );
    const credentials = [...(get("credentials") as PyDict)].map(([name, isReady]) => `${String(name)} ${isReady ? "可用" : "不可用"}`).join("、");
    env.out.print(
      `${padRight("", 16)} 模型 ${text(get("provider"))}/${text(get("model"))} · thinking ${text(get("thinking"))} · 模型列表 ${yesNo(row.get("model_listed"))}` +
        ` · 登录 ${yesNo(row.get("auth_ready"))} · 思考级别 ${yesNo(row.get("thinking_supported"))}` +
        ` · 允许列表 ${get("allowed") === null ? "不限制" : yesNo(get("allowed"))} · 凭据 ${credentials || "无"} · ${pyTruthy(get("connected")) ? "已接通" : "未接通"}`,
    );
    for (const note of (row.get("notes") as string[] | undefined) ?? []) env.out.print(`  ${note}`);
    for (const problem of get("problems") as string[]) env.out.print(`  - ${problem}`);
  }
  env.out.print(ready ? "全部就绪" : "有未就绪的角色");
}

async function doctor(env: RolesEnv): Promise<number> {
  const { ctx, config } = openChecked(env);
  const [childEnvironment] = childEnv(config);
  const caches: Caches = { byRuntime: new Map() };
  const rows: PyDict[] = [];
  // 按版本记录核验：与 run 用同一条命令、同一个模型与思考级别（闸二总复核第 2 轮 S4）
  if (env.args.record) rows.push(await recordReadiness(ctx.repo, config, childEnvironment, caches, env.args.record));
  for (const row of env.args.record ? [] : roleRows(config)) {
    const binding = row.get("binding");
    if (!isDict(binding) || binding.get("mode") !== "headless") {
      const mode = isDict(binding) && binding.size ? (binding.get("mode") ?? null) : null;
      rows.push(new Map<string, PyValue>([["role", row.get("role") ?? null], ["mode", mode], ["problems", []], ["text", roleText(row)], ["ready", true]]));
      continue;
    }
    rows.push(await headlessReadiness(ctx.repo, config, childEnvironment, caches, row));
  }
  printDoctor(env, rows);
  return rows.every((row) => row.get("ready")) ? EXIT_OK : EXIT_FAIL;
}

// --- quizs providers | live（Quizs 的只读事实，r3 第 165 轮）-----------------------------------------------------

/** kit_roles 的 QUIZS_LIVE_ROOT、QUIZS_LIVE_NAMES、QUIZS_LIVE_ENV、QUIZS_PROFILE_IDS（与 kit_hub 的同名常量相同，那边有核对）。 */
const QUIZS_LIVE_ROOT = "quizs-live";
const QUIZS_LIVE_NAMES = ["plan.json", "profile.json", "qualification.json"];
const QUIZS_LIVE_ENV = ["QUIZS_LIVE_PLAN", "QUIZS_PROVIDER_PROFILE", "QUIZS_QUALIFICATION"];
const QUIZS_PROFILE_IDS: readonly (readonly [string, string])[] = [["deepseek", "deepseek-api"], ["minimax", "minimax-m-plan"], ["stepfun", "stepfun-cn-step-plan"], ["glm", "glm-coding-plan"]];
const QUIZS_PROVIDERS_SCHEMA = "quizs.providers.v1";
const QUIZS_LIVE_SCHEMA = "quizs.live-status.v1";
const QUIZS_TIMEOUT = 30;
const QUIZS_LIVE_STATES: readonly PyValue[] = ["ready", "expired", "build_mismatch", "invalid", "missing"];
/** kit_roles 的 QUIZS_STATE_ROOT、QUIZS_PERMIT_STORE（T071 D1/D2）：hub 的工人共用的名额库目录（信箱下）与它的库文件名。 */
const QUIZS_STATE_ROOT = "quizs-state";
const QUIZS_PERMIT_STORE = "provider-permits.sqlite";

/** json.loads(text)，except ValueError 时为 None（RecursionError 照抛，同 Python）。 */
function loadsOrNone(text: string): PyValue {
  try {
    return loads(text);
  } catch (error) {
    if (!(error instanceof PyJsonError) || error.kind === "RecursionError") throw error;
    return null;
  }
}

/** quizs_command: use @themis/dispatcher/quizs resolveQuizsCommand. */
const quizsCommand = (): string[] => resolveQuizsCommand();

/** kit_roles._quizs_json：跑一条 Quizs 的只读命令，交回 [输出的 JSON 对象, 问题, 退出码]；读出来了就是退出 0，不另带退出码。 */
async function quizsJson(command: readonly string[], words: readonly string[], env: Env, schema: string): Promise<[PyDict, null] | [null, string, number]> {
  const [code, out, err] = await runCapture([...command, ...words], { env, timeout: QUIZS_TIMEOUT });
  if (code === 0) {
    const data = loadsOrNone(out);
    if (isDict(data) && data.get("schema_version") === schema) return [data, null];
  }
  const lines = pySplitlines(redactSecrets(code ? err : out)).map(pyStrip).filter((line) => line !== "");
  const detail = code ? `退出码 ${code}` : `输出不是 ${schema} 的 JSON 对象`;
  const last = lines.at(-1);
  return [null, `quizs ${words.slice(0, 2).join(" ")} 失败（${detail}）${last === undefined ? "" : `：${codePoints(last).slice(0, 200).join("")}`}`, code];
}

/**
 * kit_roles._quizs_version（第 214 轮）：quizs 的版本，交回 [退出码, 版本, 问题]。quizs 不认 --version（Quizs 的 main.ts 用 parseArgs 严格解析，
 * 不认得的旗标按用法错退出 2），版本是 providers list 交回的 build_id；读不出时版本是空串，问题照 config quizs providers 的说法。
 */
async function quizsVersion(command: readonly string[], env: Env): Promise<[number, string, string | null]> {
  ensureArgvSafe(command); // 同 probeVersion：本机文件给出的批处理包装，参数含特殊字符时不运行
  const [data, problem, code = 0] = await quizsJson(command, ["providers", "list"], env, QUIZS_PROVIDERS_SCHEMA);
  const build = data === null ? null : (data.get("build_id") ?? null);
  return [code, typeof build === "string" ? redactSecrets(build) : "", problem];
}

async function quizsProviders(env: RolesEnv): Promise<number> {
  const { config } = openChecked(env);
  const [childEnvironment] = childEnv(config);
  const [data, problem] = await quizsJson(quizsCommand(), ["providers", "list"], childEnvironment, QUIZS_PROVIDERS_SCHEMA);
  const providers = data === null ? null : data.get("providers");
  if (data === null || !Array.isArray(providers) || !providers.every(isDict)) {
    throw new ConfigError(problem ?? "quizs providers list 给的 providers 不是对象的列表");
  }
  if (env.args.json) {
    printJson(env.out, new Map<string, PyValue>([["build_id", data.get("build_id") ?? null], ["providers", providers]]));
    return EXIT_OK;
  }
  if (!providers.length) env.out.print("quizs providers list 没有列出提供方");
  for (const item of providers as PyDict[]) {
    const thinking = item.get("thinking");
    const levels = Array.isArray(thinking) ? thinking.map((level) => text(level)).join("、") : text(thinking);
    env.out.print(`${padRight(text(item.get("provider")), 10)} ${padRight(text(item.get("id")), 22)} ${padRight(text(item.get("model")), 16)} ${levels}`);
  }
  return EXIT_OK;
}

interface LiveSet {
  readonly source: string;
  readonly provider: string | null;
  readonly live_dir: string | null;
  readonly problem: string | null;
}

const isDir = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

const THEMIS_LIVE_ENV = ["THEMIS_LIVE_PLAN", "THEMIS_PROVIDER_PROFILE", "THEMIS_QUALIFICATION"];

/** kit_roles._quizs_live_sets：信箱 quizs-live/ 下的每个目录，再加环境变量给的那一套。 */
function quizsLiveSets(root: string): LiveSet[] {
  const folder = purePathStr(root, ".agent", "mailbox", QUIZS_LIVE_ROOT);
  const names = isDir(folder) ? readdirSync(folder).filter((name) => isDir(purePathStr(folder, name))).sort(cmpCodePoints) : [];
  const sets: LiveSet[] = names.map((name) => ({ source: "mailbox", provider: name, live_dir: purePathStr(folder, name), problem: null }));
  const given = QUIZS_LIVE_ENV.map((name, index) => {
    const primary = process.env[THEMIS_LIVE_ENV[index] as string] ?? "";
    return primary !== "" ? primary : (process.env[name] ?? "");
  });
  if (!given.some((value) => value !== "")) return sets;
  const missing = QUIZS_LIVE_ENV.filter((_name, index) => given[index] === "");
  if (missing.length) return [...sets, { source: "env", provider: null, live_dir: null, problem: `没有设 ${missing.join("、")}` }];
  if (new Set(given.map(purePathParent)).size > 1 || given.some((value, index) => purePathName(value) !== QUIZS_LIVE_NAMES[index])) {
    const problem = `环境给的三份 live 文件不在同一个目录或不叫 ${QUIZS_LIVE_NAMES.join("、")}：quizs live status 只认一个目录`;
    return [...sets, { source: "env", provider: null, live_dir: null, problem }];
  }
  return [...sets, { source: "env", provider: null, live_dir: purePathParent(given[0] as string), problem: null }];
}

function quizsProviderOf(status: PyDict): string | null {
  const profile = status.get("profile");
  const id = isDict(profile) ? profile.get("id") : null;
  return QUIZS_PROFILE_IDS.find(([, known]) => known === id)?.[0] ?? null;
}

/**
 * kit_roles._quizs_permits_line（T071 D1/D2）：permits 是对象才有这一行；已占与容量照打，排队与已退出只认真正的整数（pyjson 的 bigint，
 * bool、小数都不算）且大于 0，别的一律当 0。
 */
function quizsPermitsLine(permits: PyValue | undefined): string | null {
  if (!isDict(permits)) return null;
  const counts = permits.get("counts");
  const queued = isDict(counts) ? counts.get("queued") : null;
  const orphaned = permits.get("orphaned");
  let line = `  名额：已占 ${text(permits.get("occupied"))}/${text(permits.get("capacity"))}`;
  if (typeof queued === "bigint" && queued > 0n) line += `；排队 ${text(queued)}`;
  if (typeof orphaned === "bigint" && orphaned > 0n) line += `；其中 ${text(orphaned)} 个的请求进程已退出`;
  return line;
}

async function quizsLive(env: RolesEnv): Promise<number> {
  const { ctx, config } = openChecked(env);
  if (isGlobalRepo(ctx.repo)) {
    if (env.args.json) {
      printJson(env.out, new Map<string, PyValue>([["live", []], ["notes", [GLOBAL_MODE_SKIP_GIT_NOTE]]]));
      return EXIT_OK;
    }
    env.out.print(`全局配置模式没有仓库信箱（${GLOBAL_MODE_SKIP_GIT_NOTE}）`);
    return EXIT_OK;
  }
  const [childEnvironment] = childEnv(config);
  const command = quizsCommand();
  // T071 D1/D2：库文件在才带上名额库（Quizs M14 起 live status 报 permits）；目录不在、是文件、里面没有库文件时 Quizs 都按用法错退出 2
  const stateDir = purePathStr(ctx.repo.root, ".agent", "mailbox", QUIZS_STATE_ROOT);
  const store = isFile(purePathStr(stateDir, QUIZS_PERMIT_STORE)) ? ["--provider-state-dir", stateDir] : [];
  const rows: PyDict[] = [];
  for (const set of quizsLiveSets(ctx.repo.root)) {
    let status: PyDict | null = null;
    let { provider, problem } = set;
    if (set.live_dir !== null) [status, problem] = await quizsJson(command, ["live", "status", "--live-dir", set.live_dir, ...store], childEnvironment, QUIZS_LIVE_SCHEMA);
    if (status !== null && !QUIZS_LIVE_STATES.includes(status.get("state") ?? null)) {
      problem = `quizs live status 给的 state 不认得：${shownValue(status.get("state"))}`;
      status = null;
    }
    if (provider === null && status !== null) provider = quizsProviderOf(status);
    rows.push(new Map<string, PyValue>([["source", set.source], ["provider", provider], ["live_dir", set.live_dir], ["problem", problem], ["status", status]]));
  }
  if (env.args.json) {
    printJson(env.out, new Map<string, PyValue>([["live", rows]]));
    return EXIT_OK;
  }
  if (!rows.length) env.out.print(`没有 live 文件：信箱的 ${QUIZS_LIVE_ROOT}/ 下没有目录，也没有设 ${QUIZS_LIVE_ENV.join("、")}`);
  for (const row of rows) {
    const status = (row.get("status") as PyDict | null) ?? new Map<string, PyValue>();
    const state = status.get("state");
    const head = `${padRight((row.get("provider") as string | null) || "?", 10)} ${padRight(row.get("source") as string, 8)} ${padRight(pyTruthy(state ?? null) ? text(state) : "读不出", 15)} ${(row.get("live_dir") as string | null) || ""}`;
    env.out.print(pyRstrip(head));
    const missing = status.get("missing");
    const note = row.get("problem") || (Array.isArray(missing) && missing.length ? `缺 ${missing.map((name) => text(name)).join("、")}` : status.get("problem") ?? null);
    if (pyTruthy(note ?? null)) env.out.print(`  ${text(note)}`);
    const permits = quizsPermitsLine(status.get("permits"));
    if (permits) env.out.print(permits);
  }
  return EXIT_OK;
}

const HANDLERS: Readonly<Record<string, (env: RolesEnv) => Promise<number>>> = {
  "runtime scan": runtimeScan,
  "runtime probe": runtimeProbe,
  models,
  doctor,
  "quizs providers": quizsProviders,
  "quizs live": quizsLive,
};

/** 会运行本机 CLI 的 kit_roles 子命令（config 之后的部分）。 */
export const PROBE_COMMANDS = Object.keys(HANDLERS);

/** kit_roles._run：调度器的错误（找不到 pi、批处理参数不安全等）转成配置中心的错误。 */
export async function runProbeCommand(path: string, env: RolesEnv): Promise<number> {
  const handler = HANDLERS[path];
  if (handler === undefined) throw new ConfigError(`内部错误：TS 实现还没有 config ${path}`, EXIT_USAGE);
  try {
    return await handler(env);
  } catch (error) {
    if (error instanceof DispatchError) throw new ConfigError(error.message, error.code === EXIT_FAIL || error.code === EXIT_USAGE ? error.code : EXIT_FAIL);
    throw error;
  }
}
