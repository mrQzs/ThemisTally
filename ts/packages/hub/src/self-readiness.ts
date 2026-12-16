// 自我迭代模型与运行环境就绪检查（严格只读，不自动创建 .agent/mailbox/）。
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pyGet } from "@themis/base/pyfmt";
import { PyJsonError, type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { pyWhich } from "@themis/base/pyshutil";
import { pyStrip } from "@themis/base/pyre";
import { globalLayout } from "@themis/config/global-store";
import { effectiveBinding } from "@themis/config/roles-binding";
import { HUB_POSTS, configErrors, hubBinding } from "@themis/config/roles-check";
import { configWithBytes } from "@themis/dispatcher/kernel-config";
import {
  QUIZS_LIVE_NAMES,
  QUIZS_LIVE_ROOT,
  QUIZS_PROFILE_IDS,
  type QuizsNativeExecutables,
  isSubscriptionRouteProvider,
  quizsLiveFiles,
  quizsLivePlan,
  quizsNativeExecutables,
  resolveQuizsCommand,
} from "@themis/dispatcher/quizs";
import { DispatchError, Repo, git as dispatcherGit } from "@themis/dispatcher/repo";
import { isApiKeyAccountProvider, resolveAccountProviderId } from "@themis/quizs-auth/account-registry";
import { AccountStore, computeAccountStatus } from "@themis/quizs-auth/accounts";
import { CredentialVault } from "@themis/quizs-auth/credentials";
import { boundSpec } from "./bindings.ts";
import { COORDINATOR } from "./constants.ts";

export interface RoleReadinessItem {
  readonly post: string;
  readonly profile: string | null;
  readonly provider: string;
  readonly model: string;
  readonly thinking: string;
  readonly auth_mode: "api" | "subscription" | "test_driver";
  readonly ready: boolean;
  readonly problems: readonly string[];
}

export interface SelfIterateReadiness {
  readonly ready: boolean;
  readonly mode: "live" | "offline_stub" | "unconfigured";
  readonly repo_root: string;
  readonly roles: readonly RoleReadinessItem[];
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
  readonly next_steps: readonly string[];
}

export interface AccountReadinessProbe {
  readonly recordExists: boolean;
  readonly hasSecret: boolean;
  readonly status: string;
}

export interface CheckSelfIterateReadinessOptions {
  readonly testDriver?: boolean;
  readonly checkQuizsCommand?: () => readonly string[];
  readonly checkNativeExecutables?: (cmd: readonly string[]) => QuizsNativeExecutables | null;
  readonly checkAccount?: (accountId: string) => Promise<AccountReadinessProbe>;
  readonly checkLiveFiles?: (hubRoot: string | null, provider: string) => [Map<string, string> | null, string | null];
}

const POST_TO_AGENT: Readonly<Record<string, string>> = {
  coordinator: COORDINATOR,
  planner: "planner-opus",
  contract: "contract-glm",
  gate: "gate-sonnet",
  audit: "audit-sonnet",
  exec: "exec-step",
};

function isRegularFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function loadGlobalConfigSafe(): PyDict | null {
  try {
    const file = globalLayout().configPath;
    if (!isRegularFile(file)) return null;
    const parsed = loads(readFileSync(file, "utf8"));
    return parsed instanceof Map ? parsed : null;
  } catch {
    return null;
  }
}

function commandReachable(cmd: readonly string[]): boolean {
  if (cmd.length === 0) return false;
  const bin = cmd[0] ?? "";
  if (!bin) return false;
  const hasPathSep = bin.includes("/") || bin.includes("\\");
  if (hasPathSep) {
    if (!existsSync(bin)) return false;
  } else if (pyWhich(bin) === null) {
    return false;
  }
  const entry = cmd[1];
  if (entry && (entry.endsWith(".ts") || entry.endsWith(".js") || entry.endsWith(".mjs")) && !existsSync(entry)) {
    return false;
  }
  return true;
}

function validateLiveFileBundle(live: Map<string, string>, provider: string): string[] {
  const problems: string[] = [];
  for (const [flag] of QUIZS_LIVE_NAMES) {
    const path = live.get(flag);
    if (!path || !isRegularFile(path)) {
      problems.push(`缺少 ${provider} 的 live 文件 ${flag}：${path ?? "未指定"}`);
    }
  }
  if (problems.length > 0) return problems;

  const planPath = live.get("--live-plan") as string;
  const [, planErr] = quizsLivePlan(planPath);
  if (planErr !== null) problems.push(planErr);

  const profilePath = live.get("--provider-profile") as string;
  try {
    const parsed = loads(readFileSync(profilePath, "utf8"));
    if (!(parsed instanceof Map)) {
      problems.push(`提供方档案 ${profilePath} 必须是 JSON 对象`);
    } else {
      const id = pyGet(parsed, "id");
      const expectedId = QUIZS_PROFILE_IDS[provider];
      if (typeof id === "string" && Object.values(QUIZS_PROFILE_IDS).includes(id) && expectedId && id !== expectedId) {
        problems.push(`live 档案 id=${id} 与提供方 ${provider}（期望 ${expectedId}）不匹配`);
      }
    }
  } catch (error) {
    if (error instanceof PyJsonError || (error instanceof Error && "code" in error)) {
      problems.push(`读不出提供方档案 ${profilePath}`);
    } else {
      throw error;
    }
  }

  const qualPath = live.get("--qualification") as string;
  try {
    const parsed = loads(readFileSync(qualPath, "utf8"));
    if (!(parsed instanceof Map)) {
      problems.push(`资格证书 ${qualPath} 必须是 JSON 对象`);
    }
  } catch (error) {
    if (error instanceof PyJsonError || (error instanceof Error && "code" in error)) {
      problems.push(`读不出资格证书 ${qualPath}`);
    } else {
      throw error;
    }
  }
  return problems;
}

function addUnique(list: string[], item: string): void {
  if (!list.includes(item)) list.push(item);
}

/**
 * 检查指定仓库的多轮自我迭代就绪状态。
 * 严格只读（不调用 hub.ensure()，不创建 .agent/mailbox/）。
 */
export async function checkSelfIterateReadiness(
  repoRoot: string,
  options: CheckSelfIterateReadinessOptions = {},
): Promise<SelfIterateReadiness> {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const nextSteps: string[] = [];
  const roles: RoleReadinessItem[] = [];

  let resolvedRoot = repoRoot;
  let repo: Repo | null = null;
  try {
    repo = Repo.discover(repoRoot);
    resolvedRoot = repo.root;
  } catch (error) {
    const msg = error instanceof DispatchError ? error.message : (error as Error).message;
    addUnique(blockers, `目标目录不是有效的 Git 主工作区：${msg}`);
    addUnique(nextSteps, "在有效的 Git 主工作区目录中运行，或使用 --repo <DIR> 指定仓库根目录");
    return {
      ready: false,
      mode: options.testDriver ? "offline_stub" : "unconfigured",
      repo_root: resolvedRoot,
      roles,
      blockers,
      warnings,
      next_steps: nextSteps,
    };
  }

  const headCheck = dispatcherGit(["rev-parse", "--verify", "HEAD"], resolvedRoot);
  if (headCheck.status !== 0) {
    addUnique(blockers, "当前 Git 仓库没有有效的 HEAD 提交");
    addUnique(nextSteps, "先在目标仓库创建初始提交后再启动自我迭代");
  } else {
    const branchCheck = dispatcherGit(["symbolic-ref", "--short", "-q", "HEAD"], resolvedRoot);
    if (branchCheck.status !== 0 || !pyStrip(branchCheck.stdout.toString("utf8"))) {
      addUnique(blockers, "当前处于 detached HEAD 状态，必须先切换到本地分支");
      addUnique(nextSteps, "git checkout -b self-iterate  # 或切换到目标开发分支");
    }
  }

  if (options.testDriver) {
    for (const post of HUB_POSTS) {
      const agent = POST_TO_AGENT[post] as string;
      const spec = boundSpec(agent, null);
      roles.push({
        post,
        profile: null,
        provider: spec.provider ?? "test-driver",
        model: spec.model ?? "test-driver",
        thinking: spec.thinking ?? "high",
        auth_mode: "test_driver",
        ready: blockers.length === 0,
        problems: blockers.length === 0 ? [] : [...blockers],
      });
    }
    return {
      ready: blockers.length === 0,
      mode: "offline_stub",
      repo_root: resolvedRoot,
      roles,
      blockers,
      warnings,
      next_steps: nextSteps,
    };
  }

  // 读取仓库配置（Hub/Dispatcher 运行时仅读取 <repo>/.agent/dispatch.config.json，严格只读）
  let repoCfg: PyDict = new Map();
  try {
    repoCfg = configWithBytes(repo)[0];
  } catch (error) {
    const msg = error instanceof DispatchError ? error.message : (error as Error).message;
    addUnique(blockers, `读取仓库配置失败：${msg}`);
    addUnique(nextSteps, `themis config validate --repo "${resolvedRoot}"`);
  }

  const repoHasHubRoles = repoCfg.get("hub_roles") instanceof Map;
  if (!repoHasHubRoles) {
    const globalCfg = loadGlobalConfigSafe();
    if (globalCfg !== null && globalCfg.get("hub_roles") instanceof Map) {
      addUnique(
        blockers,
        "仓库 .agent/dispatch.config.json 未配置 hub_roles（检测到全局配置中有 hub_roles，但 Hub/Dispatcher 仅读取仓库配置）",
      );
      addUnique(nextSteps, `themis install "${resolvedRoot}" --merge-global prefer-global`);
    } else {
      addUnique(blockers, "仓库 .agent/dispatch.config.json 未配置 hub_roles");
    }
    addUnique(nextSteps, `themis config role match --apply --repo "${resolvedRoot}"`);
    addUnique(nextSteps, `themis config hub set <post> <profile> --repo "${resolvedRoot}"`);
  }

  const cfgErrs = configErrors(repoCfg);
  if (cfgErrs.length > 0) {
    for (const err of cfgErrs) addUnique(blockers, `配置校验失败：${err}`);
    addUnique(nextSteps, `themis config validate --repo "${resolvedRoot}"`);
  }

  // 检查 quizs 命令与 Win32 原生二进制
  let quizsCmd: readonly string[] = [];
  try {
    quizsCmd = options.checkQuizsCommand ? options.checkQuizsCommand() : resolveQuizsCommand();
    if (!commandReachable(quizsCmd)) {
      addUnique(blockers, `quizs 命令不可用：${quizsCmd.join(" ")}`);
      addUnique(nextSteps, "设置 THEMIS_QUIZS_CMD 或将 quizs 安装到 PATH 中");
    }
  } catch (error) {
    const msg = error instanceof DispatchError ? error.message : (error as Error).message;
    addUnique(blockers, `解析 quizs 命令失败：${msg}`);
    addUnique(nextSteps, "设置 THEMIS_QUIZS_CMD 指向有效的 quizs 可执行文件或入口");
  }

  if (process.platform === "win32") {
    const native = options.checkNativeExecutables ? options.checkNativeExecutables(quizsCmd) : quizsNativeExecutables(quizsCmd);
    if (native === null) {
      addUnique(blockers, "找不到 Quizs Win32 原生组件（worktree-runner.exe、worktree-fs.exe）");
      addUnique(nextSteps, "设置 THEMIS_NATIVE_DIR 指向包含 worktree-runner.exe、worktree-fs.exe、broker-pipe.exe 的目录");
    } else if (native.brokerPipeExe === null) {
      addUnique(blockers, "找不到 broker-pipe.exe，Windows Broker v2 IPC 无法启动");
      addUnique(nextSteps, "确保 broker-pipe.exe 与 worktree-runner.exe 位于同一原生组件目录");
    }
  }

  // 严格对照 repoCfg 校验 hub_roles.exec.profile === roles.execution.profile
  const execBinding = cfgErrs.length === 0 ? hubBinding(repoCfg, "exec") : null;
  const execProfileRaw = execBinding?.get("profile") ?? null;
  const execProfile = typeof execProfileRaw === "string" && execProfileRaw.length > 0 ? execProfileRaw : null;
  const executionBinding = effectiveBinding(repoCfg, "execution");
  const executionProfileRaw = executionBinding?.get("profile") ?? null;
  const executionProfile = typeof executionProfileRaw === "string" && executionProfileRaw.length > 0 ? executionProfileRaw : null;

  if (execProfile === null) {
    addUnique(blockers, "hub_roles.exec 未绑定 profile（无法确定执行模型）");
    addUnique(nextSteps, `themis config hub set exec <profile> --repo "${resolvedRoot}"`);
  } else if (executionProfile !== execProfile) {
    addUnique(
      blockers,
      `hub_roles.exec.profile（${execProfile}）与 roles.execution.profile（${executionProfile ?? "未绑定"}）不一致`,
    );
    addUnique(nextSteps, `themis config role set execution ${execProfile} --repo "${resolvedRoot}"`);
  }

  // 检查 6 个 hub_roles 的绑定与凭据
  const mailboxDir = join(resolvedRoot, ".agent", "mailbox");
  const mailboxExists = existsSync(mailboxDir);
  const liveProbe = options.checkLiveFiles ?? quizsLiveFiles;
  let accountStore: AccountStore | null = null;
  const probeAccount = async (accountId: string): Promise<AccountReadinessProbe> => {
    if (options.checkAccount) return options.checkAccount(accountId);
    if (accountStore === null) {
      const vault = new CredentialVault();
      accountStore = new AccountStore({ vault });
    }
    const record = await accountStore.get(accountId);
    const hasSecret = await accountStore.hasSecret(accountId);
    const status = record ? computeAccountStatus(record, hasSecret) : (hasSecret ? "active" : "missing_secret");
    return { recordExists: record !== null, hasSecret, status };
  };

  for (const post of HUB_POSTS) {
    const agent = POST_TO_AGENT[post] as string;
    const binding = cfgErrs.length === 0 ? hubBinding(repoCfg, post) : null;
    const spec = boundSpec(agent, binding);
    const profileRaw = binding?.get("profile") ?? null;
    const profile = typeof profileRaw === "string" ? profileRaw : null;
    const provider = spec.provider ?? "deepseek";
    const model = spec.model ?? "";
    const thinking = spec.thinking ?? "high";
    const account = (spec as { readonly account?: string | undefined }).account ?? null;
    const isSub = isSubscriptionRouteProvider(provider, account);
    const resolvedId = isSub ? resolveAccountProviderId(provider) : null;
    const isApiKeyAcct = resolvedId !== null && isApiKeyAccountProvider(resolvedId);
    const authMode: "api" | "subscription" = !isSub || isApiKeyAcct ? "api" : "subscription";
    const roleProblems: string[] = [];

    if (binding === null) {
      addUnique(warnings, `hub_roles.${post} 未显式绑定，按默认规格 ${provider}/${model} 检查`);
    }
    if (post === "exec" && execProfile === null) {
      roleProblems.push("hub_roles.exec 未绑定 profile");
    } else if (post === "exec" && execProfile !== executionProfile) {
      roleProblems.push(`hub_roles.exec.profile (${execProfile}) 与 roles.execution.profile (${executionProfile ?? "未绑定"}) 不一致`);
    }

    if (isSub) {
      const loginProvider = resolvedId ?? provider;
      const resolvedAccountId =
        typeof account === "string" && account.trim().length > 0 ? account.trim() : `${loginProvider}-default`;
      const acctLabel = isApiKeyAcct ? "API 账号" : "订阅账号";
      const loginCmd = isApiKeyAcct
        ? `themis auth login --provider ${loginProvider} --account ${resolvedAccountId} --mode api_key`
        : `themis auth login --provider ${loginProvider} --account ${resolvedAccountId}`;
      try {
        const acct = await probeAccount(resolvedAccountId);
        if (!acct.recordExists && !acct.hasSecret) {
          roleProblems.push(`${acctLabel} ${resolvedAccountId} 未登录或未登记`);
          addUnique(nextSteps, `运行 ${loginCmd}`);
        } else if (acct.status === "missing_secret" || acct.status === "expired") {
          roleProblems.push(`${acctLabel} ${resolvedAccountId} 状态不可用（${acct.status}）`);
          addUnique(
            nextSteps,
            isApiKeyAcct
              ? `运行 ${loginCmd} 重新录入 API Key`
              : `运行 themis auth refresh --account ${resolvedAccountId} 或重新登录`,
          );
        } else if (acct.status === "expiring") {
          addUnique(warnings, `${acctLabel} ${resolvedAccountId} 即将过期，建议提前刷新`);
        }
      } catch (error) {
        roleProblems.push(`检查${acctLabel} ${resolvedAccountId} 失败：${(error as Error).message}`);
      }
    } else {
      const [live, liveErr] = liveProbe(mailboxExists ? mailboxDir : null, provider);
      if (live === null) {
        roleProblems.push(liveErr ?? `缺少 ${provider} 的 3 份 live 凭据文件`);
        addUnique(
          nextSteps,
          `为 ${provider} 准备 ${QUIZS_LIVE_ROOT}/${provider}/{plan.json,profile.json,qualification.json}（或同时设置 THEMIS_LIVE_PLAN、THEMIS_PROVIDER_PROFILE、THEMIS_QUALIFICATION），或切换为订阅账号`,
        );
      } else {
        const bundleProblems = validateLiveFileBundle(live, provider);
        for (const problem of bundleProblems) {
          roleProblems.push(problem);
        }
        if (bundleProblems.length > 0) {
          addUnique(nextSteps, `运行 themis config quizs live 检查 ${provider} 的 live 文件完整性`);
        }
      }
    }

    for (const p of roleProblems) addUnique(blockers, `[${post}] ${p}`);
    roles.push({
      post,
      profile,
      provider,
      model,
      thinking,
      auth_mode: authMode,
      ready: roleProblems.length === 0,
      problems: roleProblems,
    });
  }

  const ready = blockers.length === 0 && roles.every((r) => r.ready);
  return {
    ready,
    mode: ready ? "live" : "unconfigured",
    repo_root: resolvedRoot,
    roles,
    blockers,
    warnings,
    next_steps: nextSteps,
  };
}
