// kit_roles 配置中心命令的命令行契约（迁移第 ③c 片）：runtime list|add|remove、profile show|add|edit|remove、role show|set、
// preset list|show|save|use|diff|remove。
//   - 读命令：同一个仓库里，Python、Node、Bun 的 stdout、stderr、退出码逐字节相同。
//   - 写命令：同一串命令在三个新仓库里各由一种实现执行，每一步的输出与最后的配置、本机文件、快照、history 与审计都与
//     Python 那一份一致（比较口径见 config-cli.ts）。序列里有各种被拒的写法、--dry-run --json 的预览、过期的令牌、
//     本机文件的写与删、preset use 列出的合同版本记录。
// PATH 前面放临时目录里的假 pi、claude（只解析、不运行），后面接原来的 PATH（git、python 要用）。凭据库设 off。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { BODY_LIMIT } from "@themis/config/roles-binding";
import { queueBudget } from "@themis/hub/commands";
import { CONTRACT_EXECUTOR_LINE } from "@themis/hub/constants";
import { HubError } from "@themis/hub/errors";
import { Hub, canonicalState } from "@themis/hub/mailbox";
import { newTaskState } from "@themis/hub/taskstate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Command, CONTEXT, RUNNERS, type Runner, gitRepo, normalize, run, shown, state } from "./config-cli.ts";
import { REPO, removeDir, scratchDir } from "./harness.ts";
import { git as fixtureGit } from "./repo-fixtures.ts";
import { schemaErrors } from "./schemas.ts";

const ROOT = realpathSync.native(scratchDir("roles-cmd"));
const BIN = join(ROOT, "bin");
mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, "pi.exe"), "");
writeFileSync(join(BIN, "claude.cmd"), "@echo off");
const TOKEN = `sk-${"c3".repeat(12)}`;

const SAVED: Record<string, string | undefined> = {};
beforeAll(() => {
  const env: Record<string, string | undefined> = {
    CODEKIT_SECRET_STORE: "off",
    PI_DISPATCH_PI_CMD: undefined,
    PI_DISPATCH_WORKTREE_ROOT: undefined,
    NoDefaultCurrentDirectoryInExePath: undefined,
    CODEKIT_ACTOR: "user",
    PATH: `${BIN};${process.env["PATH"] ?? ""}`,
  };
  for (const [name, value] of Object.entries(env)) {
    SAVED[name] = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
afterAll(() => {
  for (const [name, value] of Object.entries(SAVED)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  removeDir(ROOT);
});

const WRITE_FLAGS = { yes: false, dry_run: false, json: false, expect_state: null };

/** 一条 kit_roles 命令：path 是 config 之后的两段，fields 是 argparse 的 Namespace（含缺省值）。 */
function roles(path: [string, string], argv: string[], fields: Record<string, unknown>): Command {
  return { label: [...path, ...argv].join(" "), argv: [...path, ...argv], args: (repo) => ({ command: ["config", ...path], repo, ...fields, context: CONTEXT }) };
}

interface WriteOptions {
  readonly yes?: boolean;
  readonly dryRun?: boolean;
  readonly expectState?: string;
}
const flags = (options: WriteOptions): { argv: string[]; fields: Record<string, unknown> } => ({
  argv: [...(options.yes ? ["--yes"] : []), ...(options.dryRun ? ["--dry-run", "--json"] : []), ...(options.expectState ? [`--expect-state=${options.expectState}`] : [])],
  fields: { ...WRITE_FLAGS, yes: Boolean(options.yes), dry_run: Boolean(options.dryRun), json: Boolean(options.dryRun), expect_state: options.expectState ?? null },
});

const runtimeList = (json = false): Command => roles(["runtime", "list"], json ? ["--json"] : [], { json });
const runtimeAdd = (id: string, adapter: string, extra: { command?: string; force?: boolean } & WriteOptions = {}): Command => {
  const { argv, fields } = flags(extra);
  return roles(
    ["runtime", "add"],
    [id, "--adapter", adapter, ...(extra.command !== undefined ? ["--command", extra.command] : []), ...(extra.force ? ["--force"] : []), ...argv],
    { runtime_id: id, adapter, command_option: extra.command ?? null, force: Boolean(extra.force), ...fields },
  );
};
const runtimeRemove = (id: string, options: WriteOptions = {}): Command => {
  const { argv, fields } = flags(options);
  return roles(["runtime", "remove"], [id, ...argv], { runtime_id: id, ...fields });
};
const profileShow = (id: string | null = null, json = false): Command =>
  roles(["profile", "show"], [...(id === null ? [] : [id]), ...(json ? ["--json"] : [])], { profile_id: id, json });
interface ProfileOptions extends WriteOptions {
  readonly runtime?: string;
  readonly model?: string;
  readonly thinking?: string;
  readonly credentials?: string[];
}
const profileWrite = (action: "add" | "edit", id: string, options: ProfileOptions): Command => {
  const { argv, fields } = flags(options);
  const args = [
    ...(options.runtime !== undefined ? ["--runtime", options.runtime] : []),
    ...(options.model !== undefined ? ["--model", options.model] : []),
    ...(options.thinking !== undefined ? ["--thinking", options.thinking] : []),
    ...(options.credentials ?? []).flatMap((name) => ["--credential-env", name]),
  ];
  return roles(["profile", action], [id, ...args, ...argv], {
    profile_id: id,
    runtime: options.runtime ?? null,
    model: options.model ?? null,
    thinking: options.thinking ?? null,
    credential_env: options.credentials ?? null,
    ...fields,
  });
};
const profileRemove = (id: string, options: WriteOptions = {}): Command => {
  const { argv, fields } = flags(options);
  return roles(["profile", "remove"], [id, ...argv], { profile_id: id, ...fields });
};
const roleShow = (json = false): Command => roles(["role", "show"], json ? ["--json"] : [], { json });
const roleSet = (role: string, target: string, extra: { host?: string; cadence?: number } & WriteOptions = {}): Command => {
  const { argv, fields } = flags(extra);
  const args = [...(extra.host !== undefined ? ["--host", extra.host] : []), ...(extra.cadence !== undefined ? ["--cadence-seconds", String(extra.cadence)] : [])];
  return roles(["role", "set"], [role, target, ...args, ...argv], {
    role,
    target,
    host: extra.host ?? null,
    cadence_seconds: extra.cadence === undefined ? null : BigInt(extra.cadence),
    ...fields,
  });
};
const hubShow = (json = false): Command => roles(["hub", "show"], json ? ["--json"] : [], { json });
const hubStatus = (json = false): Command => roles(["hub", "status"], json ? ["--json"] : [], { json });
interface LetterOptions {
  readonly task?: string;
  readonly to?: string;
  readonly unread?: boolean;
  readonly last?: string;
  readonly json?: boolean;
}
/** hub letters（r3 第 222、227 轮）：argv 照给的选项拼，pyargs 是 argparse 的 Namespace（没给的 task、to、last 是 null，unread 是 false）。 */
const lettersCommand = (options: LetterOptions): Command => {
  const argv = [
    ...(options.task !== undefined ? ["--task", options.task] : []), ...(options.to !== undefined ? ["--to", options.to] : []),
    ...(options.unread ? ["--unread"] : []), ...(options.last !== undefined ? ["--last", options.last] : []), ...(options.json ? ["--json"] : []),
  ];
  return roles(["hub", "letters"], argv, { task: options.task ?? null, to: options.to ?? null, unread: Boolean(options.unread), last: options.last ?? null, json: Boolean(options.json) });
};
const hubLetters = (task: string, json = false): Command => lettersCommand({ task, json });
/** hub metrics（r3 第 228 轮）：只有 --json 一个选项。 */
const hubMetrics = (json = false): Command => roles(["hub", "metrics"], json ? ["--json"] : [], { json });
/** hub turns（r3 第 236 轮）：--task 必填，--last 是 argparse 交来的原样字符串（没给是 null）。 */
const hubTurns = (task: string, options: { last?: string; json?: boolean } = {}): Command =>
  roles(["hub", "turns"], ["--task", task, ...(options.last !== undefined ? ["--last", options.last] : []), ...(options.json ? ["--json"] : [])],
    { task, last: options.last ?? null, json: Boolean(options.json) });
const hubSet = (post: string, profile: string, extra: { fallback?: string } & WriteOptions = {}): Command => {
  const { argv, fields } = flags(extra);
  return roles(["hub", "set"], [post, profile, ...(extra.fallback !== undefined ? ["--fallback", extra.fallback] : []), ...argv], {
    post,
    profile,
    fallback: extra.fallback ?? null,
    ...fields,
  });
};
const hubUnset = (post: string, options: WriteOptions = {}): Command => {
  const { argv, fields } = flags(options);
  return roles(["hub", "unset"], [post, ...argv], { post, ...fields });
};
const presetList = (json = false): Command => roles(["preset", "list"], json ? ["--json"] : [], { json });
const presetShow = (name: string, json = false): Command => roles(["preset", "show"], [name, ...(json ? ["--json"] : [])], { name, json });
const presetSave = (name: string, extra: { description?: string; roles?: string; force?: boolean } & WriteOptions = {}): Command => {
  const { argv, fields } = flags(extra);
  const args = [
    ...(extra.description !== undefined ? ["--description", extra.description] : []),
    ...(extra.roles !== undefined ? ["--roles", extra.roles] : []),
    ...(extra.force ? ["--force"] : []),
  ];
  return roles(["preset", "save"], [name, ...args, ...argv], { name, description: extra.description ?? null, roles: extra.roles ?? null, force: Boolean(extra.force), ...fields });
};
const presetUse = (name: string, options: WriteOptions = {}): Command => {
  const { argv, fields } = flags(options);
  return roles(["preset", "use"], [name, ...argv], { name, ...fields });
};
const presetDiff = (a: string, b: string, json = false): Command => roles(["preset", "diff"], [a, b, ...(json ? ["--json"] : [])], { a, b, json });
const presetRemove = (name: string, options: WriteOptions = {}): Command => {
  const { argv, fields } = flags(options);
  return roles(["preset", "remove"], [name, ...argv], { name, ...fields });
};
/** kit_config 的 set（第 ③b 片已移植），序列里用来改 allowed_executors。 */
const configSet = (key: string, value: string): Command => ({
  label: `set ${key} ${value}`,
  argv: ["set", key, value],
  args: (repo) => ({ command: ["config", "set"], repo, key, value, yes: false, context: CONTEXT }),
});

const STALE = `v1;config=${"0".repeat(64)}`;

/** 写命令的序列：每一步都在三个仓库里各跑一次（每个仓库只用一种实现）。 */
const SEQUENCE: readonly Command[] = [
  runtimeList(),
  runtimeAdd("pi", "pi"),
  runtimeAdd("pi", "claude-code"),
  runtimeAdd("pi", "pi", { command: '["C:/tools/pi.exe", "--x"]' }),
  runtimeAdd("pi", "pi", { command: '["C:/tools/pi.exe", "--x"]' }),
  runtimeAdd("Bad", "pi"),
  runtimeAdd("x", "nope"),
  runtimeAdd("y", "pi", { command: "[]" }),
  runtimeAdd("y", "pi", { command: `["${TOKEN}"]` }),
  runtimeAdd("y", "pi", { command: "not json" }),
  runtimeAdd("cc", "claude-code"),
  runtimeAdd("oc", "opencode", { command: '["C:/tools/oc.exe"]', dryRun: true }),
  runtimeAdd("oc", "opencode", { command: '["C:/tools/oc.exe"]', expectState: STALE }),
  runtimeAdd("oc", "opencode", { command: '["C:/tools/oc.exe"]' }),
  runtimeList(),
  runtimeList(true),
  profileWrite("add", "exec", { runtime: "pi", model: "step/step-5", thinking: "high", credentials: ["STEP_KEY", "STEP_ALT"] }),
  profileWrite("add", "exec", { runtime: "pi", model: "step/step-5" }),
  profileWrite("add", "Bad", { runtime: "pi", model: "step/step-5" }),
  profileWrite("add", "p2", { runtime: "pi", model: "nomodel" }),
  profileWrite("add", "p3", { runtime: "ghost", model: "step/step-4" }),
  profileWrite("add", "hostp", { runtime: "cc", model: "anthropic/claude-x" }),
  profileWrite("add", "plain", { runtime: "pi", model: "step/step-4" }),
  profileWrite("edit", "exec", { thinking: "low" }),
  profileWrite("edit", "exec", { thinking: "low" }),
  profileWrite("edit", "exec", {}),
  profileWrite("edit", "ghost", { thinking: "low" }),
  profileWrite("edit", "plain", { model: "step/step-5", credentials: ["K1"], dryRun: true }),
  profileShow(),
  profileShow("exec", true),
  profileShow("ghost"),
  profileShow(TOKEN),
  roleShow(),
  roleSet("execution", "exec"),
  roleSet("contract", "hostp"),
  roleSet("planning_review", "interactive_host", { host: "codex" }),
  roleSet("planning_review", "manual"),
  roleSet("boss", "exec"),
  roleSet("scheduler_agent", "exec", { cadence: 120 }),
  roleSet("execution", "manual", { host: "x" }),
  roleSet("execution", "plain", { cadence: 60 }),
  roleSet("scheduler_agent", "disabled", { cadence: 60 }),
  roleShow(),
  roleShow(true),
  // r3 第 154 轮：七端各岗位的绑定。先是没配时的缺省，再配、拒绝、预览、取消，最后把这一段清干净，后面的步骤照旧
  hubShow(),
  hubShow(true),
  runtimeAdd("qz", "quizs"),
  profileWrite("add", "qzp", { runtime: "qz", model: "deepseek/deepseek-flash", thinking: "low" }),
  // 第 214 轮：quizs 接通了 execution（contract 仍只给 pi）：execution 绑 quizs 不再警告、role show 报已接通；contract 绑 quizs 照旧警告。
  // 之后改回原来的绑定，后面的步骤照旧
  roleSet("execution", "qzp"),
  roleSet("contract", "qzp"),
  roleShow(),
  roleShow(true),
  roleSet("execution", "exec"),
  roleSet("contract", "hostp"),
  profileWrite("edit", "hostp", { thinking: "off" }),
  profileWrite("edit", "hostp", { thinking: "max" }),
  hubSet("coordinator", "qzp", { fallback: "plain" }),
  hubSet("coordinator", "qzp", { fallback: "plain" }),
  hubSet("coordinator", "qzp", { fallback: "qzp" }),
  hubSet("coordinator", "plain", { fallback: "exec" }),
  hubSet("coordinator", "hostp"),
  // r3 第 200 轮：门禁端放开了 quizs，被拒的适配器换成执行端；第 216 轮执行端也放开了 quizs，被拒的换成 claude-code
  hubSet("exec", "hostp"),
  hubSet("gate", "ghost"),
  hubSet("boss", "exec"),
  hubSet("planner", "hostp"),
  hubSet("planner", "exec"),
  hubSet("gate", "plain", { dryRun: true }),
  hubSet("gate", "plain", { expectState: STALE }),
  hubSet("exec", "exec"),
  // r3 第 162 轮：预览里岗位的前后（改岗位、改岗位绑着的 profile），合同端与审核端用同一个模型时的警告（审核端没配：内核缺省也是这个模型）
  profileWrite("add", "mmp", { runtime: "pi", model: "minimax/MiniMax-M3.1-Flash" }),
  hubSet("contract", "mmp", { dryRun: true }),
  hubSet("contract", "mmp"),
  hubSet("contract", "mmp", { dryRun: true }),
  hubSet("audit", "plain", { dryRun: true }),
  // 取消协调人的绑定（配的是 qzp、替补 plain；缺省是 quizs 加 pi 替补）：预览的前后两侧都有替补，TS 少了替补这一步就对不上（变异 R03 第一遍没抓住）
  hubUnset("coordinator", { dryRun: true }),
  profileWrite("edit", "mmp", { thinking: "low", dryRun: true }),
  hubUnset("contract", { dryRun: true }),
  hubUnset("contract"),
  profileRemove("mmp"),
  // r3 第 163 轮：改到的岗位此刻有回合在跑（序列开头在审核端造了两个回合目录，一个还没有 result.json；执行端也造了一个，
  // 执行端不算）：预览列出、要 --yes，不加就拒绝，加了照写；改岗位绑着的 profile 同样牵连
  hubSet("audit", "plain"),
  hubSet("audit", "plain", { yes: true }),
  profileWrite("edit", "plain", { thinking: "low", dryRun: true }),
  profileWrite("edit", "plain", { thinking: "low" }),
  hubUnset("audit", { dryRun: true }),
  hubUnset("audit"),
  hubUnset("audit", { yes: true }),
  hubShow(),
  hubShow(true),
  // r3 第 168 轮：合同端绑到 quizs 上，一回合的预算是读整棵仓库的那一份（请求、工具调用各 128）
  hubSet("contract", "qzp"),
  hubShow(true),
  hubUnset("contract"),
  // r3 第 200 轮：门禁端绑到 quizs 上（替补 plain），一回合的预算是工作区模式那一份（请求 160、工具调用 128）
  hubSet("gate", "qzp", { fallback: "plain" }),
  hubShow(true),
  hubUnset("gate"),
  // 第 216 轮（执行端迁 Quizs 阶段 F1）：执行端绑到 quizs 上：预览照常列前后，写入之后 hub show 里执行端照旧没有回合的预算；再改回 exec
  hubSet("exec", "qzp", { dryRun: true }),
  hubSet("exec", "qzp"),
  hubShow(true),
  hubSet("exec", "exec"),
  profileRemove("qzp"),
  profileRemove("plain"),
  hubUnset("planner"),
  hubUnset("planner"),
  hubUnset("boss"),
  hubUnset("exec", { dryRun: true }),
  hubUnset("exec"),
  hubUnset("coordinator"),
  hubShow(),
  profileRemove("qzp"),
  runtimeRemove("qz"),
  presetSave("day", { description: "白天" }),
  presetSave("day"),
  presetSave("night", { roles: " execution , contract ,", force: true }),
  presetSave("Bad"),
  presetSave("x", { roles: "execution,boss" }),
  presetSave("x", { roles: "scheduler_agent,planning_review" }),
  configSet("allowed_executors", '[{"provider": "step", "model": "step-4"}]'),
  roleSet("execution", "plain"),
  roleSet("execution", "exec"),
  configSet("allowed_executors", '[{"provider": "step", "model": "step-5", "thinking": "high"}]'),
  roleSet("execution", "exec"),
  presetList(),
  presetList(true),
  presetShow("day"),
  presetShow("night", true),
  presetShow("ghost"),
  presetShow("_x"),
  presetDiff("day", "night"),
  presetDiff("day", "night", true),
  presetUse("night"),
  presetUse("night"),
  roleSet("execution", "plain"),
  roleShow(),
  presetShow("night"),
  presetUse("day", { dryRun: true }),
  presetList(),
  roleShow(),
  presetRemove("night"),
  presetUse("day"),
  presetRemove("night"),
  presetRemove("ghost"),
  profileRemove("exec"),
  profileRemove("ghost"),
  runtimeRemove("pi"),
  runtimeRemove("ghost"),
  runtimeRemove("oc"),
  runtimeList(),
  profileRemove("p3"),
  roleSet("contract", "manual"),
  profileRemove("hostp"),
  runtimeRemove("cc"),
];

describe("写命令序列", () => {
  it("三种实现各在一个新仓库里跑同一串命令：每一步的输出与最后的状态都与 Python 一致", () => {
    const results = RUNNERS.map((runner) => {
      const repo = gitRepo(join(ROOT, `seq-${runner}`));
      // preset use 列出按角色写的合同版本：一份有记录、一份没有、一份记录坏了、一份不是按角色写的
      const plans = join(repo, ".agent", "plans");
      mkdirSync(plans, { recursive: true });
      const contract = (task: string, executor: unknown): string => JSON.stringify({ task_id: task, plan_version: 1, executor });
      writeFileSync(join(plans, "t1.v1.json"), contract("t1", { role: "execution" }));
      writeFileSync(join(plans, "t2.v1.json"), contract("t2", { role: "contract" }));
      writeFileSync(join(plans, "T3.V1.JSON"), contract("t3", { role: "execution" }));
      writeFileSync(join(plans, "t4.v1.json"), contract("t4", { provider: "step", model: "step-5" }));
      writeFileSync(join(plans, "broken.v1.json"), "{");
      mkdirSync(join(repo, ".agent", "runs", "t1"), { recursive: true });
      writeFileSync(join(repo, ".agent", "runs", "t1", "binding-v1.json"), JSON.stringify({
        role: "execution", profile: "exec", runtime: "pi", adapter: "pi", provider: "step", model: "step-5", thinking: "high",
        contract_json_sha256: "a".repeat(64), created_at: "2026-10-26T00:00:00Z", created_by_attempt: "attempt-001", active_preset: null, config_sha256: null,
      }));
      mkdirSync(join(repo, ".agent", "runs", "t3"), { recursive: true });
      writeFileSync(join(repo, ".agent", "runs", "t3", "binding-v1.json"), "{");
      // r3 第 163 轮：信箱的回合目录（hub 每个回合开始写 inputs.json、结束写 result.json）：审核端一个在跑、一个跑完了；执行端一个在跑（不算）
      const turn = (agent: string, name: string, done: boolean): void => {
        const dir = join(repo, ".agent", "mailbox", "turns", agent, name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "inputs.json"), "{}");
        if (done) writeFileSync(join(dir, "result.json"), "{}");
      };
      turn("audit-sonnet", "20261114T000000000000Z-0001", true);
      turn("audit-sonnet", "20261114T000100000000Z-0002", false);
      turn("exec-step", "20261114T000200000000Z-0003", false);
      // r3 第 168 轮：config hub show 给每个岗位最近一个跑完的回合（倒着找第一个有 result.json 的；读不出、不是对象的是 null，
      // 空对象的各项是 null；claude 写成 claude-code）。上面审核端那个 {} 就是空对象
      const finished = (agent: string, name: string, record: string): void => {
        const dir = join(repo, ".agent", "mailbox", "turns", agent, name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "result.json"), record);
      };
      finished("womovie-c8", "20261115T000000000000Z-0011", JSON.stringify({ finished_at: "2026-11-15T00:00:09Z", adapter: "pi" }));
      finished("womovie-c8", "20261115T000100000000Z-0012", JSON.stringify({
        finished_at: "2026-11-15T00:01:09Z", adapter: "quizs", models: ["deepseek-flash"], binding_profile: "qzp",
        effort_requested: "high", effort_mapped: "high", effort_effective: null, quizs_fallback: null,
      }));
      finished("planner-opus", "20261115T000000000000Z-0013", JSON.stringify({
        finished_at: "2026-11-15T00:07:30Z", adapter: "claude", models: ["claude-opus-5-5"], effort_requested: "max", effort_effective: "max",
      }));
      finished("gate-sonnet", "20261115T000000000000Z-0014", JSON.stringify({ finished_at: "2026-11-15T00:00:01Z", adapter: "pi" }));
      finished("gate-sonnet", "20261115T000100000000Z-0015", "{");
      finished("contract-glm", "20261115T000000000000Z-0016", "[]");
      const steps = SEQUENCE.map((command) => ({ command: command.label, ...shown(run(runner, repo, command), repo) }));
      return { steps, state: state(repo) };
    });
    const python = results[0] as (typeof results)[number];
    const statuses = python.steps.map((step) => (step as Record<string, unknown>)["status"]);
    expect(statuses.filter((status) => status !== 0).length, "序列里要有被拒的写法").toBeGreaterThan(15);
    // 序列确实走到了这些路径（Python 的输出里有）
    const output = JSON.stringify(python.steps);
    for (const fragment of [
      "已登记 runtime pi（adapter pi）",
      "改 adapter 要加 --force",
      "命令写进了 .agent/dispatch.local.json",
      "--command 里有疑似凭据",
      "--command 必须是非空的 JSON 字符串数组",
      "needs_yes",
      "--expect-state",
      "也删去了 .agent/dispatch.local.json 里的命令",
      "影响（写入之前）",
      "t1.v1（execution）：沿用版本记录",
      "t2.v1（contract）：还没有记录，会用新绑定",
      "版本记录无效",
      "WARN  contract 绑定到 claude-code",
      "不在 allowed_executors 里",
      "的思考级别固定为 high",
      "正在用：先 preset use 别的方案",
      "被 profile",
      "被 roles.execution",
      "← 与方案",
      "相同",
      "审核端（audit）：1 个回合在跑",
      "在跑的回合照旧用原来的绑定",
      "Bash(npm view:*)",
      "max_tool_calls",
      "timeout_seconds",
      "mapped",
      // 第 214 轮：contract 绑 quizs 照旧警告未接通
      "WARN  contract 绑定到 quizs：这个适配器本轮没有接通 contract",
    ]) {
      expect(output, fragment).toContain(fragment);
    }
    // 第 214 轮：execution 绑 quizs 那一步没有警告；紧接着的 role show 里 execution 那一行是已接通的（行尾没有“本轮未接通”），contract 那一行照旧
    const stdoutOf = (label: string, offset = 0): string => {
      const at = python.steps.findIndex((step) => (step as Record<string, unknown>)["command"] === label);
      return String((python.steps[at + offset] as Record<string, unknown>)["stdout"]);
    };
    expect(stdoutOf("role set execution qzp"), "role set execution qzp").not.toContain("WARN");
    const shownRoles = stdoutOf("role set contract qzp", 1).split(/\r?\n/u);
    expect(shownRoles).toContain("execution        headless · profile qzp（runtime qz，quizs）deepseek/deepseek-flash · thinking low");
    expect(shownRoles).toContain("contract         headless · profile qzp（runtime qz，quizs）deepseek/deepseek-flash · thinking low · 本轮未接通");
    for (const [index, other] of results.slice(1).entries()) {
      const differ = other.steps.findIndex((step, position) => JSON.stringify(step) !== JSON.stringify(python.steps[position]));
      expect(differ === -1 ? null : { runner: RUNNERS[index + 1], python: python.steps[differ], other: other.steps[differ] }).toEqual(null);
      expect(other.state).toEqual(python.state);
    }
  });
});

describe("读命令", () => {
  it("没有配置、配置无效、不在 Git 仓库里", () => {
    const empty = gitRepo(join(ROOT, "empty"));
    const invalid = gitRepo(join(ROOT, "invalid"));
    writeFileSync(join(invalid, ".agent", "dispatch.config.json"), JSON.stringify({ runtimes: { pi: { adapter: "nope" } } }));
    const plain = join(ROOT, "plain");
    mkdirSync(plain, { recursive: true });
    // r3 第 218 轮：hub status 不读配置，配置无效也照答；不在 Git 仓库里照样先报找不到仓库
    // r3 第 222 轮：hub letters 同 hub status；不在 Git 仓库里而任务号不合规时，先报任务号
    // r3 第 227 轮：--to 也不读配置；不在 Git 仓库里时，用法错误（都不给、收件人不对）先报
    // r3 第 228 轮：hub metrics 也不读配置；没有信箱时是空的汇总
    // r3 第 236 轮：hub turns 同 hub metrics；不在 Git 仓库里而任务号不合规时，先报任务号
    const reads = [runtimeList(), runtimeList(true), profileShow(), profileShow(null, true), roleShow(), roleShow(true), presetList(), presetList(true),
      hubStatus(), hubStatus(true), hubLetters("T072"), hubLetters("T072", true), lettersCommand({ to: "站主" }), lettersCommand({ to: "站主", json: true }),
      hubMetrics(), hubMetrics(true), hubTurns("T072"), hubTurns("T072", { json: true })];
    const problems: unknown[] = [];
    for (const [repo, commands] of [
      [empty, reads],
      [invalid, reads],
      [plain, [roleShow(), runtimeAdd("pi", "pi"), roleSet("execution", "x"), presetSave("day"), hubStatus(true), hubLetters("T072", true), hubLetters("T07", true),
        lettersCommand({ to: "站主", json: true }), lettersCommand({ to: "nobody" }), lettersCommand({ json: true }), hubMetrics(true),
        hubTurns("T072", { json: true }), hubTurns("T07", { json: true }), hubTurns("T072", { last: "0" })]],
    ] as const) {
      for (const command of commands) {
        const python = shown(run("python", repo, command), repo);
        for (const runner of ["node", "bun", "launcher"] as const) {
          const other = shown(run(runner, repo, command), repo);
          if (JSON.stringify(other) !== JSON.stringify(python)) problems.push({ command: command.label, runner, python, other });
        }
      }
    }
    expect(problems.slice(0, 2)).toEqual([]);
  });
});

describe("本机文件写不进去", () => {
  // 两资源事务的第二步：配置已经写了，本机文件的替换失败（MoveFileExW，[WinError 5] …: '临时文件' -> '本机文件'）
  it.runIf(process.platform === "win32")("本机文件只读时 runtime add --command 报写入失败；恢复之后的写入补判中断的事务", () => {
    const results = RUNNERS.map((runner) => {
      const repo = gitRepo(join(ROOT, `readonly-local-${runner}`));
      const local = join(repo, ".agent", "dispatch.local.json");
      const steps = [shown(run(runner, repo, runtimeAdd("pi", "pi", { command: '["C:/tools/a.exe"]' })), repo)];
      chmodSync(local, 0o444);
      try {
        steps.push(shown(run(runner, repo, runtimeAdd("pi", "pi", { command: '["C:/tools/b.exe"]' })), repo));
      } finally {
        chmodSync(local, 0o644);
      }
      steps.push(shown(run(runner, repo, runtimeAdd("pi", "pi", { command: '["C:/tools/c.exe"]' })), repo));
      return { steps, state: state(repo) };
    });
    const python = results[0] as (typeof results)[number];
    expect(python.steps.map((step) => step["status"])).toEqual([0, 1, 0]);
    expect(String(python.steps[1]?.["stderr"])).toContain("写入失败：[WinError 5] Access is denied: ");
    for (const other of results.slice(1)) expect(other).toEqual(python);
  });
});

// --- hub status（r3 第 218 轮）：只读信箱的 state.json 与各收件人的 new/；主任务与阶段只给列出的键 --------------------------------

const BS = String.fromCharCode(92);
const LF = String.fromCharCode(10);
/** 报错里 state.json 的路径（仓库换成 <REPO> 之后）。 */
const STATE_SHOWN = ["<REPO>", ".agent", "mailbox", "ledger", "state.json"].join(BS);
const mailboxOf = (repo: string): string => join(repo, ".agent", "mailbox");
const stateOf = (repo: string): string => join(mailboxOf(repo), "ledger", "state.json");
const put = (path: string, data: string | Uint8Array): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};
const letter = (repo: string, name: string, box: string, file: string): void => put(join(mailboxOf(repo), "inbox", name, box, file), "信");

/** 主任务：键按数字排（T0999 与 T999 一样大时按键名）；note、fields、contract、notes、workspaces 里有自由文本与路径，不给；不合格的键跳过。 */
const HUB_TASKS: Record<string, unknown> = {
  T1000: {
    task: "T1000", slug: "big", title: "一千号", status: "active", created_at: "2026-11-24T00:00:04Z", base_head: "a".repeat(40),
    stages: {
      "1-plan": {
        status: "delivered", last_letter: "交付", assigned_at: "2026-11-24T00:01:00Z", delivered_at: "2026-11-24T00:02:00Z",
        note: "自由文本 C:/secret/notes.txt", fields: { 摘要: "自由文本" }, kind: "交付", owner_text: "自由文本", problems: ["自由文本"], redelivered: true,
      },
      "2-contract": { status: "paused", last_letter: "提问", paused_at: "2026-11-24T00:03:00Z" },
      "8-extra": { status: "extra-stage" },
    },
    contract: { key: "t1000.v1", path: "C:/secret/contract.md" }, notes: ["自由文本"], workspaces: { stage: { path: "C:/secret/ws" } },
  },
  T999: { task: "T999", slug: "s999", title: "九百九十九", status: "landed", created_at: "2026-11-24T00:00:03Z", stages: {} },
  T0999: { task: "T0999", slug: "zero", status: "active" },
  T099: { task: "T099", slug: null, title: 7, status: ["active"], created_at: { at: 1 }, stages: { "1-plan": { status: 3, last_letter: null, assigned_at: true, delivered_at: 1.5, paused_at: ["x"] } } },
  T100: "主任务不是对象",
  T200: { task: "T200", stages: ["1-plan"] },
  T300: { task: "T300", stages: { "1-plan": "delivered" } },
  T12: { task: "short-key" },
  T1234567: { task: "long-key" },
  t100: { task: "lower-key" },
  TX01: { task: "letter-key" },
  [`T${String.fromCodePoint(0xff11, 0xff12, 0xff13)}`]: { task: "wide-key" },
  [`T${String.fromCodePoint(0x661, 0x662, 0x663)}`]: { task: "arabic-key" },
  [`T100${LF}`]: { task: "newline-key" },
  notes: [],
};

/** 有信箱：各收件人的 new/ 里放各种东西（点开头的、不是 .md 的、大写 .MD、目录、文件链接），new/ 是文件、是链接，中间一级是链接。 */
function richMailbox(repo: string): void {
  put(stateOf(repo), JSON.stringify({ tasks: HUB_TASKS, runners: { T1000: "C:/secret/runner" } }));
  const inbox = join(mailboxOf(repo), "inbox");
  for (const file of ["a.md", "b.md", ".hidden.md", "notes.txt", "upper.MD"]) letter(repo, "womovie-c8", "new", file);
  mkdirSync(join(inbox, "womovie-c8", "new", "dir.md"));
  for (const file of ["c.md", "d.md", "e.md"]) letter(repo, "womovie-c8", "cur", file);
  mkdirSync(join(inbox, "planner-opus", "new"), { recursive: true });
  letter(repo, "contract-glm", "cur", "x.md");
  const elsewhere = join(repo, "elsewhere");
  put(join(elsewhere, "new", "far.md"), "信");
  mkdirSync(join(inbox, "gate-sonnet"), { recursive: true });
  symlinkSync(join(elsewhere, "new"), join(inbox, "gate-sonnet", "new"), "junction");
  put(join(inbox, "audit-sonnet", "new"), "不是目录");
  letter(repo, "exec-step", "new", "y.md");
  symlinkSync(elsewhere, join(inbox, "jev-judge"), "junction");
  letter(repo, "站主", "new", "x.md");
  symlinkSync(join(inbox, "站主", "new", "x.md"), join(inbox, "站主", "new", "link.md"), "file");
  letter(repo, "stranger", "new", "s.md");
}

/** 把 state.json（带一个主任务）与站主的一封信放在 far 下面，交回 far。 */
function farMailbox(repo: string): string {
  const far = join(repo, "far-mailbox");
  put(join(far, "ledger", "state.json"), JSON.stringify({ tasks: { T001: { task: "T001", slug: "far" } } }));
  put(join(far, "inbox", "站主", "new", "a.md"), "信");
  return far;
}

interface HubScene {
  readonly name: string;
  readonly setup: (repo: string) => void;
  readonly commands: readonly Command[];
  /** Python 每一步的退出码（缺省都是 0） */
  readonly exit?: number;
  /** Python 的 stdout 与 stderr 里必须有的文字 */
  readonly expect: readonly string[];
  readonly absent?: readonly string[];
}

const HUB_SCENES: readonly HubScene[] = [
  {
    name: "有信箱：主任务按数字排、只给列出的键、非字符串给 null，未读只数 new/ 里的 .md 普通文件",
    setup: richMailbox,
    commands: [hubStatus(true), hubStatus()],
    expect: [
      '"schema_version": "hub-status.v1"', '"womovie-c8": 2,', '"exec-step": 1,', '"站主": 1', '"stage": "7-audit-post"', '"paused_at": null',
      "T1000 big（active） · 1-plan delivered · 2-contract paused · 3-gate-pre - · 3j-jev -", "T099 -（-） · 1-plan - · 2-contract -",
      "未读：womovie-c8 2、exec-step 1、站主 1",
    ],
    absent: ["自由文本", "secret", "extra-stage", "-key", "stranger", "base_head", "8-extra"],
  },
  { name: "没有信箱：空表、未读全 0，退出 0", setup: () => undefined, commands: [hubStatus(true), hubStatus()], expect: ['"tasks": []', '"womovie-c8": 0,', '"站主": 0', "未读：无"] },
  {
    name: "信箱本身是链接：当作没有信箱",
    setup: (repo) => symlinkSync(farMailbox(repo), mailboxOf(repo), "junction"),
    commands: [hubStatus(true)],
    expect: ['"tasks": []', '"站主": 0'],
    absent: ["T001"],
  },
  {
    name: "ledger 是链接：没有主任务，信照数",
    setup: (repo) => {
      const far = farMailbox(repo);
      letter(repo, "站主", "new", "own.md");
      symlinkSync(join(far, "ledger"), join(mailboxOf(repo), "ledger"), "junction");
    },
    commands: [hubStatus(true)],
    expect: ['"tasks": []', '"站主": 1'],
    absent: ["T001"],
  },
  {
    name: "state.json 是文件链接：没有主任务",
    setup: (repo) => {
      const far = farMailbox(repo);
      mkdirSync(dirname(stateOf(repo)), { recursive: true });
      symlinkSync(join(far, "ledger", "state.json"), stateOf(repo), "file");
    },
    commands: [hubStatus(true), hubStatus()],
    expect: ['"tasks": []', "未读：无"],
    absent: ["T001"],
  },
  { name: "state.json 是没有 tasks 的对象：没有主任务", setup: (repo) => put(stateOf(repo), "{}"), commands: [hubStatus(true)], expect: ['"tasks": []'] },
  {
    name: "state.json 不是合法的 JSON：报错退出 1",
    setup: (repo) => put(stateOf(repo), "{"),
    commands: [hubStatus(true), hubStatus()],
    exit: 1,
    expect: [`ERROR: hub 的状态文件不是合法的 JSON 对象：${STATE_SHOWN}`],
  },
  {
    name: "state.json 顶层是数组：报错退出 1",
    setup: (repo) => put(stateOf(repo), "[]"),
    commands: [hubStatus(true)],
    exit: 1,
    expect: [`ERROR: hub 的状态文件不是合法的 JSON 对象：${STATE_SHOWN}`],
  },
  {
    name: "state.json 不是 UTF-8：报错退出 1",
    setup: (repo) => put(stateOf(repo), Uint8Array.from([0xff, 0x7b, 0x7d])),
    commands: [hubStatus(true)],
    exit: 1,
    expect: [`ERROR: hub 的状态文件不是合法的 JSON 对象：${STATE_SHOWN}`],
  },
  {
    name: "tasks 不是对象：报错退出 1",
    setup: (repo) => put(stateOf(repo), '{"tasks": []}'),
    commands: [hubStatus(true)],
    exit: 1,
    expect: [`ERROR: hub 的状态文件里的 tasks 不是对象：${STATE_SHOWN}`],
  },
  {
    name: "state.json 在却读不出（是个目录）：报错退出 1",
    setup: (repo) => mkdirSync(stateOf(repo), { recursive: true }),
    commands: [hubStatus(true)],
    exit: 1,
    expect: [`ERROR: 读不出 hub 的状态文件：${STATE_SHOWN}（`],
  },
];

describe("hub status（r3 第 218 轮）", () => {
  for (const [index, scene] of HUB_SCENES.entries()) {
    it(scene.name, () => {
      const repo = gitRepo(join(ROOT, `hub-status-${index}`));
      scene.setup(repo);
      const [python, ...others] = RUNNERS.map((runner) => scene.commands.map((command) => ({ command: command.label, ...shown(run(runner, repo, command), repo) })));
      const steps = python as Record<string, unknown>[];
      expect(steps.map((step) => step["status"]), "Python 的退出码").toEqual(scene.commands.map(() => scene.exit ?? 0));
      const text = steps.map((step) => `${String(step["stdout"])}${String(step["stderr"])}`).join(LF);
      for (const fragment of scene.expect) expect(text, fragment).toContain(fragment);
      for (const fragment of scene.absent ?? []) expect(text, `不该有 ${fragment}`).not.toContain(fragment);
      if (index === 0) {
        // 键按数字排，一样大时按键名：T100 不是对象，task 是 null。未读照名册的次序，链接、文件、cur/ 都不算
        const order = [...String(steps[0]?.["stdout"]).matchAll(/"task": "([^"]*)"/gu)].map((match) => match[1]);
        expect(order).toEqual(["T099", "T200", "T300", "T0999", "T999", "T1000"]);
        const unread = (JSON.parse(String(steps[0]?.["stdout"])) as { unread: Record<string, number> }).unread;
        expect(Object.entries(unread)).toEqual([
          ["womovie-c8", 2], ["planner-opus", 0], ["contract-glm", 0], ["gate-sonnet", 0], ["audit-sonnet", 0], ["exec-step", 1], ["jev-judge", 0], ["站主", 1],
        ]);
      }
      for (const [at, other] of others.entries()) {
        const differ = other.findIndex((step, position) => JSON.stringify(step) !== JSON.stringify(steps[position]));
        expect(differ === -1 ? null : { runner: RUNNERS[at + 1], python: steps[differ], other: other[differ] }).toEqual(null);
      }
    });
  }
});

// --- hub letters（r3 第 222 轮）：只读各收件人的 new/ 与 cur/；一个主任务的信，每封恰好十个键 ------------------------------------

const CR = String.fromCharCode(13);
const EMOJI = String.fromCodePoint(0x1f600);
const LETTER_HEAD: Record<string, string> = { "msg-id": "x", from: "womovie-c8", to: "planner-opus", "task-id": "T072", "in-reply-to": "none", type: "开工" };

/** 一封信：头部照 kit_hub.render_letter（键: 值，一行一个），是 LETTER_HEAD 改上 head、去掉给 null 的键；正文各行接在第二条 --- 之后，行尾都是 newline。 */
function letterText(head: Record<string, string | null> = {}, body: readonly string[] = ["正文"], newline = LF): string {
  const fields = Object.entries({ ...LETTER_HEAD, ...head }).filter((entry): entry is [string, string] => entry[1] !== null);
  return ["---", ...fields.map(([key, value]) => `${key}: ${value}`), "---", ...body].join(newline) + newline;
}
const mail = (repo: string, name: string, box: string, file: string, data: string | Uint8Array = letterText()): void =>
  put(join(mailboxOf(repo), "inbox", name, box, file), data);

/** 有信箱时这个主任务的信，依次是（msg_id, unread）：按文件名，同名的按名册的次序、new 在 cur 前。 */
const SAME = "20261124T010005000000Z-c8-000005";
const T072_LETTERS: readonly (readonly [string, boolean])[] = [
  ["20261124T010001000000Z-c8-000001", true], ["20261124T010002000000Z-planner-000002", false],
  [SAME, false], [SAME, true], [SAME, false], [SAME, true],
  ["20261124T010006000000Z-x-000006", true], ["20261124T010007000000Z-x-000007", true], ["x20261124T010008-bad-at", false],
];

/**
 * 有信箱：一次摆齐按任务筛（T072-1-plan 进，T0721、T07、none、缺 task-id 的不进）、跨收件人与 new/cur 的排序、CRLF、末尾的空行、头部多出与缺的键、
 * task-id 末尾的 0x1f（Python 的 strip 去掉、JS 的 trim 不去）、at 的坏前缀；该跳过的都以 skip- 开头：没有开头或结束的 ---、不是 UTF-8、BOM 开头、
 * 目录、文件链接、点开头、大写 .MD、不是 .md、名册外的收件人，以及经链接的 new/ 与收件人目录里的信。
 */
function letterMailbox(repo: string): void {
  mail(repo, "womovie-c8", "new", "20261124T010001000000Z-c8-000001.md",
    letterText({ "msg-id": "header-id-unused", "secret-note": "自由文本 C:/secret/notes.txt" }, ["开工：照合同做", "", "第二段", "", "  ", ""]));
  mail(repo, "planner-opus", "cur", "20261124T010002000000Z-planner-000002.md",
    letterText({ from: "planner-opus", to: "womovie-c8", "task-id": "T072-1-plan", type: "交付" }, ["交付：做完了", "第二行"], CR + LF));
  mail(repo, "站主", "new", "20261124T010003000000Z-kernel-000003.md", letterText({ from: "内核", to: "站主", "task-id": "T0721", type: "核验" }));
  mail(repo, "contract-glm", "cur", "20261124T010004000000Z-c8-000004a.md", letterText({ "task-id": "T07" }));
  mail(repo, "gate-sonnet", "cur", "20261124T010004000000Z-c8-000004b.md", letterText({ "task-id": "none" }));
  mail(repo, "audit-sonnet", "new", "20261124T010004000000Z-c8-000004c.md", letterText({ "task-id": null }));
  for (const [name, box] of [["站主", "new"], ["planner-opus", "cur"], ["planner-opus", "new"], ["womovie-c8", "cur"]] as const) {
    mail(repo, name, box, `${SAME}.md`, letterText({ to: name }, [`${name}/${box}`]));
  }
  mail(repo, "exec-step", "new", "20261124T010006000000Z-x-000006.md", ["---", "task-id: T072", "---", "只有任务号", ""].join(LF));
  mail(repo, "exec-step", "new", "20261124T010007000000Z-x-000007.md", letterText({ "task-id": `T072${String.fromCharCode(0x1f)}`, type: "提问" }));
  mail(repo, "exec-step", "cur", "x20261124T010008-bad-at.md", letterText({ type: "进度" }));
  const box = join(mailboxOf(repo), "inbox", "womovie-c8", "new");
  mail(repo, "womovie-c8", "new", "skip-noopen.md", ["注释", "task-id: T072", "---", "正文", ""].join(LF));
  mail(repo, "womovie-c8", "new", "skip-noclose.md", ["---", "task-id: T072", "from: womovie-c8", "正文没有结束线", ""].join(LF));
  mail(repo, "womovie-c8", "new", "skip-badutf8.md", Buffer.concat([Buffer.from(letterText(), "utf8"), Buffer.from([0xff])]));
  mail(repo, "womovie-c8", "new", "skip-bom.md", `${String.fromCharCode(0xfeff)}${letterText()}`);
  mail(repo, "womovie-c8", "new", ".skip-hidden.md");
  mail(repo, "womovie-c8", "new", "skip-upper.MD");
  mail(repo, "womovie-c8", "new", "skip-notes.txt");
  mkdirSync(join(box, "skip-dir.md"));
  put(join(repo, "outside-letter.md"), letterText());
  symlinkSync(join(repo, "outside-letter.md"), join(box, "skip-link.md"), "file");
  mail(repo, "stranger", "new", "skip-stranger.md");
  const elsewhere = join(repo, "elsewhere");
  put(join(elsewhere, "new", "skip-far.md"), letterText());
  symlinkSync(join(elsewhere, "new"), join(mailboxOf(repo), "inbox", "gate-sonnet", "new"), "junction");
  symlinkSync(elsewhere, join(mailboxOf(repo), "inbox", "jev-judge"), "junction");
}

/** 在 inbox 这个目录里放一个收件箱（站主的 new/ 里一封这个主任务的信），交回 inbox。 */
function farLetter(inbox: string): string {
  put(join(inbox, "站主", "new", "skip-far.md"), letterText());
  return inbox;
}

interface LetterScene extends HubScene {
  /** Python 每一步的 stdout 上另加的断言 */
  readonly check?: (stdouts: readonly string[]) => void;
}

const lettersOf = (stdout: string): Record<string, unknown>[] => (JSON.parse(stdout) as { letters: Record<string, unknown>[] }).letters;

const LETTER_SCENES: readonly LetterScene[] = [
  {
    name: "有信箱：按任务筛、按文件名与名册排、每封十个键，读不出与不是普通 .md 文件的、经链接的都跳过",
    setup: letterMailbox,
    commands: [hubLetters("T072", true), hubLetters("T072"), hubLetters("T0721", true)],
    expect: [
      '"schema_version": "hub-letters.v1"', '"task": "T072"', '"task_id": "T072-1-plan"', `"body": "开工：照合同做${BS}n${BS}n第二段"`,
      `"body": "交付：做完了${BS}n第二行"`, '"from": null', '"at": null', '"at": "<AT>"', '"unread": false', '"body_truncated": false',
      "<AT> womovie-c8 → planner-opus 开工 T072（未读）", "<AT> planner-opus → womovie-c8 交付 T072-1-plan", "<AT> - → - - T072（未读）",
      "x20261124T010008-bad-at womovie-c8 → planner-opus 进度 T072", '"task_id": "T0721"',
    ],
    absent: ["自由文本", "secret", "header-id-unused", '"msg-id"', "skip-"],
    check: ([json, , other]) => {
      const letters = lettersOf(json ?? "");
      expect(letters.map((letter) => [letter["msg_id"], letter["unread"]])).toEqual(T072_LETTERS);
      expect(letters.map((letter) => Object.keys(letter))).toEqual(letters.map(() => ["msg_id", "at", "from", "to", "task_id", "in_reply_to", "type", "unread", "body", "body_truncated"]));
      expect(letters.slice(2, 6).map((letter) => letter["body"])).toEqual(["womovie-c8/cur", "planner-opus/new", "planner-opus/cur", "站主/new"]);
      expect(letters[7]?.["task_id"], "task-id 末尾的 0x1f 照 Python 的 strip 去掉").toBe("T072");
      expect(lettersOf(other ?? "").map((letter) => letter["msg_id"])).toEqual(["20261124T010003000000Z-kernel-000003"]);
    },
  },
  {
    name: "没有信箱：空表，退出 0；文字只有一行",
    setup: () => undefined,
    commands: [hubLetters("T072", true), hubLetters("T072")],
    expect: ['"letters": []', "没有 T072 的信"],
  },
  {
    name: "信箱本身是链接：当作没有信箱",
    setup: (repo) => {
      farLetter(join(repo, "far-mailbox", "inbox"));
      symlinkSync(join(repo, "far-mailbox"), mailboxOf(repo), "junction");
    },
    commands: [hubLetters("T072", true)],
    expect: ['"letters": []'],
    absent: ["skip-"],
  },
  {
    name: "inbox 是链接：当作没有信",
    setup: (repo) => {
      mkdirSync(mailboxOf(repo), { recursive: true });
      symlinkSync(farLetter(join(repo, "far-inbox")), join(mailboxOf(repo), "inbox"), "junction");
    },
    commands: [hubLetters("T072", true), hubLetters("T072")],
    expect: ['"letters": []', "没有 T072 的信"],
    absent: ["skip-"],
  },
  {
    name: "截断与 emoji：正文按码点截到 BODY_LIMIT，跨在边界上的 emoji 整个留着",
    setup: (repo) => {
      mail(repo, "womovie-c8", "new", "20261124T020001000000Z-c8-a.md", letterText({}, [`${"a".repeat(BODY_LIMIT - 1)}${EMOJI}尾巴`]));
      mail(repo, "womovie-c8", "new", "20261124T020002000000Z-c8-b.md", letterText({}, [EMOJI.repeat(BODY_LIMIT)]));
      mail(repo, "womovie-c8", "new", "20261124T020003000000Z-c8-c.md", letterText({}, ["中".repeat(BODY_LIMIT), "第二行"]));
      mail(repo, "womovie-c8", "new", "20261124T020004000000Z-c8-d.md", letterText({}, ["x".repeat(BODY_LIMIT)]));
    },
    commands: [hubLetters("T072", true)],
    expect: ['"body_truncated": true', '"body_truncated": false', `a${EMOJI}"`],
    absent: ["尾巴", "第二行"],
    check: ([json]) => {
      const letters = lettersOf(json ?? "");
      expect(letters.map((letter) => [[...String(letter["body"])].length, letter["body_truncated"]])).toEqual([
        [BODY_LIMIT, true], [BODY_LIMIT, false], [BODY_LIMIT, true], [BODY_LIMIT, false],
      ]);
      expect(String(letters[0]?.["body"]).endsWith(`a${EMOJI}`), "跨在边界上的 emoji 整个留着").toBe(true);
    },
  },
  {
    name: "--task 不合规：报一行错，退出 2",
    setup: () => undefined,
    commands: [hubLetters("T07", true), hubLetters("T0721234"), hubLetters("t072", true), hubLetters(`T072${LF}`, true), hubLetters("T072-5-exec"),
      hubLetters(`T${String.fromCodePoint(0xff10, 0xff17, 0xff12)}`, true)],
    exit: 2,
    expect: ["ERROR: 任务号要是 T 加 3 到 6 位数字：T07", "数字：T0721234", "数字：t072", `数字：T072${LF}${LF}`, "数字：T072-5-exec"],
    absent: ['"letters"'],
  },
];

describe("hub letters（r3 第 222 轮）", () => {
  it("BODY_LIMIT 与 kit_roles 的相同", () => {
    const program = ["import json, sys", `sys.path.insert(0, ${JSON.stringify(join(REPO, "scripts"))})`, "import kit_roles", "print(json.dumps(kit_roles.BODY_LIMIT))"];
    const done = spawnSync(process.env["THEMIS_PYTHON"] ?? "python", ["-c", program.join(LF)], { encoding: "utf8" });
    expect(done.status, done.stderr).toBe(0);
    expect(JSON.parse(done.stdout)).toBe(BODY_LIMIT);
  });

  for (const [index, scene] of LETTER_SCENES.entries()) {
    it(scene.name, () => {
      const repo = gitRepo(join(ROOT, `hub-letters-${index}`));
      scene.setup(repo);
      const [python, ...others] = RUNNERS.map((runner) => scene.commands.map((command) => ({ command: command.label, ...shown(run(runner, repo, command), repo) })));
      const steps = python as Record<string, unknown>[];
      expect(steps.map((step) => step["status"]), "Python 的退出码").toEqual(scene.commands.map(() => scene.exit ?? 0));
      // Windows 上 Python 的 print 写 CRLF：查必有的文字之前换成 LF（四种实现之间照原样逐字比）
      const text = steps.map((step) => `${String(step["stdout"])}${String(step["stderr"])}`).join(LF).split(CR + LF).join(LF);
      for (const fragment of scene.expect) expect(text, fragment).toContain(fragment);
      for (const fragment of scene.absent ?? []) expect(text, `不该有 ${fragment}`).not.toContain(fragment);
      scene.check?.(steps.map((step) => String(step["stdout"])));
      for (const [at, other] of others.entries()) {
        const differ = other.findIndex((step, position) => JSON.stringify(step) !== JSON.stringify(steps[position]));
        expect(differ === -1 ? null : { runner: RUNNERS[at + 1], python: steps[differ], other: other[differ] }).toEqual(null);
      }
    });
  }
});

// --- hub letters --to（r3 第 227 轮，站主收件箱）：只读这个收件人的 new/ 与 cur/，给了 --task 取交集；total、unread 数匹配的信 ----------------

/** 站主 new/ 与 cur/ 里解析得出的七封（msg_id, 盒子, task-id），按文件名排好就是这个次序；同名的 a4 new/、cur/ 各一封。 */
const OWNER: readonly (readonly [string, string, string])[] = [
  ["20261125T010001000000Z-kernel-a1", "new", "T072"], ["20261125T010002000000Z-c8-a2", "cur", "T072-6-gate-post"],
  ["20261125T010003000000Z-c8-a3", "new", "T073"], ["20261125T010004000000Z-c8-a4", "new", "T072"],
  ["20261125T010004000000Z-c8-a4", "cur", "T072"], ["20261125T010005000000Z-c8-a5", "cur", "T0721"], ["x-no-time", "cur", "T072"],
];
const INBOX_KEYS = ["schema_version", "to", "task", "unread_only", "last", "total", "unread", "letters"];
const LETTER_KEYS = ["msg_id", "at", "from", "to", "task_id", "in_reply_to", "type", "unread", "body", "body_truncated"];
const RECIPIENT_LIST = "womovie-c8、planner-opus、contract-glm、gate-sonnet、audit-sonnet、exec-step、jev-judge、站主";
const BAD_LAST = "ERROR: --last 要是 1 到 1000 的整数（只写 ASCII 数字）：";

/**
 * 站主收件箱：OWNER 七封（from 内核、to 站主，正文是“盒子/文件名的末两位”）；站主 new/ 里另有解析不出的（没有结束的 ---、不是 UTF-8、BOM 开头）、
 * 点开头的、大写 .MD、.txt、目录与文件链接，都不算；womovie-c8、planner-opus 那里各有一封写给站主的 T072 的信，只在它们自己的信箱里。
 */
function inboxMailbox(repo: string): void {
  for (const [msgId, box, taskId] of OWNER) {
    mail(repo, "站主", box, `${msgId}.md`, letterText({ from: "内核", to: "站主", "task-id": taskId, type: "核验" }, [`${box}/${msgId.slice(-2)}`]));
  }
  const fresh = join(mailboxOf(repo), "inbox", "站主", "new");
  const good = letterText({ to: "站主" });
  mail(repo, "站主", "new", "skip-noclose.md", ["---", "task-id: T072", "正文没有结束线", ""].join(LF));
  mail(repo, "站主", "new", "skip-badutf8.md", Buffer.concat([Buffer.from(good, "utf8"), Buffer.from([0xff])]));
  mail(repo, "站主", "new", "skip-bom.md", `${String.fromCharCode(0xfeff)}${good}`);
  for (const file of [".skip-hidden.md", "skip-upper.MD", "skip-notes.txt"]) mail(repo, "站主", "new", file, good);
  mkdirSync(join(fresh, "skip-dir.md"));
  put(join(repo, "outside-letter.md"), good);
  symlinkSync(join(repo, "outside-letter.md"), join(fresh, "skip-link.md"), "file");
  mail(repo, "womovie-c8", "new", "20261125T010000000000Z-c8-w1.md", good);
  mail(repo, "planner-opus", "cur", "20261125T010006000000Z-planner-p1.md", letterText({ from: "planner-opus", to: "站主" }));
}

/** 信箱里每一项的相对路径与内容（目录记成 <dir>）：命令跑完要原样不动（不移动、不改任何信）。 */
function mailboxSnapshot(repo: string): string[] {
  const root = mailboxOf(repo);
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, encoding: "utf8" }).sort().map((rel) => {
    const path = join(root, rel);
    return statSync(path).isDirectory() ? `${rel} <dir>` : `${rel} ${readFileSync(path).toString("base64")}`;
  });
}

interface InboxPayload {
  readonly total: unknown;
  readonly unread: unknown;
  readonly unread_only: unknown;
  readonly last: unknown;
  readonly letters: Record<string, unknown>[];
}
const inboxOf = (stdout: string): InboxPayload => JSON.parse(stdout) as InboxPayload;
/** 交出的各封的（msg_id, unread, body）。 */
const pickedOf = (stdout: string): unknown[][] => inboxOf(stdout).letters.map((letter) => [letter["msg_id"], letter["unread"], letter["body"]]);
/** （total, unread, unread_only, last）。 */
const countsOf = (stdout: string): unknown[] => {
  const payload = inboxOf(stdout);
  return [payload.total, payload.unread, payload.unread_only, payload.last];
};
/** OWNER 里这几封的（msg_id, unread, body）。 */
const owner = (...indexes: number[]): unknown[][] =>
  indexes.map((index) => {
    const [msgId, box] = OWNER[index] ?? ["", ""];
    return [msgId, box === "new", `${box}/${msgId.slice(-2)}`];
  });
const lfText = (stdout: string | undefined): string => (stdout ?? "").split(CR + LF).join(LF);

const INBOX_SCENES: readonly LetterScene[] = [
  {
    name: "用法错误：报一行错，退出 2；先核组合，再依次核任务号、收件人、封数",
    setup: () => undefined,
    commands: [
      lettersCommand({ json: true }), lettersCommand({ task: "T072", unread: true }), lettersCommand({ task: "T072", last: "5", json: true }),
      lettersCommand({ task: "T07", unread: true }), lettersCommand({ to: "nobody", task: "T07" }), lettersCommand({ to: "nobody", last: "0", json: true }),
      lettersCommand({ to: "站主 " }), lettersCommand({ to: "Womovie-c8", json: true }),
      ...["0", "1001", "abc", " 5", "5 ", "+5", "1e3", String.fromCharCode(0x665), "1".repeat(5000)].map((last) => lettersCommand({ to: "站主", last })),
    ],
    exit: 2,
    expect: [
      `ERROR: 要给 --task 或 --to（两个都给就取交集）${LF}`, `ERROR: --unread、--last 只能和 --to 一起用${LF}`, `ERROR: 任务号要是 T 加 3 到 6 位数字：T07${LF}`,
      `ERROR: 收件人只能是 ${RECIPIENT_LIST} 之一：nobody${LF}`, `之一：站主 ${LF}`, `之一：Womovie-c8${LF}`, `${BAD_LAST}0${LF}`, `${BAD_LAST}1001${LF}`,
      `${BAD_LAST}abc${LF}`, `${BAD_LAST} 5${LF}`, `${BAD_LAST}5 ${LF}`, `${BAD_LAST}+5${LF}`, `${BAD_LAST}1e3${LF}`, `${BAD_LAST}${String.fromCharCode(0x665)}${LF}`,
      `${BAD_LAST}${"1".repeat(5000)}${LF}`,
    ],
    absent: ['"letters"', '"total"'],
    check: (stdouts) => expect(stdouts.filter((stdout) => stdout !== ""), "stdout 都是空的").toEqual([]),
  },
  {
    name: "--to：只读这个收件人的 new/ 与 cur/，按文件名排、同名 new 在 cur 前；解析不出的、不是普通 .md 文件的、经链接的都跳过，不计数",
    setup: inboxMailbox,
    commands: [lettersCommand({ to: "站主", json: true }), lettersCommand({ to: "站主" }), lettersCommand({ to: "womovie-c8", json: true }), lettersCommand({ to: "exec-step" })],
    expect: [
      '"schema_version": "hub-inbox.v1"', '"to": "站主"', '"task": null', '"unread_only": false', '"last": null', '"total": 7', '"unread": 3', '"to": "womovie-c8"',
      "<AT> 内核 → 站主 核验 T072-6-gate-post", "x-no-time 内核 → 站主 核验 T072", `站主：共 7 封，未读 3 封${LF}`, `exec-step：共 0 封，未读 0 封${LF}`,
    ],
    absent: ["skip-", "正文没有结束线"],
    check: ([json, text, other]) => {
      expect(Object.keys(JSON.parse(json ?? "{}")), "顶层的键与次序").toEqual(INBOX_KEYS);
      expect(pickedOf(json ?? "")).toEqual(owner(0, 1, 2, 3, 4, 5, 6));
      expect(countsOf(json ?? "")).toEqual([7, 3, false, null]);
      expect(inboxOf(json ?? "").letters.map((letter) => Object.keys(letter))).toEqual(OWNER.map(() => LETTER_KEYS));
      expect(lfText(text).split(LF).slice(-3), "七行信、一行计数").toEqual(["x-no-time 内核 → 站主 核验 T072", "站主：共 7 封，未读 3 封", ""]);
      expect(lfText(text).split(LF).length).toBe(9);
      expect([pickedOf(other ?? ""), countsOf(other ?? "")]).toEqual([[["20261125T010000000000Z-c8-w1", true, "正文"]], [1, 1, false, null]]);
    },
  },
  {
    name: "--to 加 --task 取交集；--unread 只留未读、--last 只留最新的 N 封（仍从旧到新）；total 与 unread 数的是匹配的信",
    setup: inboxMailbox,
    commands: [
      lettersCommand({ to: "站主", task: "T072", json: true }), lettersCommand({ to: "站主", unread: true, json: true }),
      lettersCommand({ to: "站主", last: "2", json: true }), lettersCommand({ to: "站主", last: "7", json: true }), lettersCommand({ to: "站主", last: "1000", json: true }),
      lettersCommand({ to: "站主", last: `${"0".repeat(4999)}2`, json: true }), lettersCommand({ to: "站主", task: "T072", unread: true, last: "1", json: true }),
      lettersCommand({ to: "站主", unread: true, last: "2" }), lettersCommand({ to: "站主", task: "T0721", unread: true }),
    ],
    expect: ['"task": "T072"', '"unread_only": true', '"last": 2', '"last": 1000', `站主：共 7 封，未读 3 封${LF}`, `站主：共 1 封，未读 0 封${LF}`],
    check: (stdouts) => {
      const at = (index: number): string => stdouts[index] ?? "";
      expect([pickedOf(at(0)), countsOf(at(0))]).toEqual([owner(0, 1, 3, 4, 6), [5, 2, false, null]]);
      expect([pickedOf(at(1)), countsOf(at(1))]).toEqual([owner(0, 2, 3), [7, 3, true, null]]);
      expect([pickedOf(at(2)), countsOf(at(2))], "--last 少于封数").toEqual([owner(5, 6), [7, 3, false, 2]]);
      expect([pickedOf(at(3)), countsOf(at(3))], "--last 等于封数").toEqual([owner(0, 1, 2, 3, 4, 5, 6), [7, 3, false, 7]]);
      expect([pickedOf(at(4)), countsOf(at(4))], "--last 多于封数").toEqual([owner(0, 1, 2, 3, 4, 5, 6), [7, 3, false, 1000]]);
      expect([pickedOf(at(5)), countsOf(at(5))], "前导 0 照算").toEqual([owner(5, 6), [7, 3, false, 2]]);
      expect([pickedOf(at(6)), countsOf(at(6))]).toEqual([owner(3), [5, 2, true, 1]]);
      expect(lfText(at(7))).toBe(["<AT> 内核 → 站主 核验 T073（未读）", "<AT> 内核 → 站主 核验 T072（未读）", "站主：共 7 封，未读 3 封", ""].join(LF));
      expect(lfText(at(8)), "一封都不交时只有计数一行").toBe(`站主：共 1 封，未读 0 封${LF}`);
    },
  },
  {
    name: "没有信箱、配置无效：total 与 unread 都是 0，文字只有计数一行；不读配置",
    setup: (repo) => writeFileSync(join(repo, ".agent", "dispatch.config.json"), JSON.stringify({ runtimes: { pi: { adapter: "nope" } } })),
    commands: [lettersCommand({ to: "站主", json: true }), lettersCommand({ to: "站主" }), lettersCommand({ to: "站主", task: "T072", unread: true, last: "5", json: true })],
    expect: ['"letters": []', '"total": 0', '"unread": 0', '"last": 5', `站主：共 0 封，未读 0 封${LF}`],
    absent: ["配置无效", "ERROR"],
  },
  {
    name: "只给 --task：照旧是 hub-letters.v1 的三个键、各收件人的信都读，文字没有计数行",
    setup: inboxMailbox,
    commands: [hubLetters("T072", true), hubLetters("T072"), hubLetters("T074", true), hubLetters("T074")],
    expect: ['"schema_version": "hub-letters.v1"', '"task": "T074"', `没有 T074 的信${LF}`],
    absent: ["hub-inbox", "unread_only", '"total"', "共 "],
    check: ([json, text, none]) => {
      for (const stdout of [json, none]) expect(Object.keys(JSON.parse(stdout ?? "{}")), "只有三个键").toEqual(["schema_version", "task", "letters"]);
      expect(lettersOf(json ?? "").map((letter) => String(letter["msg_id"]).slice(-2))).toEqual(["w1", "a1", "a2", "a4", "a4", "p1", "me"]);
      expect(lfText(text)).toBe([
        "<AT> womovie-c8 → 站主 开工 T072（未读）", "<AT> 内核 → 站主 核验 T072（未读）", "<AT> 内核 → 站主 核验 T072-6-gate-post", "<AT> 内核 → 站主 核验 T072（未读）",
        "<AT> 内核 → 站主 核验 T072", "<AT> planner-opus → 站主 开工 T072", "x-no-time 内核 → 站主 核验 T072", "",
      ].join(LF));
    },
  },
];

describe("hub letters --to（r3 第 227 轮，站主收件箱）", () => {
  for (const [index, scene] of INBOX_SCENES.entries()) {
    it(scene.name, () => {
      const repo = gitRepo(join(ROOT, `hub-inbox-${index}`));
      scene.setup(repo);
      const before = mailboxSnapshot(repo);
      const [python, ...others] = RUNNERS.map((runner) => scene.commands.map((command) => ({ command: command.label, ...shown(run(runner, repo, command), repo) })));
      const steps = python as Record<string, unknown>[];
      expect(steps.map((step) => step["status"]), "Python 的退出码").toEqual(scene.commands.map(() => scene.exit ?? 0));
      const text = steps.map((step) => `${String(step["stdout"])}${String(step["stderr"])}`).join(LF).split(CR + LF).join(LF);
      for (const fragment of scene.expect) expect(text, fragment).toContain(fragment);
      for (const fragment of scene.absent ?? []) expect(text, `不该有 ${fragment}`).not.toContain(fragment);
      scene.check?.(steps.map((step) => String(step["stdout"])));
      for (const [at, other] of others.entries()) {
        const differ = other.findIndex((step, position) => JSON.stringify(step) !== JSON.stringify(steps[position]));
        expect(differ === -1 ? null : { runner: RUNNERS[at + 1], python: steps[differ], other: other[differ] }).toEqual(null);
      }
      expect(mailboxSnapshot(repo), "四种实现跑完，信箱原样不动").toEqual(before);
    });
  }
});

// --- hub metrics（r3 第 228 轮，界面的“用量按工人”）：照 kit_hub 的 turn_metrics、exec_metrics 按工人、按主任务与全部加总 -------------------

const METRICS_KEYS = ["schema_version", "agents", "tasks", "totals"];
const METRICS_AGENT_KEYS = ["agent", "turns", "seconds", "cost_usd", "cost_turns", "deliver_refusals", "prompt_tokens", "cache_read_tokens", "output_tokens"];
const METRICS_TASK_KEYS = ["task", "turns", "seconds", "cost_usd", "cost_turns", "exec_attempts", "exec_seconds"];
const METRICS_TOTAL_KEYS = ["turns", "seconds", "cost_usd", "cost_turns", "prompt_tokens", "output_tokens", "exec_attempts", "exec_seconds"];
const EMPTY_TABLE = "工人回合合计：0 个，0.0 分钟，0.00 美元（回报了花费的部分），token：读上下文 未记、输出 未记（回报了用量的部分）";

/** 一个回合的 result.json（turns/<工人>/<回合>/）：带花费的另记 session_cost_usd（这一回合的花费）；legacy 的不记，花费是会话累计值。 */
function turnRecord(repo: string, agent: string, turnId: string, fields: Record<string, unknown>, legacy = false): void {
  const record: Record<string, unknown> = { turn_id: turnId, agent, session_id: `s-${agent}`, ...fields };
  if (record["cost_usd"] !== undefined && record["cost_usd"] !== null && !legacy) record["session_cost_usd"] = record["cost_usd"];
  put(join(mailboxOf(repo), "turns", agent, turnId, "result.json"), JSON.stringify(record));
}

/**
 * 回合与执行端的夹具（同 test_kit_roles 的 build_metrics，再加几样；e 的 T999 先于 d 的 T0999 出现，任务号一样大时按名字排，不按出现的先后）：
 * gate-sonnet 三个回合的用时是 0.1、0.2、0.3（浮点相加要三边一样，逐个相加是 0.6000000000000001，Python 3.12 的 sum 是 0.6），
 * 只有一个有完整的 usage、一个只有 input；名册外的 Beta-old、alpha-old、zeta-old（按码点排，大写在前）；alpha-old 的记录没有 session_key
 * （主任务记成 ?）；audit-sonnet 下一份读不出的 result.json 跳过。ledger 为真时账本里有 T072 的两个 attempt、只在账本里的 T078 一个、T1000 一个
 * 没结束的与一行读不出的。
 */
function metricsMailbox(repo: string, ledger = true): void {
  turnRecord(repo, "womovie-c8", "20261125T010000Z-a", { session_key: "T072", wall_seconds: 60.5, cost_usd: 0.25, deliver_refusals: 1,
    usage: { input: 1000, cacheRead: 500, cacheWrite: 100, output: 200 } });
  turnRecord(repo, "gate-sonnet", "20261125T010100Z-b", { session_key: "T072-3-gate-pre", wall_seconds: 0.1, deliver_refusals: 0,
    usage: { input: 4000, cacheRead: 6000, output: 900 } });
  turnRecord(repo, "gate-sonnet", "20261125T010110Z-b2", { session_key: "T1000-6-gate-post", wall_seconds: 0.2, usage: { input: 7 } });
  turnRecord(repo, "gate-sonnet", "20261125T010120Z-b3", { session_key: "T1000", wall_seconds: 0.3 });
  turnRecord(repo, "womovie-c8", "20261125T010200Z-c", { session_key: "T1000", wall_seconds: 30.125, cost_usd: 0.5 });
  turnRecord(repo, "contract-glm", "20261125T010450Z-d", { session_key: "T0999-2-contract", wall_seconds: 10, usage: { input: 5000, cacheRead: true, output: 1.5 } });
  turnRecord(repo, "zeta-old", "20261125T010400Z-e", { session_key: "T999-1-plan", wall_seconds: 1 });
  turnRecord(repo, "alpha-old", "20261125T010500Z-f", { wall_seconds: 2 });
  turnRecord(repo, "Beta-old", "20261125T010510Z-f2", { session_key: "T999", wall_seconds: 3, cost_usd: 0.1 });
  turnRecord(repo, "planner-opus", "20261125T010600Z-g", { session_key: "T072-1-plan", wall_seconds: 15, cost_usd: 1.0 });
  turnRecord(repo, "womovie-c8", "20261125T010700Z-h", { session_key: "T999", wall_seconds: 4, cost_usd: 0.125 }, true);
  turnRecord(repo, "womovie-c8", "20261125T010800Z-i", { session_key: "T999", wall_seconds: 8, cost_usd: 0.375 }, true);
  put(join(mailboxOf(repo), "turns", "audit-sonnet", "20261125T010900Z-bad", "result.json"), "不是 JSON");
  if (!ledger) return;
  const events = [["exec.started", "T072", "r1", "2026-11-25T02:00:00Z"], ["exec.finished", "T072", "r1", "2026-11-25T02:30:00Z"],
    ["exec.started", "T078", "r3", "2026-11-25T04:00:00Z"], ["exec.started", "T072", "r2", "2026-11-25T03:00:00Z"],
    ["exec.finished", "T072", "r2", "2026-11-25T03:10:00Z"], ["exec.finished", "T078", "r3", "2026-11-25T04:05:30Z"],
    ["exec.started", "T1000", "r4", "2026-11-25T05:00:00Z"]];
  const lines = events.map(([event, task, runDir, at]) => JSON.stringify({ event, task, run_dir: runDir, at }));
  put(join(mailboxOf(repo), "ledger", "events.jsonl"), [...lines.slice(0, 2), "读不出的一行", ...lines.slice(2), ""].join(LF));
}

interface MetricsPayload {
  readonly agents: Record<string, unknown>[];
  readonly tasks: Record<string, unknown>[];
  readonly totals: Record<string, unknown>;
}
const metricsOf = (stdout: string | undefined): MetricsPayload => JSON.parse(stdout ?? "{}") as MetricsPayload;
/** 一行里这几个键的值。 */
const pick = (row: Record<string, unknown> | undefined, keys: readonly string[]): unknown[] => keys.map((key) => row?.[key]);
const rowOf = (rows: readonly Record<string, unknown>[], key: string, name: string): Record<string, unknown> | undefined => rows.find((row) => row[key] === name);

/** 顶层与各行的键都照次序。 */
function metricsShape(stdout: string | undefined): void {
  const payload = JSON.parse(stdout ?? "{}") as Record<string, unknown>;
  expect(Object.keys(payload), "顶层的键与次序").toEqual(METRICS_KEYS);
  const { agents, tasks, totals } = metricsOf(stdout);
  expect(agents.map((row) => Object.keys(row)), "agents 每行的键").toEqual(agents.map(() => METRICS_AGENT_KEYS));
  expect(tasks.map((row) => Object.keys(row)), "tasks 每行的键").toEqual(tasks.map(() => METRICS_TASK_KEYS));
  expect(Object.keys(totals), "totals 的键").toEqual(METRICS_TOTAL_KEYS);
}

const METRICS_SCENES: readonly LetterScene[] = [
  {
    name: "空 hub：没有信箱也照答，各项是 0 或 null，文字只有合计一行；配置无效也照答（不读配置）",
    setup: (repo) => writeFileSync(join(repo, ".agent", "dispatch.config.json"), JSON.stringify({ runtimes: { pi: { adapter: "nope" } } })),
    commands: [hubMetrics(true), hubMetrics()],
    expect: ['"schema_version": "hub-metrics.v1"', '"agents": []', '"tasks": []', '"seconds": 0.0', '"cost_usd": null', '"exec_seconds": 0.0', `${EMPTY_TABLE}${LF}`],
    absent: ["配置无效", "ERROR", "## "],
    check: ([json, text]) => {
      metricsShape(json);
      expect(metricsOf(json).totals).toEqual({ turns: 0, seconds: 0, cost_usd: null, cost_turns: 0, prompt_tokens: null, output_tokens: null, exec_attempts: 0, exec_seconds: 0 });
      expect(lfText(text)).toBe(`${EMPTY_TABLE}${LF}`);
    },
  },
  {
    name: "只有回合没有执行端：工人照名册、名册外的按码点排在后面；主任务按任务号排、? 排在最后；执行端两项是 0",
    setup: (repo) => metricsMailbox(repo, false),
    commands: [hubMetrics(true), hubMetrics()],
    expect: ['"agent": "Beta-old"', '"task": "?"', '"exec_attempts": 0', '"exec_seconds": 0.0', "## T0999", "| gate-sonnet | 2 | 0.0 | 未回报 | 未记 |"],
    absent: ["执行端（调度器 run）", '"task": "T078"', "audit-sonnet"],
    check: ([json]) => {
      metricsShape(json);
      const { agents, tasks, totals } = metricsOf(json);
      expect(agents.map((row) => row["agent"])).toEqual(["womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "Beta-old", "alpha-old", "zeta-old"]);
      expect(tasks.map((row) => row["task"])).toEqual(["T072", "T0999", "T999", "T1000", "?"]);
      expect(tasks.map((row) => pick(row, ["exec_attempts", "exec_seconds"]))).toEqual(tasks.map(() => [0, 0]));
      expect(pick(rowOf(agents, "agent", "womovie-c8"), ["turns", "seconds"])).toEqual([4, 102.625]);
      expect(pick(rowOf(tasks, "task", "T999"), ["turns", "seconds", "cost_usd", "cost_turns"])).toEqual([4, 16, 0.475, 3]);
      expect(pick(totals, ["turns", "exec_attempts", "exec_seconds"])).toEqual([12, 0, 0]);
    },
  },
  {
    name: "有执行端：attempt 数与秒数进对应主任务与合计，只在账本里的主任务也有一行（回合数 0），没结束的、读不出的不算",
    setup: (repo) => metricsMailbox(repo),
    commands: [hubMetrics(true), hubMetrics()],
    expect: ['"task": "T078"', '"exec_attempts": 2', '"exec_seconds": 2400.0', '"exec_attempts": 3', '"exec_seconds": 2730.0',
      "| 执行端（调度器 run） | 2 个 attempt | 40.0 | 见 pi_dispatch metrics |", "| 执行端（调度器 run） | 1 个 attempt | 5.5 | 见 pi_dispatch metrics |"],
    check: ([json]) => {
      metricsShape(json);
      const { tasks, totals } = metricsOf(json);
      expect(tasks.map((row) => row["task"])).toEqual(["T072", "T078", "T0999", "T999", "T1000", "?"]);
      expect(tasks.map((row) => pick(row, ["task", "turns", "exec_attempts", "exec_seconds"]))).toEqual([
        ["T072", 3, 2, 2400], ["T078", 0, 1, 330], ["T0999", 1, 0, 0], ["T999", 4, 0, 0], ["T1000", 3, 0, 0], ["?", 1, 0, 0]]);
      expect(pick(rowOf(tasks, "task", "T078"), ["seconds", "cost_usd", "cost_turns"])).toEqual([0, null, 0]);
      expect(pick(totals, ["turns", "cost_turns", "exec_attempts", "exec_seconds"])).toEqual([12, 6, 3, 2730]);
    },
  },
  {
    name: "花费部分回报与全不回报、token 部分回报：只加回报了的回合，一个都没回报的是 null，交差退回 0 次照算 0",
    setup: (repo) => metricsMailbox(repo),
    commands: [hubMetrics(true)],
    expect: ['"cost_usd": 1.125', '"cost_usd": null', '"deliver_refusals": 0', '"prompt_tokens": 10007'],
    check: ([json]) => {
      const { agents, totals } = metricsOf(json);
      const sums = ["cost_usd", "cost_turns", "deliver_refusals", "prompt_tokens", "cache_read_tokens", "output_tokens"];
      expect(pick(rowOf(agents, "agent", "womovie-c8"), sums)).toEqual([1.125, 4, 1, 1600, 500, 200]);
      expect(pick(rowOf(agents, "agent", "gate-sonnet"), sums)).toEqual([null, 0, 0, 10007, 6000, 900]);
      expect(pick(rowOf(agents, "agent", "planner-opus"), sums)).toEqual([1, 1, null, null, null, null]);
      expect(pick(rowOf(agents, "agent", "contract-glm"), sums)).toEqual([null, 0, null, 5000, 0, 0]);
      expect(pick(totals, ["cost_usd", "cost_turns", "prompt_tokens", "output_tokens"])).toEqual([2.225, 6, 16607, 1100]);
    },
  },
];

describe("hub metrics（r3 第 228 轮，界面的“用量按工人”）", () => {
  for (const [index, scene] of METRICS_SCENES.entries()) {
    it(scene.name, () => {
      const repo = gitRepo(join(ROOT, `hub-metrics-${index}`));
      scene.setup(repo);
      const before = mailboxSnapshot(repo);
      const [python, ...others] = RUNNERS.map((runner) => scene.commands.map((command) => ({ command: command.label, ...shown(run(runner, repo, command), repo) })));
      const steps = python as Record<string, unknown>[];
      expect(steps.map((step) => step["status"]), "Python 的退出码").toEqual(scene.commands.map(() => scene.exit ?? 0));
      const text = steps.map((step) => `${String(step["stdout"])}${String(step["stderr"])}`).join(LF).split(CR + LF).join(LF);
      for (const fragment of scene.expect) expect(text, fragment).toContain(fragment);
      for (const fragment of scene.absent ?? []) expect(text, `不该有 ${fragment}`).not.toContain(fragment);
      scene.check?.(steps.map((step) => String(step["stdout"])));
      for (const [at, other] of others.entries()) {
        const differ = other.findIndex((step, position) => JSON.stringify(step) !== JSON.stringify(steps[position]));
        expect(differ === -1 ? null : { runner: RUNNERS[at + 1], python: steps[differ], other: other[differ] }).toEqual(null);
      }
      expect(mailboxSnapshot(repo), "四种实现跑完，信箱原样不动").toEqual(before);
    });
  }

  it("文字与 kit_hub.py metrics 的表逐字相同（Python 的 cmd_metrics 在同一个进程里跑）", () => {
    const repo = gitRepo(join(ROOT, "hub-metrics-table"));
    metricsMailbox(repo);
    const program = [
      "import sys",
      `sys.path.insert(0, ${JSON.stringify(join(REPO, "scripts"))})`,
      "import kit_hub",
      "args = kit_hub.build_parser().parse_args(['--repo', sys.argv[1], 'metrics'])",
      "sys.exit(args.func(args))",
    ];
    const done = spawnSync(process.env["THEMIS_PYTHON"] ?? "python", ["-X", "utf8", "-c", program.join(LF), repo], { encoding: "utf8" });
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout, "kit_hub 的表有执行端那一行").toContain("| 执行端（调度器 run） | 2 个 attempt | 40.0 |");
    const config = shown(run("python", repo, hubMetrics()), repo);
    expect(config["status"]).toBe(0);
    expect(lfText(String(config["stdout"]))).toBe(lfText(done.stdout));
  });
});

// --- hub turns（r3 第 236 轮，界面按主任务看各岗位的每一回合）：逐回合的数照 turn_metrics（同 hub metrics），合计同 metrics 的 tasks 一行 -------------

const TURNS_KEYS = ["schema_version", "task", "turns", "totals", "truncated"];
const TURN_KEYS = ["turn_id", "session_key", "agent", "started_at", "finished_at", "seconds", "exit_code", "output_ok", "timed_out", "violations",
  "deliver_refusals", "cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens", "adapter", "model_requested", "models", "binding_profile",
  "effort_requested", "effort_mapped", "effort_effective", "quizs_fallback"];
const TURNS_TOTAL_KEYS = METRICS_TASK_KEYS.slice(1);
const TURNS_TASK_ERROR = "ERROR: 任务号要是 T 加 3 到 6 位数字，或者再接一个阶段（例如 T087-3-gate-pre）：";
const TURNS_LAST_ERROR = "ERROR: --last 要是 1 到 1000 的整数（只写 ASCII 数字）：";
const T072_TURN_IDS = ["20261125T010000Z-a", "20261125T010100Z-b", "20261125T010600Z-g", "20261125T011000Z-j", "20261125T011200Z-k", "20261125T011300Z-l",
  "20261125T011400Z-m", "20261125T011600Z-o"];

/**
 * metricsMailbox 再加 T072 记录齐全的几个回合（起止带小数秒，比较口径不把它们换成 <AT>）与 T0721 的一个（任务号只差一位，不算 T072 的）：j 门禁前段交上了
 * （quizs、档位三值都有）；k 审核前段跑满时限、output_error 有字（pi，没有 effort_mapped，退回过替补）；l 是 JEV 阶段的、带花费；m 规划端越权两条、退出 1；
 * o 战后门禁的 violations 不是列表、没有 timed_out、用时 0.2（与 b 的 0.1 一起，浮点相加三边要一样）。
 */
function turnsMailbox(repo: string): void {
  metricsMailbox(repo);
  const at = (start: string, end: string): Record<string, string> => ({ started_at: `2026-11-25T01:${start}.5Z`, finished_at: `2026-11-25T01:${end}.5Z` });
  turnRecord(repo, "gate-sonnet", "20261125T011000Z-j", { session_key: "T072-3-gate-pre", wall_seconds: 90.5, deliver_refusals: 0, exit_code: 0, timed_out: false,
    output_error: null, violations: [], adapter: "quizs", model_requested: "glm-5.3", models: ["glm-5.3"], binding_profile: "quizs-glm", effort_requested: "high",
    effort_mapped: "high", effort_effective: "high", usage: { input: 3000, cacheRead: 2000, output: 400 }, ...at("10:00", "11:30") });
  turnRecord(repo, "audit-sonnet", "20261125T011200Z-k", { session_key: "T072-4-audit-pre", wall_seconds: 600, exit_code: null, timed_out: true,
    output_error: "这一回合跑满时限", violations: [], adapter: "pi", model_requested: "MiniMax-M3.1-Flash", models: ["minimax/MiniMax-M3.1-Flash"],
    binding_profile: null, effort_requested: "max", effort_effective: null, quizs_fallback: "证书过期，退回 pi", ...at("12:00", "22:00") });
  turnRecord(repo, "jev-judge", "20261125T011300Z-l", { session_key: "T072-3j-jev", wall_seconds: 2.25, cost_usd: 0.125, exit_code: 0, timed_out: false,
    output_error: null, violations: [], ...at("13:00", "13:02") });
  turnRecord(repo, "planner-opus", "20261125T011400Z-m", { session_key: "T072-1-plan", wall_seconds: 30, cost_usd: 0.5, exit_code: 1, timed_out: false,
    output_error: null, violations: ["写到了工作区之外", "bash 碰了主工作区"], ...at("14:00", "14:30") });
  turnRecord(repo, "contract-glm", "20261125T011500Z-n", { session_key: "T0721-2-contract", wall_seconds: 5, ...at("15:00", "15:05") });
  turnRecord(repo, "gate-sonnet", "20261125T011600Z-o", { session_key: "T072-6-gate-post", wall_seconds: 0.2, exit_code: -1, output_error: null,
    violations: "不是列表", ...at("16:00", "16:00") });
}

interface TurnsPayload {
  readonly turns: Record<string, unknown>[];
  readonly totals: Record<string, unknown>;
  readonly truncated: unknown;
}
const turnsOf = (stdout: string | undefined): TurnsPayload => JSON.parse(stdout ?? "{}") as TurnsPayload;
const turnIds = (stdout: string | undefined): unknown[] => turnsOf(stdout).turns.map((row) => row["turn_id"]);

/** 顶层、每回合与 totals 的键都照次序。 */
function turnsShape(stdout: string | undefined): void {
  expect(Object.keys(JSON.parse(stdout ?? "{}") as Record<string, unknown>), "顶层的键与次序").toEqual(TURNS_KEYS);
  const { turns, totals } = turnsOf(stdout);
  expect(turns.map((row) => Object.keys(row)), "turns 每行的键").toEqual(turns.map(() => TURN_KEYS));
  expect(Object.keys(totals), "totals 的键").toEqual(TURNS_TOTAL_KEYS);
}

const TURNS_SCENES: readonly LetterScene[] = [
  {
    name: "空 hub：没登记的主任务照答空的、退出 0（同 hub letters）；配置无效也照答（不读配置），没有信箱时不建",
    setup: (repo) => writeFileSync(join(repo, ".agent", "dispatch.config.json"), JSON.stringify({ runtimes: { pi: { adapter: "nope" } } })),
    commands: [hubTurns("T999", { json: true }), hubTurns("T999"), hubTurns("T999-5-exec", { last: "3", json: true })],
    expect: ['"schema_version": "hub-turns.v1"', '"turns": []', '"truncated": false', '"exec_seconds": 0.0',
      `T999 合计：0 个回合，0.0 分钟，花费未回报；执行端 0 个 attempt，0.0 分钟${LF}`],
    absent: ["配置无效", "ERROR", "## "],
    check: ([json, , exec]) => {
      turnsShape(json);
      expect(turnsOf(json).totals).toEqual({ turns: 0, seconds: 0, cost_usd: null, cost_turns: 0, exec_attempts: 0, exec_seconds: 0 });
      expect(pick(JSON.parse(exec ?? "{}") as Record<string, unknown>, ["task", "truncated"])).toEqual(["T999-5-exec", false]);
    },
  },
  {
    name: "主任务：协调人与各阶段的回合按 turn_id 排，任务号只差一位的不算；合计就是 hub metrics 那一行；--last 只交最后几个、合计照旧",
    setup: turnsMailbox,
    commands: [hubTurns("T072", { json: true }), hubTurns("T072"), hubTurns("T072", { last: "2", json: true }), hubTurns("T072", { last: "2" }), hubMetrics(true)],
    expect: ['"truncated": true', '"truncated": false', "## T072", "（表里只列了最后 2 个回合）",
      "| 20261125T010000Z-a | T072 | womovie-c8 | - | 1.0 | - | - | - | - | 1 | 0.25 | 0.2 万 | 0.1 万 | 0.0 万 |",
      "| 20261125T011200Z-k | T072-4-audit-pre | audit-sonnet | 2026-11-25T01:12:00.5Z | 10.0 | - | 否 | 是 | 0 | 未记 | 未回报 | 未记 | 未记 | 未记 |",
      "| 20261125T011400Z-m | T072-1-plan | planner-opus | 2026-11-25T01:14:00.5Z | 0.5 | 1 | 否 | 否 | 2 | 未记 | 0.50 | 未记 | 未记 | 未记 |",
      "| 20261125T011600Z-o | T072-6-gate-post | gate-sonnet | 2026-11-25T01:16:00.5Z | 0.0 | -1 | 否 | - | - | 未记 | 未回报 | 未记 | 未记 | 未记 |",
      "T072 合计：8 个回合，13.3 分钟，1.88 美元（回报了花费的 4 个回合）；执行端 2 个 attempt，40.0 分钟"],
    absent: ["20261125T011500Z-n", "跑满时限", "写到了工作区之外"],
    check: ([json, , last, , metrics]) => {
      turnsShape(json);
      turnsShape(last);
      const { turns, totals, truncated } = turnsOf(json);
      expect(turnIds(json)).toEqual(T072_TURN_IDS);
      expect(truncated).toBe(false);
      const { task: _task, ...row } = rowOf(metricsOf(metrics).tasks, "task", "T072") ?? ({} as Record<string, unknown>);
      expect(totals, "合计就是 hub metrics 的 T072 一行").toEqual(row);
      expect(pick(totals, ["turns", "cost_usd", "cost_turns", "exec_attempts", "exec_seconds"])).toEqual([8, 1.875, 4, 2, 2400]);
      const byId = (id: string): Record<string, unknown> | undefined => rowOf(turns, "turn_id", `20261125T01${id}`);
      expect(byId("1000Z-j")).toEqual(Object.fromEntries(TURN_KEYS.map((key, index) => [key, [
        "20261125T011000Z-j", "T072-3-gate-pre", "gate-sonnet", "2026-11-25T01:10:00.5Z", "2026-11-25T01:11:30.5Z", 90.5, 0, true, false, 0, 0, null, 5000,
        2000, 400, "quizs", "glm-5.3", ["glm-5.3"], "quizs-glm", "high", "high", "high", null][index]])));
      expect(pick(byId("1200Z-k"), ["exit_code", "output_ok", "timed_out", "adapter", "models", "binding_profile", "effort_requested", "effort_mapped",
        "effort_effective", "quizs_fallback"])).toEqual([null, false, true, "pi", ["minimax/MiniMax-M3.1-Flash"], null, "max", null, null, "证书过期，退回 pi"]);
      expect(pick(byId("1400Z-m"), ["output_ok", "violations", "cost_usd"])).toEqual([false, 2, 0.5]);
      expect(pick(byId("1600Z-o"), ["exit_code", "output_ok", "timed_out", "violations"])).toEqual([-1, false, null, null]);
      expect(pick(byId("0000Z-a"), ["started_at", "output_ok", "violations", "adapter", "deliver_refusals", "prompt_tokens"])).toEqual([null, null, null, null, 1, 1600]);
      expect([turnIds(last), turnsOf(last).truncated, turnsOf(last).totals]).toEqual([T072_TURN_IDS.slice(-2), true, totals]);
    },
  },
  {
    name: "阶段的子任务只要那一个阶段的；执行端的 attempt 只算进主任务与 5-exec；只有执行端记录的主任务没有表",
    setup: turnsMailbox,
    commands: [hubTurns("T072-3-gate-pre", { json: true }), hubTurns("T072-5-exec", { json: true }), hubTurns("T072-5-exec"), hubTurns("T072-3j-jev", { json: true }),
      hubTurns("T078"), hubTurns("T0721", { json: true }), hubTurns("T1000", { json: true }), hubTurns("T1000", { last: "3", json: true })],
    expect: [`T072-5-exec 合计：0 个回合，0.0 分钟，花费未回报；执行端 2 个 attempt，40.0 分钟${LF}`,
      `T078 合计：0 个回合，0.0 分钟，花费未回报；执行端 1 个 attempt，5.5 分钟${LF}`],
    absent: ["## "],
    check: ([gate, exec, , jev, , lookalike, open, exact]) => {
      expect([turnIds(gate), pick(turnsOf(gate).totals, ["turns", "cost_usd", "cost_turns", "exec_attempts", "exec_seconds"])])
        .toEqual([["20261125T010100Z-b", "20261125T011000Z-j"], [2, null, 0, 0, 0]]);
      expect([turnIds(exec), pick(turnsOf(exec).totals, ["turns", "exec_attempts", "exec_seconds"])]).toEqual([[], [0, 2, 2400]]);
      expect([turnIds(jev), pick(turnsOf(jev).totals, ["cost_usd", "cost_turns"])]).toEqual([["20261125T011300Z-l"], [0.125, 1]]);
      expect(turnIds(lookalike)).toEqual(["20261125T011500Z-n"]);
      // T1000 的 attempt 没结束，不算；回合有三个（协调人、session_key 就是 T1000 的门禁端、战后门禁）
      expect([turnIds(open), pick(turnsOf(open).totals, ["turns", "exec_attempts"])])
        .toEqual([["20261125T010110Z-b2", "20261125T010120Z-b3", "20261125T010200Z-c"], [3, 0]]);
      // 回合数正好是 N：全交、不算截了
      expect([turnIds(exact), turnsOf(exact).truncated]).toEqual([turnIds(open), false]);
    },
  },
  {
    name: "用法错误在找仓库之前报：任务号（少一位、小写、带换行、阶段不全或不对、全角数字）与 --last（0、1001、负数、带空格）",
    setup: turnsMailbox,
    commands: [hubTurns("T07"), hubTurns("t072", { json: true }), hubTurns(`T072${LF}`), hubTurns("T072-5"), hubTurns("T072-3-gate-pre-x"),
      hubTurns(`T${String.fromCodePoint(0xff10, 0xff17, 0xff12)}`), hubTurns("T072", { last: "0" }), hubTurns("T072", { last: "1001" }),
      hubTurns("T072", { last: "-1", json: true }), hubTurns("T072", { last: " 5" })],
    exit: 2,
    expect: [`${TURNS_TASK_ERROR}T07${LF}`, `${TURNS_TASK_ERROR}t072${LF}`, `${TURNS_TASK_ERROR}T072-5${LF}`, `${TURNS_TASK_ERROR}T072-3-gate-pre-x${LF}`,
      `${TURNS_LAST_ERROR}0${LF}`, `${TURNS_LAST_ERROR}1001${LF}`, `${TURNS_LAST_ERROR}-1${LF}`, `${TURNS_LAST_ERROR} 5${LF}`],
    absent: ['"schema_version"', "合计："],
  },
];

describe("hub turns（r3 第 236 轮，界面按主任务看各岗位的每一回合）", () => {
  for (const [index, scene] of TURNS_SCENES.entries()) {
    it(scene.name, () => {
      const repo = gitRepo(join(ROOT, `hub-turns-${index}`));
      scene.setup(repo);
      const before = mailboxSnapshot(repo);
      const [python, ...others] = RUNNERS.map((runner) => scene.commands.map((command) => ({ command: command.label, ...shown(run(runner, repo, command), repo) })));
      const steps = python as Record<string, unknown>[];
      expect(steps.map((step) => step["status"]), "Python 的退出码").toEqual(scene.commands.map(() => scene.exit ?? 0));
      const text = steps.map((step) => `${String(step["stdout"])}${String(step["stderr"])}`).join(LF).split(CR + LF).join(LF);
      for (const fragment of scene.expect) expect(text, fragment).toContain(fragment);
      for (const fragment of scene.absent ?? []) expect(text, `不该有 ${fragment}`).not.toContain(fragment);
      scene.check?.(steps.map((step) => String(step["stdout"])));
      for (const [at, other] of others.entries()) {
        const differ = other.findIndex((step, position) => JSON.stringify(step) !== JSON.stringify(steps[position]));
        expect(differ === -1 ? null : { runner: RUNNERS[at + 1], python: steps[differ], other: other[differ] }).toEqual(null);
      }
      expect(mailboxSnapshot(repo), "四种实现跑完，信箱原样不动").toEqual(before);
    });
  }
});

// --- hub reply（r3 第 231 轮，站主回信）：校验与落信同 kit_hub.py send --type 回复；--dry-run --json 什么也不写；--expect-state 先比令牌；
// 落信之后记审计 .agent/audit/hub.jsonl。每种实现各在一份新摆的夹具上跑同一串命令，逐步的输出与最后的信箱、审计都与 Python 一致 -----------

/** 站主收件箱里的信：(msg-id, 盒子, 发信人, task-id, 类型)；task-id 是 null 的那封头部没有这一行（同 test_kit_roles 的 REPLY_INBOX）。 */
const REPLY_INBOX: readonly (readonly [string, string, string, string | null, string])[] = [
  ["20261126T010001000000Z-planner-opus-a00001", "new", "planner-opus", "T001-1-plan", "提问"],
  ["20261126T010002000000Z-kernel-a00002", "cur", "内核", "T001", "阻塞"],
  ["20261126T010003000000Z-kernel-a00003", "cur", "内核", "T002", "核验"],
  ["20261126T010004000000Z-kernel-a00004", "new", "内核", "T0011", "核验"],
  ["20261126T010005000000Z-kernel-a00005", "new", "内核", null, "核验"],
  ["20261126T010006000000Z-kernel-a00006", "new", "内核", "T003", "提问"],
];
const [QUESTION, BLOCKED, OTHER_TASK, LOOKALIKE, NO_TASK, UNREGISTERED] = REPLY_INBOX.map((row) => row[0]) as [string, string, string, string, string, string];
/** 站主早先回过 BLOCKED 的一封与内核一封 in-reply-to 是 QUESTION 的信（都在协调人的 cur/ 里，账本记着投递）。 */
const EARLIER = "20261126T010010000000Z-owner-a00010";
const KERNEL_ECHO = "20261126T010011000000Z-kernel-a00011";
const OWNER_MSG = /[0-9]{8}T[0-9]{12}Z-owner-[0-9a-f]{6}/gu;
const REPLY_AT = "2026-11-26T01:00:00Z";
const DECIDED = "已记为站主决定：之后合同端交的合同末尾会附上这封信的原文（不想附就带 --no-decision）";
const STALE_TAIL = " 在预览之后变了：什么也没写，重新预览";
const NOT_IN_INBOX = "不是站主收件箱（inbox/站主 的 new/ 或 cur/）里的信";
const REFUSED = "attempt-001 接不上：要有这个 attempt、还没有结论（TIMEOUT 或 NEEDS_REVIEW）、候选里有活，只差 Scope 的（out_of_scope）之外越界 0 条";
const CARRY_NOTE = "attempt-001 有 1 条越界不在原合同的 Scope 里（src/新文件.ts）：派遣时照重写之后的那一版重算，新版本的 allowed_new_files 或 "
  + "allowed_modified_files 都盖住了才接得上，不然执行端照旧从基准测试重来";
const b64Of = (text: string): string => Buffer.from(text, "utf8").toString("base64");
const sha256Of = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

/** T001、T002 两个主任务（T001 的合同还没写出来，T003 没登记）与上面两组信；edit 再改 T001。 */
function replyMailbox(repo: string, edit: (ts: PyDict) => void = () => undefined): void {
  new Hub(repo).ensure();
  const t001 = newTaskState("T001", "doc", "改文档", "a".repeat(40), true, REPLY_AT);
  edit(t001);
  put(stateOf(repo), canonicalState(new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T001", t001], ["T002", newTaskState("T002", "ui", "改界面", "a".repeat(40), true, REPLY_AT)]])]])));
  for (const [msgId, box, sender, taskId, kind] of REPLY_INBOX) {
    mail(repo, "站主", box, `${msgId}.md`, letterText({ "msg-id": msgId, from: sender, to: "站主", "task-id": taskId, type: kind }, [`摘要: 第 ${msgId.slice(-2)} 封`]));
  }
  const events = [EARLIER, KERNEL_ECHO].map((msgId) => {
    const sender = msgId === EARLIER ? "站主" : "内核";
    const text = letterText({ "msg-id": msgId, from: sender, to: "womovie-c8", "task-id": "T001", "in-reply-to": msgId === EARLIER ? BLOCKED : QUESTION, type: "回复" });
    mail(repo, "womovie-c8", "cur", `${msgId}.md`, text);
    return JSON.stringify({ at: REPLY_AT, event: "letter.delivered", msg_id: msgId, sender, sha256: sha256Of(text), task_id: "T001", to: "womovie-c8", type: "回复" });
  });
  put(join(mailboxOf(repo), "ledger", "events.jsonl"), [...events, ""].join(LF));
}

/** t001-doc 的 attempt-001：跑满了时限、候选里有活，越界是一条只差 Scope 的新文件（发信时先不算，交回提示）。 */
function carryableAttempt(repo: string): void {
  const run = join(repo, ".agent", "runs", "t001-doc", "attempt-001");
  put(join(run, "state.json"), JSON.stringify({ state: "TIMEOUT" }));
  put(join(run, "candidate.patch"), "diff");
  put(join(run, "scope.json"), JSON.stringify({ violations: [{ path: "src/新文件.ts", kind: "out_of_scope" }] }));
}

interface ReplyOptions {
  readonly task?: string;
  readonly to?: string;
  readonly body?: string;
  readonly b64?: string;
  readonly decision?: boolean;
  readonly noDecision?: boolean;
  readonly rework?: string;
  readonly carry?: string;
  readonly factsChecked?: boolean;
  readonly dryRun?: boolean;
  readonly expectState?: string;
  readonly json?: boolean;
}
/** hub reply：argv 照给的选项拼（正文缺省是“选 A”的 base64），pyargs 是 argparse 的 Namespace。 */
function replyCommand(options: ReplyOptions = {}): Command {
  const task = options.task ?? "T001";
  const to = options.to ?? QUESTION;
  const body = options.b64 ?? b64Of(options.body ?? "选 A");
  const json = options.json ?? Boolean(options.dryRun);
  const argv = [
    "--task", task, "--reply-to", to, "--body-b64", body, ...(options.decision ? ["--decision"] : []), ...(options.noDecision ? ["--no-decision"] : []),
    ...(options.rework !== undefined ? ["--rework", options.rework] : []), ...(options.carry !== undefined ? ["--carry", options.carry] : []),
    ...(options.factsChecked ? ["--facts-checked"] : []), ...(options.dryRun ? ["--dry-run"] : []),
    ...(options.expectState !== undefined ? [`--expect-state=${options.expectState}`] : []), ...(json ? ["--json"] : []),
  ];
  return roles(["hub", "reply"], argv, {
    task, reply_to: to, decision: Boolean(options.decision), no_decision: Boolean(options.noDecision), rework: options.rework ?? null,
    carry: options.carry ?? null, facts_checked: Boolean(options.factsChecked), body_b64: body, dry_run: Boolean(options.dryRun),
    expect_state: options.expectState ?? null, json,
  });
}

/** 一步：一条命令；或由之前各步的 stdout 拼出的命令（带上预览给的令牌）；或在两条命令之间改信箱。 */
type ReplyStep = Command | ((stdouts: readonly string[]) => Command) | { readonly act: (repo: string) => void };
const tokenOf = (stdout: string | undefined): string => String((JSON.parse(stdout ?? "{}") as { state?: unknown }).state);
const editState = (change: (tasks: Record<string, Record<string, unknown>>) => void) => (repo: string): void => {
  const data = JSON.parse(readFileSync(stateOf(repo), "utf8")) as { tasks: Record<string, Record<string, unknown>> };
  change(data.tasks);
  writeFileSync(stateOf(repo), `${JSON.stringify(data, null, 2)}${LF}`);
};

interface ReplyScene {
  readonly name: string;
  readonly setup: (repo: string) => void;
  readonly steps: readonly ReplyStep[];
  /** Python 每一步的退出码（改信箱的一步记 null） */
  readonly exits: readonly (number | null)[];
  readonly expect: readonly string[];
  readonly absent?: readonly string[];
  readonly check?: (stdouts: readonly string[], repo: string) => void;
  /** 夹具仓库目录名的前缀（缺省 hub-reply；第 234 轮的场景另用一个，同一个 ROOT 下不撞名） */
  readonly prefix?: string;
  /** 跑完之后比哪些文件（缺省 replyFiles：信箱与审计） */
  readonly files?: (repo: string) => string;
  /** normalize 之后再遮的（缺省不遮；第 239 轮 hub recheck 的令牌含夹具里 attempt 目录的绝对路径，各实现的夹具目录不同） */
  readonly mask?: (text: string) => string;
}

/**
 * 跑完之后的信箱与审计（只看文件）：新落的信（协调人 new/ 里 owner 的信）先核账本记着它的 sha256，再换成占位；其余照原样。
 * 审计目录列出文件名（management.jsonl 不该出现），hub.jsonl 整份。
 */
function replyFiles(repo: string): string {
  const root = mailboxOf(repo);
  let ledger = readFileSync(join(root, "ledger", "events.jsonl"), "utf8");
  const parts: string[] = [];
  for (const rel of readdirSync(root, { recursive: true, encoding: "utf8" }).sort()) {
    const path = join(root, rel);
    if (statSync(path).isDirectory() || rel.endsWith("events.jsonl")) continue;
    if (rel.includes("womovie-c8") && rel.includes(`${BS}new${BS}`) && /-owner-[0-9a-f]{6}[.]md$/u.test(rel)) {
      const sha = sha256Of(readFileSync(path));
      expect(ledger, `账本记着 ${rel} 的 sha256`).toContain(sha);
      ledger = ledger.replaceAll(sha, "<LETTER_SHA>");
    }
    parts.push(`${rel}${LF}${readFileSync(path, "utf8")}`);
  }
  const audit = join(repo, ".agent", "audit");
  const names = existsSync(audit) ? readdirSync(audit).sort() : [];
  parts.push(`ledger${LF}${ledger}`, `audit: ${names.join(",")}${LF}${names.includes("hub.jsonl") ? readFileSync(join(audit, "hub.jsonl"), "utf8") : ""}`);
  return parts.join(`${LF}=====${LF}`);
}

/** 一种实现在一份新摆的夹具上跑完一个场景：逐步的（退出码、stdout、stderr）与最后的文件，落下的 msg-id 依次换成 <MSG1>…，再照 normalize 遮仓库、审计号与时刻。 */
function replyRun(runner: Runner, scene: ReplyScene, index: number): { steps: unknown[]; files: string; stdouts: string[]; repo: string } {
  const repo = gitRepo(join(ROOT, `${scene.prefix ?? "hub-reply"}-${index}-${runner}`));
  scene.setup(repo);
  const raw: { status: number | null; stdout: string; stderr: string }[] = [];
  for (const step of scene.steps) {
    if ("act" in step) {
      step.act(repo);
      raw.push({ status: null, stdout: "", stderr: "" });
      continue;
    }
    const command = typeof step === "function" ? step(raw.map((item) => item.stdout)) : step;
    const result = run(runner, repo, command);
    raw.push({ status: result.status, stdout: result.stdout.toString("utf8"), stderr: result.stderr.toString("utf8") });
  }
  const ids: string[] = [];
  for (const item of raw) for (const found of item.stdout.matchAll(OWNER_MSG)) if (found[0] !== EARLIER && !ids.includes(found[0])) ids.push(found[0]);
  const swap = (text: string): string => ids.reduce((acc, id, at) => acc.replaceAll(id, `<MSG${at + 1}>`), text);
  const masked = normalize(swap(`${JSON.stringify(raw)}${LF}#####${LF}${(scene.files ?? replyFiles)(repo)}`), repo);
  const text = scene.mask ? scene.mask(masked) : masked;
  const [steps, files] = text.split(`${LF}#####${LF}`);
  return { steps: JSON.parse(steps ?? "[]") as unknown[], files: files ?? "", stdouts: raw.map((item) => item.stdout), repo };
}

/** 用法错误的一串：预览与令牌的组合、任务号（先于正文）、正文（先于 send 的那几条）、send 的那几条，再是要看信箱的被回的信与主任务。 */
const USAGE_STEPS: readonly Command[] = [
  replyCommand({ dryRun: true, expectState: `v1;letter=absent;replies=absent;task=${"1".repeat(64)}` }), replyCommand({ dryRun: true, json: false, task: "T01" }),
  replyCommand({ expectState: `v1;config=${"0".repeat(64)}` }), replyCommand({ task: "T01", b64: "QQ" }), replyCommand({ task: "T001-1-plan" }),
  ...["QQ", "QQ=", "QR==", "Q-==", "中文", "=QQ="].map((value) => replyCommand({ b64: value, rework: "3j-jev" })),
  replyCommand({ b64: Buffer.from([0xed, 0xa0, 0x80]).toString("base64") }), replyCommand({ b64: Buffer.from([0xc0, 0xaf]).toString("base64") }),
  replyCommand({ body: ` ${LF}${String.fromCharCode(9)}` }), replyCommand({ body: String.fromCharCode(0x3000) }), replyCommand({ b64: "" }),
  replyCommand({ body: "长".repeat(2001) }), replyCommand({ body: Array.from({ length: 36 }, (_unused, at) => `第 ${at} 行`).join(LF) }),
  replyCommand({ rework: "6j-jev" }), replyCommand({ carry: "attempt-001" }), replyCommand({ rework: "2-contract", carry: "attempt-1" }),
  replyCommand({ to: OTHER_TASK, json: true }), replyCommand({ to: LOOKALIKE, dryRun: true }), replyCommand({ to: NO_TASK }), replyCommand({ to: EARLIER }),
  replyCommand({ to: QUESTION.toUpperCase() }), replyCommand({ to: `../站主/new/${QUESTION}` }), replyCommand({ factsChecked: true, dryRun: true }),
  replyCommand({ rework: "2-contract", carry: "attempt-001" }), replyCommand({ task: "T003", to: UNREGISTERED, decision: true }),
];

const REPLY_SCENES: readonly ReplyScene[] = [
  {
    name: "用法错误：报一行错、退出 2、stdout 空，什么也不写；先核预览与令牌的组合、任务号、正文、send 的那几条，再核被回的信与主任务",
    setup: (repo) => replyMailbox(repo),
    steps: USAGE_STEPS,
    exits: USAGE_STEPS.map(() => 2),
    expect: [
      "ERROR: --dry-run 与 --expect-state 不能一起用", "ERROR: --dry-run 只输出 JSON：加 --json", "ERROR: --expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state",
      "ERROR: 任务号要是 T 加 3 到 6 位数字：T01", "ERROR: 任务号要是 T 加 3 到 6 位数字：T001-1-plan",
      "ERROR: --body-b64 不是标准的 base64（字母表 A–Z、a–z、0–9、+、/，末尾用 = 补齐到 4 的倍数）", "ERROR: --body-b64 解出来不是 UTF-8",
      "ERROR: 正文是空的：--body-b64 解出来去掉首尾空白之后一个字也没有", "ERROR: 信有 2001 字，超过 2000 字：压缩一下，或把细节写进仓库里的文件、在信里给路径",
      "ERROR: 正文 41 行，超过 40 行：细节放进 report.md", "ERROR: --rework 只能随“回复”发，写阶段后缀（例如 2-contract；JEV 不用返工）",
      "ERROR: --carry 只能随 --rework 2-contract 发，写 attempt 的目录名（例如 attempt-001）",
      `ERROR: --reply-to ${OTHER_TASK} 不是 T001 的信：它的 task-id 是 T002`, `ERROR: --reply-to ${LOOKALIKE} 不是 T001 的信：它的 task-id 是 T0011`,
      `ERROR: --reply-to ${NO_TASK} 不是 T001 的信：它的头部没有 task-id`, `ERROR: --reply-to ${EARLIER} ${NOT_IN_INBOX}`, `${QUESTION.toUpperCase()} ${NOT_IN_INBOX}`,
      "ERROR: T001 没有待核实的仓库外事实：规划端还没交付", `ERROR: ${REFUSED}`, "ERROR: 没有登记主任务 T003",
    ],
    absent: ['"delivered"', "已投递", '"dry_run"'],
    check: (stdouts, repo) => {
      expect(stdouts.filter((stdout) => stdout !== ""), "stdout 都是空的").toEqual([]);
      expect(existsSync(join(repo, ".agent", "audit")), "没有审计").toBe(false);
    },
  },
  {
    name: "--dry-run --json：信头、生效的决定（缺省照 send 算）、标志、正文的字数与 sha256 前 12 位、令牌，什么也不写",
    setup: (repo) => {
      replyMailbox(repo);
      carryableAttempt(repo);
    },
    steps: [
      replyCommand({ dryRun: true }), replyCommand({ dryRun: true, to: BLOCKED }), replyCommand({ dryRun: true, noDecision: true }),
      replyCommand({ dryRun: true, decision: true, to: BLOCKED }), replyCommand({ dryRun: true, rework: "2-contract", carry: "attempt-001", body: "接着改" }),
      { act: editState((tasks) => Object.assign(tasks["T001"]?.["contract"] as object, { version: 1 })) },
      replyCommand({ dryRun: true }),
    ],
    exits: [0, 0, 0, 0, 0, null, 0],
    expect: ['"dry_run": true', '"action": "hub.reply"', '"needs_yes": false', `"in_reply_to": "${QUESTION}"`, '"to": "womovie-c8"', '"chars": 3', CARRY_NOTE],
    absent: ["选 A", "ERROR"],
    check: (stdouts) => {
      const at = (index: number): Record<string, Record<string, unknown>> => JSON.parse(stdouts[index] ?? "{}") as Record<string, Record<string, unknown>>;
      expect(Object.keys(at(0)), "顶层的键与次序").toEqual(["dry_run", "action", "preview", "needs_yes", "notes", "state"]);
      expect(at(0)["preview"]).toEqual({
        from: "站主", to: "womovie-c8", task_id: "T001", in_reply_to: QUESTION, type: "回复", decision: true, rework: null, carry: null, facts_checked: false,
        chars: 3, sha256_12: sha256Of("选 A").slice(0, 12),
      });
      expect([1, 2, 3, 4, 6].map((index) => at(index)["preview"]?.["decision"]), "答复的不是提问、--no-decision、--decision、带 --rework、合同写出来之后").toEqual([false, false, true, false, false]);
      expect(String(at(0)["state"])).toMatch(/^v1;letter=[0-9a-f]{64};replies=absent;task=[0-9a-f]{64}$/u);
      expect(String(at(1)["state"]), "站主回过 BLOCKED").toMatch(/^v1;letter=[0-9a-f]{64};replies=[0-9a-f]{64};task=[0-9a-f]{64}$/u);
      expect(at(4)["notes"]).toEqual([CARRY_NOTE]);
      expect(at(6)["state"], "合同版本变了，令牌跟着变").not.toBe(at(0)["state"]);
    },
  },
  {
    name: "落信：--json 交 msg-id、生效的决定、审计号；文字照 send 的几行；信、状态与账本照 send，审计不记正文",
    setup: (repo) => {
      replyMailbox(repo);
      carryableAttempt(repo);
    },
    steps: [
      replyCommand({ json: true, body: "选 A：照合同 v1 的写法" }), replyCommand({ to: BLOCKED, rework: "2-contract", carry: "attempt-001", body: "接着 attempt-001 改" }),
      replyCommand({ task: "T003", to: UNREGISTERED, body: `第一行${CR}${LF}第二行` }),
    ],
    exits: [0, 0, 0],
    expect: ['"delivered": "<MSG1>"', '"decision": true', '"audit": "<aud0>"', "已投递 <MSG2>", "合同重写之后，执行端接着 attempt-001 的候选改（下一次派遣时用掉）", CARRY_NOTE,
      "已投递 <MSG3>", "owner_rework.requested", "owner_carry.requested", "owner.decision_recorded", '"actor": "user"', '"action": "hub.reply"', "摘要: 第一行"],
    absent: ["management.jsonl", "ERROR"],
    check: (stdouts, repo) => {
      expect(Object.keys(JSON.parse(stdouts[0] ?? "{}"))).toEqual(["delivered", "decision", "audit", "notes"]);
      expect(stdouts[1]?.split(CR + LF).join(LF).split(LF).length, "三行加末尾的换行").toBe(4);
      const lines = readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8").split(LF).filter((line) => line !== "");
      expect(lines.length).toBe(3);
      const first = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
      expect(Object.keys(first), "sort_keys 写出").toEqual([
        "action", "actor", "at", "audit_id", "chars", "decision", "delivered", "expect_state", "flags", "in_reply_to", "record_type", "schema_version", "sha256", "task"]);
      expect([first["chars"], first["sha256"], first["decision"], first["in_reply_to"]]).toEqual([14, sha256Of("选 A：照合同 v1 的写法"), true, QUESTION]);
      expect((JSON.parse(lines[1] ?? "{}") as Record<string, unknown>)["flags"]).toEqual({ carry: "attempt-001", decision: false, facts_checked: false, no_decision: false, rework: "2-contract" });
      expect(lines.join(LF), "审计不记正文").not.toContain("照合同");
    },
  },
  {
    name: "--expect-state：相符就落信；站主刚回过、被回的信不在了、主任务的状态变了都退出 4、不落信，报变了的几项；收信挪进 cur 不算变",
    setup: (repo) => replyMailbox(repo),
    steps: [
      replyCommand({ dryRun: true }), (stdouts) => replyCommand({ json: true, expectState: tokenOf(stdouts[0]) }),
      (stdouts) => replyCommand({ json: true, expectState: tokenOf(stdouts[0]) }),
      replyCommand({ dryRun: true, to: BLOCKED }),
      { act: (repo) => renameSync(join(mailboxOf(repo), "inbox", "站主", "cur", `${BLOCKED}.md`), join(mailboxOf(repo), "inbox", "站主", "new", `${BLOCKED}.md`)) },
      { act: editState((tasks) => Object.assign(tasks["T001"] as object, { notes: ["一条备注"], coordinator_rejections: 3 })) },
      (stdouts) => replyCommand({ expectState: tokenOf(stdouts[3]), to: BLOCKED, noDecision: true }),
      replyCommand({ dryRun: true, to: OTHER_TASK, task: "T002" }),
      { act: (repo) => unlinkSync(join(mailboxOf(repo), "inbox", "站主", "cur", `${OTHER_TASK}.md`)) },
      { act: editState((tasks) => Object.assign(tasks["T002"] as object, { status: "stopped" })) },
      (stdouts) => replyCommand({ expectState: tokenOf(stdouts[7]), to: OTHER_TASK, task: "T002" }),
    ],
    exits: [0, 0, 4, 0, null, null, 0, 0, null, null, 4],
    expect: [`ERROR: 站主对 ${QUESTION} 的回信${STALE_TAIL}`, `ERROR: 被回的信 ${OTHER_TASK}、主任务 T002 的状态${STALE_TAIL}`, "已投递 <MSG2>", '"expect_state": "v1;letter='],
    check: (stdouts) => {
      expect([stdouts[2], stdouts[10]], "过期时 stdout 空").toEqual(["", ""]);
    },
  },
];

/** 一个场景在四种实现上各跑一遍：Python 的退出码、该有与不该有的文字、check，其余三种逐步的输出与最后的文件都与 Python 一致。 */
function agreeOnScene(scene: ReplyScene, index: number): void {
  const [python, ...others] = RUNNERS.map((runner) => ({ runner, ...replyRun(runner, scene, index) }));
  const first = python as { steps: unknown[]; files: string; stdouts: string[]; repo: string };
  const steps = first.steps as Record<string, unknown>[];
  expect(steps.map((step) => step["status"]), "Python 的退出码").toEqual(scene.exits);
  const text = `${steps.map((step) => `${String(step["stdout"])}${String(step["stderr"])}`).join(LF)}${LF}${first.files}`.split(CR + LF).join(LF);
  for (const fragment of scene.expect) expect(text, fragment).toContain(fragment);
  for (const fragment of scene.absent ?? []) expect(text, `不该有 ${fragment}`).not.toContain(fragment);
  scene.check?.(first.stdouts, first.repo);
  for (const other of others) {
    const differ = other.steps.findIndex((step, position) => JSON.stringify(step) !== JSON.stringify(steps[position]));
    expect(differ === -1 ? null : { runner: other.runner, python: steps[differ], other: other.steps[differ] }).toEqual(null);
    expect(other.files, `${other.runner} 跑完的信箱与审计`).toBe(first.files);
  }
}

describe("hub reply（r3 第 231 轮，站主回信）", () => {
  for (const [index, scene] of REPLY_SCENES.entries()) {
    it(scene.name, () => agreeOnScene(scene, index), 600_000);
  }
});

// --- hub stop、hub budget（r3 第 234 轮，站主停止主任务、追加 attempt 预算）：stop 的校验与落信同 kit_hub.py send --type 停止，没登记、已结项、
// 已停止的拒收；budget 做的事同 kit_hub.py task budget（合同出下一版、改 max_attempts_total）。budget 追加时 revalidate_contract 照真的跑（真的
// derive-json、validate 与 contract_requirements），所以夹具先提交一个固定作者与时刻的空提交当 base_sha，合同写成过得了内核要求的样子。
// 每种实现各在一份新摆的夹具上跑同一串命令，逐步的输出与最后的信箱、审计（budget 另有合同目录）都与 Python 一致 -------------------------------

const STOP_STATE = /^v1;task=[0-9a-f]{64}$/u;
const BUDGET_STATE = /^v1;task=[0-9a-f]{64};contract=[0-9a-f]{64}$/u;
const TICK = String.fromCharCode(96);
const REASON = "内核用掉了一次";
const EXEC_BUSY = "T001 的执行端正在办：等它交付再追加";
const TOO_FEW = "预算没有追加成：--attempts 要大于现在的 3、不超过 20，而且至少 5（已用掉 3 次，返工之后还要留一次）";
const TOKEN_SHAPE = "ERROR: --expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state";
/** 第 242 轮（候选 #130）：执行端正在办时预览的 notes 说确认后会排队；带令牌确认排上之后的一句 */
const EXEC_QUEUE_NOTE = "T001 的执行端正在办：确认后会排队，等它交付、runner 在下一步开始前取走再追加";
const QUEUED = (attempts: number): string => `T001 的预算追加（到 ${attempts} 次）已排队，runner 在下一步开始前取走，取走之后内核写信告诉站主追加了没有`;

interface StopOptions {
  readonly task?: string;
  readonly body?: string;
  readonly b64?: string;
  readonly dryRun?: boolean;
  readonly expectState?: string;
  readonly json?: boolean;
}
/** hub stop：argv 照给的选项拼（正文缺省是“先停”的 base64），pyargs 是 argparse 的 Namespace。 */
function stopCommand(options: StopOptions = {}): Command {
  const task = options.task ?? "T001";
  const body = options.b64 ?? b64Of(options.body ?? "先停");
  const json = options.json ?? Boolean(options.dryRun);
  const argv = [
    "--task", task, "--body-b64", body, ...(options.dryRun ? ["--dry-run"] : []),
    ...(options.expectState !== undefined ? [`--expect-state=${options.expectState}`] : []), ...(json ? ["--json"] : []),
  ];
  return roles(["hub", "stop"], argv, { task, body_b64: body, dry_run: Boolean(options.dryRun), expect_state: options.expectState ?? null, json });
}

interface BudgetOptions {
  readonly task?: string;
  readonly attempts?: number;
  readonly reason?: string;
  readonly b64?: string;
  readonly dryRun?: boolean;
  readonly expectState?: string;
  readonly json?: boolean;
}
/**
 * hub budget：argv 照给的选项拼（--attempts 缺省 5，理由缺省是 REASON 的 base64），pyargs 的 attempts 是 argparse 交来的 int；context 另带
 * executable（pi_dispatch.TS_CONFIG_PYTHON：追加时 TS 跑调度器用的 Python，同 Python 这一边用的那个）。
 */
function budgetCommand(options: BudgetOptions = {}): Command {
  const task = options.task ?? "T001";
  const attempts = options.attempts ?? 5;
  const reason = options.b64 ?? b64Of(options.reason ?? REASON);
  const json = options.json ?? Boolean(options.dryRun);
  const argv = [
    "--task", task, "--attempts", String(attempts), "--reason-b64", reason, ...(options.dryRun ? ["--dry-run"] : []),
    ...(options.expectState !== undefined ? [`--expect-state=${options.expectState}`] : []), ...(json ? ["--json"] : []),
  ];
  const fields = { task, attempts: BigInt(attempts), reason_b64: reason, dry_run: Boolean(options.dryRun), expect_state: options.expectState ?? null, json };
  const context = { ...CONTEXT, executable: process.env["THEMIS_PYTHON"] ?? "python" };
  return { label: ["hub", "budget", ...argv].join(" "), argv: ["hub", "budget", ...argv], args: (repo) => ({ command: ["config", "hub", "budget"], repo, ...fields, context }) };
}

/** t001-doc.v3：plan-fixtures 那份最小合同，改成过得了内核的 contract_requirements（禁改本片门禁、V01 跑本片门禁、集成 local_branch, merge、名册的执行模型）。 */
function budgetMd(base: string): string {
  return [
    "# TASK: t001-doc", "", "## Identity", "- plan_version: 3", `- base_sha: ${base}`, "- risk_level: low", "- authorized_actions: local_edit, local_test",
    "- integration_actions: local_branch, merge", CONTRACT_EXECUTOR_LINE, "", "## Goal", "改一个文件。", "", "## Non-goals", "无", "",
    "## Repository facts", `- ${TICK}src/a.ts${TICK} 已有`, "", "## Scope", "- allowed_modified_files: src/a.ts", "- allowed_new_files: 无",
    "- allowed_deleted_files: 无", "- forbidden_paths: tests/test_gate_t001_*.py", "- dependency_changes: forbidden", "", "## Behavior contract", "照旧。", "",
    "## Steps", "1. 改。", "", "## Validation commands",
    `- V01（必要，基线应失败）：${TICK}python -m pytest tests/test_gate_t001_baseline.py -q${TICK} · cwd：仓库根 · 超时：300s`, "",
    "## Definition of done", "- D01: 行为正确；证据：V01", "", "## Stop conditions", "无", "", "## Budget", "- max_attempts_total: 3",
    "- max_wall_seconds_per_attempt: 1200", "- max_wall_seconds_total: 2400", "", "## Report back", "照常。", "", "## Forbidden", "无", "",
  ].join(LF);
}

/**
 * hub budget 的夹具：hub reply 那份信箱；T001 的合同 t001-doc.v3（派遣过），执行阶段 failed（预算用完、协调人来问时的样子）；runs 里三个领取过的
 * attempt，各用了 600 秒；先提交一个固定作者与时刻的空提交当 base_sha（四份夹具的提交号相同）。
 */
function budgetMailbox(repo: string): void {
  replyMailbox(repo, (ts) => {
    ts.set("contract", new Map<string, PyValue>([["key", "t001-doc.v3"], ["version", 3n], ["dispatched", true], ["md", ".agent/plans/t001-doc.v3.md"]]));
    ts.set("exec", new Map<string, PyValue>([["run_dir", "r"], ["check_ok", false], ["attempts_left", 0n]]));
    ((ts.get("stages") as PyDict).get("5-exec") as PyDict).set("status", "failed");
  });
  fixtureGit(repo, "commit", "-q", "--allow-empty", "-m", "base");
  const plans = join(repo, ".agent", "plans");
  put(join(plans, "t001-doc.v3.md"), budgetMd(fixtureGit(repo, "rev-parse", "HEAD")));
  put(join(plans, "t001-doc.v3.json"), JSON.stringify({ budget: { max_attempts_total: 3, max_wall_seconds_per_attempt: 1200, max_wall_seconds_total: 2400 } }));
  for (const name of ["attempt-001", "attempt-002", "attempt-003"]) {
    const attempt = join(repo, ".agent", "runs", "t001-doc", name);
    mkdirSync(join(attempt, "claim"), { recursive: true });
    put(join(attempt, "run.json"), JSON.stringify({ wall_seconds: 600 }));
  }
}

/**
 * budget 跑完之后比的文件：信箱与审计（replyFiles），加上合同目录里的各份文件原样。账本里 dispatcher.called 的 impl 遮掉：它记的是选择文件选了哪一套
 * 调度器，契约的 Python 这一边经 harness 用的是全选 python 的选择文件，TS 的 runPd 读内核目录下真的那份（生产上两边读同一份，记的相同）。
 */
function budgetFiles(repo: string): string {
  const plans = join(repo, ".agent", "plans");
  const names = existsSync(plans) ? readdirSync(plans).sort() : [];
  const files = [replyFiles(repo), ...names.map((name) => `plans/${name}${LF}${readFileSync(join(plans, name), "utf8")}`)].join(`${LF}=====${LF}`);
  return files.replace(/"impl": "(?:python|ts)"/gu, '"impl": "<impl>"');
}

/** 执行标记与 runner 的锁：pid 写这个测试进程自己的（活着），用完删掉，不进最后比的文件。 */
const execMark = (repo: string): string => join(mailboxOf(repo), "ledger", "exec-active", "T001.json");
const runnerHeld = (repo: string): string => join(mailboxOf(repo), ".runners", "T001");

const OWNER_SCENES: readonly ReplyScene[] = [
  {
    name: "hub stop 的用法错误与拒收：报一行错、退出 2、stdout 空，什么也不写；先核组合、令牌形状、任务号、正文，再核主任务（没登记、已结项、已停止）",
    prefix: "hub-stop",
    setup: (repo) => replyMailbox(repo),
    steps: [
      stopCommand({ dryRun: true, expectState: `v1;task=${"1".repeat(64)}` }), stopCommand({ dryRun: true, json: false, task: "T01" }),
      stopCommand({ expectState: `v1;letter=absent;replies=absent;task=${"1".repeat(64)}` }), stopCommand({ task: "T01", b64: "QQ" }),
      stopCommand({ b64: "QQ" }), stopCommand({ b64: Buffer.from([0xc0, 0xaf]).toString("base64") }), stopCommand({ body: ` ${LF}` }),
      stopCommand({ body: "长".repeat(2001) }), stopCommand({ task: "T003" }), stopCommand({ task: "T003", dryRun: true }),
      { act: editState((tasks) => Object.assign(tasks["T002"] as object, { status: "done" })) },
      stopCommand({ task: "T002", json: true }),
      { act: editState((tasks) => Object.assign(tasks["T002"] as object, { status: "stopped" })) },
      stopCommand({ task: "T002", dryRun: true }),
    ],
    exits: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, null, 2, null, 2],
    expect: [
      "ERROR: --dry-run 与 --expect-state 不能一起用", "ERROR: --dry-run 只输出 JSON：加 --json", TOKEN_SHAPE, "ERROR: 任务号要是 T 加 3 到 6 位数字：T01",
      "ERROR: --body-b64 不是标准的 base64（字母表 A–Z、a–z、0–9、+、/，末尾用 = 补齐到 4 的倍数）", "ERROR: --body-b64 解出来不是 UTF-8",
      "ERROR: 正文是空的：--body-b64 解出来去掉首尾空白之后一个字也没有", "ERROR: 信有 2001 字，超过 2000 字：压缩一下，或把细节写进仓库里的文件、在信里给路径",
      "ERROR: 没有登记主任务 T003", "ERROR: 主任务 T002 已结项", "ERROR: 主任务 T002 已停止",
    ],
    absent: ['"delivered"', "已投递", '"dry_run"'],
    check: (stdouts, repo) => {
      expect(stdouts.filter((stdout) => stdout !== ""), "stdout 都是空的").toEqual([]);
      expect(existsSync(join(repo, ".agent", "audit")), "没有审计").toBe(false);
    },
  },
  {
    name: "hub stop：预览的令牌只有主任务的状态一项、什么也不写；带令牌落信（--json 交 msg-id 与审计号），同一个令牌再用退出 4；文字照 send 的一行，审计不记正文",
    prefix: "hub-stop",
    setup: (repo) => replyMailbox(repo),
    steps: [
      stopCommand({ dryRun: true }), (stdouts) => stopCommand({ json: true, expectState: tokenOf(stdouts[0]) }),
      (stdouts) => stopCommand({ expectState: tokenOf(stdouts[0]) }), stopCommand({ dryRun: true, task: "T002" }),
      { act: editState((tasks) => Object.assign(tasks["T002"] as object, { notes: ["一条备注"], coordinator_rejections: 3 })) },
      (stdouts) => stopCommand({ task: "T002", expectState: tokenOf(stdouts[3]), body: `第一行${CR}${LF}第二行` }),
    ],
    exits: [0, 0, 4, 0, null, 0],
    expect: ['"action": "hub.stop"', '"type": "停止"', '"delivered": "<MSG1>"', '"audit": "<aud0>"', `ERROR: 主任务 T001 的状态${STALE_TAIL}`, "已投递 <MSG2>",
      "type: 停止", "摘要: 第一行", '"actor": "user"'],
    absent: ["management.jsonl", "已记为站主决定"],
    check: (stdouts, repo) => {
      const preview = JSON.parse(stdouts[0] ?? "{}") as Record<string, unknown>;
      expect(Object.keys(preview), "顶层的键与次序").toEqual(["dry_run", "action", "preview", "needs_yes", "notes", "state"]);
      expect(preview["preview"]).toEqual({ from: "站主", to: "womovie-c8", task_id: "T001", type: "停止", chars: 2, sha256_12: sha256Of("先停").slice(0, 12) });
      expect([preview["needs_yes"], preview["notes"]]).toEqual([false, []]);
      expect(String(preview["state"])).toMatch(STOP_STATE);
      expect(Object.keys(JSON.parse(stdouts[1] ?? "{}"))).toEqual(["delivered", "audit", "notes"]);
      expect(stdouts[2], "过期时 stdout 空").toBe("");
      const lines = readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8").split(LF).filter((line) => line !== "");
      expect(lines.length).toBe(2);
      expect(Object.keys(JSON.parse(lines[0] ?? "{}")), "sort_keys 写出").toEqual([
        "action", "actor", "at", "audit_id", "chars", "delivered", "expect_state", "record_type", "schema_version", "sha256", "task"]);
      expect(lines.join(LF), "审计不记正文").not.toContain("先停");
      const tasks = (JSON.parse(readFileSync(stateOf(repo), "utf8")) as { tasks: Record<string, Record<string, unknown>> }).tasks;
      expect([tasks["T001"]?.["status"], tasks["T002"]?.["status"]]).toEqual(["stopped", "stopped"]);
    },
  },
  {
    name: "hub budget 的用法错误与拒收：组合、令牌形状、任务号、理由先报；没登记、没有合同、已结项照 task budget 退出 2，上限不对退出 3；执行端或 runner 正在办都不等、退出 3（预览把前者写进 notes）；什么也不写",
    prefix: "hub-budget",
    setup: (repo) => budgetMailbox(repo),
    files: budgetFiles,
    steps: [
      budgetCommand({ dryRun: true, expectState: `v1;task=${"1".repeat(64)};contract=absent` }), budgetCommand({ expectState: `v1;task=${"1".repeat(64)}` }),
      budgetCommand({ task: "T001-5-exec", b64: "QQ" }), budgetCommand({ b64: "QQ=" }), budgetCommand({ b64: Buffer.from([0xed, 0xa0, 0x80]).toString("base64") }),
      budgetCommand({ reason: `${String.fromCharCode(0x3000)}${CR}${LF}` }), budgetCommand({ task: "T003" }), budgetCommand({ task: "T002", dryRun: true }),
      budgetCommand({ attempts: 4 }), budgetCommand({ attempts: 21, dryRun: true }),
      { act: (repo) => put(execMark(repo), JSON.stringify({ pid: process.pid, task: "T001" })) },
      budgetCommand({ dryRun: true }), budgetCommand({ json: true }),
      // 执行端跑的时候它的 runner 一直拿着锁：先不拿锁核一遍，报的是执行端正在办，不是 runner
      { act: (repo) => put(join(runnerHeld(repo), "owner.json"), JSON.stringify({ pid: process.pid, token: "contract", at: REPLY_AT })) },
      budgetCommand({}),
      { act: (repo) => unlinkSync(execMark(repo)) },
      budgetCommand({}), budgetCommand({ dryRun: true }),
      { act: (repo) => removeDir(runnerHeld(repo)) },
      { act: editState((tasks) => Object.assign(tasks["T001"] as object, { status: "done" })) },
      budgetCommand({}),
    ],
    exits: [2, 2, 2, 2, 2, 2, 2, 2, 3, 3, null, 0, 3, null, 3, null, 3, 0, null, null, 2],
    expect: [
      "ERROR: --dry-run 与 --expect-state 不能一起用", TOKEN_SHAPE, "ERROR: 任务号要是 T 加 3 到 6 位数字：T001-5-exec",
      "ERROR: --reason-b64 不是标准的 base64（字母表 A–Z、a–z、0–9、+、/，末尾用 = 补齐到 4 的倍数）", "ERROR: --reason-b64 解出来不是 UTF-8",
      "ERROR: 理由是空的：--reason-b64 解出来去掉首尾空白之后一个字也没有", "ERROR: 没有登记主任务 T003", "ERROR: T002 是 active、合同 还没写：没有可追加预算的执行阶段",
      `ERROR: ${TOO_FEW}`, `"${EXEC_QUEUE_NOTE}"`, `ERROR: ${EXEC_BUSY}`,
      "ERROR: T001 的 runner 正在办手上这一步（不等它让出锁）：稍后再试", "ERROR: T001 是 done、合同 t001-doc.v3：没有可追加预算的执行阶段",
    ],
    absent: ['"contract": "t001-doc', "budget.raised"],
    check: (stdouts, repo) => {
      expect(stdouts.filter((stdout) => stdout !== "").length, "只有两次预览交了 JSON").toBe(2);
      expect(existsSync(join(repo, ".agent", "audit")), "没有审计").toBe(false);
      expect(existsSync(join(repo, ".agent", "plans", "t001-doc.v4.md")), "没出新版本").toBe(false);
    },
  },
  {
    name: "hub budget：预览给合同版本、已用与两项上限的前后和两项令牌；带令牌追加（真的 derive-json、validate），--json 交新合同键与审计号；同一个令牌再用退出 4；"
      + "没派遣过的 v4 就地改、令牌只过期合同一项；文字照 task budget 的一行",
    prefix: "hub-budget",
    setup: (repo) => budgetMailbox(repo),
    files: budgetFiles,
    steps: [
      budgetCommand({ dryRun: true }), (stdouts) => budgetCommand({ json: true, expectState: tokenOf(stdouts[0]) }),
      (stdouts) => budgetCommand({ attempts: 6, expectState: tokenOf(stdouts[0]) }), budgetCommand({ dryRun: true, attempts: 6 }),
      (stdouts) => budgetCommand({ attempts: 6, expectState: tokenOf(stdouts[3]) }), (stdouts) => budgetCommand({ attempts: 7, expectState: tokenOf(stdouts[3]) }),
    ],
    exits: [0, 0, 4, 0, 0, 4],
    expect: ['"action": "hub.budget"', '"contract": "t001-doc.v4"', '"audit": "<aud0>"', `ERROR: 主任务 T001 的状态、主任务 T001 的合同与预算${STALE_TAIL}`,
      "T001 的预算追加到 6 次（合同 t001-doc.v4）。接着用 send 回复协调人，让它给执行端重发返工", `ERROR: 主任务 T001 的合同与预算${STALE_TAIL}`,
      '"event": "budget.raised"', '"event": "contract.bumped"', "- max_attempts_total: 6", "- max_wall_seconds_total: 4200"],
    check: (stdouts, repo) => {
      const at = (index: number): Record<string, unknown> => JSON.parse(stdouts[index] ?? "{}") as Record<string, unknown>;
      expect(Object.keys(at(0)), "顶层的键与次序").toEqual(["dry_run", "action", "preview", "needs_yes", "notes", "state"]);
      expect(at(0)["preview"]).toEqual({
        task_id: "T001", version: [3, 4], attempts_used: 3, max_attempts_total: [3, 5], max_wall_seconds_total: [2400, 4200], chars: 7,
        sha256_12: sha256Of(REASON).slice(0, 12),
      });
      expect(String(at(0)["state"])).toMatch(BUDGET_STATE);
      expect(Object.keys(at(1))).toEqual(["contract", "attempts", "audit", "notes"]);
      expect([at(1)["contract"], at(1)["attempts"], at(1)["notes"]]).toEqual(["t001-doc.v4", 5, []]);
      expect((at(3)["preview"] as Record<string, unknown>)["version"], "v4 还没派遣：就地改").toEqual([4, 4]);
      const lines = readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8").split(LF).filter((line) => line !== "");
      expect(lines.length).toBe(2);
      const first = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
      expect(Object.keys(first), "sort_keys 写出").toEqual([
        "action", "actor", "at", "attempts", "audit_id", "chars", "contract", "expect_state", "record_type", "schema_version", "sha256", "task", "validated", "wall_total"]);
      expect([first["attempts"], first["wall_total"], first["contract"], first["validated"], first["sha256"]]).toEqual([[3, 5], [2400, 4200], "t001-doc.v4", true, sha256Of(REASON)]);
      expect(lines.join(LF), "审计不记理由原文").not.toContain(REASON);
    },
  },
  {
    name: "第 242 轮：带令牌确认碰上 runner 或执行端正在办就排队（退出 0，再排覆盖并说明），排队时照旧核上限；不跑调度器、不出新版本，审计记 queued",
    prefix: "hub-budget",
    setup: (repo) => budgetMailbox(repo),
    files: budgetFiles,
    steps: [
      budgetCommand({ dryRun: true }),
      { act: (repo) => put(join(runnerHeld(repo), "owner.json"), JSON.stringify({ pid: process.pid, token: "contract", at: REPLY_AT })) },
      (stdouts) => budgetCommand({ expectState: tokenOf(stdouts[0]) }), (stdouts) => budgetCommand({ json: true, attempts: 6, expectState: tokenOf(stdouts[0]) }),
      (stdouts) => budgetCommand({ attempts: 4, expectState: tokenOf(stdouts[0]) }),
      { act: (repo) => {
        removeDir(runnerHeld(repo));
        put(execMark(repo), JSON.stringify({ pid: process.pid, task: "T001" }));
      } },
      budgetCommand({ dryRun: true }), (stdouts) => budgetCommand({ attempts: 7, expectState: tokenOf(stdouts[6]) }),
      { act: (repo) => unlinkSync(execMark(repo)) },
    ],
    exits: [0, null, 0, 0, 3, null, 0, 0, null],
    expect: [QUEUED(5), '"queued": true', '"replaced": "', `ERROR: ${TOO_FEW}`, `"${EXEC_QUEUE_NOTE}"`, `${QUEUED(7)}；覆盖了 `, '"event": "budget.queued"',
      "budget-queue.json", '"attempts": 7'],
    absent: ["budget.raised", "t001-doc.v4"],
    check: (stdouts, repo) => {
      const queued = JSON.parse(stdouts[3] ?? "{}") as Record<string, unknown>;
      expect(Object.keys(queued), "--json 的键与次序").toEqual(["queued", "contract", "attempts", "audit", "replaced", "notes"]);
      expect([queued["queued"], queued["contract"], queued["attempts"]]).toEqual([true, "t001-doc.v3", 6]);
      const lines = readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8").split(LF).filter((line) => line !== "");
      const audits = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(audits.map((item) => [item["queued"], item["validated"], item["attempts"]])).toEqual([[true, null, [3, 5]], [true, null, [3, 6]], [true, null, [3, 7]]]);
      expect(lines.join(LF), "审计不记理由原文").not.toContain(REASON);
    },
  },
];

describe("hub stop、hub budget（r3 第 234 轮，站主停止主任务、追加 attempt 预算）", () => {
  for (const [index, scene] of OWNER_SCENES.entries()) {
    it(scene.name, () => agreeOnScene(scene, index), 600_000);
  }
});

describe("第 242 轮：queueBudget 自己也照上限规则核（config hub budget 先预览、后排队，两步之间已用的次数多了时才走得到这一条；同 test_kit_hub 直接调 queue_budget）", () => {
  it("第 242 轮：上限不合就拒（退出码 3，文字同预览），不写待办、不记 budget.queued", async () => {
    const dir = join(ROOT, "r242-queue-limit");
    removeDir(dir);
    const repo = gitRepo(dir);
    budgetMailbox(repo);
    const caught = await queueBudget(new Hub(repo), "T001", 4n, REASON, "v1;token", () => undefined, () => "audit").then(() => null, (error: unknown) => error);
    expect([caught instanceof HubError, (caught as HubError | null)?.message, (caught as HubError | null)?.code]).toEqual([true, TOO_FEW, 3]);
    const ledger = join(mailboxOf(repo), "ledger", "events.jsonl");
    expect([existsSync(join(mailboxOf(repo), "tasks", "T001", "budget-queue.json")), (existsSync(ledger) ? readFileSync(ledger, "utf8") : "").includes("budget.queued")])
      .toEqual([false, false]);
  });
});

// --- hub recheck、hub sweep（r3 第 239 轮，站主解卡）：recheck 做的事同 kit_hub.py exec-recheck（同一份 recheck_target 与 Engine.recheck_exec），
// 确认时真的跑调度器的 check --fresh（夹具里的 attempt 不是派遣出来的，调度器照实报错，核验没过、交差信照常写给协调人）；sweep 把站主回归的标记设成
// 待跑。每种实现各在一份新摆的夹具上跑同一串命令，逐步的输出与最后的信箱、审计都与 Python 一致（交差信的 msg-id 与它在账本里的 sha256 换成占位） -------

const RECHECK_STATE = /^v1;task=[0-9a-f]{64};attempt=[0-9a-f]{64}$/u;
const SWEEP_STATE = /^v1;sweep=[0-9a-f]{64}$/u;
const RECHECK_BUSY = "T001 的执行端正在办：等它交付再重新核验";
const EXEC_MSG = /[0-9]{8}T[0-9]{12}Z-exec-step-[0-9a-f]{6}/gu;
const SWEEP_PENDING = "已有一份站主回归待跑（末端 ";
const SWEEP_RUNNING = "站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起";

interface RecheckOptions {
  readonly task?: string;
  readonly attempt?: string;
  readonly dryRun?: boolean;
  readonly expectState?: string;
  readonly json?: boolean;
}
/** hub recheck：argv 照给的选项拼，pyargs 是 argparse 的 Namespace；context 另带 executable（pi_dispatch.TS_CONFIG_PYTHON：核验时 TS 跑调度器用的 Python）。 */
function recheckCommand(options: RecheckOptions = {}): Command {
  const task = options.task ?? "T001";
  const json = options.json ?? Boolean(options.dryRun);
  const argv = [
    "--task", task, ...(options.attempt !== undefined ? ["--attempt", options.attempt] : []), ...(options.dryRun ? ["--dry-run"] : []),
    ...(options.expectState !== undefined ? [`--expect-state=${options.expectState}`] : []), ...(json ? ["--json"] : []),
  ];
  const fields = { task, attempt: options.attempt ?? null, dry_run: Boolean(options.dryRun), expect_state: options.expectState ?? null, json };
  const context = { ...CONTEXT, executable: process.env["THEMIS_PYTHON"] ?? "python" };
  return { label: ["hub", "recheck", ...argv].join(" "), argv: ["hub", "recheck", ...argv], args: (repo) => ({ command: ["config", "hub", "recheck"], repo, ...fields, context }) };
}

/** hub sweep：argv 照给的选项拼。 */
function sweepCommand(options: Omit<RecheckOptions, "task" | "attempt"> = {}): Command {
  const json = options.json ?? Boolean(options.dryRun);
  const argv = [...(options.dryRun ? ["--dry-run"] : []), ...(options.expectState !== undefined ? [`--expect-state=${options.expectState}`] : []), ...(json ? ["--json"] : [])];
  return roles(["hub", "sweep"], argv, { dry_run: Boolean(options.dryRun), expect_state: options.expectState ?? null, json });
}

/** hub recheck 的夹具：hub budget 那一份；T001 的执行阶段判了失败，最近一次是 attempt-003（调度器记 NEEDS_REVIEW；内核上次核验 check --fresh 退出 1）。 */
function recheckMailbox(repo: string): void {
  budgetMailbox(repo);
  const run = join(repo, ".agent", "runs", "t001-doc", "attempt-003");
  put(join(run, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW", exit_code: 0 }));
  put(join(run, "scope.json"), JSON.stringify({ violations: [], files: ["src/a.ts"] }));
  put(join(run, "executor-report.json"), JSON.stringify({ executor_status: "completed", dod: [] }));
  editState((tasks) => {
    Object.assign(tasks["T001"] as object, {
      exec: { run_dir: run, run_exit: 0, status: "NEEDS_REVIEW", check_exit: 1, check_ok: false, scope_violations: 0, attempts_left: 0 },
    });
  })(repo);
}

/** recheck 跑完之后比的文件：budget 那一份（信箱、审计、合同目录），交差信的 msg-id 依次换成 <EXEC1>…，它在账本里的 sha256 先核对再换成占位。 */
function recheckFiles(repo: string): string {
  const inbox = join(mailboxOf(repo), "inbox", "womovie-c8", "new");
  let text = budgetFiles(repo);
  for (const name of existsSync(inbox) ? readdirSync(inbox).filter((item) => /-exec-step-[0-9a-f]{6}[.]md$/u.test(item)) : []) {
    const sha = sha256Of(readFileSync(join(inbox, name)));
    expect(text, `账本记着 ${name} 的 sha256`).toContain(sha);
    text = text.replaceAll(sha, "<EXEC_SHA>");
  }
  const ids: string[] = [];
  for (const found of text.matchAll(EXEC_MSG)) if (!ids.includes(found[0])) ids.push(found[0]);
  return ids.reduce((acc, id, at) => acc.replaceAll(id, `<EXEC${at + 1}>`), text);
}

/**
 * hub recheck 令牌的 attempt 一项照设计含 attempt 目录的绝对路径（recheck_target 交回的原样），各实现的夹具目录不同（replyRun 按实现取名），逐步比较之前依次
 * 换成 <ATTEMPT0>…；四种实现在同一份夹具上交同一个令牌由 samePreview 另比。
 */
function maskAttempt(text: string): string {
  const ids: string[] = [];
  return text.replace(/attempt=[0-9a-f]{64}/gu, (found) => {
    if (!ids.includes(found)) ids.push(found);
    return `attempt=<ATTEMPT${ids.indexOf(found)}>`;
  });
}

/**
 * 场景跑完在 Python 那份夹具上，四种实现各预览一次：逐字相同（令牌的两项也相同）。预览什么也不写。要核验的 attempt-003 先摆两轮检查的目录（令牌的 attempt 一项
 * 算 checks/ 下的轮次名，按码点排序：B 在 a 之前，NTFS 列目录是 a 在前），夹具里本来没有。
 */
function samePreview(repo: string): void {
  for (const name of ["a-001", "B-002"]) mkdirSync(join(repo, ".agent", "runs", "t001-doc", "attempt-003", "checks", name), { recursive: true });
  const [first, ...rest] = RUNNERS.map((runner) => run(runner, repo, recheckCommand({ dryRun: true })).stdout.toString("utf8"));
  expect(first, "预览交了令牌").toMatch(/"state": "v1;task=[0-9a-f]{64};attempt=[0-9a-f]{64}"/u);
  for (const [at, other] of rest.entries()) expect(other, `${RUNNERS[at + 1]} 在同一份夹具上的预览`).toBe(first);
}

/** hub sweep 的夹具：hub reply 的信箱；一个固定作者与时刻的空提交当末端（四份夹具的提交号相同）；上一次站主回归在别的末端上跑过、过了。 */
function sweepMailbox(repo: string): void {
  replyMailbox(repo);
  fixtureGit(repo, "commit", "-q", "--allow-empty", "-m", "base");
  writeSweepMarker(repo, false);
}
const sweepMarkerOf = (repo: string): string => join(mailboxOf(repo), "ledger", "owner-sweep.json");
/** 上一次站主回归：退出 1，红的一条单跑过了（flaky），照通过算（同 owner_sweep_run）。 */
function writeSweepMarker(repo: string, pending: boolean): void {
  const last = {
    at: REPLY_AT, exit: 1, flaky: ["tests/test_gate_t002_baseline.py::test_x"], head: "b".repeat(40), tail: "1 failed, 1 passed",
    tests: ["tests/test_gate_t001_baseline.py", "tests/test_gate_t002_baseline.py"],
  };
  const data = { at: REPLY_AT, command: ["git", "merge"], head: "b".repeat(40), last, pending, since: "c".repeat(40) };
  put(sweepMarkerOf(repo), `${JSON.stringify(data, null, 2)}${LF}`);
}
const sweepHeld = (repo: string): string => join(mailboxOf(repo), ".owner-sweep");

const SOLVE_SCENES: readonly ReplyScene[] = [
  {
    name: "hub recheck 的用法错误与拒收：组合、令牌形状、任务号、--attempt 先报；没登记、执行阶段没判失败、--attempt 对不上退出 2；执行端或 runner 正在办都不等、"
      + "退出 3（预览把前者写进 notes，执行端在办时 runner 也拿着锁，先报执行端）；什么也不写、不跑检查",
    prefix: "hub-recheck",
    setup: (repo) => recheckMailbox(repo),
    files: budgetFiles,
    steps: [
      recheckCommand({ dryRun: true, expectState: `v1;task=${"1".repeat(64)};attempt=absent` }), recheckCommand({ expectState: `v1;task=${"1".repeat(64)}` }),
      recheckCommand({ task: "T001-5-exec", attempt: "attempt-1" }), recheckCommand({ attempt: "attempt-1" }), recheckCommand({ task: "T003" }),
      recheckCommand({ task: "T002", dryRun: true }), recheckCommand({ attempt: "attempt-002", json: true }),
      { act: (repo) => put(execMark(repo), JSON.stringify({ pid: process.pid, task: "T001" })) },
      recheckCommand({ dryRun: true }), recheckCommand({ json: true }),
      { act: (repo) => put(join(runnerHeld(repo), "owner.json"), JSON.stringify({ pid: process.pid, token: "contract", at: REPLY_AT })) },
      recheckCommand({}),
      { act: (repo) => unlinkSync(execMark(repo)) },
      recheckCommand({}), recheckCommand({ dryRun: true }),
      { act: (repo) => removeDir(runnerHeld(repo)) },
      // 车道里有人：预览照给车道里是谁（确认之后要排队）
      { act: (repo) => {
        put(join(mailboxOf(repo), ".heavy", "owner.json"), JSON.stringify({ pid: process.pid, token: "contract", at: REPLY_AT }));
        put(join(mailboxOf(repo), ".heavy", "label.json"), JSON.stringify({ task: "T002", label: "基线检查" }));
      } },
      recheckCommand({ dryRun: true }),
      { act: (repo) => removeDir(join(mailboxOf(repo), ".heavy")) },
    ],
    exits: [2, 2, 2, 2, 2, 2, 2, null, 0, 3, null, 3, null, 3, 0, null, null, 0, null],
    expect: [
      "ERROR: --dry-run 与 --expect-state 不能一起用", TOKEN_SHAPE, "ERROR: 任务号要是 T 加 3 到 6 位数字：T001-5-exec",
      "ERROR: --attempt 要写 attempt 的目录名（例如 attempt-003）：attempt-1", "ERROR: 没有登记主任务 T003",
      "ERROR: 只有执行阶段判为失败、attempt 目录还在时，或者执行被打断、停在 assigned 时，才能重新核验（现在：idle）",
      "ERROR: T001 要重新核验的是 attempt-003，不是 --attempt 给的 attempt-002", `"${RECHECK_BUSY}（这时确认会被拒绝，稍后再试）"`, `ERROR: ${RECHECK_BUSY}`,
      "ERROR: T001 的 runner 正在办手上这一步（不等它让出锁）：稍后再试",
    ],
    // 预览的 last_check 与夹具的状态本来就有 check_ok：不跑检查看的是交差信、exec.rechecked 与调度器的调用都没有
    absent: ["（站主 exec-recheck 重新核验，没有重跑执行端）", "exec.rechecked", "dispatcher.called"],
    mask: maskAttempt,
    check: (stdouts, repo) => {
      expect(stdouts.filter((stdout) => stdout !== "").length, "只有三次预览交了 JSON").toBe(3);
      expect((JSON.parse(stdouts[17] ?? "{}") as { preview: Record<string, unknown> }).preview["lane_holder"]).toBe("T002 的基线检查");
      expect(existsSync(join(repo, ".agent", "audit")), "没有审计").toBe(false);
      samePreview(repo);
    },
  },
  {
    name: "hub recheck：预览给要核验的 attempt、它的状态、上次核验的结论与两项令牌；带令牌重新核验（真的跑 check --fresh，没过退出 1、JSON 照给），同一个令牌再用"
      + "退出 4；文字照 exec-recheck 的一行；被打断停在 assigned 的预览照 exec-recheck 接着核验那一次",
    prefix: "hub-recheck",
    setup: (repo) => recheckMailbox(repo),
    files: recheckFiles,
    mask: maskAttempt,
    steps: [
      recheckCommand({ dryRun: true, attempt: "attempt-003" }), (stdouts) => recheckCommand({ json: true, expectState: tokenOf(stdouts[0]) }),
      (stdouts) => recheckCommand({ expectState: tokenOf(stdouts[0]) }), recheckCommand({}),
      { act: editState((tasks) => Object.assign(tasks["T001"] as object, { exec: {} })) },
      { act: editState((tasks) => Object.assign((tasks["T001"]?.["stages"] as Record<string, Record<string, unknown>>)["5-exec"] as object, { status: "assigned", last_letter: null })) },
      recheckCommand({ dryRun: true }),
    ],
    exits: [0, 1, 4, 1, null, null, 0],
    expect: ['"action": "hub.recheck"', '"attempt": "attempt-003"', '"check_ok": false', '"audit": "<aud0>"', `ERROR: 主任务 T001 要重新核验的 attempt${STALE_TAIL}`,
      "T001 执行阶段重新核验：未通过（attempt 状态 NEEDS_REVIEW，check --fresh 退出码 ", "（站主 exec-recheck 重新核验，没有重跑执行端）", '"event": "exec.rechecked"',
      '"interrupted": true', '"heavy_lane": true'],
    check: (stdouts, repo) => {
      const at = (index: number): Record<string, unknown> => JSON.parse(stdouts[index] ?? "{}") as Record<string, unknown>;
      expect(Object.keys(at(0)), "顶层的键与次序").toEqual(["dry_run", "action", "preview", "needs_yes", "notes", "state"]);
      expect(at(0)["preview"]).toEqual({
        task_id: "T001", attempt: "attempt-003", stage: "failed", interrupted: false, attempt_state: "NEEDS_REVIEW", run_exit: 0,
        last_check: { check_ok: false, check_exit: 1, status: "NEEDS_REVIEW", scope_violations: 0 }, heavy_lane: true, lane_holder: null,
      });
      expect(String(at(0)["state"])).toMatch(RECHECK_STATE);
      expect(Object.keys(at(1))).toEqual(["task_id", "attempt", "check_ok", "status", "check_exit", "scope_violations", "audit", "notes"]);
      expect([at(1)["attempt"], at(1)["check_ok"], at(1)["notes"]]).toEqual(["attempt-003", false, []]);
      expect((at(6)["preview"] as Record<string, unknown>)["last_check"], "被打断的：内核还没核验过").toBe(null);
      const lines = readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8").split(LF).filter((line) => line !== "");
      expect(lines.length).toBe(2);
      expect(Object.keys(JSON.parse(lines[0] ?? "{}")), "sort_keys 写出").toEqual([
        "action", "actor", "at", "attempt", "audit_id", "check_exit", "check_ok", "expect_state", "interrupted", "record_type", "schema_version", "scope_violations",
        "status", "task"]);
      const letters = readdirSync(join(mailboxOf(repo), "inbox", "womovie-c8", "new")).filter((name) => /-exec-step-/u.test(name));
      expect(letters.length, "两次核验各一封交差信").toBe(2);
      samePreview(repo); // 停在 assigned、接着核验被打断的那一次
    },
  },
  {
    name: "hub sweep：用法错误先报；预览给末端、上一次回归与令牌；带令牌标成待跑（--json 交末端、since 与审计号），同一个令牌再用退出 4；已有待跑的、"
      + "正在跑的都退出 3（预览写进 notes）；文字是一行",
    prefix: "hub-sweep",
    setup: (repo) => sweepMailbox(repo),
    steps: [
      sweepCommand({ dryRun: true, expectState: `v1;sweep=${"1".repeat(64)}` }), sweepCommand({ dryRun: true, json: false }), sweepCommand({ expectState: "v1;sweep=absent" }),
      sweepCommand({ dryRun: true }), (stdouts) => sweepCommand({ json: true, expectState: tokenOf(stdouts[3]) }),
      (stdouts) => sweepCommand({ expectState: tokenOf(stdouts[3]) }), sweepCommand({}),
      { act: (repo) => writeSweepMarker(repo, false) },
      { act: (repo) => put(join(sweepHeld(repo), "owner.json"), JSON.stringify({ pid: process.pid, token: "contract", at: REPLY_AT })) },
      sweepCommand({ dryRun: true }), sweepCommand({ json: true }),
      { act: (repo) => removeDir(sweepHeld(repo)) },
      // 预览时回归在跑、确认时跑完了：令牌变了
      (stdouts) => sweepCommand({ expectState: tokenOf(stdouts[9]) }),
      sweepCommand({}),
    ],
    exits: [2, 2, 2, 0, 0, 4, 3, null, null, 0, 3, null, 4, 0],
    expect: [
      "ERROR: --dry-run 与 --expect-state 不能一起用", "ERROR: --dry-run 只输出 JSON：加 --json", TOKEN_SHAPE, '"action": "hub.sweep"', '"audit": "<aud0>"',
      `ERROR: 站主回归的标记、末端或在跑的回归${STALE_TAIL}`, `ERROR: ${SWEEP_PENDING}`, `ERROR: ${SWEEP_RUNNING}`, `${SWEEP_RUNNING}（这时确认会被拒绝）`,
      "现在没有在跑的 supervisor：标记会留到下一次 kit_hub.py run 才起回归", "站主回归标成待跑了（末端 ", '"event": "owner.sweep_requested"', '"command": [',
    ],
    absent: ['"event": "owner.moved"'],
    check: (stdouts, repo) => {
      const at = (index: number): Record<string, unknown> => JSON.parse(stdouts[index] ?? "{}") as Record<string, unknown>;
      const head = fixtureGit(repo, "rev-parse", "HEAD");
      expect(Object.keys(at(3)), "顶层的键与次序").toEqual(["dry_run", "action", "preview", "needs_yes", "notes", "state"]);
      expect(at(3)["preview"]).toEqual({
        head, last: { head: "b".repeat(40), at: REPLY_AT, exit: 1, passed: true, flaky: ["tests/test_gate_t002_baseline.py::test_x"], gates: 2 }, running: false,
        pending: false,
      });
      expect(String(at(3)["state"])).toMatch(SWEEP_STATE);
      expect(at(4)).toEqual({ pending: head, since: "b".repeat(40), audit: at(4)["audit"], notes: [] });
      expect((at(9)["preview"] as Record<string, unknown>)["running"]).toBe(true);
      const marker = JSON.parse(readFileSync(sweepMarkerOf(repo), "utf8")) as Record<string, unknown>;
      expect([marker["pending"], marker["head"], marker["since"], marker["command"]]).toEqual([true, head, "b".repeat(40), ["config", "hub", "sweep"]]);
      const lines = readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8").split(LF).filter((line) => line !== "");
      expect(lines.length).toBe(2);
      expect(Object.keys(JSON.parse(lines[0] ?? "{}")), "sort_keys 写出").toEqual([
        "action", "actor", "at", "audit_id", "expect_state", "head", "record_type", "schema_version", "since"]);
    },
  },
];

describe("hub recheck、hub sweep（r3 第 239 轮，站主重新核验 attempt、手动触发站主回归）", () => {
  for (const [index, scene] of SOLVE_SCENES.entries()) {
    it(scene.name, () => agreeOnScene(scene, index), 600_000);
  }
});

// --- hub reports（r3 第 240 轮，路线图 C7）：一个主任务的基准测试、协调人与九个阶段的报告与断点、证据清单与变异摘要；只读信箱的 tasks/ 与
// git 的 ref。输出里没有随机的部分，四种实现逐字节比（不经 normalize：修改时刻换成 <AT> 就比不出格式差异） -------------------------------------

/** 修改时刻（秒，带小数：截成整秒向下取整）。 */
const REPORT_MTIME = 1764547200.75;
const REPORTS_KEYS = ["schema_version", "task", "slug", "oracles", "coordinator", "stages"];
const REPORT_STAGE_KEYS = ["stage", "worker", "exists", "report", "report_history", "state", "files", "evidence", "mutation"];
const REPORT_LIMIT = 200 * 1024;
const FFFD = String.fromCharCode(0xfffd);
const BOM = String.fromCharCode(0xfeff);

const hubReports = (task: string, options: { stage?: string; json?: boolean } = {}): Command =>
  roles(["hub", "reports"], ["--task", task, ...(options.stage !== undefined ? ["--stage", options.stage] : []), ...(options.json ? ["--json"] : [])],
    { task, stage: options.stage ?? null, json: Boolean(options.json) });

/** 信箱 tasks/ 下的一个文件，修改时刻定成 REPORT_MTIME。 */
function reportFile(repo: string, rel: string, data: string | Uint8Array): void {
  const path = join(mailboxOf(repo), "tasks", rel);
  put(path, data);
  utimesSync(path, REPORT_MTIME, REPORT_MTIME);
}

/** refs/themis/oracle/<族>/<版> 指向一个空树的提交，提交时刻是 unix 秒 when。 */
function oracleRef(repo: string, family: string, version: string, when: number): void {
  const done = spawnSync("git", ["commit-tree", "4b825dc642cb6eb9a060e54bf8d69288fbee4904", "-m", `${family} ${version}`], {
    cwd: repo, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid", GIT_AUTHOR_DATE: `${when} +0000`, GIT_COMMITTER_DATE: `${when} +0000` },
  });
  if (done.status !== 0) throw new Error(`git commit-tree 失败：${done.stderr}`);
  fixtureGit(repo, "update-ref", `refs/themis/oracle/${family}/${version}`, done.stdout.trim());
}

/** 一份 mutate --out 写的 mutations.json（只留本命令读的 counts 与 results，外加一项不读的 tree）。 */
const mutationsJson = (counts: unknown, results: unknown): string => JSON.stringify({ tree: "C:/wt", counts, results }, null, 2);

/**
 * T072 的一套材料：协调人（brief、state）；门禁前段（两版 brief、当前与两份历史报告、evidence 下一份 diff）；战后门禁（报告、断点、变异清单，
 * evidence 下白盒测试、三次变异：最新的没有 mutations.json、次新的有、最早的也有）；JEV 阶段的目录空着；别的阶段没有目录。基准测试 v1、v2、
 * v10（按版本号排）与 T0721 的、名字不合规的各一个。
 */
function reportsMailbox(repo: string): void {
  reportFile(repo, "T072/brief.md", "# T072 协调人" + LF);
  reportFile(repo, "T072/state.md", "断点：等门禁" + LF);
  reportFile(repo, "T072-3-gate-pre/brief.md", "第二版" + LF);
  reportFile(repo, "T072-3-gate-pre/brief.1.md", "第一版" + LF);
  reportFile(repo, "T072-3-gate-pre/report.md", "## 门禁前段" + LF + "通过" + CR + LF);
  reportFile(repo, "T072-3-gate-pre/report.1.md", "旧" + LF);
  reportFile(repo, "T072-3-gate-pre/report.2.md", "更旧" + LF);
  reportFile(repo, "T072-3-gate-pre/report.x.md", "不算历史" + LF);
  reportFile(repo, "T072-3-gate-pre/evidence/hotfix-20261201T000000Z.diff", "diff --git a/x b/x" + LF);
  reportFile(repo, "T072-6-gate-post/report.md", "## 战后门禁" + LF);
  reportFile(repo, "T072-6-gate-post/state.md", "");
  reportFile(repo, "T072-6-gate-post/mutation-spec-20261202T000000000000Z.json", "{}");
  reportFile(repo, "T072-6-gate-post/evidence/whitebox-20261202T000000000000Z.py", "def test_x(): pass" + LF);
  reportFile(repo, "T072-6-gate-post/evidence/mutate-20261203T000000000000Z/M01.log", "还在跑" + LF);
  reportFile(repo, "T072-6-gate-post/evidence/mutate-20261202T000000000000Z/M01.log", "caught" + LF);
  reportFile(repo, "T072-6-gate-post/evidence/mutate-20261202T000000000000Z/mutations.json", mutationsJson(
    { caught: 2, missed: 1, skipped: 0, error: 0 },
    [{ id: "M01", name: "去掉检查", status: "caught", log: "M01.log" }, { id: "M02", name: "改坏次序", status: "missed" }, { id: "M03", name: "换掉常量", status: "caught" }]));
  reportFile(repo, "T072-6-gate-post/evidence/mutate-20261201T000000000000Z/mutations.json", mutationsJson({ caught: 9, missed: 9, skipped: 9, error: 9 }, []));
  mkdirSync(join(mailboxOf(repo), "tasks", "T072-6j-jev"), { recursive: true });
  reportFile(repo, "T0721-6-gate-post/report.md", "别的主任务" + LF);
  oracleRef(repo, "t072-doc", "v2", 1764550800);
  oracleRef(repo, "t072-doc", "v10", 1764554400);
  oracleRef(repo, "t072-doc", "v1", 1764547200);
  oracleRef(repo, "t0721-doc", "v1", 1764547200);
  oracleRef(repo, "t072-doc", "vx", 1764547200);
}

/** 边界：超过上限的报告（截点落在一个汉字中间）、恰好上限的断点、坏 UTF-8、目录冒充 report.md、多层 evidence、几种读不出或形状不对的 mutations.json。 */
function reportsEdgeMailbox(repo: string): void {
  reportFile(repo, "T080-1-plan/report.md", `${"a".repeat(REPORT_LIMIT - 1)}中${"b".repeat(10)}`);
  reportFile(repo, "T080-1-plan/state.md", "c".repeat(REPORT_LIMIT));
  reportFile(repo, "T080-2-contract/report.md", Buffer.from([0x41, 0xff, 0xe4, 0xb8, 0x41, 0xed, 0xa0, 0x80, 0x0a]));
  reportFile(repo, "T080-2-contract/state.md", `${BOM}断点${LF}`);
  mkdirSync(join(mailboxOf(repo), "tasks", "T080-3-gate-pre", "report.md"), { recursive: true });
  reportFile(repo, "T080-3-gate-pre/evidence/a/b/深.log", "x");
  reportFile(repo, "T080-3-gate-pre/evidence/a/浅.log", "xy");
  reportFile(repo, "T080-3-gate-pre/evidence/Z.log", "");
  reportFile(repo, "T080-6-gate-post/evidence/mutate-5/mutations.json", Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d]));
  reportFile(repo, "T080-6-gate-post/evidence/mutate-4/mutations.json", "[1, 2]");
  reportFile(repo, "T080-6-gate-post/evidence/mutate-3/mutations.json", Buffer.from([0x7b, 0xff, 0x7d]));
  // 照原文写：JSON.stringify 会把 1.0 写成 1、把超出安全整数的数写丢精度
  reportFile(repo, "T080-6-gate-post/evidence/mutate-2/mutations.json", '{"counts": {"caught": "2", "missed": 1.0, "skipped": true, "error": 12345678901234567890}, '
    + '"results": [{"id": 1, "name": null, "status": "caught"}, "不是对象", {"id": "M02"}]}');
  reportFile(repo, "T080-6-gate-post/evidence/mutate-1/mutations.json", mutationsJson({ caught: 1, missed: 0, skipped: 0, error: 0 }, []));
  reportFile(repo, "T080-6j-jev/evidence/mutate-1/mutations.json", mutationsJson("不是对象", "不是列表"));
}

interface ReportsScene {
  readonly name: string;
  readonly setup: (repo: string) => void;
  readonly commands: readonly Command[];
  /** Python 每一步的退出码 */
  readonly exit: readonly number[];
  readonly check: (stdouts: readonly string[], stderrs: readonly string[]) => void;
}

const reportsOf = (stdout: string | undefined): Record<string, unknown> => JSON.parse(stdout ?? "{}") as Record<string, unknown>;
const stageOf = (payload: Record<string, unknown>, name: string): Record<string, unknown> =>
  (payload["stages"] as Record<string, unknown>[]).find((stage) => stage["stage"] === name) ?? {};
const REPORT_AT = "2025-12-01T00:00:00Z";

const REPORTS_SCENES: readonly ReportsScene[] = [
  {
    name: "一个主任务的全套：基准测试按版本号排、slug 取最后一版；协调人与九个阶段各一项；历史报告只数 report.<N>.md；变异取最新的一份读得出的；--stage 只交一个阶段",
    setup: reportsMailbox,
    commands: [hubReports("T072", { json: true }), hubReports("T072"), hubReports("T072", { stage: "T072-6-gate-post", json: true }),
      hubReports("T072", { stage: "T072-6j-jev" }), hubReports("T072", { stage: "T072-5-exec", json: true })],
    exit: [0, 0, 0, 0, 0],
    check: (stdouts) => {
      const all = reportsOf(stdouts[0]);
      expect(Object.keys(all)).toEqual(REPORTS_KEYS);
      for (const index of [0, 2, 4]) expect(schemaErrors("hub-reports-v1", reportsOf(stdouts[index])), `第 ${index} 步过 hub-reports-v1`).toEqual([]);
      expect([all["schema_version"], all["task"], all["slug"]]).toEqual(["hub-reports.v1", "T072", "doc"]);
      const oracles = all["oracles"] as Record<string, unknown>[];
      expect(oracles.map((item) => [item["ref"], item["version"], item["committed_at"], item["gate_file"]])).toEqual([
        ["refs/themis/oracle/t072-doc/v1", 1, "2025-12-01T00:00:00Z", "tests/test_gate_t072_baseline.py"],
        ["refs/themis/oracle/t072-doc/v2", 2, "2025-12-01T01:00:00Z", "tests/test_gate_t072_baseline.py"],
        ["refs/themis/oracle/t072-doc/v10", 10, "2025-12-01T02:00:00Z", "tests/test_gate_t072_baseline.py"]]);
      const coordinator = all["coordinator"] as Record<string, unknown>;
      expect(Object.keys(coordinator)).toEqual(REPORT_STAGE_KEYS);
      expect([coordinator["stage"], coordinator["worker"], coordinator["report"], coordinator["state"]]).toEqual(
        ["T072", "womovie-c8", null, { text: "断点：等门禁" + LF, bytes: 19, truncated: false }]);
      const stages = all["stages"] as Record<string, unknown>[];
      expect(stages.map((stage) => [stage["stage"], stage["worker"], stage["exists"]])).toEqual([
        ["T072-1-plan", "planner-opus", false], ["T072-2-contract", "contract-glm", false], ["T072-3-gate-pre", "gate-sonnet", true],
        ["T072-3j-jev", "jev-judge", false], ["T072-4-audit-pre", "audit-sonnet", false], ["T072-5-exec", "exec-step", false],
        ["T072-6-gate-post", "gate-sonnet", true], ["T072-6j-jev", "jev-judge", true], ["T072-7-audit-post", "audit-sonnet", false]]);
      const pre = stageOf(all, "T072-3-gate-pre");
      expect([pre["report"], pre["report_history"], pre["state"], pre["mutation"]]).toEqual([{ text: "## 门禁前段" + LF + "通过" + CR + LF, bytes: 24, truncated: false }, 2, null, null]);
      expect((pre["files"] as Record<string, unknown>[]).map((item) => item["name"])).toEqual(["brief.1.md", "brief.md", "report.1.md", "report.2.md", "report.md", "report.x.md"]);
      expect(pre["evidence"]).toEqual([{ path: "hotfix-20261201T000000Z.diff", bytes: 19, modified_at: REPORT_AT }]);
      const post = stageOf(all, "T072-6-gate-post");
      expect(post["state"]).toEqual({ text: "", bytes: 0, truncated: false });
      expect((post["evidence"] as Record<string, unknown>[]).map((item) => item["path"])).toEqual([
        "mutate-20261201T000000000000Z/mutations.json", "mutate-20261202T000000000000Z/M01.log", "mutate-20261202T000000000000Z/mutations.json",
        "mutate-20261203T000000000000Z/M01.log", "whitebox-20261202T000000000000Z.py"]);
      expect(post["mutation"]).toEqual({ record: "evidence/mutate-20261202T000000000000Z/mutations.json", caught: 2, missed: 1, skipped: 0, error: 0,
        results: [{ id: "M01", name: "去掉检查", status: "caught" }, { id: "M02", name: "改坏次序", status: "missed" }, { id: "M03", name: "换掉常量", status: "caught" }] });
      const jev = stageOf(all, "T072-6j-jev");
      expect([jev["report"], jev["state"], jev["files"], jev["evidence"], jev["mutation"], jev["report_history"]]).toEqual([null, null, [], [], null, 0]);
      expect(stageOf(all, "T072-1-plan")).toEqual({ stage: "T072-1-plan", worker: "planner-opus", exists: false, report: null, report_history: 0, state: null,
        files: [], evidence: [], mutation: null });
      expect(stdouts[1]?.split(CR + LF).join(LF).split(LF).slice(0, 6)).toEqual([
        "## T072 doc", `- 基准测试：v1 ${String(oracles[0]?.["commit"]).slice(0, 10)}（2025-12-01T00:00:00Z）；v2 ${String(oracles[1]?.["commit"]).slice(0, 10)}`
          + `（2025-12-01T01:00:00Z）；v10 ${String(oracles[2]?.["commit"]).slice(0, 10)}（2025-12-01T02:00:00Z）；门禁文件 tests/test_gate_t072_baseline.py`,
        "| 阶段 | 工人 | 报告 | 历史报告 | 断点 | 证据文件 | 变异 |", "|---|---|---|---|---|---|---|",
        "| T072 | womovie-c8 | 无 | 0 | 19 字节 | 0 | - |", "| T072-1-plan | planner-opus | 目录不在 | 0 | 目录不在 | 0 | - |"]);
      expect(stdouts[1]).toContain("| T072-6-gate-post | gate-sonnet | 16 字节 | 0 | 0 字节 | 5 | 抓住 2、漏掉 1、跳过 0、出错 0 |");
      const one = reportsOf(stdouts[2]);
      expect([one["coordinator"], (one["stages"] as unknown[]).length, stageOf(one, "T072-6-gate-post")]).toEqual([null, 1, post]);
      expect(stdouts[3]?.split(CR + LF).join(LF).split(LF).slice(4)).toEqual(["| T072-6j-jev | jev-judge | 无 | 0 | 无 | 0 | - |", ""]);
      expect(stageOf(reportsOf(stdouts[4]), "T072-5-exec")["exists"]).toBe(false);
    },
  },
  {
    name: "边界：截在 200 KB、退到字符开头；恰好 200 KB 不截；坏 UTF-8 换成 U+FFFD、BOM 留着；目录冒充 report.md 是 null；evidence 逐层往下、按路径排；读不出或不是对象的 mutations.json 跳过",
    setup: reportsEdgeMailbox,
    commands: [hubReports("T080", { json: true }), hubReports("T080")],
    exit: [0, 0],
    check: (stdouts) => {
      const all = reportsOf(stdouts[0]);
      expect(schemaErrors("hub-reports-v1", all)).toEqual([]);
      expect([all["slug"], all["oracles"], (all["coordinator"] as Record<string, unknown>)["exists"]]).toEqual([null, [], false]);
      const plan = stageOf(all, "T080-1-plan");
      const report = plan["report"] as Record<string, unknown>;
      expect([String(report["text"]).length, report["bytes"], report["truncated"]]).toEqual([REPORT_LIMIT - 1, REPORT_LIMIT + 12, true]);
      expect([(plan["state"] as Record<string, unknown>)["bytes"], (plan["state"] as Record<string, unknown>)["truncated"]]).toEqual([REPORT_LIMIT, false]);
      const contract = stageOf(all, "T080-2-contract");
      expect([(contract["report"] as Record<string, unknown>)["text"], (contract["state"] as Record<string, unknown>)["text"]]).toEqual(
        [`A${FFFD.repeat(2)}A${FFFD.repeat(3)}${LF}`, `${BOM}断点${LF}`]);
      const pre = stageOf(all, "T080-3-gate-pre");
      expect([pre["report"], (pre["evidence"] as Record<string, unknown>[]).map((item) => [item["path"], item["bytes"]])]).toEqual(
        [null, [["Z.log", 0], ["a/b/深.log", 1], ["a/浅.log", 2]]]);
      // 超出 JS 安全整数的条数照 Python 的 int 原样写出：JSON.parse 会丢精度，所以 error 只比文字
      const { error: _error, ...mutation } = stageOf(all, "T080-6-gate-post")["mutation"] as Record<string, unknown>;
      expect(mutation).toEqual({ record: "evidence/mutate-2/mutations.json", caught: null, missed: null, skipped: null,
        results: [{ id: null, name: null, status: "caught" }, { id: "M02", name: null, status: null }] });
      expect(stdouts[0]).toContain('"error": 12345678901234567890,');
      expect(stageOf(all, "T080-6j-jev")["mutation"]).toEqual({ record: "evidence/mutate-1/mutations.json", caught: null, missed: null, skipped: null, error: null, results: [] });
      expect(stdouts[1]).toContain("| T080-1-plan | planner-opus | 204812 字节（截断） | 0 | 204800 字节 | 0 | - |");
      expect(stdouts[1]).toContain("| T080-6-gate-post | gate-sonnet | 无 | 0 | 无 | 5 | 抓住 -、漏掉 -、跳过 -、出错 12345678901234567890 |");
    },
  },
  {
    name: "用法错误在找仓库之前报；信箱里一个目录也没有的主任务、tasks/T 是文件的退出 2；配置无效也照答（不读配置）",
    setup: (repo) => {
      reportsMailbox(repo);
      writeFileSync(join(repo, ".agent", "dispatch.config.json"), JSON.stringify({ runtimes: { pi: { adapter: "nope" } } }));
      put(join(mailboxOf(repo), "tasks", "T090"), "不是目录");
    },
    commands: [hubReports("T073", { json: true }), hubReports("T090"), hubReports("T07"), hubReports("T072", { stage: "T073-6-gate-post" }),
      hubReports("T072", { stage: "6-gate-post", json: true }), hubReports("T072", { stage: "T072" }), hubReports("T072", { stage: "T072-6-gate-post" + LF }),
      hubReports("T072", { json: true })],
    exit: [2, 2, 2, 2, 2, 2, 2, 0],
    check: (stdouts, stderrs) => {
      expect(stderrs.slice(0, 7).map((text) => text.split(CR + LF).join(LF))).toEqual([
        "ERROR: 信箱里没有主任务 T073 的目录（tasks/T073 与它的九个阶段都不在）" + LF, "ERROR: 信箱里没有主任务 T090 的目录（tasks/T090 与它的九个阶段都不在）" + LF,
        "ERROR: 任务号要是 T 加 3 到 6 位数字：T07" + LF, "ERROR: --stage 要是 T072 的一个阶段的全名，例如 T072-6-gate-post：T073-6-gate-post" + LF,
        "ERROR: --stage 要是 T072 的一个阶段的全名，例如 T072-6-gate-post：6-gate-post" + LF, "ERROR: --stage 要是 T072 的一个阶段的全名，例如 T072-6-gate-post：T072" + LF,
        "ERROR: --stage 要是 T072 的一个阶段的全名，例如 T072-6-gate-post：T072-6-gate-post" + LF + LF]);
      expect(stdouts.slice(0, 7)).toEqual(["", "", "", "", "", "", ""]);
      expect(reportsOf(stdouts[7])["slug"]).toBe("doc");
    },
  },
];

describe("hub reports（r3 第 240 轮，路线图 C7：基准测试、门禁报告与变异）", () => {
  for (const [index, scene] of REPORTS_SCENES.entries()) {
    it(scene.name, () => {
      const repo = gitRepo(join(ROOT, `hub-reports-${index}`));
      scene.setup(repo);
      const before = mailboxSnapshot(repo);
      const [python, ...others] = RUNNERS.map((runner) => scene.commands.map((command) => {
        const done = run(runner, repo, command);
        return { command: command.label, status: done.status, stdout: done.stdout.toString("utf8"), stderr: done.stderr.toString("utf8") };
      }));
      const steps = python as { status: number | null; stdout: string; stderr: string }[];
      expect(steps.map((step) => step.status), "Python 的退出码").toEqual(scene.exit);
      scene.check(steps.map((step) => step.stdout), steps.map((step) => step.stderr));
      for (const [at, other] of others.entries()) {
        const differ = other.findIndex((step, position) => JSON.stringify(step) !== JSON.stringify(steps[position]));
        expect(differ === -1 ? null : { runner: RUNNERS[at + 1], python: steps[differ], other: other[differ] }).toEqual(null);
      }
      expect(mailboxSnapshot(repo), "四种实现跑完，信箱原样不动").toEqual(before);
    }, 300_000);
  }

  it("不在 Git 仓库里：任务号、--stage 不合规的先报，合规的报找不到仓库", () => {
    const plain = join(ROOT, "hub-reports-plain");
    mkdirSync(plain, { recursive: true });
    const problems: unknown[] = [];
    for (const command of [hubReports("T07", { json: true }), hubReports("T072", { stage: "T072-8-x" }), hubReports("T072", { json: true })]) {
      const python = run("python", plain, command);
      expect(python.status, command.label).toBe(2);
      for (const runner of ["node", "bun", "launcher"] as const) {
        const other = run(runner, plain, command);
        if (other.status !== python.status || !other.stdout.equals(python.stdout) || !other.stderr.equals(python.stderr)) {
          problems.push({ command: command.label, runner, python: python.stderr.toString("utf8"), other: other.stderr.toString("utf8") });
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
