// 内核调调度器与门禁测试命令（Step ⑥：已移除 KERNEL_IMPL_PATH、--pyargs-b64 与 Python 调度器入口，直接起 themis / process.execPath）。
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PyCrash, pyPercentD } from "@themis/base/pyfmt";
import { pyDecodeUtf8Replace } from "@themis/base/pyio";
import { purePathStr } from "@themis/base/pypath";
import { pyWhich } from "@themis/base/pyshutil";
import { runSupervised } from "@themis/base/supervise";
import { pyEnviron } from "@themis/dispatcher/process-env";
import { TOOL_VERSION } from "@themis/dispatcher/prepare";
import { DECISIONS_KEY_ENV } from "./constants.ts";
import { workerEnv } from "./delivery.ts";
import type { Hub } from "./mailbox.ts";
import { SCRIPTS_DIR } from "./kernel.ts";

declare const THEMIS_COMPILED: boolean | undefined;

export function isCompiledThemis(): boolean {
  return typeof THEMIS_COMPILED !== "undefined" && THEMIS_COMPILED;
}

/** 构造自调用命令：编译态直接 `[process.execPath, "--repo", repo, ...args]`；源码态 `[process.execPath, cliMainTs, "--repo", repo, ...args]`。 */
export function themisCommand(repo: string, args: readonly string[]): string[] {
  if (isCompiledThemis()) {
    return [process.execPath, "--repo", repo, ...args];
  }
  const cliMainTs = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "cli", "src", "main.ts");
  return [process.execPath, cliMainTs, "--repo", repo, ...args];
}

let pythonOverride: string | null = null;

/** 保留给兼容入口；Step ⑥ 下不再用于调用 TT 内核，仅用于目标仓库 Python 门禁（pytest）。 */
export function setKernelPython(path: string): void {
  if (!path) {
    pythonOverride = null;
    return;
  }
  const base = path.toLowerCase();
  if (base.endsWith("themis.exe") || base.endsWith("themis") || base.endsWith("bun.exe") || base.endsWith("bun")) {
    pythonOverride = null;
    return;
  }
  pythonOverride = path;
}

export function kernelPython(): string {
  return pythonOverride ?? pyWhich("python") ?? "python";
}

/** KERNEL_PYTEST：-p no:cacheprovider，同一个 worktree 连着收集几次也不留 .pytest_cache（目标仓库若含 Python 门禁时使用）。 */
export const kernelPytest = (): string[] => [kernelPython(), "-m", "pytest", "-p", "no:cacheprovider"];

/** 内核调起的调度器子进程：dict(os.environ)（Windows 上名字是大写），只去掉决策 API 的 key。 */
export function kernelEnv(): Map<string, string> {
  const env = pyEnviron();
  for (const name of [...env.keys()]) if (name.toUpperCase() === DECISIONS_KEY_ENV) env.delete(name);
  return env;
}

/** 门禁测试的 pytest：工人的环境，另加 PYTHONDONTWRITEBYTECODE（断言改写不留 __pycache__）；传 tempRoot 时隔离 pytest 临时根目录避免 Windows 共享 %TEMP% 权限冲突。 */
export function kernelPytestEnv(tempRoot?: string, worktreeRoot?: string): Map<string, string> {
  const env = workerEnv();
  env.set("PYTHONDONTWRITEBYTECODE", "1");
  if (tempRoot) env.set("PYTEST_DEBUG_TEMPROOT", tempRoot);
  const scriptsHub = join(SCRIPTS_DIR, "hub");
  let existingPath = "";
  for (const [key, value] of [...env.entries()]) {
    if (key.toUpperCase() === "PYTHONPATH") {
      if (!existingPath && value) existingPath = value;
      env.delete(key);
    }
  }
  const newPath = existingPath ? `${scriptsHub}${delimiter}${existingPath}` : scriptsHub;
  env.set("PYTHONPATH", newPath);
  if (worktreeRoot) env.set("THEMIS_WORKTREE_ROOT", worktreeRoot);
  env.set("TT_FRONTEND_TESTS", "1");
  return env;
}

/**
 * run_pd：在仓库里跑一条调度器命令，交回（退出码，标准输出与标准错误合在一起的文字）。直接调用 themis（process.execPath），不再经过 Python。
 */
export async function runPd(hub: Hub, args: readonly string[], timeout = 600): Promise<[number, string]> {
  const cmd = themisCommand(purePathStr(hub.repo), args);
  const dir = mkdtempSync(join(tmpdir(), "themis-run-pd-"));
  const out = join(dir, "output");
  let code: number;
  let text: string;
  try {
    const result = await runSupervised(cmd, {
      cwd: hub.repo, env: [...kernelEnv()], stdout: { path: out, how: "create-new" }, stderr: "stdout", timeout, grace: 0, handleSignals: false,
    });
    if (result.timed_out) return [124, `超时（${pyPercentD(timeout)} 秒）：${args.join(" ")}`];
    if (result.spawn_error !== null) throw new PyCrash("OSError", result.spawn_error);
    code = result.exit_code as number;
    text = pyDecodeUtf8Replace(readFileSync(out));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await hub.appendEvent("dispatcher.called", [["args", [...args]], ["exit_code", BigInt(code)], ["impl", "ts"], ["tool_version", TOOL_VERSION]]);
  return [code, text];
}
