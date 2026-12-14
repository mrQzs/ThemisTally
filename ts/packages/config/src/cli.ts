// config 命令的 TS 入口（迁移第 ③ 步）：@themis/cli 收到 command 以 config 开头的 pyargs 时交给这里。
// 报错照 kit_config.main：ConfigError 写 `ERROR: ` 加 redact_tokens 之后的消息，退出码是它带的码。
// kit_root 与 lock_wait_seconds 只从 pyargs 的 context 取（迁移计划第 ③ 步：不设环境变量、也不设默认值），缺了按内部错误退出。
import path from "node:path";
import { PyOut } from "@themis/base/pyfmt";
import { dumps } from "@themis/base/pyjson";
import { redactTokens } from "@themis/base/secrets";
import { DispatchError, Repo } from "@themis/dispatcher/repo";
import { PLUGINS_ACTIONS, type PluginsArgs, runPluginsCommand } from "./plugins-commands.ts";
import { type HubMetricsSource, type HubReplyCommand, ROLES_COMMANDS, type RolesArgs, type RolesEnv, runRolesCommand } from "./roles-commands.ts";
import { PROBE_COMMANDS, runProbeCommand } from "./roles-probe.ts";
import { type WriteArgs, cmdDecisions, cmdInit, cmdRollback, cmdSet, cmdUnset } from "./write-commands.ts";
import { type ConfigArgs, cmdHistory, cmdSecret, cmdShow, cmdValidate, resolveTargetForCommand } from "./commands.ts";
import { type WriteContext, WriteMode, previewPayload, setWriteMode } from "./transaction.ts";
import { ConfigError, type Kit, kitAt } from "./validate.ts";

export interface ConfigContext {
  readonly kit_root?: unknown;
  readonly lock_wait_seconds?: unknown;
}

function defaultKitRoot(repoArg: string | null | undefined): string {
  try {
    return Repo.discover(repoArg ?? null).root;
  } catch {
    return path.resolve(import.meta.dirname, "../../../..");
  }
}

interface WriteModeArgs {
  readonly dry_run?: boolean;
  readonly json?: boolean;
  readonly expect_state?: string | null;
}

/** 已经转交给 TS 的 config 子命令；其余的仍由 Python 回答（③c 起逐片加进来）。 */
export const CONFIG_COMMANDS = [
  "config validate",
  "config show",
  "config history",
  "config secret",
  "config set",
  "config unset",
  "config init",
  "config decisions",
  "config rollback",
  ...ROLES_COMMANDS.map((path) => `config ${path}`),
  "config hub reply",
  "config hub stop",
  "config hub budget",
  "config hub recheck",
  "config hub sweep",
  ...PROBE_COMMANDS.map((path) => `config ${path}`),
  ...PLUGINS_ACTIONS.map((action) => `plugins ${action}`),
];

/** --dry-run --json 时收起 handler 写 stdout 的文字（只取 WARN 行进预览）；stderr 照常写。 */
class CapturingOut extends PyOut {
  text = "";

  override print(text = ""): void {
    this.text += `${text}\n`;
  }

  override write(text: string): void {
    this.text += text;
  }
}

/**
 * kit_config.run_in_write_mode：带 --dry-run 或 --expect-state 的写命令。--dry-run --json 收起 handler 的文字输出，stdout 只有
 * 一份预览 JSON；textDryRun 为真时（plugins 的文字预览）--dry-run 可以不带 --json。
 */
export function runInWriteMode(args: WriteModeArgs, out: PyOut, handler: (out: PyOut) => number, textDryRun = false): number {
  if (args.json && !args.dry_run) throw new ConfigError("--json 只与 --dry-run 一起用", 2);
  if (args.dry_run && args.expect_state != null) throw new ConfigError("--dry-run 与 --expect-state 不能一起用", 2);
  if (args.dry_run && !args.json && !textDryRun) throw new ConfigError("--dry-run 只输出 JSON：加 --json", 2);
  const mode = new WriteMode(Boolean(args.dry_run), args.expect_state ?? null);
  setWriteMode(mode);
  const capture = new CapturingOut();
  try {
    if (!args.json) return handler(out);
    handler(capture);
  } finally {
    setWriteMode(null); // 同一进程里接着跑的写入不能还是预览
  }
  out.print(dumps(previewPayload(mode, capture.text), { ensureAscii: false, indent: 2 }));
  return 0;
}

/** kit_config.main：带预览选项的子命令（Namespace 里有 dry_run）给了 --dry-run、--json 或 --expect-state 时走写模式。 */
const inWriteMode = (args: WriteModeArgs): boolean => "dry_run" in args && Boolean(args.dry_run || args.json || args.expect_state != null);

/**
 * kit_plugins.main：DispatchError 与 ConfigError 都写一行 `ERROR: ` 加 redact_tokens 之后的文字。带预览选项时走写模式，
 * --dry-run 不带 --json 是原有的文字预览。
 */
function runPlugins(args: PluginsArgs & WriteModeArgs, kit: Kit, lockWait: number, out: PyOut): number {
  const action = args.command[1] as string;
  const handler = (o: PyOut): number => runPluginsCommand(action, { args, kit, lockWaitSeconds: lockWait, out: o });
  try {
    return inWriteMode(args) ? runInWriteMode(args, out, handler, true) : handler(out);
  } catch (error) {
    if (error instanceof ConfigError || error instanceof DispatchError) {
      out.printErr(`ERROR: ${redactTokens(error.message)}`);
      return error.code;
    }
    throw error;
  }
}

/**
 * hubMetrics：config hub metrics 与 config hub turns 要的 hub 统计（r3 第 228、236 轮）；hubReply：config hub reply 的落信（第 231 轮）；hubStop、hubBudget：config hub stop
 * 的停止与 config hub budget 的追加预算（第 234 轮）；hubRecheck、hubSweep：config hub recheck 的重新核验与 config hub sweep 的站主回归标记（第 239 轮）。
 * 启动器只在各自那条命令上交来（hub 包依赖 config，这里引不到它）。
 */
export async function runConfig(
  args: ConfigArgs & WriteArgs & WriteModeArgs & { readonly context?: ConfigContext },
  out: PyOut,
  hubMetrics: HubMetricsSource | null = null,
  hubReply: HubReplyCommand | null = null,
  hubStop: HubReplyCommand | null = null,
  hubBudget: HubReplyCommand | null = null,
  hubRecheck: HubReplyCommand | null = null,
  hubSweep: HubReplyCommand | null = null,
): Promise<number> {
  const rawKitRoot = args.context?.kit_root;
  const kitRoot = typeof rawKitRoot === "string" && rawKitRoot ? rawKitRoot : defaultKitRoot(args.repo);
  const rawWait = args.context?.lock_wait_seconds;
  const lockWait = typeof rawWait === "bigint" ? Number(rawWait) : typeof rawWait === "number" ? rawWait : 30;
  const kit = kitAt(kitRoot);
  if (args.command[0] === "plugins") return runPlugins(args as unknown as PluginsArgs & WriteModeArgs, kit, lockWait, out);
  const openTargetContext = (o: PyOut): WriteContext => ({
    repo: resolveTargetForCommand(args).target,
    kit,
    lockWaitSeconds: lockWait,
    out: o,
  });
  try {
    switch (args.command.join(" ")) {
      case "config validate":
        return cmdValidate(args, kit, out);
      case "config show":
        return await cmdShow(args, kit, out);
      case "config history":
        return cmdHistory(args, out);
      case "config secret":
        return await cmdSecret(args, out);
      case "config set":
        return cmdSet(openTargetContext(out), args);
      case "config unset":
        return cmdUnset(openTargetContext(out), args);
      case "config init":
        return cmdInit(openTargetContext(out));
      case "config decisions": {
        const raw = args as WriteModeArgs & { readonly "dry-run"?: boolean; readonly "expect-state"?: string | null };
        const writeArgs: WriteModeArgs = {
          dry_run: args.dry_run ?? raw["dry-run"] ?? false,
          json: Boolean(args.json),
          expect_state: args.expect_state ?? raw["expect-state"] ?? null,
        };
        const handler = (o: PyOut): number => cmdDecisions(openTargetContext(o), args);
        return inWriteMode(writeArgs) ? runInWriteMode(writeArgs, out, handler) : handler(out);
      }
      case "config rollback": {
        const handler = (o: PyOut): number => cmdRollback(openTargetContext(o), args);
        return inWriteMode(args) ? runInWriteMode(args, out, handler) : handler(out);
      }
      case "config hub reply":
      case "config hub stop":
      case "config hub budget":
      case "config hub recheck":
      case "config hub sweep": {
        // kit_config.HUB_OWNER_COMMANDS（第 231、234、239 轮）：预览与令牌比的是信箱、合同与站主回归标记里的事实、拿的是信箱的锁，不走写模式
        const path = args.command.join(" ");
        const commands: Record<string, HubReplyCommand | null> = {
          "config hub reply": hubReply, "config hub stop": hubStop, "config hub budget": hubBudget, "config hub recheck": hubRecheck, "config hub sweep": hubSweep,
        };
        const command = commands[path] ?? null;
        if (command === null) throw new ConfigError(`内部错误：启动器没有交来 hub 的这条命令（${path}）`);
        return await command({ args: args as unknown as RolesArgs, out, open: () => openTargetContext(out), hubMetrics });
      }
      default: {
        const path = args.command.slice(1).join(" ");
        const rolesEnv = (o: PyOut): RolesEnv => ({ args: args as unknown as RolesArgs, out: o, open: () => openTargetContext(o), hubMetrics });
        // 会运行本机 CLI 的命令没有预览选项，不进写模式
        if (PROBE_COMMANDS.includes(path)) return await runProbeCommand(path, rolesEnv(out));
        if (!ROLES_COMMANDS.includes(path)) {
          out.printErr(`ERROR: TS 实现还没有这条命令：${args.command.join(" ")}`);
          return 2;
        }
        const handler = (o: PyOut): number => runRolesCommand(path, rolesEnv(o));
        return inWriteMode(args) ? runInWriteMode(args, out, handler) : handler(out);
      }
    }
  } catch (error) {
    if (error instanceof ConfigError) {
      out.printErr(`ERROR: ${redactTokens(error.message)}`);
      return error.code;
    }
    throw error;
  }
}
