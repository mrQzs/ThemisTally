// 第 211 轮（执行端迁 Quizs 阶段 D3）：Quizs 版执行说明（render_quizs_instruction）、自检包装（quizs_self_check）、安装类检查的识别
// （quizs_install_check）与 system.md（quizs_system_md）的契约。每条先由 Python 回答，Node、Bun 逐字一致（run-pre 的做法：手写的边界加
// 按种子拼的组合）；再对着 Python 的结果核关键事实，并照 Quizs 起 python 的旗标把一个自检包装真的跑一遍。特殊字符用 ch() 拼，不写转义。
import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loads } from "@themis/base/pyjson";
import {
  QUIZS_EXEC_COMMAND_DENIALS,
  QUIZS_EXEC_FORMAT_RECOVERIES,
  QUIZS_EXEC_RAW_OUTPUT_BYTES,
  QUIZS_INSTALL_COMMANDS,
  QUIZS_INSTALL_NOTE,
  QUIZS_INSTALL_PROGRAMS,
  QUIZS_SYSTEM_MAX_BYTES,
} from "@themis/dispatcher/instruction-quizs";
import { afterAll, describe, expect, it } from "vitest";
import { toTagged } from "../src/tagged.ts";
import { REPO, type ProbeRequest, type ProbeResult, prng, removeDir, runAgreeing, scratchDir } from "./harness.ts";

const ch = (...codes: number[]): string => String.fromCodePoint(...codes);
const LF = ch(10);
const CR = ch(13);
const CRLF = CR + LF;
const TAB = ch(9);
const BS = ch(92);
const BT = ch(96);
const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const ROOT = realpathSync.native(scratchDir("instruction-quizs"));
afterAll(() => removeDir(ROOT));

const tag = (value: unknown): unknown => toTagged(loads(JSON.stringify(value)));
const quizs = (fn: string, fields: Record<string, unknown> = {}): ProbeRequest => ({ op: "run.quizs", fn, ...fields });

function agree(requests: readonly ProbeRequest[]): ProbeResult[] {
  const { python, mismatches } = runAgreeing(requests);
  expect(mismatches.slice(0, 3), `共 ${mismatches.length} 条不一致`).toEqual([]);
  return python;
}

function put(file: string, data: string | Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

// --- 语料 ------------------------------------------------------------------------------------------

const V01 = { id: "V01", argv: ["python", "-m", "pytest", "tests", "-q"], cwd: ".", timeout_seconds: 300, required: true, expected_exit_code: 0, expect_on_base: "fail" };
const V02 = {
  id: "V02",
  argv: ["node", "node_modules/vitest/vitest.mjs", "run", "a b.test.ts", 'say "hi"', "it's", `tail${BS}`, "中文", ""],
  cwd: "ts",
  env: { NODE_ENV: "test", A_KEY: "x y", Q: "it's" },
  timeout_seconds: 120,
  required: false,
  expected_exit_code: 2,
  expect_on_base: "pass",
};
// 安装依赖的检查：ThemisTally 合同里实际出现过的写法（npm ci、bun install、npm --prefix 目录 ci）加大小写与扩展名
const INSTALLS = [
  { id: "S01", argv: ["npm", "ci", "--no-audit"], cwd: "desktop/web", timeout_seconds: 900 },
  { id: "S02", argv: ["bun", "install", "--frozen-lockfile"], cwd: "ts", timeout_seconds: 600 },
  { id: "S03", argv: ["npm", "--prefix", "desktop/web", "ci"], timeout_seconds: 900 },
  { id: "S04", argv: ["NPM.CMD", "install"], timeout_seconds: 60 },
  { id: "S05", argv: ["yarn", "i"], timeout_seconds: 60 },
  { id: "S06", argv: ["pnpm.exe", "install", "--frozen-lockfile"], timeout_seconds: 60 },
];
const OTHERS = [
  { id: "N01", argv: ["npm", "test", "--", "install"], cwd: "desktop/web", timeout_seconds: 600 },
  { id: "N02", argv: ["npm", "run", "build"], cwd: "desktop/web", timeout_seconds: 600 },
  { id: "N03", argv: ["npx", "install"], timeout_seconds: 60 },
  { id: "N04", argv: ["bun", "x", "vitest", "run"], cwd: "ts", timeout_seconds: 600 },
  { id: "N05", argv: ["npm.bat", "ci"], timeout_seconds: 60 },
  { id: "N06", argv: ["npm"], timeout_seconds: 60 },
  { id: "N07", argv: ["git", "install"], timeout_seconds: 60 },
];
const SCOPE = { allowed_modified_files: ["src/a.ts"], allowed_new_files: ["src/new.ts"], allowed_deleted_files: [], forbidden_paths: ["secrets/"], dependency_changes: "forbidden" };
const META = { task_id: "t1", plan_version: 2, attempt_id: "t1.v2.a003", worktree: "C:/wt/{base}{timeout}/x", base_sha: "0123456789abcdef0123456789abcdef01234567" };
const ALL_TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"];
const TOOLS = [ALL_TOOLS, ["read", "edit"], ["bash"], []];
const ACTIONS = [["local_edit", "local_test"], ["local_edit"], ["local_edit", "local_test", "local_commit"]];
const CHECK_SETS = [[], [V01], [V01, V02, INSTALLS[0], INSTALLS[2]], [...INSTALLS, ...OTHERS]];
const DODS = [[], [{ id: "D01", text: "a" }, { text: "没有 id" }], [{ id: "D01" }, { id: "D02" }]];
const SETUPS: unknown[] = [[], [{ id: "S01", argv: ["npm", "ci"], cwd: ".", passed: true, exit_code: 0 }], null];
const MEASURED: unknown[] = [null, { V01: 12 }, { V01: 600, V02: 905, S01: 700 }];
const RESERVES = [600000, 300000, 90000, 60001, 60000, 1, 0];

function contractOf(actions: unknown, checks: unknown, dod: unknown): unknown {
  return { scope: SCOPE, authorization: { executor: actions }, checks, definition_of_done: dod };
}

interface RenderCase {
  readonly tools?: unknown;
  readonly actions?: unknown;
  readonly checks?: unknown;
  readonly dod?: unknown;
  readonly setup?: unknown;
  readonly measured?: unknown;
  readonly reserve?: number;
  readonly extra?: string[];
  readonly meta?: unknown;
  readonly timeout?: number;
  readonly previous?: string;
}

/** render 的请求字段（pi 的 run.call 也收这几项，结构对照用）。 */
function renderFields(spec: RenderCase): Record<string, unknown> {
  return {
    meta: tag(spec.meta ?? META),
    contract: tag(contractOf(spec.actions ?? ACTIONS[0], spec.checks ?? [V01], spec.dod ?? DODS[2])),
    executor: tag({ tools: spec.tools ?? ALL_TOOLS }),
    timeout: tag(spec.timeout ?? 1740),
    extra: spec.extra ?? [],
    setup: spec.setup === null ? null : tag(spec.setup ?? []),
    measured: spec.measured == null ? null : tag(spec.measured),
  };
}

const render = (spec: RenderCase = {}): ProbeRequest => quizs("render", { ...renderFields(spec), reserve_ms: tag(spec.reserve ?? 600000), previous: spec.previous ?? "" });

/** 以 start 开头的那一行之后的一行（找不到那一行时是 undefined）。 */
function lineAfter(text: string, start: string): string | undefined {
  const lines = text.split(LF);
  const index = lines.findIndex((line) => line.startsWith(start));
  return index < 0 ? undefined : lines[index + 1];
}

/** 机器合同摘要里这条检查下面那一行自检照抄的 bash argv（反引号里的 JSON 解析出来）。 */
function wrapperOf(text: string, id: string): string[] {
  const line = lineAfter(text, `  - ${id}`) ?? "";
  return JSON.parse(line.slice(line.indexOf(BT) + 1, line.lastIndexOf(BT))) as string[];
}

// --- 执行说明 ---------------------------------------------------------------------------------------

describe("Quizs 版执行说明", () => {
  it("常量与 pi_dispatch 逐项相同（起进程的旗标也要用这几个上限，说明里的“4 MiB”核不出 4194304 与 4194305 的差别）", () => {
    const ts = { QUIZS_EXEC_COMMAND_DENIALS, QUIZS_EXEC_FORMAT_RECOVERIES, QUIZS_EXEC_RAW_OUTPUT_BYTES, QUIZS_INSTALL_PROGRAMS, QUIZS_INSTALL_COMMANDS, QUIZS_INSTALL_NOTE, QUIZS_SYSTEM_MAX_BYTES };
    const program = [
      "import json, sys",
      `sys.path.insert(0, ${JSON.stringify(join(REPO, "scripts"))})`,
      "import pi_dispatch as pd",
      `print(json.dumps({name: getattr(pd, name) for name in ${JSON.stringify(Object.keys(ts))}}))`,
    ].join(LF);
    const done = spawnSync(PYTHON, ["-c", program], { encoding: "utf8" });
    expect(done.status, done.stderr).toBe(0);
    expect(JSON.parse(done.stdout)).toEqual(ts);
  });

  it("render_quizs_instruction：工具、授权、检查、DoD、setup、实测用时与收回工具的分钟数的组合，三边逐字一致", () => {
    const random = prng(21101);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
    const requests: ProbeRequest[] = [];
    for (const tools of TOOLS) for (const actions of ACTIONS) requests.push(render({ tools, actions, checks: CHECK_SETS[2], measured: { V01: 12 } }));
    for (const reserve of RESERVES) requests.push(render({ reserve }));
    for (let index = 0; index < 60; index += 1) {
      requests.push(
        render({
          tools: pick(TOOLS),
          actions: pick(ACTIONS),
          checks: pick(CHECK_SETS),
          dod: pick(DODS),
          setup: pick(SETUPS),
          measured: pick(MEASURED),
          reserve: pick(RESERVES),
          extra: pick([[], [".agent/", "ts/"]]),
          timeout: pick([1, 60, 1740, 86400]),
        }),
      );
    }
    // 填进去的值里有花括号与占位符的名字（连同 Quizs 版新加的 {reserve_minutes}）：不再替换
    requests.push(render({ meta: { ...META, task_id: "{reserve_minutes}", attempt_id: "{task_id}{{x}}" } }));
    requests.push(render({ checks: [{ ...V01, id: "{reserve_minutes}" }], dod: [{ id: "{machine_summary}" }] }));
    // 上一次 attempt 被截断的那一段照 pi 的位置放
    requests.push(render({ previous: LF + "## 上一次 attempt（attempt-000）" + LF + "- x" + LF }));
    const python = agree(requests);
    expect(python.every((result) => result.ok)).toBe(true);
  });

  it("坏输入照 Python 崩：DoD 的 id 不是字符串、检查缺时限、检查不是 dict、缺 argv", () => {
    const python = agree([
      render({ dod: [{ id: 1 }] }),
      render({ checks: [{ id: "V09", argv: ["python"] }] }),
      quizs("self_check", { check: tag({ id: "V09", argv: ["python"] }) }),
      quizs("self_check", { check: tag("V01") }),
      quizs("install", { check: tag({ id: "V09" }) }),
    ]);
    expect(python.map((result) => result.error)).toEqual(["TypeError", "KeyError", "KeyError", "AttributeError", "KeyError"]);
  });

  it("关键事实：开头、取时钟、收回工具的分钟数、这一轮的工具、不提交、恰好一个 json 代码块、安装类检查与自检包装", () => {
    const checks = [V01, V02, ...INSTALLS, OTHERS[0]];
    const [full = "", ninety = "", minute = "", noTest = "", long = ""] = agree([
      render({ actions: ACTIONS[2], checks, measured: { V01: 12 } }),
      render({ reserve: 90000 }),
      render({ reserve: 60000 }),
      render({ actions: ACTIONS[1], checks }),
      render({ checks: [V01, INSTALLS[0]], measured: { V01: 600, S01: 900 } }),
    ]).map((result) => String(result["value"]));
    expect(full).toContain("你是本任务的执行器，在 Quizs 的工作区模式下运行。这条消息的前一部分是 plan.md，是已经审阅的任务合同；");
    for (const shell of ["date +%s", "set -o pipefail", "mktemp", "| tail", "Pi 执行器", "在推理里"]) expect(full).not.toContain(shell);
    expect(full).toContain("没有就保留空列表。验收端会把它和你在中途回复里写过的取舍逐条对照：" + LF);
    expect(full).toContain('开始时用 bash 跑 `["python","-c","import time;print(int(time.time()))"]` 记下当时的秒数');
    expect(full).toContain("- 单轮时限：1740 秒，到时整个回合被终止");
    expect(full).toContain("只剩 10 分钟时 Quizs 收回工具，只收最后回答。");
    expect(ninety).toContain("只剩 2 分钟时 Quizs 收回工具");
    expect(minute).toContain("只剩 1 分钟时 Quizs 收回工具");
    const tools = full.indexOf(LF + "## 这一轮的工具（Quizs 的工作区模式）" + LF);
    expect(tools).toBeGreaterThan(0);
    expect(tools).toBeLessThan(full.indexOf(LF + "## 必须遵守" + LF));
    for (const fact of ["argv 数组（至多 64 项，每项至多 4096 字节）", "参数只有 argv 这一个，没有 command 这类字符串参数", "没有 shell：管道、重定向、&&、cd、变量都没有", "只能照抄“机器合同摘要”里的自检包装",
      "调 os.remove、os.replace，只动 Scope 允许的文件", "代码超过 4096 字节就先写成工作目录里的 .py 文件再跑", "一次的参数最多 64 KiB", "git 只读", "一轮里被拒到第 13 次，回合就结束",
      "参数写错形状（例如把 argv 写成 command）的那一批调用整批退回，同样什么也没跑，一轮里到第 17 次也结束回合", "输出超过 4 MiB 也会结束整个回合", "它只印最后 40 行", '带上 root "inputs" 就能重读，路径是 plan.md、instruction.md',
      "不带工具调用的回复都算最后回答", "AGENTS.md 里给 shell 的写法（临时目录、接管道截短输出这类）在这里不适用",
      "建不了符号链接，测链接越界的用例（例如静态资源目录的 junction 指到根外）在这里可能失败、在验收端照常通过", "在 limitations 里写明是哪几条，由验收端在执行域之外复跑"]) {
      expect(full).toContain(fact);
    }
    expect(full).toContain(LF + "4. 不提交、推送、合并或部署，保持 HEAD 为基线提交：这里的 git 只读，即使合同授权了 local_commit 也不提交。");
    expect(full).not.toContain("可以在 worktree 中创建本地提交");
    expect(full).toContain("用 pytest 的 tmp_path，或者在 `python -c` 里用 tempfile.TemporaryDirectory()");
    expect(full).toContain("在同一个 `python -c` 里改坏、跑测试、改回并删除备份");
    expect(full).toContain(LF + "## 最后回答就是执行报告" + LF + "最后回答恰好是一个 JSON 代码块：第一行是 ```json，最后一行是 ```，前后不写任何文字；");
    expect(full).toContain("总的叙述写在 `summary`，每条 DoD 的说明写在 `dod[].note`");
    expect(full).toContain("Quizs 收回工具时还没做完的，executor_status 写 partial");
    expect(full).toContain(`  "executor_status": "completed | blocked | partial",${LF}  "summary": "`);
    expect(full).toContain("与改动相关的检查（V01, V02, S01, S02, S03, S04, S05, S06, N01），");
    // 安装类检查写“已在派遣前装好”，别的给 bash 的 argv
    for (const check of INSTALLS) expect(lineAfter(full, `  - ${check.id}`)).toBe("    已在派遣前装好，不自检");
    expect(full.split("    已在派遣前装好，不自检").length - 1).toBe(INSTALLS.length);
    expect(lineAfter(full, "  - N01")).toContain("    自检照抄（bash 的 argv）：" + BT + `["python","-c","import os,shutil,subprocess,sys;a=['npm', 'test', '--', 'install'];`);
    expect(wrapperOf(full, "V01")).toEqual(["python", "-c", expect.stringContaining(`a=['python', '-m', 'pytest', 'tests', '-q'];`)]);
    expect(wrapperOf(full, "V02")[2]).toContain(`cwd='ts',env={'CI':'1','PYTHONDONTWRITEBYTECODE':'1','PYTHONUTF8':'1',**os.environ,**{'A_KEY': 'x y', 'NODE_ENV': 'test', 'Q': "it's"}}`);
    expect(wrapperOf(full, "V02")[2]).toContain("timeout=120);print(chr(10).join(p.stdout.decode('utf-8','replace').splitlines()[-40:]));sys.exit(p.returncode)");
    // 没有自检授权：不给写法，第 7 条照 pi
    expect(noTest).not.toContain("    自检照抄（bash 的 argv）：");
    expect(noTest).not.toContain("已在派遣前装好");
    expect(noTest).toContain(LF + "7. 你没有可用的 shell 工具或未获自检授权：");
    // 实测的长检查同 pi 只跑相关部分；安装类检查先于长检查
    expect(lineAfter(long, "  - V01")).toBe("    这条实测要跑 600 秒，验收端一定会在固定候选上跑全量：你不跑全量，只挑其中和你的改动相关的部分跑（例如引用了你改动文件的那几份测试文件），报告里写明跑了哪些");
    expect(lineAfter(long, "  - S01")).toBe("    已在派遣前装好，不自检");
  });

  it("除了与载体有关的几行，其余与 pi 的执行说明逐行相同", () => {
    const spec: RenderCase = { actions: ACTIONS[1], checks: [V01, V02], setup: SETUPS[1], extra: [".agent/"] };
    const [piText, quizsText] = agree([{ op: "run.call", fn: "render", ...renderFields(spec) }, render(spec)]).map((result) => String(result["value"]));
    const piLines = (piText ?? "").split(LF);
    const quizsLines = (quizsText ?? "").split(LF);
    const replaced = piLines.filter((line) => !quizsLines.includes(line));
    const prefixes = ["你是本任务的 Pi 执行器。", "- 单轮时限：", "4. ", "5. ", "8. ", "## 最后一条消息必须是执行报告", "只输出一份报告：", "然后给出一个 JSON 代码块", "`interpretations` 列出"];
    expect(replaced.map((line) => prefixes.find((prefix) => line.startsWith(prefix)) ?? line)).toEqual(prefixes);
    // interpretations 那一行只改对照的对象：Quizs 不记思考，对照的是中途回复里写过的
    const interpretations = (lines: readonly string[]): string => lines.find((line) => line.startsWith("`interpretations` 列出")) ?? "";
    expect(interpretations(piLines)).toContain("验收端会把它和你在推理里说过的取舍逐条对照：");
    expect(interpretations(quizsLines)).toBe(interpretations(piLines).replace("在推理里说过的取舍", "在中途回复里写过的取舍"));
    const added = quizsLines.filter((line) => !piLines.includes(line));
    // 换上去的 9 行、这一轮的工具（标题加 9 条，第 217 轮加了执行域里的链接用例那一条）与报告里的 summary
    expect(added.length).toBe(20);
    expect(added.filter((line) => line.startsWith("- ")).length).toBe(10);
    expect(quizsLines.length - piLines.length).toBe(12);
  });
});

// --- 自检包装 ---------------------------------------------------------------------------------------

/** 照 Quizs 的命令档案起 python 时那一份最小的环境里会有的变量（不带凭据，也不带 PYTHONUTF8、CI：包装自己补上内核的缺省）。 */
function bareEnv(): Record<string, string> {
  return Object.fromEntries(["SystemRoot", "PATH", "TEMP", "TMP"].filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name] as string]));
}

const PROGRAM = [
  "import os, sys",
  "for number in range(1, 51):",
  '    print("line", number, flush=True)',
  'sys.stderr.write("from stderr" + chr(10))',
  "sys.stderr.flush()",
  'print("cwd", os.path.basename(os.getcwd()), flush=True)',
  'print("arg", sys.argv[1], flush=True)',
  'print("probe", os.environ.get("THEMIS_QUIZS_PROBE"), flush=True)',
  'print("defaults", os.environ.get("CI"), os.environ.get("PYTHONUTF8"), os.environ.get("PYTHONDONTWRITEBYTECODE"), sys.flags.utf8_mode, flush=True)',
  "sys.exit(3)",
  "",
].join(LF);

describe("自检包装", () => {
  it("quizs_self_check：argv、cwd、env 与时限的各种写法三边逐字节相同；交回三项的 JSON argv，代码只有一行、没有控制字符", () => {
    const checks = [
      V01,
      V02,
      { ...V01, cwd: "" },
      { ...V01, cwd: "./" },
      { ...V01, cwd: "it's dir" },
      { ...V01, cwd: 'say "x"' },
      { ...V01, cwd: null },
      { ...V01, env: {} },
      { ...V01, env: null },
      { ...V01, env: { B: 2, A: true, C: null, D: [1, "x"], 中: "文" } },
      { ...V01, argv: ["", "@%+=:,./-_", "a*b", "$HOME", `x${TAB}y`, "é", ch(0x7f), ch(0xa0), ch(0x2028), ch(0x1f600), `a${LF}b${CR}`, `q'"${BS}`] },
      { ...V01, argv: ["python", 3, null, true, 1.5] },
      { ...V01, timeout_seconds: 300.5 },
      { ...V01, timeout_seconds: 1e-7 },
      { ...V01, timeout_seconds: true },
      ...INSTALLS,
      ...OTHERS,
    ];
    const python = agree(checks.map((check) => quizs("self_check", { check: tag(check) })));
    for (const result of python) {
      const argv = JSON.parse(String(result["value"])) as string[];
      expect(argv.slice(0, 2)).toEqual(["python", "-c"]);
      expect(argv.length).toBe(3);
      expect([...(argv[2] ?? "")].every((char) => (char.codePointAt(0) ?? 0) >= 0x20 && char !== ch(0x7f))).toBe(true);
    }
    // 值里没有引号、反斜杠时，argv 里也没有反斜杠（照抄时不用转义）
    expect(String(python[0]?.["value"]).includes(BS)).toBe(false);
    // cwd 写空串时照内核按工作目录的根跑
    expect(String(python[2]?.["value"])).toContain("cwd='.',");
  });

  it("照 Quizs 起 python 的旗标把一个包装真的跑一遍：在检查的 cwd、带上检查的 env 与内核的缺省，合并输出只留最后 40 行，退出码是程序自己的", () => {
    const work = join(ROOT, "run");
    put(join(work, "sub", "prog.py"), PROGRAM);
    const check = { id: "V01", argv: ["python", "prog.py", "中文参数"], cwd: "sub", env: { THEMIS_QUIZS_PROBE: "it's 中文" }, timeout_seconds: 60 };
    const [wrapped] = agree([quizs("self_check", { check: tag(check) })]);
    const argv = JSON.parse(String(wrapped?.["value"])) as string[];
    const done = spawnSync(PYTHON, ["-I", "-B", "-X", "utf8", ...argv.slice(1)], { cwd: work, env: bareEnv(), encoding: "utf8", timeout: 60_000 });
    expect(done.error).toBeUndefined();
    const expected = [
      ...Array.from({ length: 35 }, (_, index) => `line ${index + 16}`),
      "from stderr",
      "cwd sub",
      "arg 中文参数",
      "probe it's 中文",
      "defaults 1 1 1 1",
    ];
    expect(done.stdout.split(CRLF).join(LF)).toBe(expected.join(LF) + LF);
    expect(done.status).toBe(3);
  });
});

// --- 安装类检查 -------------------------------------------------------------------------------------

describe("安装类检查", () => {
  it("npm、pnpm、yarn、bun 的 ci、install、i（-- 之前的任何位置，可带 .cmd、.exe）才算", () => {
    const python = agree([...INSTALLS, ...OTHERS].map((check) => quizs("install", { check: tag(check) })));
    expect(python.map((result) => result["value"])).toEqual([...INSTALLS.map(() => true), ...OTHERS.map(() => false)]);
  });
});

// --- system.md -------------------------------------------------------------------------------------

function layout(name: string, files: Record<string, string | Buffer | null>): string {
  const dir = join(ROOT, "ctx", name);
  mkdirSync(dir, { recursive: true });
  for (const [rel, data] of Object.entries(files)) {
    const file = join(dir, ...rel.split("/"));
    if (data === null) mkdirSync(file, { recursive: true });
    else put(file, data);
  }
  return dir;
}

describe("system.md", () => {
  it("载体前言加工作区自己的规则文件（照 Pi 的优先次序取一个，只看工作区的根），context_files 不是 project 时不附", () => {
    const dirs = {
      empty: layout("empty", {}),
      agents: layout("agents", { "AGENTS.md": "# 规则" + LF + "- 一条" + LF }),
      override: layout("override", { "AGENTS.override.md": "override" + LF, "AGENTS.md": "plain" + LF, "CLAUDE.md": "claude" + LF }),
      claude: layout("claude", { "CLAUDE.md": "claude only" }),
      lower: layout("lower", { "claude.md": "lower case name" + CRLF }),
      dir: layout("dir", { "AGENTS.md": null, "CLAUDE.md": "fallback" }),
      bom: layout("bom", { "AGENTS.md": Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("bom" + CRLF + "第二行", "utf8")]) }),
      bad: layout("bad", { "AGENTS.md": Buffer.from([0x61, 0xff, 0x62]) }),
      surrogate: layout("surrogate", { "AGENTS.md": Buffer.from([0x61, 0xed, 0xa0, 0x80]) }),
      nested: layout("nested", { "sub/AGENTS.md": "not the root" }),
    };
    const names = Object.keys(dirs) as (keyof typeof dirs)[];
    const requests = ["project", "none", "other"].flatMap((mode) => names.map((name) => quizs("system_md", { work_dir: dirs[name], mode })));
    const python = agree(requests);
    const value = (name: keyof typeof dirs, mode = 0): string => String(python[mode * names.length + names.indexOf(name)]?.["value"]);
    const preamble = value("agents", 1);
    expect(preamble.startsWith("# 执行端的系统说明（调度器生成）" + LF + LF + "你是调度器派出的执行器，在 Quizs 的工作区模式下")).toBe(true);
    for (const name of names) {
      expect(value(name, 1)).toBe(preamble);
      expect(value(name, 2)).toBe(preamble);
    }
    expect(value("empty")).toBe(preamble);
    expect(value("nested")).toBe(preamble);
    const rules = (file: string): string => preamble + LF + `## 仓库的规则文件（${file}）` + LF + LF + "下面是工作目录里的规则文件，照常遵守；其中给 shell 的写法在这里不适用，以执行说明为准。" + LF + LF;
    expect(value("agents")).toBe(rules("AGENTS.md") + "# 规则" + LF + "- 一条" + LF);
    expect(value("override")).toBe(rules("AGENTS.override.md") + "override" + LF);
    expect(value("claude")).toBe(rules("CLAUDE.md") + "claude only");
    expect(value("lower")).toBe(rules("CLAUDE.md") + "lower case name" + CRLF);
    expect(value("dir")).toBe(rules("CLAUDE.md") + "fallback");
    expect(value("bom")).toBe(rules("AGENTS.md") + ch(0xfeff) + "bom" + CRLF + "第二行");
    for (const name of ["bad", "surrogate"] as const) {
      expect(python[names.indexOf(name)]).toEqual({ ok: false, error: "DispatchError", message: "规则文件 AGENTS.md 不是合法的 UTF-8：Quizs 读不了 system.md", code: 3 });
    }
  });

  it("全文正好 4 MiB 还收，多一个字节报 DispatchError", () => {
    const small = layout("size-small", { "AGENTS.md": "x" });
    const [probe] = agree([quizs("system_md", { work_dir: small, mode: "project" })]);
    const overhead = Buffer.byteLength(String(probe?.["value"]), "utf8") - 1;
    const fit = layout("size-fit", { "AGENTS.md": "x".repeat(4194304 - overhead) });
    const over = layout("size-over", { "AGENTS.md": "x".repeat(4194304 - overhead + 1) });
    const [ok, too] = agree([quizs("system_md", { work_dir: fit, mode: "project" }), quizs("system_md", { work_dir: over, mode: "project" })]);
    expect(ok?.ok).toBe(true);
    expect(Buffer.byteLength(String(ok?.["value"]), "utf8")).toBe(4194304);
    expect(too).toEqual({ ok: false, error: "DispatchError", message: "system.md 有 4194305 字节（规则文件 AGENTS.md），超过 Quizs 读得进的 4194304 字节", code: 3 });
  });
});
