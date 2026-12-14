// 桌面端的本机服务 @themis/ui（Step ⑥：已移除 python / kernel 与 --pyargs-b64，直接由 themis cli 的 ui 分支调用）。
import "@themis/base/harden"; // 第一个 import：桌面应用直接起打包好的程序时，这里就是入口（第 77 轮）
import { statSync } from "node:fs";

/** 交给 runUi 的参数：原生 CLI 解析 `themis ui` 之后的参数。 */
export interface UiArgs {
  readonly command: readonly ["ui"];
  /** 仓库根目录（全局模式下为 null） */
  readonly repo: string | null;
  /** 全局配置模式（无仓库） */
  readonly global?: boolean | undefined;
  /** 全局配置目录（缺省由 resolveGlobalConfigHome() 解析） */
  readonly configHome?: string | undefined;
  readonly desktop: boolean;
  readonly assets: string | null;
  /** 用量路由原样交给 `logs usage` 的会话记录（可以为空） */
  readonly transcript: readonly string[];
  /** 空闲多少秒之后退出；null 时读配置 ui.idle_timeout_seconds（缺省 1800） */
  readonly idle_timeout: number | bigint | null;
}

export interface UiIo {
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
}

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** 参数的检查（§5.1）：不带 --desktop、前端资源目录不在、空闲时限不是正整数，都是用法错误。通过时返回 null。 */
export function checkArgs(args: UiArgs): string | null {
  if (!args.desktop) return "管理台只由桌面应用启动";
  if (args.assets === null || !isDirectory(args.assets)) return `找不到前端资源目录：${String(args.assets)}`;
  if (args.idle_timeout !== null && !(Number(args.idle_timeout) > 0)) return `--idle-timeout 必须是正整数：${String(args.idle_timeout)}`;
  if (args.global === true && args.repo !== null) return "--global 与 --repo 不能同时使用";
  if (args.global !== true && (args.repo === null || args.repo === "")) return "需要指定 --repo 或 --global";
  return null;
}

/** 跑服务：参数检查通过之后转交 serveUi（server.ts）。 */
export async function runUi(args: UiArgs, io: UiIo = { stdout: process.stdout, stderr: process.stderr }): Promise<number> {
  const problem = checkArgs(args);
  if (problem !== null) {
    io.stderr.write(`ERROR: ${problem}\n`);
    return EXIT_USAGE;
  }
  const { serveUi } = await import("./server.ts");
  return serveUi(args, io);
}
