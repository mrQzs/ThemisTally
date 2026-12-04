// 待接路由的读命令（readroutes.ts 的 PENDING_READ_COMMAND_PATHS，r3 第 240 轮）：每条带上示例参数过内核真正的解析器（--json 为真），
// 也不与已接的读路由、作业的命令重名（接了路由就该从待接名单里挪走）。
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HUB_INBOX_ARGV, PENDING_READ_COMMAND_PATHS, READ_ROUTE_ARGV } from "../src/readroutes.ts";
import { JOB_ARGV } from "../src/jobroutes.ts";
import { REPO_ROOT } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const SCRIPTS = join(REPO_ROOT, "scripts");
/** 各条的示例参数（照 READ_ROUTE_ARGV 的示例值：主任务 T072、attempt demo-task/attempt-001）。 */
const EXAMPLES: Readonly<Record<string, readonly string[]>> = {
  "config hub reports": ["config", "hub", "reports", "--task=T072", "--stage=T072-6-gate-post", "--json"],
  integrate: ["integrate", "demo-task/attempt-001", "--dry-run", "--json"],
};

/** argv 的命令路径：config 与 plugins 取到子命令为止（config hub reports），别的取第一项。 */
function commandPath(argv: readonly string[]): string {
  const words = argv.filter((part) => !part.startsWith("-"));
  if (words[0] === "config" && ["runtime", "profile", "role", "preset", "hub", "quizs"].includes(words[1] ?? "")) return words.slice(0, 3).join(" ");
  if (words[0] === "config" || words[0] === "plugins" || words[0] === "logs") return words.slice(0, 2).join(" ");
  return words.slice(0, 1).join(" ");
}

function parseWithKernel(argv: readonly string[]): { status: number; stdout: string; stderr: string } {
  const program = [
    "import json, sys",
    `sys.path.insert(0, ${JSON.stringify(SCRIPTS)})`,
    "import pi_dispatch as pd, kit_config",
    "argv = json.loads(sys.argv[1])",
    "parser = kit_config.build_parser() if argv[:1] == ['config'] else pd.build_parser()",
    "args = parser.parse_args(argv[1:] if argv[:1] == ['config'] else argv)",
    "sys.stdout.write(json.dumps({'json': bool(getattr(args, 'json', False)), 'dry_run': bool(getattr(args, 'dry_run', False))}))",
  ].join(String.fromCharCode(10));
  const done = spawnSync(PYTHON, ["-c", program, JSON.stringify([...argv])], { encoding: "utf8", timeout: 120_000 });
  return { status: done.status ?? -1, stdout: done.stdout ?? "", stderr: done.stderr ?? "" };
}

describe("待接路由的读命令（r3 第 240 轮）", () => {
  it("每条都有示例，示例的命令路径就是它", () => {
    expect([...PENDING_READ_COMMAND_PATHS].sort()).toEqual(Object.keys(EXAMPLES).sort());
    for (const [path, argv] of Object.entries(EXAMPLES)) expect(commandPath(argv)).toBe(path);
  });

  it("不与已接的读路由、作业的命令重名", () => {
    const routed = new Set([...Object.values(READ_ROUTE_ARGV), ...Object.values(HUB_INBOX_ARGV), ...Object.values(JOB_ARGV)].map(commandPath));
    for (const path of PENDING_READ_COMMAND_PATHS) expect(routed.has(path), `${path} 已经接了路由，该从待接名单里挪走`).toBe(false);
  });

  it("示例过内核真正的解析器，--json 为真（integrate 另带 --dry-run）", () => {
    for (const [path, argv] of Object.entries(EXAMPLES)) {
      const done = parseWithKernel(argv);
      expect(done.status, `${path} 解析失败：${done.stderr.slice(0, 400)}`).toBe(0);
      const parsed = JSON.parse(done.stdout) as { json: boolean; dry_run: boolean };
      expect(parsed.json).toBe(true);
      expect(parsed.dry_run).toBe(path === "integrate");
    }
  });
});
