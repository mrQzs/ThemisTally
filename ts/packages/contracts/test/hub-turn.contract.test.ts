// 第 ⑤d2 片的契约（迁移计划第 ⑤ 步）：输入目录与 TurnRunner。kit_hub.py 的 stage_inputs、remove_inputs、TurnRunner.run 交给
// Python、Node、Bun，逐字比（崩溃比类型，HubError 比文字与退出码）。TurnRunner 配回放的 launcher（把给定的字节原样写进标准输出与
// 标准错误，交回给定的退出码、是否超时与用时），不确定的几样两边注入同一组值；只有“到秒、带 Z”的 ISO 时间换成占位（设计稿 8.5）。
// 两边先后在同一个目录里重放：每一边之前照场景重新搭一遍，路径不用占位，产物整份逐字节比。环境只比名字，内核自己定下的几个比值。
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { COORDINATOR, QUIZS_NATIVE_FILES, QUIZS_OUTPUT_LIMITS, QUIZS_WORKTREE_BUDGETS, ROSTER, type RosterSpec } from "@themis/hub/constants";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { IMPLS, PYTHON as PYTHON_IMPL, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, missingOf, removeDir, runBatch, scratchDir } from "./harness.ts";

const C = (...codes: number[]): string => String.fromCodePoint(...codes);
const BS = C(92);
const LF = C(10);
const FACE = C(0x1f600);
const ROOT = scratchDir("turn");
const LONG = realpathSync.native(ROOT);
afterAll(() => removeDir(ROOT));

const SOURCES = { compact: "20261031T120000123456Z", random2: "beef", uuid4: "12345678-1234-4abc-9def-123456789abc", seconds: 1_800_000_000 };
const ISO = new RegExp(`${BS}d{4}-${BS}d{2}-${BS}d{2}T${BS}d{2}:${BS}d{2}:${BS}d{2}Z`, "gu");
const line = (value: unknown): string => JSON.stringify(value);
const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");
const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";

/** 假 pi：--help 列出 TurnRunner 给 pi 的参数；第一个参数是 fail 时以 1 退出，是 missing 时少列一个 --session-dir。 */
function fakePi(): string {
  const path = join(LONG, "fake_pi.py");
  const flags = ["--provider", "--model", "--thinking", "--mode", "--no-approve", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-mcp",
    "--extension", "--no-context-files", "--tools", "--append-system-prompt", "--session-dir", "--session-id"];
  writeFileSync(path, [
    "import sys",
    "mode = sys.argv[1]",
    "if mode == 'fail':",
    "    sys.exit(1)",
    `flags = ${JSON.stringify(flags)}`,
    "if mode == 'missing':",
    "    flags.remove('--session-dir')",
    "print('Usage: pi [options]')",
    "for flag in flags:",
    "    print('  ' + flag + ' <x>   y')",
    "",
  ].join(LF));
  return path;
}
const FAKE_PI = fakePi();
const piCmd = (mode: string): Record<string, string> => ({ PI_DISPATCH_PI_CMD: JSON.stringify([PYTHON, FAKE_PI, mode]) });

/** 名册里这个工人的模型说完了话（pi 的 message_end）：审计照它认模型。 */
/** 第 145 轮：协调人换到 quizs；手写场景测的是 pi 载体，协调人照旧按纯 pi 的名册跑（去掉替补字段，载体与 provider 换回 pi 的）。 */
const { fallback: _coordinatorFallback, ...BARE_COORDINATOR } = ROSTER[COORDINATOR] as RosterSpec;
const PI_COORDINATOR: RosterSpec = { ...BARE_COORDINATOR, ...(_coordinatorFallback ?? {}) };
const piSpec = (agent: string): RosterSpec | undefined => (agent === COORDINATOR ? PI_COORDINATOR : ROSTER[agent]);
const piDone = (agent: string): unknown => ({ type: "message_end", message: { role: "assistant", provider: piSpec(agent)?.provider, model: piSpec(agent)?.model, stopReason: "toolUse", content: [] } });
/** deliver 的调用：每次是（参数，是否被拒）；不被拒的那次 details 就是参数（pi 1.4.0 的形状）。 */
function delivers(...attempts: [unknown, boolean][]): unknown[] {
  return attempts.flatMap(([args, refused], index) => [
    { type: "tool_execution_start", toolCallId: `d${index}`, toolName: "deliver", args },
    { type: "tool_execution_end", toolCallId: `d${index}`, toolName: "deliver", isError: refused, result: { content: [{ type: "text", text: "x" }], details: refused ? {} : args } },
  ]);
}
const stream = (...events: unknown[]): string => `${events.map(line).join(LF)}${LF}`;

const LETTER = { type: "交付", in_reply_to: "m1", 摘要: "规划", 提交: "无", 验证: "无", 偏离: "无", 需协调人决定: "无", 下游须知: "无", 证据: "无" };

interface Setup {
  readonly agent: string;
  readonly key?: string;
  readonly prompt?: string;
  readonly fresh?: boolean;
  readonly sessionId?: string;
  readonly inputs?: boolean;
  readonly mode?: string;
  readonly script?: Record<string, unknown>;
  /** 名册里换掉的岗位、交差文件换掉的哈希：调用期间两边设同一个值（对应用例里的 monkeypatch.setitem）。 */
  readonly roster?: Record<string, unknown>;
  readonly shas?: Record<string, string>;
  /** 在信箱里先放好的东西（会话记录、会话文件、claude 的会话文件……）：(hub 仓库, 工作目录, 临时 home)。 */
  readonly prepare?: (repo: string, workspace: string, home: string) => void;
  /** 第 229 轮：调用期间另设的环境变量（quizs 回合的 QUIZS_CMD），叠在假 pi 的那一个上。 */
  readonly env?: Record<string, string>;
}

/** 回放脚本照 Python 的值：退出码是 int，用时是 float。 */
function pyScript(script: Record<string, unknown>): PyDict {
  return new Map(Object.entries(script).map(([key, value]): [string, PyValue] => [key, key === "exit_code" && typeof value === "number" ? BigInt(value) : (value as PyValue)]));
}

/** 一个场景的目录：照 Setup 重新搭一遍（每一边重放之前都搭）；交回请求。 */
function build(name: string, setup: Setup): ProbeRequest {
  const dir = join(LONG, "cases", name);
  rmSync(dir, { recursive: true, force: true });
  const repo = join(dir, "repo");
  const workspace = join(dir, "ws");
  const home = join(dir, "home");
  for (const sub of ["agents", "ledger", "sessions", "turns", "tasks"]) mkdirSync(join(repo, ".agent", "mailbox", sub), { recursive: true });
  mkdirSync(workspace, { recursive: true });
  mkdirSync(home, { recursive: true });
  let inputs: string | null = null;
  if (setup.inputs) {
    inputs = join(dir, "inputs", "T001-x");
    mkdirSync(inputs, { recursive: true });
    writeFileSync(join(inputs, "INPUTS.json"), `{${LF} "files": []${LF}}${LF}`);
  }
  setup.prepare?.(repo, workspace, home);
  const args: PyValue[] = [setup.agent, setup.key ?? "T001", workspace, "角色", setup.prompt ?? "输入", null, setup.fresh ?? false, inputs, setup.sessionId ?? null];
  return { op: "hub.turn", repo, args: args.map((arg) => toTagged(arg)), script: toTagged(pyScript(setup.script ?? {})), sources: SOURCES, home, env: { ...piCmd(setup.mode ?? "ok"), ...setup.env },
    roster: setup.roster ?? { [COORDINATOR]: PI_COORDINATOR }, delivery_sha256: setup.shas ?? {} };
}

/** 带标签的值写成文字：int 写成带 n 的数，dict 写成键值对的数组（保留次序）。 */
const serial = (value: unknown): string => JSON.stringify(value, (_key: string, item: unknown) => (typeof item === "bigint" ? `${item}n` : item instanceof Map ? ["<dict>", ...item] : item));

/** 交回值里的 base64 解开、ISO 时间换成占位：比的是这一份。 */
function shown(result: ProbeResult): unknown {
  if (!result.ok) return result;
  const value = fromTagged(result["value"] as Tagged) as PyDict;
  const text = (item: PyValue | undefined): string | null => (typeof item === "string" ? Buffer.from(item, "base64").toString("utf8").replace(ISO, "<AT>") : null);
  const files = value.get("files") as PyDict;
  const summary = value.get("summary") as PyDict;
  return {
    summary: serial(new Map([...summary].map(([key, item]) => [key, typeof item === "string" ? item.replace(ISO, "<AT>") : item]))), calls: serial(value.get("calls")),
    files: Object.fromEntries([...files].map(([name, item]) => [name, text(item)])),
    long: Object.fromEntries([...(value.get("long_prompts") as PyDict)].map(([name, item]) => [name, text(item)])),
    agent: text(value.get("agent")), ledger: text(value.get("ledger")),
  };
}

/** 三边先后重放：每一边之前照 Setup 重新搭一遍同一组目录。交回 Python 那边的结果。 */
function replay(cases: Record<string, Setup>): Record<string, unknown> {
  const names = Object.keys(cases);
  const results = IMPLS.map((impl) => {
    const requests = names.map((name) => build(name, cases[name] as Setup));
    return runBatch(impl, requests, REPLAY_TIMEOUT).map(shown);
  });
  const [python, ...others] = results;
  for (const [index, other] of others.entries()) {
    names.forEach((name, at) => expect(other[at], `${IMPLS[index + 1]?.name} 与 Python 在「${name}」不同`).toEqual(python?.[at]));
  }
  const crashed = names.filter((_, at) => (python?.[at] as { ok?: boolean }).ok === false);
  expect(crashed, "这些场景两边都没跑完（别让一样地崩掉也算一致）").toEqual([]);
  return Object.fromEntries(names.map((name, at) => [name, python?.[at]]));
}

const PI_SESSION = (stopReason: string): string => `${line({ type: "message", message: { role: "assistant", stopReason } })}${LF}`;
const record = (sessions: Record<string, unknown>): string => `${JSON.stringify({ name: "x", sessions })}${LF}`;

describe("第 ⑤d2 片：TurnRunner 的手写场景", () => {
  it("pi：交差成功、复核不过、没交、读不到参数、非零退出、超时、限流的退避、被拦（参数不认、--help 读不出）", () => {
    const shownCases = replay({
      "pi-ok": { agent: COORDINATOR, script: { stdout: b64(stream(...delivers([{ letters: [], state: "一" }, false]), piDone(COORDINATOR))) } },
      "pi-invalid": { agent: "gate-sonnet", key: "T001-3-gate-pre", script: { stdout: b64(stream(...delivers([{ letter: "x" }, true], [{ letter: {} }, false]), piDone("gate-sonnet"))) } },
      "pi-none": { agent: "audit-sonnet", key: "T001-4-audit-pre", script: { stdout: b64(stream(piDone("audit-sonnet"))), stderr: b64("警告一行") } },
      "pi-unreadable": {
        agent: COORDINATOR,
        script: { stdout: b64(stream({ type: "tool_execution_start", toolCallId: "d0", toolName: "deliver", args: {} },
          { type: "tool_execution_end", toolCallId: "d0", toolName: "deliver", isError: false, result: { content: [] } }, piDone(COORDINATOR))) },
      },
      "pi-exit": { agent: COORDINATOR, script: { stdout: "", exit_code: 1 } },
      "pi-timeout": { agent: COORDINATOR, script: { stdout: b64(stream(piDone(COORDINATOR))), exit_code: null, timed_out: true, wall_seconds: 1200.25 } },
      "pi-throttle": {
        agent: COORDINATOR,
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: "429 Too Many Requests" } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, throttles: 2 } })),
      },
      // 会话里记着限流的次数，这一回合没被限流：次数清掉
      "pi-throttle-cleared": {
        agent: COORDINATOR, script: { stdout: b64(stream(...delivers([{ letters: [], state: "三" }, false]), piDone(COORDINATOR))) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, throttles: 2 } })),
      },
      // 第 158 轮：临时报错照限流扣信。会话里记着 2 次，这是第 3 次：扣 1200 秒、写明原因；记满 3 次的下一次交给站主；没出错就清掉次数
      "pi-transient": {
        agent: COORDINATOR,
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: "Request timed out." } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, transients: 2 } })),
      },
      "pi-transient-spent": {
        agent: COORDINATOR,
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: "502 Bad Gateway" } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, transients: 3 } })),
      },
      "pi-transient-cleared": {
        agent: COORDINATOR, script: { stdout: b64(stream(...delivers([{ letters: [], state: "四" }, false]), piDone(COORDINATOR))) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, transients: 2 } })),
      },
      // 第 179 轮：过载单独一类。会话里记着 2 次，这是第 3 次：扣 1200 秒、写明原因，临时报错的次数清掉；记满 5 次的下一次交给站主、次数清掉
      "pi-overload": {
        agent: COORDINATOR,
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: '529 {"type":"error","error":{"type":"overloaded_error"}}' } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, overloads: 2, transients: 1 } })),
      },
      "pi-overload-spent": {
        agent: COORDINATOR,
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: "529 overloaded" } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, overloads: 5 } })),
      },
      // 第 179 轮：限流交给站主时次数也清掉，站主回信之后重新起算
      "pi-throttle-spent": {
        agent: COORDINATOR,
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: "429 Too Many Requests" } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, throttles: 5 } })),
      },
      // 第 158 轮：替补每回合开新会话（协调人的名册是 quizs，没设 QUIZS_CMD 就退回 pi）。限流（第 145 轮）与临时报错的次数要带到新会话，不然退避永远是 5 分钟、也永远到不了站主
      "fallback-throttle": {
        agent: COORDINATOR, roster: { [COORDINATOR]: ROSTER[COORDINATOR] },
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: "429 Too Many Requests" } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, throttles: 2 } })),
      },
      "fallback-transient": {
        agent: COORDINATOR, roster: { [COORDINATOR]: ROSTER[COORDINATOR] },
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: "Request timed out." } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, transients: 2 } })),
      },
      "fallback-overload": {
        agent: COORDINATOR, roster: { [COORDINATOR]: ROSTER[COORDINATOR] },
        script: { stdout: b64(stream({ type: "message_end", message: { role: "assistant", provider: PI_COORDINATOR.provider, model: PI_COORDINATOR.model, stopReason: "error", errorMessage: "529 overloaded" } })) },
        prepare: (repo, workspace) => writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 2, generation: 0, overloads: 2 } })),
      },
      "pi-blocked-missing": { agent: COORDINATOR, mode: "missing", script: { stdout: b64(stream(piDone(COORDINATOR))) } },
      "pi-blocked-fail": { agent: COORDINATOR, mode: "fail" },
    });
    const of = (name: string): { summary: string; calls: string; ledger: string | null } => shownCases[name] as { summary: string; calls: string; ledger: string | null };
    expect(of("pi-ok").summary).toContain('["output_error",null]');
    expect((shownCases["pi-throttle-cleared"] as { agent: string }).agent).not.toContain("throttles");
    expect(of("pi-invalid").summary).toContain("deliver 交上来的参数内核复核不过");
    expect(of("pi-unreadable").summary).toContain("交差工具报了成功，内核读不到参数");
    expect(of("pi-exit").summary).toContain("pi 一条回复都没有就以退出码 1 结束");
    expect(of("pi-throttle").summary).toContain('["rate_limited_until","1800001200n"]');
    expect(of("pi-transient").summary).toContain('["rate_limited_until","1800001200n"]');
    expect(of("pi-transient").summary).toContain('["hold_reason","模型接口临时报错"]');
    expect(of("pi-transient-spent").summary).toContain("502 Bad Gateway（临时报错，内核已经连着扣信重试过 3 次）");
    expect(of("pi-transient-spent").summary).toContain('["rate_limited_until",null]');
    expect((shownCases["pi-transient-cleared"] as { agent: string }).agent).not.toContain("transients");
    expect(of("pi-overload").summary).toContain('["rate_limited_until","1800001200n"]');
    expect(of("pi-overload").summary).toContain('["hold_reason","模型接口过载"]');
    expect(of("fallback-overload").summary).toContain('["hold_reason","模型接口过载"]');
    expect((shownCases["pi-overload"] as { agent: string }).agent).not.toContain("transients");
    expect(of("pi-overload-spent").summary).toContain("529 overloaded（过载，内核已经连着扣信重试过 5 次）");
    expect(of("pi-overload-spent").summary).toContain('["rate_limited_until",null]');
    for (const [name, key] of [["pi-overload-spent", "overloads"], ["pi-throttle-spent", "throttles"], ["pi-transient-spent", "transients"]]) {
      expect((shownCases[name as string] as { agent: string }).agent, name).not.toContain(key as string);
    }
    for (const name of ["fallback-throttle", "fallback-transient", "fallback-overload"]) {
      expect(of(name).summary, name).toContain('["quizs_fallback","没有设 QUIZS_CMD"]');
      expect(of(name).summary, name).toContain('["rate_limited_until","1800001200n"]');
    }
    for (const name of ["pi-blocked-missing", "pi-blocked-fail"]) expect(of(name).calls, name).toBe("[]");
    expect(of("pi-blocked-missing").summary).toContain("本机 pi 不认识 hub 传给工人的参数：--session-dir");
  }, 300_000);

  it("pi 的会话：续接、fresh、工作目录变了、停在半截换新会话、跳过已有会话文件的代、给定会话号", () => {
    const resumed = (stop = "stop") => (repo: string, workspace: string): void => {
      writeFileSync(join(repo, ".agent", "mailbox", "agents", `${COORDINATOR}.json`), record({ T001: { id: "T001-g0", cwd: workspace, turns: 3, generation: 0, cost_usd_total: 0.5 } }));
      mkdirSync(join(repo, ".agent", "mailbox", "sessions", COORDINATOR), { recursive: true });
      writeFileSync(join(repo, ".agent", "mailbox", "sessions", COORDINATOR, `20261031_T001-g0.jsonl`), PI_SESSION(stop));
    };
    const script = { stdout: b64(stream(...delivers([{ letters: [], state: "二" }, false]), piDone(COORDINATOR))) };
    const sessions = replay({
      "session-resume": { agent: COORDINATOR, script, prepare: resumed() },
      "session-fresh": { agent: COORDINATOR, script, fresh: true, prepare: resumed() },
      "session-moved": { agent: COORDINATOR, script, prepare: (repo, workspace) => resumed()(repo, join(workspace, "elsewhere")) },
      "session-cut": { agent: COORDINATOR, script, prepare: resumed("toolUse") },
      "session-skip": {
        agent: COORDINATOR, script,
        prepare: (repo) => {
          mkdirSync(join(repo, ".agent", "mailbox", "sessions", COORDINATOR), { recursive: true });
          for (const generation of [0, 1]) writeFileSync(join(repo, ".agent", "mailbox", "sessions", COORDINATOR, `x_T001-g${generation}.jsonl`), PI_SESSION("stop"));
        },
      },
      "session-given": { agent: COORDINATOR, script, sessionId: "T001-g7", prepare: resumed() },
    });
    const id = (name: string): string => (sessions[name] as { summary: string }).summary;
    expect([id("session-resume"), id("session-fresh"), id("session-cut"), id("session-skip"), id("session-given")].map((text) => text.match(/T001-g[0-9]+/u)?.[0]))
      .toEqual(["T001-g0", "T001-g1", "T001-g1", "T001-g2", "T001-g7"]);
    expect((sessions["session-cut"] as { ledger: string }).ledger).toContain("session.cut_short");
  }, 300_000);

  it("claude：新会话、续接、生效档位取会话文件、只读输入目录与长输入、主工作区里装好的依赖", () => {
    const spec = ROSTER["planner-opus"];
    const init = { type: "system", subtype: "init", tools: [...(spec?.tools ?? []), "StructuredOutput"], mcp_servers: [], model: spec?.model, session_id: "s1" };
    const good = { letter: LETTER, report: "出处", state: "", external_facts: [] };
    const use = { type: "assistant", message: { model: spec?.model, content: [{ type: "tool_use", id: "u1", name: "StructuredOutput", input: good }] } };
    const result = { type: "result", result: "", structured_output: good, total_cost_usd: 2.5, usage: { output_tokens_details: { thinking_tokens: 28501 } } };
    const script = { stdout: b64(stream(init, use, result)) };
    const effort = (id: string) => (_repo: string, _workspace: string, home: string): void => {
      mkdirSync(join(home, ".claude", "projects", "C--x"), { recursive: true });
      writeFileSync(join(home, ".claude", "projects", "C--x", `${id}.jsonl`), `${line({ type: "assistant", effort: "max" })}${LF}`);
    };
    const claude = replay({
      "claude-first": { agent: "planner-opus", key: "T001-1-plan", script, prepare: effort(SOURCES.uuid4) },
      "claude-resume": {
        agent: "planner-opus", key: "T001-1-plan", script,
        prepare: (repo, workspace, home) => {
          writeFileSync(join(repo, ".agent", "mailbox", "agents", "planner-opus.json"), record({ "T001-1-plan": { id: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa", cwd: workspace, turns: 1, generation: 0, cost_usd_total: 1.25 } }));
          effort("aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa")(repo, workspace, home);
        },
      },
      "claude-inputs": {
        agent: "planner-opus", key: "T001-1-plan", inputs: true, prompt: "长".repeat(20001), script,
        prepare: (repo) => mkdirSync(join(repo, "ts", "node_modules"), { recursive: true }),
      },
      "pi-inputs": { agent: "gate-sonnet", key: "T001-3-gate-pre", inputs: true, prompt: "x".repeat(20001), script: { stdout: b64(stream(piDone("gate-sonnet"))) } },
    });
    const at = (name: string): { summary: string; calls: string; long: Record<string, string> } => claude[name] as { summary: string; calls: string; long: Record<string, string> };
    expect(at("claude-first").calls).toContain(`"--session-id","${SOURCES.uuid4}"`);
    expect(at("claude-first").summary).toContain('["effort_effective","max"]');
    expect(at("claude-resume").calls).toContain('"--resume","aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa"');
    expect(Object.keys(at("claude-inputs").long)).toEqual([`prompt-${SOURCES.compact}-${SOURCES.random2}.md`]);
    expect(at("claude-inputs").calls).toContain("--add-dir");
  }, 300_000);
});

// 名册与交差文件换过的手写场景，两边设同一个覆盖值（pytest 里改过这两样的用例，采样时另照调用当时记下的覆盖值重放，见最后一节）
const CLAUDE_GATE = { role: "gate", adapter: "claude", model: "claude-sonnet-5-5", effort: "high", tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash"],
  allowed_rules: ["Bash(python -m pytest:*)"], timeout: 2400, workspace: "stage" };
const CLAUDE_AUDIT = { role: "audit", adapter: "claude", model: "claude-sonnet-5-5", effort: "max", tools: ["Read", "Grep", "Glob"], timeout: 2400, workspace: "stage" };
const CHANGED = "0".repeat(64);

describe("第 ⑤d2 片：名册与交差文件换过的场景（对应改过全局的用例）", () => {
  it("交差文件被改过（schema、守卫扩展）就不起；claude 工人带写工具时只许写工作目录、shell 回到工作目录；U+2028 藏起来的调用照样作废", () => {
    const init = (tools: string[]) => ({ type: "system", subtype: "init", tools: [...tools, "StructuredOutput"], mcp_servers: [], model: "claude-sonnet-5-5", session_id: "s1" });
    const hidden = { type: "assistant", message: { model: "claude-sonnet-5-5", content: [{ type: "tool_use", id: "w1", name: "Write", input: { file_path: `x${C(0x2028)}y` } }] } };
    const cases = replay({
      "changed-coordinator-schema": { agent: COORDINATOR, shas: { "coordinator.json": CHANGED } },
      "changed-planner-schema": { agent: "planner-opus", key: "T001-1-plan", shas: { "planner.json": CHANGED } },
      "changed-guard": { agent: COORDINATOR, shas: { "guard.ts": CHANGED } },
      "claude-gate-writes": { agent: "gate-sonnet", key: "T001-3-gate-pre", roster: { "gate-sonnet": CLAUDE_GATE }, inputs: true, script: { stdout: b64(stream(init(CLAUDE_GATE.tools))) } },
      "claude-audit-u2028": { agent: "audit-sonnet", key: "T001-4-audit-pre", roster: { "audit-sonnet": CLAUDE_AUDIT }, script: { stdout: b64(stream(init(CLAUDE_AUDIT.tools), hidden)) } },
    });
    const of = (name: string): { summary: string; calls: string } => cases[name] as { summary: string; calls: string };
    for (const name of ["changed-coordinator-schema", "changed-planner-schema", "changed-guard"]) {
      expect(of(name).summary, name).toContain("交差工具的文件被改过");
      expect(of(name).calls, name).toBe("[]");
    }
    expect(of("claude-gate-writes").calls).toContain("acceptEdits");
    expect(of("claude-gate-writes").calls).toContain("CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR");
    expect(of("claude-audit-u2028").summary).toContain("白名单之外的工具");
  }, 300_000);
});

describe("第 ⑤d2 片：真的来源与 claude 的路径", () => {
  it("不注入时用真的来源：回合号是“8 位日期 T 12 位时刻 Z-4 位十六进制”，claude 的新会话号是 uuid4 的形状", () => {
    const turnId = new RegExp(`^${BS}d{8}T${BS}d{12}Z-[0-9a-f]{4}$`, "u");
    const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
    for (const impl of IMPLS) {
      const requests = [build(`real-pi-${impl.name}`, { agent: COORDINATOR }), build(`real-claude-${impl.name}`, { agent: "planner-opus", key: "T001-1-plan" })]
        .map(({ sources: _sources, ...rest }) => rest as ProbeRequest);
      const [pi, claude] = runBatch(impl, requests).map((result) => fromTagged(result["value"] as Tagged) as PyDict);
      const summary = (value: PyDict | undefined): PyDict => value?.get("summary") as PyDict;
      expect(String(summary(pi).get("turn_id")), impl.name).toMatch(turnId);
      expect(String(summary(claude).get("turn_id")), impl.name).toMatch(turnId);
      expect(String(summary(claude).get("session_id")), impl.name).toMatch(uuid4);
    }
  }, 300_000);

  it("claude 的路径：同一目录里同时有 claude.cmd、claude.exe、没扩展名的 claude，两边挑中同一个、扩展名的写法也相同", () => {
    const bin = join(LONG, "bin");
    mkdirSync(bin, { recursive: true });
    for (const name of ["claude.cmd", "claude.exe", "claude"]) writeFileSync(join(bin, name), "");
    const env = { PATH: bin, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    const shownPath = IMPLS.map((impl) => {
      const request = { ...build("claude-which-path", { agent: "planner-opus", key: "T001-1-plan" }), env };
      const value = fromTagged(runBatch(impl, [request])[0]?.["value"] as Tagged) as PyDict;
      return ((value.get("calls") as PyDict[])[0]?.get("cmd") as string[])[0];
    });
    expect(new Set(shownPath).size, JSON.stringify(shownPath)).toBe(1);
    expect(String(shownPath[0]).startsWith(bin)).toBe(true);
  }, 300_000);
});
// --- 输入目录 -----------------------------------------------------------------------------------------------

/** stage_inputs 的现场：本主任务的各阶段目录（另有两个只是前缀相同的）、合同的各版本（另有一个名字相近的）、runs 证据（一个超过 4 MB、
 * 一个联接、一个符号链接、Quizs 执行端的会话库 quizs/session 与 quizs 下别的文件、别处叫 session 的目录），worktree 根目录下这个主任务
 * 留下的旧目录与别的主任务的目录。交回（仓库，worktree 根目录）。 */
function inputsRepo(): { repo: string; worktrees: string } {
  const dir = join(LONG, "inputs-case");
  rmSync(dir, { recursive: true, force: true });
  const repo = join(dir, "repo");
  const worktrees = join(dir, "worktrees");
  const put = (rel: string, content: string | Buffer): void => {
    mkdirSync(join(repo, ...rel.split("/"), ".."), { recursive: true });
    writeFileSync(join(repo, ...rel.split("/")), content);
  };
  put(".agent/dispatch.config.json", JSON.stringify({ worktree_root: worktrees }));
  for (const task of ["T001", "T001-1-plan", "T001-2-contract", "T0010", "T001x"]) {
    put(`.agent/mailbox/tasks/${task}/brief.md`, `# ${task}${LF}`);
    put(`.agent/mailbox/tasks/${task}/state.md`, `断点 ${FACE}${LF}`);
  }
  put(".agent/mailbox/tasks/T001-2-contract/evidence/sub/x.log", "日志");
  for (const name of ["t001-doc.v1.md", "t001-doc.v2.md", "t001-doc.v1.json", "t001-docx.v1.md"]) put(`.agent/plans/${name}`, name);
  put(".agent/runs/t001-doc/attempt-001/run.json", "{}");
  put(".agent/runs/t001-doc/attempt-001/events.jsonl", Buffer.alloc(4 * 1024 * 1024 + 1, 120));
  put(".agent/runs/t001-doc/attempt-001/candidate.patch", "diff");
  // 第 219 轮：会话库不复制（T072 的协调人回合因它冻不了输入）；quizs 下别的文件、别处叫 session 的目录照常复制
  put(".agent/runs/t001-doc/attempt-001/quizs/prompt.md", "提示");
  put(".agent/runs/t001-doc/attempt-001/quizs/session/objects/ab", "对象");
  put(".agent/runs/t001-doc/attempt-001/quizs/session/sessions.sqlite", Buffer.from([0, 1, 2]));
  put(".agent/runs/t001-doc/attempt-001/session/notes.md", "不是会话库");
  put("outside/secret.txt", "不该被复制");
  symlinkSync(join(repo, "outside"), join(repo, ".agent", "runs", "t001-doc", "junction"), "junction");
  symlinkSync(join(repo, "outside", "secret.txt"), join(repo, ".agent", "runs", "t001-doc", "attempt-001", "link.txt"), "file");
  const parent = join(worktrees, "repo-hub-inputs");
  for (const old of ["T001-old", "T002-other"]) {
    mkdirSync(join(parent, old), { recursive: true });
    writeFileSync(join(parent, old, "x.md"), "旧");
    chmodSync(join(parent, old, "x.md"), 0o444);
  }
  return { repo, worktrees };
}

describe("第 ⑤d2 片：只读输入目录", () => {
  it("复制的范围、超过 4 MB 的跳过、链接与联接不跟、会话库不进、只读位、INPUTS.json（CRLF）与 SKIPPED.md、旧目录清掉而别的主任务的不动、删得干净", () => {
    const ts = toTagged(new Map<string, PyValue>([["task", "T001"], ["contract_task", "t001-doc"]]));
    const results = IMPLS.map((impl) => {
      const { repo, worktrees } = inputsRepo();
      const [staged] = runBatch(impl, [{ op: "hub.inputs", repo, ts, key: "T001-1-plan-20261031T120000123456Z-beef" }]);
      const parent = join(worktrees, "repo-hub-inputs");
      const left = ["T001-old", "T002-other"].map((name) => existsSync(join(parent, name)));
      const value = fromTagged(staged?.["value"] as Tagged) as PyDict;
      const [removed] = runBatch(impl, [{ op: "hub.inputs", repo, remove: String(value.get("dir")) }]);
      return { staged: serial(value), left, removed: serial(fromTagged(removed?.["value"] as Tagged)) };
    });
    for (const [index, other] of results.slice(1).entries()) expect(other, IMPLS[index + 1]?.name).toEqual(results[0]);
    expect(results[0]?.left).toEqual([false, true]);
    expect(results[0]?.removed).toBe("false");
    const staged = results[0]?.staged ?? "";
    expect(staged).toContain("events.jsonl");
    expect(staged).not.toContain("secret");
    expect(staged).not.toContain("T0010");
    expect(staged).toContain("attempt-001/quizs/prompt.md");
    expect(staged).toContain("attempt-001/session/notes.md");
    expect(staged).not.toContain("quizs/session");
  }, 300_000);
});
// --- pytest 的场景 ------------------------------------------------------------------------------------------

const TURN_TESTS = [
  "test_a_session_cut_short_mid_tool_call_is_not_continued",
  "test_turn_runner_reports_when_the_rate_limit_lifts",
  "test_session_ids_change_on_a_fresh_restart",
  "test_turn_cost_is_this_turn_not_the_session_total",
  "test_claude_resumes_the_named_session_of_an_interrupted_turn",
  "test_claude_workers_read_the_inputs_and_write_only_their_worktree",
  "test_planner_may_only_run_npm_view",
  "test_turn_with_api_error_says_so",
  "test_claude_workers_return_to_the_workspace_after_each_command",
  "test_pi_workers_run_their_rostered_model_and_tools",
  "test_pi_workers_may_not_write_outside_their_worktree",
  "test_pi_workers_load_the_guard_with_the_kernel_roots",
  "test_a_throttled_pi_turn_is_held_with_a_growing_backoff",
  "test_a_throttled_pi_turn_waits_for_the_reset_time_in_the_error",
  "test_transient_interface_errors_are_held_three_times_then_go_to_the_owner", // 第 158 轮：超时、5xx、Cloudflare 的 403 扣信退避，第 4 次交给站主
  "test_overloaded_interface_errors_are_held_five_times_then_go_to_the_owner", // 第 179 轮：529 与 overloaded 单独一类，扣 5 次、最长一小时
  "test_handing_an_interface_error_to_the_owner_starts_the_count_again", // 第 179 轮：交给站主时计数清零（限流、临时报错、过载）
  "test_a_quizs_turn_reads_a_frozen_snapshot_and_hands_in_a_json_block",
  "test_a_quizs_overload_is_held_as_an_overload_not_a_rate_limit", // 第 181 轮：Quizs 回报的 overloaded_error 归过载一类，不按限流扣
  "test_a_quizs_upstream_connection_error_is_held_as_a_transient", // 第 202 轮：Quizs 回报的 UPSTREAM_CONNECTION 归临时报错一类，扣 3 次再交站主
  "test_a_plain_quizs_upstream_error_is_held_as_a_transient", // 第 225 轮：单纯的 UPSTREAM 也归这一类，扣 3 次再交站主；带原因的、排队超时、给了解除时刻的、pi 上同样字样的照旧
  "test_a_quizs_turn_cut_off_at_its_time_limit_says_so_instead_of_an_interface_error", // 第 229 轮：跑满时限的取消写“回合时限用尽”，读不出数照旧
  "test_a_gate_turn_on_quizs_stopped_by_a_commands_output_says_so", // 第 229 轮：门禁的命令输出超限写“命令输出超过上限”
  "test_claude_turns_record_their_tokens_under_the_pi_keys", // 第 229 轮（候选 #106）：claude 回合的 usage 照 pi 的键名记
  "test_a_queue_timeout_held_by_gone_workers_falls_back_for_an_hour", // 第 204 轮：排队超时问 Quizs 名额被谁占着，被已退出的堵住就歇一小时、走替补
  "test_a_quizs_role_falls_back_to_pi_when_its_certificate_runs_out",
  "test_quizs_repository_view_for_reading_posts", // 第 156 轮：合同端在 quizs 上读工作目录冻成的整棵树（三边算出的树要一样）
  "test_a_bound_quizs_post_marks_its_provider_down_and_falls_back", // 第 156 轮：配置里绑到 quizs 的岗位按提供方记标记、退回替补
  "test_a_quizs_turn_without_the_fenced_plan_gets_no_final_schema_and_notes_its_stream", // 第 175 轮：别的 plan 不给 --final-schema，Quizs 当场退回的记录与读不出的行数进 warnings
  "test_the_gate_on_quizs_writes_in_its_live_worktree_and_reads_the_inputs_by_root", // 第 198 轮：门禁在 quizs 上走工作区模式（命令档案、两份上限、缓存根、不冻快照）
  "test_a_turn_whose_stream_hides_a_call_behind_u2028_is_voided",
  "test_stage_inputs_copies_this_tasks_mailbox_contracts_and_evidence_read_only",
  "test_the_runner_keeps_the_listing_and_writes_long_prompts_into_the_inputs",
  "test_stage_inputs_does_not_follow_directory_links_or_junctions",
  "test_stage_inputs_clears_this_tasks_leftover_directories",
  "test_stage_inputs_leaves_out_the_quizs_session_store", // 第 219 轮：执行端的会话库 <attempt>/quizs/session 不复制
  "test_a_coordinator_turn_hands_in_through_deliver",
  "test_an_audit_turn_hands_in_through_deliver",
  "test_a_gate_turn_hands_in_through_deliver",
  "test_a_contract_turn_hands_in_through_deliver",
  "test_a_changed_planner_schema_stops_the_claude_turn",
  "test_the_planner_hands_in_through_claude_json_schema",
  "test_no_deliver_or_a_bad_one_is_an_invalid_output",
  "test_a_delivery_the_kernel_cannot_read_is_an_interface_error",
  "test_a_changed_delivery_file_stops_the_turn",
  "test_an_audit_turn_takes_english_keys_and_a_refused_turn_says_why", // 第 169 轮：英文键收成中文、退回的说法、被挡下不写 schema
  "test_the_contract_quizs_turn_in_its_live_worktree_gets_the_draft_tools", // 第 241 轮：合同端在 quizs 的工作区模式多 edit、write；当场重交那一回合照 turn_limit
];

/** 调 stage_inputs 的用例：只调它的四条，与 TurnRunner 用例里先调它的那一条。 */
const STAGE_TESTS = [
  "test_stage_inputs_clears_this_tasks_leftover_directories",
  "test_stage_inputs_copies_this_tasks_mailbox_contracts_and_evidence_read_only",
  "test_stage_inputs_does_not_follow_directory_links_or_junctions",
  "test_stage_inputs_leaves_out_the_quizs_session_store",
  "test_the_runner_keeps_the_listing_and_writes_long_prompts_into_the_inputs",
];

/**
 * 记下的一次调用照当时的样子交给探针：快照放回原位置（链接与联接照记下的重建）。TurnRunner 照记下的回放脚本、来源、home，以及调用当时
 * 名册与交差文件哈希的覆盖值（用例里 monkeypatch.setitem 改过的）；stage_inputs 照记下的 worktree 根目录与 INPUT_FILE_LIMIT（inputs_fixture 换过的）。
 */
function sampled(item: PyDict): ProbeRequest {
  const repo = String(item.get("repo"));
  // 第 156 轮：记下时连 .git 一起拍的（工作目录自己是 git 仓库），放回时照样带上（TS 的放回本来就整份照拷）
  const restore = { from: String(item.get("snapshot")), to: repo, links: item.get("links"), git: item.get("git") === true };
  if (item.get("fn") === "stage_inputs") {
    return { op: "hub.inputs", repo, restore, ts: toTagged(item.get("ts") as PyValue), key: String(item.get("key")),
      worktree_root: String(item.get("worktree_root")), input_file_limit: Number(item.get("input_file_limit")) };
  }
  const sources = item.get("sources") as PyDict;
  const overrides = JSON.parse(String(item.get("overrides"))) as { roster: Record<string, unknown>; delivery_sha256: Record<string, string> };
  return {
    op: "hub.turn", repo, restore, args: (item.get("args") as PyValue[]).map((arg) => toTagged(arg)), script: toTagged(item.get("script") as PyValue),
    // 第 137、141 轮：quizs 回合的命令与真实请求的三份文件取 QUIZS_* 环境变量，采样时记下用例设的那几个
    home: String(item.get("home")),
    env: { ...piCmd("ok"), ...Object.fromEntries([...((item.get("quizs_env") as PyDict | null) ?? new Map())].map(([name, value]) => [String(name), String(value)])) },
    roster: overrides.roster, delivery_sha256: overrides.delivery_sha256,
    sources: { compact: String(sources.get("compact")), random2: String(sources.get("random2")), uuid4: String(sources.get("uuid4")), seconds: Number(sources.get("seconds")) },
    // 第 241 轮：当场重交那一回合的时限（记下时没有这个键或是 None 的照旧不设）
    ...(typeof item.get("turn_limit") === "bigint" ? { turn_limit: Number(item.get("turn_limit")) } : {}),
  };
}

/** 比的那一份：TurnRunner 照 shown；stage_inputs 的产物整份写成文字（只读位、sha256、INPUTS.json 与 SKIPPED.md 的字节、上一层剩下的目录）。 */
const view = (item: PyDict, result: ProbeResult): unknown =>
  item.get("fn") !== "stage_inputs" ? shown(result) : result.ok ? serial(fromTagged(result["value"] as Tagged)) : result;

describe("第 ⑤d2 片：pytest 的场景（样例只有 tests/test_kit_hub.py 这一个来源）", () => {
  it("记下的 TurnRunner.run 与 stage_inputs 三边在调用当时的目录里重放：先比 Python 重放与当时的结果，再比三边", () => {
    const tmp = join(ROOT, "samples");
    mkdirSync(tmp, { recursive: true });
    // 采样与重放都用假 pi（设计稿第 3 节）：采样时 --help 的探测被 autouse 夹具换成全认，pi 不起；重放时两边去探假 pi 的 --help
    const recorded = runBatch(PYTHON_IMPL, [{ op: "hub.audit_samples", tests: TURN_TESTS, functions: ["TurnRunner.run", "stage_inputs"], tmp, env: piCmd("ok") }])[0];
    expect(recorded?.ok, JSON.stringify(recorded).slice(0, 2000)).toBe(true);
    const value = fromTagged(recorded?.["value"] as Tagged) as PyDict;
    expect(value.get("skipped")).toEqual([]);
    const calls = value.get("calls") as PyDict[];
    const testOf = (item: PyDict): string => String(item.get("test"));
    expect(new Set(calls.filter((item) => item.get("fn") === "TurnRunner.run").map(testOf)).size, "记到 TurnRunner.run 的用例").toBeGreaterThanOrEqual(30); // 第 158 轮：加了临时报错扣信那一条
    expect(missingOf(calls.filter((item) => item.get("fn") === "stage_inputs").map(testOf), STAGE_TESTS), "记到 stage_inputs 的用例：名单里没记到的").toEqual([]);
    const replayed = calls.filter((item) => item.get("fn") === "stage_inputs" || item.has("script"));
    // 记下的 pi 命令都以假 pi 开头（采样当时设了 PI_DISPATCH_PI_CMD）：以后改了采样，也不会悄悄又起本机的 pi
    const fake = JSON.parse(piCmd("ok")["PI_DISPATCH_PI_CMD"] as string) as string[];
    const piHeads = replayed.filter((item) => item.get("fn") === "TurnRunner.run").flatMap((item) => {
      const agent = String((item.get("args") as PyValue[])[0]);
      const roster = (JSON.parse(String(item.get("overrides"))) as { roster: Record<string, { adapter?: string }> }).roster;
      const back = JSON.parse(String(item.get("result"))) as ProbeResult;
      if (!back.ok) return [];
      const value = fromTagged(back["value"] as Tagged) as PyDict;
      // 第 145 轮：协调人的名册是 quizs，没设 quizs 的文件时退回 pi（摘要里记 quizs_fallback），那一回合起的是 pi
      const adapter = String((roster[agent] ?? ROSTER[agent])?.adapter);
      if (adapter === "claude" || (adapter === "quizs" && !(value.get("summary") as PyDict).has("quizs_fallback"))) return [];
      return (value.get("calls") as PyDict[]).map((call) => JSON.stringify((call.get("cmd") as string[]).slice(0, fake.length)));
    });
    // 第 145 轮：退回 pi 的协调人回合也算（证书退回的用例多 3 条）；第 148 轮：live plan 读不出又多 1 条；第 150 轮：quizs 刚才没起来、歇着时又多 1 条
    expect(piHeads.length, "记下的 pi 命令").toBeGreaterThanOrEqual(58); // 第 156 轮：绑在配置里的合同端退回替补又多 1 条；第 158 轮：临时报错那一条跑 10 个 pi 回合
    expect(piHeads.filter((head) => head !== JSON.stringify(fake)), "不以假 pi 开头的 pi 命令").toEqual([]);
    const label = (item: PyDict, at: number): string => `${testOf(item)}（第 ${at} 条记录，${String(item.get("fn"))}）`;
    const [python, ...others] = IMPLS.map((impl) => runBatch(impl, replayed.map(sampled)).map((result, at) => view(replayed[at] as PyDict, result)));
    const drifted = replayed.flatMap((item, at) =>
      JSON.stringify(view(item, JSON.parse(String(item.get("result"))) as ProbeResult)) === JSON.stringify(python?.[at]) ? [] : [label(item, at)]);
    expect(drifted, "当时的结果与 Python 重放").toEqual([]);
    for (const [index, other] of others.entries()) {
      replayed.forEach((item, at) => expect(other[at], `${IMPLS[index + 1]?.name} 在 ${label(item, at)}`).toEqual(python?.[at]));
    }
  }, 900_000);
});

describe("第 ⑤ 步切换（一）：回合记下的 hub_impl", () => {
  // 三边逐字比的场景里 TS 的探针照 Python 写 "python"（ts_probe 的 runOne）；这一条请求带 hub_impl: "default"，各边用自己的值，各开一个探针进程
  it("result.json、turn.finished 与交回的 summary：Python 写 python，Node、Bun 写 ts", () => {
    const setup: Setup = { agent: COORDINATOR, script: { stdout: b64(stream(...delivers([{ letters: [], state: "一" }, false]), piDone(COORDINATOR))) } };
    const text = (item: PyValue | undefined): string => Buffer.from(item as string, "base64").toString("utf8");
    const seen = IMPLS.map((impl) => {
      const result = runBatch(impl, [{ ...build("hub-impl", setup), hub_impl: "default" }], REPLAY_TIMEOUT)[0] as ProbeResult;
      expect(result.ok, `${impl.name}：${JSON.stringify(result).slice(0, 300)}`).toBe(true);
      const value = fromTagged(result["value"] as Tagged) as PyDict;
      const record = JSON.parse(text((value.get("files") as PyDict).get("result.json"))) as Record<string, unknown>;
      const finished = text(value.get("ledger")).split(LF).filter(Boolean).map((row) => JSON.parse(row) as Record<string, unknown>)
        .filter((event) => event["event"] === "turn.finished").map((event) => event["hub_impl"]);
      return [(value.get("summary") as PyDict).get("hub_impl"), record["hub_impl"], finished];
    });
    expect(seen).toEqual([["python", "python", ["python"]], ["ts", "ts", ["ts"]], ["ts", "ts", ["ts"]]]);
  }, 600_000);
});

describe("第 154 轮：回合按配置中心里的岗位绑定起", () => {
  it("合同端绑了 profile：命令行、要求的模型与 binding_profile 跟着绑定；没绑的岗位与校验不过的配置照名册", () => {
    const config = (hubRoles: unknown): string => JSON.stringify({
      runtimes: { pi: { adapter: "pi" } },
      profiles: { "pi-glm": { runtime: "pi", model: { provider: "zhipu", id: "glm-x" }, options: { thinking: "low" } } },
      hub_roles: hubRoles,
    });
    const put = (text: string) => (repo: string): void => writeFileSync(join(repo, ".agent", "dispatch.config.json"), text);
    const boundDone = { type: "message_end", message: { role: "assistant", provider: "zhipu", model: "glm-x", stopReason: "toolUse", content: [] } };
    const shownCases = replay({
      "bound-contract": { agent: "contract-glm", key: "T001-2-contract", script: { stdout: b64(stream(boundDone)) }, prepare: put(config({ contract: { profile: "pi-glm" } })) },
      "bound-other-post": { agent: "audit-sonnet", key: "T001-4-audit-pre", script: { stdout: b64(stream(piDone("audit-sonnet"))) }, prepare: put(config({ contract: { profile: "pi-glm" } })) },
      "bound-refused-config": { agent: "contract-glm", key: "T001-2-contract", script: { stdout: b64(stream(piDone("contract-glm"))) }, prepare: put(config({ contract: { profile: "nope" } })) },
      // 配置不是合法 JSON：两边都照空配置、照名册把回合跑完（TS 原来在这里直接抛错）
      "bound-notjson-config": { agent: "contract-glm", key: "T001-2-contract", script: { stdout: b64(stream(piDone("contract-glm"))) }, prepare: put("{不是 JSON") },
    });
    const of = (name: string): { summary: string; calls: string } => shownCases[name] as { summary: string; calls: string };
    expect(of("bound-contract").calls).toContain('"--provider","zhipu","--model","glm-x","--thinking","low"');
    expect(of("bound-contract").summary).toContain('["binding_profile","pi-glm"]');
    expect(of("bound-contract").summary).toContain('["model_requested","glm-x"]');
    expect(of("bound-other-post").summary).toContain('["binding_profile",null]');
    expect(of("bound-other-post").calls).toContain(`"--model","${ROSTER["audit-sonnet"]?.model}"`);
    expect(of("bound-refused-config").summary).toContain('["binding_profile",null]');
    expect(of("bound-refused-config").calls).toContain(`"--model","${ROSTER["contract-glm"]?.model}"`);
    expect(of("bound-notjson-config").summary).toContain('["binding_profile",null]');
    expect(of("bound-notjson-config").calls).toContain(`"--model","${ROSTER["contract-glm"]?.model}"`);
  }, 300_000);
});

describe("第 229 轮：quizs 回合撞上这一回合的预算（手写）", () => {
  it("合同端在 quizs 上跑满时限被取消：output_error 写“回合时限用尽”、交回 budget_stop；没跑满、plan 的值读不出、命令输出超限却没有 output-limits.json 的照旧", () => {
    const fake = join(LONG, "fake_quizs_229.py");
    writeFileSync(fake, ["import json", "print(json.dumps({'manifest_ref': 'a' * 64, 'files': 1, 'bytes': 6, 'skipped': []}))", ""].join(LF));
    // 信箱里 minimax 的三份 live 文件（plan 的 turn_timeout_ms 照给的写）；合同端在 quizs 上读工作目录冻成的整棵树，工作目录要是 git 仓库
    const live = (timeout: unknown) => (repo: string, workspace: string): void => {
      const dir = join(repo, ".agent", "mailbox", "quizs-live", "minimax");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "plan.json"), JSON.stringify({ plan_id: "tt-minimax-1", turn_timeout_ms: timeout }));
      writeFileSync(join(dir, "profile.json"), JSON.stringify({ id: "minimax-m-plan" }));
      writeFileSync(join(dir, "qualification.json"), JSON.stringify({ expires_at_ms: 9_000_000_000_000 }));
      expect(spawnSync("git", ["init", "-q", workspace], { windowsHide: true }).status).toBe(0);
    };
    const events = (errorClass: string): string => b64(stream({ type: "init", tools: ["find", "grep", "ls", "read"].map((name) => ({ name })) },
      { type: "tool_call", name: "read" }, { type: "tool_call", name: "grep" },
      { type: "result", exit_code: 5, error_class: errorClass, actual_model: "MiniMax-M3.1-Flash", usage: null,
        thinking: { requested: "high", mapped: "high", effective: null }, final_text: "", error_details: { cancel_source: "deadline" } }));
    const roster = { "contract-glm": { ...(ROSTER["contract-glm"] as object), adapter: "quizs", provider: "minimax" } };
    const setup = (errorClass: string, wall: number, timeout: unknown): Setup => ({
      agent: "contract-glm", key: "T001-2-contract", inputs: true, roster, env: { QUIZS_CMD: JSON.stringify([PYTHON, fake]) },
      script: { stdout: events(errorClass), exit_code: 5, wall_seconds: wall }, prepare: live(timeout),
    });
    const cases = replay({
      "budget-time": setup("CANCELLED", 2393.251, 2400000),
      "budget-short": setup("CANCELLED", 2279.9, 2400000),
      "budget-text-plan": setup("CANCELLED", 2393.251, "2400000"),
      "budget-output-no-limits": setup("OUTPUT_BUDGET_EXCEEDED", 2393.251, 2400000),
    });
    const summary = (name: string): string => (cases[name] as { summary: string }).summary;
    expect(summary("budget-time")).toContain('["output_error","回合时限用尽：跑了 2393 秒，上限 2400 秒（这一回合的预算，不是模型接口报错）；quizs 退出码 5（CANCELLED）"]');
    expect(summary("budget-time")).toContain('["budget_stop",["<dict>",["kind","timeout"],["reason","回合时限用尽：跑了 2393 秒，上限 2400 秒"]');
    expect(summary("budget-time")).toContain('"跑了 2393 秒，工具调用 2 次（read 1、grep 1），模型输出没有回报"');
    for (const name of ["budget-short", "budget-text-plan", "budget-output-no-limits"]) {
      expect(summary(name), name).toContain('["output_error","模型接口报错（环境问题，不是工人的输出问题）：quizs 退出码 5（');
      expect(summary(name), name).not.toContain("budget_stop");
    }
  }, 300_000);

  it("候选 #106：claude 回合的 usage 照 pi 的键名记（取 result 帧的 usage，不看整个会话累计的 modelUsage）；没回报 input_tokens 时记 null", () => {
    const spec = ROSTER["planner-opus"];
    const init = { type: "system", subtype: "init", tools: [...(spec?.tools ?? []), "StructuredOutput"], mcp_servers: [], model: spec?.model, session_id: "s1" };
    const good = { letter: LETTER, report: "出处", state: "", external_facts: [] };
    const use = { type: "assistant", message: { model: spec?.model, content: [{ type: "tool_use", id: "u1", name: "StructuredOutput", input: good }] } };
    const result = (usage: unknown): unknown => ({ type: "result", result: "", structured_output: good, total_cost_usd: 2.5, usage,
      modelUsage: { [String(spec?.model)]: { inputTokens: 999, outputTokens: 99999 } } });
    const real = { input_tokens: 46, cache_creation_input_tokens: 111693, cache_read_input_tokens: 1642911, output_tokens: 34428,
      output_tokens_details: { thinking_tokens: 20024 } };
    const cases = replay({
      "claude-usage": { agent: "planner-opus", key: "T001-1-plan", script: { stdout: b64(stream(init, use, result(real))) } },
      "claude-usage-partial": { agent: "planner-opus", key: "T001-1-plan", script: { stdout: b64(stream(init, use, result({ output_tokens: 5 }))) } },
    });
    const summary = (name: string): string => (cases[name] as { summary: string }).summary;
    expect(summary("claude-usage")).toContain('["usage",["<dict>",["input","46n"],["cacheRead","1642911n"],["cacheWrite","111693n"],["output","34428n"]]]');
    expect(summary("claude-usage")).toContain('["thinking_tokens","20024n"]');
    expect(summary("claude-usage-partial")).toContain('["usage",null]');
  }, 300_000);
});

describe("第 230 轮：门禁回合的命令原始输出上限放到 4 MiB（手写）", () => {
  it("门禁在 quizs 上走工作区模式：回合目录里的 output-limits.json 三边都写 raw_bytes 4194304（与执行端相同），一条命令超过它时阻塞的说法照它写；Quizs 收得下", () => {
    // Quizs 起回合时核 ceil(raw/3)*4+4096 不超过这一回合的 max_object_bytes（command-output.ts 的 validateOutputLimits），内核给门禁的 --max-object-bytes 是 8388608
    const objectBytes = Number(Object.fromEntries(QUIZS_WORKTREE_BUDGETS)["--max-object-bytes"]);
    expect([QUIZS_OUTPUT_LIMITS, Math.ceil(Number(QUIZS_OUTPUT_LIMITS["raw_bytes"]) / 3) * 4 + 4096, objectBytes])
      .toEqual([{ raw_bytes: 4194304, summary_bytes: 4096, envelope_bytes: 8192 }, 5596504, 8388608]);
    // 假的 Quizs 源码树：QUIZS_CMD 指向它的源码入口，原生组件从那里推出（dist/native 里两个 exe 在就算，同 test_kit_hub 那一条）
    const quizs = join(LONG, "quizs230");
    const main = join(quizs, "ts", "packages", "quizs", "cli", "src", "main.ts");
    mkdirSync(join(main, ".."), { recursive: true });
    writeFileSync(main, "// fake");
    mkdirSync(join(quizs, "dist", "native"), { recursive: true });
    for (const name of QUIZS_NATIVE_FILES) writeFileSync(join(quizs, "dist", "native", name), "");
    const live = (repo: string, workspace: string): void => {
      const dir = join(repo, ".agent", "mailbox", "quizs-live", "glm");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "plan.json"), JSON.stringify({ plan_id: "tt-glm-1", final_response_policy: "fenced_json_final_once_v1", turn_timeout_ms: 2400000 }));
      writeFileSync(join(dir, "profile.json"), JSON.stringify({ id: "glm-coding-plan" }));
      writeFileSync(join(dir, "qualification.json"), JSON.stringify({ expires_at_ms: 9_000_000_000_000 }));
      expect(spawnSync("git", ["init", "-q", workspace], { windowsHide: true }).status).toBe(0);
    };
    const usage = { total_input: 687131, cache_read: 585216, cache_write: null, output: 32073, reasoning: 28895 };
    const events = b64(stream({ type: "tool_call", name: "read" }, { type: "tool_call", name: "bash" },
      { type: "result", exit_code: 5, error_class: "OUTPUT_BUDGET_EXCEEDED", actual_model: "glm-5.4", usage, final_text: "", error_details: {
        cancel_source: "budget_controller", cancel_reason: "OUTPUT_BUDGET_EXCEEDED", call_id: "call_1", output_ref: "f".repeat(64), isolation_state: "restored" } }));
    const cases = replay({
      "gate-output-limit": { agent: "gate-sonnet", key: "T001-3-gate-pre", inputs: true, roster: { "gate-sonnet": { ...(ROSTER["gate-sonnet"] as object), adapter: "quizs", provider: "glm" } },
        env: { QUIZS_CMD: JSON.stringify([PYTHON, main]) }, script: { stdout: events, exit_code: 5, wall_seconds: 512.024 }, prepare: live },
    });
    const turn = cases["gate-output-limit"] as { summary: string; files: Record<string, string | null> };
    expect(JSON.parse(String(turn.files["output-limits.json"]))).toEqual({ raw_bytes: 4194304, summary_bytes: 4096, envelope_bytes: 8192 });
    expect(turn.summary).toContain('["reason","命令输出超过上限：一条命令的原始输出超过 4194304 字节，Quizs 结束了回合（本回合模型输出 32073 token）"]');
  }, 300_000);
});
