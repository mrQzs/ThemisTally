// 会运行本机 CLI 的配置中心命令的命令行契约（迁移第 ③d 片）：runtime scan [--add]、runtime probe、models、doctor [--record]，
// 以及 quizs providers、quizs live（r3 第 165 轮：QUIZS_CMD 指向同一个假 pi，信箱的 live 目录与环境变量由场景给）。
//   - 假的 pi、claude、codex 与只留它们的 PATH 见 fake-cli.ts；场景改的是 BIN 里 fake-pi.json 的回答。
//   - 读命令：同一个仓库里 Python、Node、Bun 的 stdout、stderr、退出码与假 pi 的记录逐字节相同；scan --add 各用一个新仓库，
//     最后的配置、快照与审计也要相同。每个场景另断言 Python 的输出里有它要测的路径。
// 转义的反斜杠一律用 String.fromCharCode(92) 拼（源码里不写 \u 转义）。
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Command, CONTEXT, RUNNERS, type Runner, gitRepo, run, shown, state } from "./config-cli.ts";
import { installFakeCli } from "./fake-cli.ts";
import { removeDir, runPythonCli, scratchDir } from "./harness.ts";

const ROOT = realpathSync.native(scratchDir("roles-probe"));
const BIN = join(ROOT, "bin");
const LF = String.fromCharCode(10);
const ESC = String.fromCharCode(27);
const WIN = process.platform === "win32";

const SAVED: Record<string, string | undefined> = {};
beforeAll(() => {
  const env: Record<string, string | undefined> = {
    PATH: installFakeCli(BIN),
    CODEKIT_SECRET_STORE: "off",
    CODEKIT_ACTOR: "user",
    PI_DISPATCH_PI_CMD: undefined,
    PI_DISPATCH_WORKTREE_ROOT: undefined,
    FAKE_PI_LOG: undefined,
    FAKE_KEY: "k",
    GITHUB_TOKEN: "x",
    QUIZS_CMD: undefined,
    QUIZS_LIVE_PLAN: undefined,
    QUIZS_PROVIDER_PROFILE: undefined,
    QUIZS_QUALIFICATION: undefined,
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

// --- 命令 --------------------------------------------------------------------------------------------

const cmd = (path: string[], argv: string[], fields: Record<string, unknown>): Command => ({
  label: [...path, ...argv].join(" "),
  argv: [...path, ...argv],
  args: (repo) => ({ command: ["config", ...path], repo, ...fields, context: CONTEXT }),
});
const probe = (id: string, json = false): Command => cmd(["runtime", "probe"], [id, ...(json ? ["--json"] : [])], { runtime_id: id, json });
const models = (runtime: string, json = false): Command => cmd(["models"], [runtime, ...(json ? ["--json"] : [])], { runtime, json });
const doctor = (record: string | null = null, json = false): Command =>
  cmd(["doctor"], [...(record === null ? [] : ["--record", record]), ...(json ? ["--json"] : [])], { record, json });
const scan = (add = false, json = false, yes = false): Command =>
  cmd(["runtime", "scan"], [...(add ? ["--add"] : []), ...(json ? ["--json"] : []), ...(yes ? ["--yes"] : [])], { add, json, yes });
const quizs = (action: "providers" | "live", json = false): Command => cmd(["quizs", action], json ? ["--json"] : [], { json });

/** 用真实的 Python 命令搭配置（夹具，不在比较之列）。 */
function setup(repo: string, steps: string[][]): void {
  for (const step of steps) {
    const done = runPythonCli(["--repo", repo, "config", ...step], repo);
    if (done.status !== 0) throw new Error(`搭配置失败：${step.join(" ")}：${done.stderr.toString("utf8")}`);
  }
}

const BASE_STEPS = [
  ["runtime", "add", "pi", "--adapter", "pi"],
  ["runtime", "add", "cc", "--adapter", "claude-code", "--command", JSON.stringify(["node", join(BIN, "fake-pi.mjs")])],
  ["profile", "add", "exec", "--runtime", "pi", "--model", "step/step-5", "--thinking", "high", "--credential-env", "FAKE_KEY"],
  ["profile", "add", "con", "--runtime", "pi", "--model", "step/step-5", "--thinking", "max"],
  ["profile", "add", "sched", "--runtime", "cc", "--model", "step/step-5"],
  ["role", "set", "execution", "exec"],
  ["role", "set", "contract", "con"],
  ["role", "set", "scheduler_agent", "sched"],
];

const RECORD = {
  role: "execution", profile: "exec", runtime: "pi", adapter: "pi", provider: "step", model: "step-5", thinking: "high",
  contract_json_sha256: "ab".repeat(32), created_at: "2026-10-26T00:00:00Z", created_by_attempt: "attempt-001", active_preset: null, config_sha256: null,
};

function writeRecord(repo: string, task: string, version: number, record: unknown): void {
  mkdirSync(join(repo, ".agent", "runs", task), { recursive: true });
  writeFileSync(join(repo, ".agent", "runs", task, `binding-v${version}.json`), JSON.stringify(record));
}

// --- 假 pi 的回答 ------------------------------------------------------------------------------------

const RESOURCE = ["--no-approve", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-mcp"];
const helpText = (levels: string, drop: string[] = []): string =>
  [
    "Usage: pi [options]",
    "  --provider <name>",
    "  --model <id>",
    `  --thinking <level>   Thinking level: ${levels}`,
    "  --mode <mode>",
    "  --no-session",
    "  --tools <list>",
    ...RESOURCE.map((flag) => `  ${flag}`),
    "  --no-context-files",
    "",
    "Built-in Tool Names:",
    "  read - Read",
    "",
  ]
    .filter((line) => !drop.some((flag) => line.trim() === flag))
    .join(LF);
const TABLE = ["provider  model           context", "step      step-5          256K", "step      step-5-preview  256K", "openai    sk-abcdefghijklmnop  1K", ""].join(LF);

interface Reply {
  readonly out?: string;
  readonly err?: string;
  readonly code?: number;
}
type Spec = Record<string, Reply>;

const GOOD: Spec = {
  version: { out: `${ESC}[1mpi 0.80.4${ESC}[0m${LF}build x${LF}`, err: "deprecation warning" },
  // --no-mcp 写在 stderr：解析的是 stdout 与 stderr 接起来的文字
  help: { out: helpText("off, minimal, low, medium, high, xhigh, max", ["--no-mcp"]), err: "  --no-mcp" },
  list: { out: TABLE },
  auth: { out: '{"ok": true}' },
};

// --- 场景 --------------------------------------------------------------------------------------------

interface Scenario {
  readonly name: string;
  readonly spec: Spec;
  /** 在共用仓库的基础配置上再跑的 Python 命令。 */
  readonly extra?: string[][];
  readonly env?: Record<string, string | undefined>;
  readonly commands: readonly Command[];
  /** Python 的输出里必须有的片段：场景确实走到了要测的路径。 */
  readonly expect: readonly string[];
  /** 在仓库根目录放一份 fake-pi.mjs（相对路径的命令用）。 */
  readonly localScript?: boolean;
  /** 信箱 quizs-live/ 下要建的目录（config quizs live 的一套一个）。 */
  readonly liveDirs?: readonly string[];
  /**
   * T071 D1/D2：信箱 quizs-state 的样子——file：目录里有 provider-permits.sqlite（内核才带 --provider-state-dir）；empty：只有目录；
   * plain：quizs-state 本身是个文件。不给就没有。
   */
  readonly permitStore?: "file" | "empty" | "plain";
  /** 假 pi 收到的参数（Python 那一边的记录）里必须有（expectLog）、不能有（lacksLog）的片段：T071 带不带 --provider-state-dir。 */
  readonly expectLog?: readonly string[];
  readonly lacksLog?: readonly string[];
  /** 第 214 轮：信箱 quizs-live/stepfun/ 下写那三份 live 文件（QZ_LIVE 改这几个键；某份是 null 就不写，键的值是 null 就删掉）。 */
  readonly quizsLive?: Record<string, Record<string, unknown> | null>;
  /** 第 214 轮：Python 的输出里不能有的片段。 */
  readonly lacks?: readonly string[];
}

// --- 假 quizs 的回答（r3 第 165 轮）：QUIZS_CMD 指向 fake-pi.mjs，它按 providers list 与 live status 的目录名回答 -----------------

const QUIZS = { QUIZS_CMD: JSON.stringify(["node", join(BIN, "fake-pi.mjs")]) };
const ENV_LIVE = join(ROOT, "env-live");
const LIVE_ENV = { QUIZS_LIVE_PLAN: join(ENV_LIVE, "plan.json"), QUIZS_PROVIDER_PROFILE: join(ENV_LIVE, "profile.json"), QUIZS_QUALIFICATION: join(ENV_LIVE, "qualification.json") };
const PROVIDERS = {
  schema_version: "quizs.providers.v1",
  build_id: "b1",
  providers: [
    { provider: "stepfun", id: "stepfun-cn-step-plan", model: "step-5-preview", thinking: ["low", "medium", "high"], context_limit_tokens: 1000000 },
    { provider: "deepseek", id: "deepseek-api", model: "deepseek-flash", thinking: ["low", "high"], context_limit_tokens: null, ratio: 0.5 },
  ],
};
const liveStatus = (state: string, extra: Record<string, unknown> = {}): Reply => ({
  out: JSON.stringify({ schema_version: "quizs.live-status.v1", live_dir: "x", build_id: "b1", now_ms: 5, state, problem: null, missing: [], profile: null, plan: null, certificate: null, ...extra }),
});
/** T071：Quizs M14 的 live status 带 --provider-state-dir 时多出的 permits（形状照站主 11-22 在 hub 的真名额库上实跑核实的）。 */
const permits = (occupied: number, capacity: number, counts: Record<string, number>, orphaned: number): Record<string, unknown> =>
  ({ scope: "s".repeat(64), capacity, registered: true, counts, occupied, orphaned });
/** ready 的回答，permits 照给的 JSON 文本原样放进去。 */
const rawPermits = (raw: string): Reply => ({ out: (liveStatus("ready", { permits: "@permits@" }).out as string).replace('"@permits@"', raw) });

const READS = [probe("pi"), probe("pi", true), probe("cc"), probe("cc", true), models("pi"), models("pi", true), doctor(), doctor(null, true)];

// --- 第 214 轮：quizs 接 execution 之后的 doctor 与 runtime probe（QUIZS_CMD 指向同一个假 pi） -------------------------------

/** execution 绑 quizs；contract 改 manual、scheduler_agent 改 disabled，doctor 只探 quizs 这一个 runtime（假 pi 的记录里没有 --version）。 */
const QZ_STEPS = [
  ["runtime", "add", "qz", "--adapter", "quizs"],
  ["profile", "add", "qexec", "--runtime", "qz", "--model", "stepfun/step-5-preview", "--thinking", "high"],
  ["role", "set", "execution", "qexec"],
  ["role", "set", "contract", "manual"],
  ["role", "set", "scheduler_agent", "disabled"],
];
const QZ_RECORD = { ...RECORD, profile: "qexec", runtime: "qz", adapter: "quizs", provider: "stepfun", model: "step-5-preview", thinking: "high" };
/** 两个空文件当原生组件（工作区模式只看在不在）；另一个空目录当找不到。 */
const NATIVE = join(ROOT, "native");
const NO_NATIVE = join(ROOT, "native-none");
for (const name of ["worktree-runner.exe", "worktree-fs.exe"]) {
  mkdirSync(NATIVE, { recursive: true });
  writeFileSync(join(NATIVE, name), "");
}
mkdirSync(NO_NATIVE, { recursive: true });
const FAR_MS = 4102444800000;
const FENCED = "fenced_json_final_once_v1";
/** 信箱里的那三份 live 文件（假 pi 照目录名回答 live status，只有预检读的键要对：plan 的 plan_id 与两个时长）。 */
const QZ_LIVE: Record<string, Record<string, unknown>> = {
  "profile.json": { id: "stepfun-cn-step-plan", model: "step-5-preview", thinking: ["low", "medium", "high"], valid_until: "2100-01-01T00:00:00.000Z" },
  "plan.json": { plan_id: "tt-stepfun-1", turn_timeout_ms: 7200000, final_response_reserve_ms: 300000, final_response_policy: FENCED, expires_at_ms: FAR_MS },
  "qualification.json": { expires_at_ms: FAR_MS, implementation_digest: "b1" },
};
/** live status 报 ready 的回答：档案、plan、证书都对得上，extra 盖在上面。 */
const qzStatus = (state: string, extra: Record<string, unknown> = {}): Reply => liveStatus(state, {
  profile: { id: "stepfun-cn-step-plan", revision: "r1", model: "step-5-preview", thinking: ["low", "medium", "high"], valid_until: "2100-01-01T00:00:00.000Z" },
  plan: { plan_id: "tt-stepfun-1", purpose: "qualified", expires_at_ms: FAR_MS, turn_timeout_ms: 7200000, final_response_policy: FENCED },
  certificate: { issued_at_ms: 1, expires_at_ms: FAR_MS, implementation_digest: "b1" },
  ...extra,
});
const QZ = { ...QUIZS, QUIZS_NATIVE: NATIVE };
const QZ_SPEC: Spec = { ...GOOD, providers: { out: JSON.stringify(PROVIDERS) }, "live:stepfun": qzStatus("ready") };
const QZ_READS = [doctor(), doctor(null, true), probe("qz"), probe("qz", true)];

const SCENARIOS: readonly Scenario[] = [
  {
    name: "全部就绪：版本取第一行并去掉颜色、--help 齐全、模型在表里、登录成功；不接通的适配器与允许列表",
    spec: GOOD,
    extra: [["set", "allowed_executors", JSON.stringify([{ provider: "step", model: "step-5", thinking: "high" }])]],
    commands: [...READS, probe("ghost"), models("cc"), models("ghost")],
    expect: ["pi 0.80.4", "缺少的参数：无", "在允许列表", "<redacted>", "本轮没有接通 scheduler_agent", "的思考级别固定为 high，profile 是 max", "没有登记 runtime 'ghost'", "适配器列不出模型"],
  },
  {
    name: "缺参数、思考级别不支持、模型不匹配、登录失败、版本退出码不是 0、凭据被移除",
    spec: {
      version: { err: `boom sk-abcdefghijklmnop${LF}second`, code: 2 },
      help: { out: helpText("off, low", ["--no-mcp", "--no-context-files"]) },
      "list:step-5": { out: 'No models matching "step-5"' },
      list: { out: "No models available. Configure a provider." },
      auth: { err: "token expired sk-zzzzzzzzzzzzzzzz", code: 1 },
    },
    extra: [["set", "env_remove", JSON.stringify(["FAKE_KEY"])]],
    commands: READS,
    expect: ["--version 退出码 2", "pi 缺少参数：--no-mcp、--no-context-files", "思考级别 high 不受本机 pi 支持", "没有与 step-5 匹配的", "凭据未就绪", "凭据变量不可用", "没有可用的模型（no_models）"],
  },
  {
    name: "--list-models 执行失败：报错先脱敏再截取",
    // 前面是 300 多个字的普通文字、凭据在后面：截取的 200 个字看得出来，也看得出先脱敏
    spec: { ...GOOD, list: { err: `${"bad entry in models.json ".repeat(13)}api_key=sk-qqqqqqqqqqqqqqqq`, code: 1 } },
    commands: [models("pi"), models("pi", true), doctor(), doctor(null, true)],
    expect: ["--list-models 退出码 1", "pi --list-models 执行失败（退出码 1）"],
  },
  {
    name: "PI_DISPATCH_PI_CMD 指向批处理垫片：经 cmd.exe 运行",
    spec: GOOD,
    env: { PI_DISPATCH_PI_CMD: JSON.stringify([join(BIN, "pi.cmd")]) },
    commands: [probe("pi"), probe("pi", true), models("pi"), doctor(null, true)],
    expect: ["来源 env", "pi.cmd"],
  },
  {
    name: "PI_DISPATCH_PI_CMD 带批处理特殊字符、写错",
    spec: GOOD,
    env: { PI_DISPATCH_PI_CMD: JSON.stringify([join(BIN, "pi.cmd"), "a&b"]) },
    commands: [probe("pi"), models("pi"), doctor()],
    expect: ["含批处理特殊字符"],
  },
  {
    name: "PI_DISPATCH_PI_CMD 不是字符串数组",
    spec: GOOD,
    env: { PI_DISPATCH_PI_CMD: "[1]" },
    commands: [probe("pi"), models("pi"), doctor(), doctor(null, true)],
    expect: ["必须是 JSON 字符串数组", "找不到 runtime pi 的命令"],
  },
  {
    name: "命令里有相对路径",
    spec: GOOD,
    localScript: true,
    extra: [["runtime", "add", "rel", "--adapter", "pi", "--command", JSON.stringify(["node", "fake-pi.mjs"])], ["profile", "add", "relp", "--runtime", "rel", "--model", "step/step-5"], ["role", "set", "execution", "relp"]],
    commands: [probe("rel"), doctor(), doctor(null, true)],
    expect: ["命令里有相对路径（fake-pi.mjs）"],
  },
  {
    name: "--help 退出码不是 0（参数齐全）",
    spec: { ...GOOD, help: { ...GOOD.help, code: 1 } },
    commands: [probe("pi"), probe("pi", true), doctor()],
    expect: ["--help 退出码 1", '\\"ok\\": false'],
  },
  {
    name: "模型在别的 provider 下、凭据变量为空",
    spec: { ...GOOD, "list:step-5": { out: `provider model${LF}openrouter step-5${LF}` } },
    env: { FAKE_KEY: "" },
    commands: [doctor(), doctor(null, true)],
    expect: ["执行模型 step/step-5 不在可用模型列表中", "FAKE_KEY 不可用"],
  },
  {
    name: "doctor --record：记录在、格式不对、没有记录、记录无效",
    spec: GOOD,
    commands: [doctor("t-probe.v1"), doctor("t-probe.v1", true), doctor("nope"), doctor("t-probe.v2"), doctor("t-bad.v1")],
    expect: ["版本记录 .agent/runs/t-probe/binding-v1.json", "--record 写成 <task-id>.v<N>", "还没有版本记录", "字段不全或类型不对"],
  },
  {
    name: "Quizs：提供方的表；信箱的几套 live 文件按目录名排，加环境给的那一套（state 不认得、退出码不是 0 只记在那一套上）",
    spec: {
      ...GOOD,
      providers: { out: JSON.stringify(PROVIDERS) },
      "live:minimax": liveStatus("expired", { problem: "QUALIFICATION_EXPIRED", profile: { id: "minimax-m-plan" } }),
      "live:stepfun": liveStatus("missing", { missing: ["plan.json", "qualification.json"] }),
      // live 的问题进 stdout 的 JSON，不经 main 的 ERROR 那一层，只有 quizsJson 的脱敏（变异 P05、R05 第一遍漏在 providers 那一路上）
      "live:zz-broken": { err: `Unsupported live option sk-${"z".repeat(24)}`, code: 2 },
      "live:aa-odd": liveStatus("weird"),
      "live:env-live": liveStatus("ready", { profile: { id: "deepseek-api" } }),
      "live:bb-old": liveStatus("ready", { schema_version: "quizs.live-status.v0" }),
    },
    env: { ...QUIZS, ...LIVE_ENV },
    // Upper 按码位排在最前（NTFS 自己列目录是不分大小写的字母序，排在 stepfun 之后）；它没有回答，假 pi 退出 9
    liveDirs: ["minimax", "stepfun", "zz-broken", "aa-odd", "bb-old", "Upper"],
    commands: [quizs("providers"), quizs("providers", true), quizs("live"), quizs("live", true)],
    expect: ["stepfun-cn-step-plan", "low、medium、high", "QUALIFICATION_EXPIRED", "缺 plan.json、qualification.json", "state 不认得：'weird'", "（退出码 2）：Unsupported live option <redacted>", "输出不是 quizs.live-status.v1 的 JSON 对象", "（退出码 9）", "deepseek   env      ready"],
  },
  {
    name: "Quizs：退出码不是 0（报错先脱敏）；没有一套 live 文件",
    spec: { ...GOOD, providers: { err: `first${LF}USAGE bad option sk-${"q".repeat(24)}${LF}`, code: 2 } },
    env: QUIZS,
    commands: [quizs("providers"), quizs("providers", true), quizs("live"), quizs("live", true)],
    expect: ["quizs providers list 失败（退出码 2）：USAGE bad option", "<redacted>", "没有 live 文件"],
  },
  {
    name: "Quizs：输出不是 JSON；环境给的那一套只设了一个变量",
    spec: { ...GOOD, providers: { out: "not json" } },
    env: { ...QUIZS, QUIZS_LIVE_PLAN: LIVE_ENV.QUIZS_LIVE_PLAN },
    commands: [quizs("providers"), quizs("live"), quizs("live", true)],
    expect: ["输出不是 quizs.providers.v1 的 JSON 对象）：not json", "没有设 QUIZS_PROVIDER_PROFILE、QUIZS_QUALIFICATION"],
  },
  {
    name: "Quizs：providers 不是对象的列表；环境给的三份不在同一个目录",
    spec: { ...GOOD, providers: { out: JSON.stringify({ schema_version: "quizs.providers.v1", providers: ["x"] }) } },
    env: { ...QUIZS, ...LIVE_ENV, QUIZS_PROVIDER_PROFILE: join(ROOT, "other-live", "profile.json") },
    commands: [quizs("providers"), quizs("live"), quizs("live", true)],
    expect: ["providers 不是对象的列表", "不在同一个目录"],
  },
  {
    name: "Quizs：一个提供方也没有；环境给的文件不叫那三个名字",
    spec: { ...GOOD, providers: { out: JSON.stringify({ schema_version: "quizs.providers.v1", build_id: "b2", providers: [] }) } },
    env: { ...QUIZS, ...LIVE_ENV, QUIZS_LIVE_PLAN: join(ENV_LIVE, "live-plan.json") },
    commands: [quizs("providers"), quizs("providers", true), quizs("live"), quizs("live", true)],
    expect: ["没有列出提供方", "不叫 plan.json、profile.json、qualification.json"],
  },
  {
    name: "Quizs：QUIZS_CMD 不是字符串数组",
    spec: GOOD,
    env: { QUIZS_CMD: "[1]" },
    commands: [quizs("providers"), quizs("live", true)],
    expect: ["QUIZS_CMD 要是非空的字符串列表（JSON）"],
  },
  {
    name: "Quizs：没设 QUIZS_CMD、PATH 上也没有 quizs",
    spec: GOOD,
    liveDirs: ["deepseek"],
    commands: [quizs("providers"), quizs("live"), quizs("live", true)],
    expect: ["quizs providers list 失败（退出码 127）", "quizs live status 失败（退出码 127）"],
  },
  {
    name: "Quizs（T071）：名额库文件在，live status 带上 --provider-state-dir；permits 原样进 --json，文字多一行名额（排队、已退出只认整数）",
    spec: {
      ...GOOD,
      "live:glm": liveStatus("ready", { permits: permits(1, 4, { queued: 0, held: 1, dispatched: 0, unknown_remote: 0 }, 0) }),
      "live:minimax": liveStatus("ready", { permits: permits(4, 4, { queued: 2, held: 0, dispatched: 0, unknown_remote: 4 }, 3) }),
      "live:stepfun": liveStatus("ready", { permits: permits(2, 2, { queued: 1, held: 2, dispatched: 0, unknown_remote: 0 }, 0) }),
      "live:zz-null": liveStatus("ready", { permits: null }),
      // 不是整数的排队、已退出当 0，已占与容量照打（bool 照 Python 的 str 打成 True）
      "live:zz-odd": liveStatus("ready", { permits: { capacity: "4", occupied: true, counts: "x", orphaned: 1.5 } }),
      // 小数照原样的 JSON 文本给（JSON.stringify 写不出 1.0）：容量打成 1.0，排队 2.0 不是整数、false 不是整数，都当 0
      "live:zz-float": rawPermits('{"capacity": 1.0, "occupied": 0, "counts": {"queued": 2.0}, "orphaned": false}'),
    },
    env: QUIZS,
    liveDirs: ["glm", "minimax", "stepfun", "zz-null", "zz-odd", "zz-float"],
    permitStore: "file",
    commands: [quizs("live"), quizs("live", true)],
    expect: ["  名额：已占 1/4", "  名额：已占 4/4；排队 2；其中 3 个的请求进程已退出", "  名额：已占 2/2；排队 1", "  名额：已占 True/4", "  名额：已占 0/1.0"],
    expectLog: ["--provider-state-dir"],
  },
  {
    name: "Quizs（T071）：quizs-state 只有目录、没有库文件，不带 --provider-state-dir",
    spec: { ...GOOD, "live:glm": liveStatus("ready") },
    env: QUIZS,
    liveDirs: ["glm"],
    permitStore: "empty",
    commands: [quizs("live"), quizs("live", true)],
    expect: ["glm        mailbox  ready"],
    lacksLog: ["--provider-state-dir"],
  },
  {
    name: "Quizs（T071）：quizs-state 是个文件，不带 --provider-state-dir",
    spec: { ...GOOD, "live:glm": liveStatus("ready") },
    env: QUIZS,
    liveDirs: ["glm"],
    permitStore: "plain",
    // expect 比的是 JSON.stringify 过的步骤，--json 那一步的引号都转义过：拿文字输出那一行
    commands: [quizs("live"), quizs("live", true)],
    expect: ["glm        mailbox  ready"],
    lacksLog: ["--provider-state-dir"],
  },
  // --- 第 214 轮：quizs 接 execution 之后的 doctor 与 runtime probe ---
  {
    name: "quizs 的 execution（第 214 轮）：doctor 就绪，版本是 providers list 的 build_id、不跑 --version 与 --help；三项事实取 live status；--record 同样",
    spec: QZ_SPEC,
    extra: QZ_STEPS,
    env: QZ,
    quizsLive: {},
    commands: [...QZ_READS, doctor("t-qz.v1"), doctor("t-qz.v1", true)],
    expect: ["execution        就绪 · profile qexec · runtime qz（quizs，env node ", "fake-pi.mjs）· b1", "模型列表 是 · 登录 是 · 思考级别 是 · 允许列表 不限制 · 凭据 无 · 已接通",
      "全部就绪", "qz（quizs，来源 env）：b1", '\\"version_problem\\": null', "版本记录 .agent/runs/t-qz/binding-v1.json"],
    expectLog: ['["providers","list"]', '["live","status","--live-dir"'],
    lacksLog: ["--version", "--help"],
  },
  {
    name: "quizs 的 doctor：live status 报 expired、档案的模型与档位不对、plan 不是代码块交差、名额被孤儿堵住，三项事实都是否",
    spec: {
      ...QZ_SPEC,
      "live:stepfun": qzStatus("expired", {
        problem: "QUALIFICATION_EXPIRED",
        profile: { id: "stepfun-cn-step-plan", model: "step-4", thinking: ["low"], valid_until: "2100-01-01T00:00:00.000Z" },
        plan: { plan_id: "tt-stepfun-1", expires_at_ms: FAR_MS, final_response_policy: "last_request_without_tools" },
        permits: permits(4, 4, { queued: 0, held: 2, dispatched: 0, unknown_remote: 2 }, 2),
      }),
    },
    extra: QZ_STEPS,
    env: QZ,
    quizsLive: {},
    permitStore: "file",
    commands: [doctor(), doctor(null, true)],
    expect: ["live status 报 expired，QUALIFICATION_EXPIRED", "Quizs 的提供方档案是 step-4 的，执行模型是 step-5-preview", "思考级别 high 不在提供方档案认的 low 里",
      "live plan 的交差策略是 last_request_without_tools", "（容量 4、占用 4、其中已退出 2）", "模型列表 否 · 登录 否 · 思考级别 否", "有未就绪的角色"],
    expectLog: ["--provider-state-dir"],
  },
  {
    name: "quizs 的 doctor：到期按没有这一轮查（至少还有 60 秒），说法里不提这一轮",
    spec: {
      ...QZ_SPEC,
      "live:stepfun": qzStatus("ready", {
        profile: { id: "stepfun-cn-step-plan", model: "step-5-preview", thinking: ["high"], valid_until: "2020-01-01T00:00:00.000Z" },
        plan: { plan_id: "tt-stepfun-1", expires_at_ms: 1000, final_response_policy: FENCED },
        certificate: { expires_at_ms: 2000 },
      }),
    },
    extra: QZ_STEPS,
    env: QZ,
    quizsLive: {},
    commands: [doctor(), doctor(null, true)],
    expect: ["资格证书已经到期或不到 60 秒就到期（2000 毫秒时到期）", "live plan 已经到期或不到 60 秒就到期（1000 毫秒时到期）",
      "提供方档案已经到期或不到 60 秒就到期（valid_until 2020-01-01T00:00:00.000Z）"],
    lacks: ["这一轮"],
  },
  {
    name: "quizs 的 doctor：名额被活着的回合占满只记一条说明，照样就绪",
    spec: { ...QZ_SPEC, "live:stepfun": qzStatus("ready", { permits: permits(2, 2, { queued: 1, held: 2, dispatched: 0, unknown_remote: 0 }, 0) }) },
    extra: QZ_STEPS,
    env: QZ,
    quizsLive: {},
    permitStore: "file",
    commands: [doctor(), doctor(null, true)],
    expect: ["  这一档的并发名额现在都被活着的 quizs 回合占着（容量 2、占用 2）", "全部就绪"],
  },
  {
    name: "quizs 的 doctor：路由与档位照 run 的预检（profile 改成 step/step-5、thinking minimal）",
    spec: QZ_SPEC,
    extra: [...QZ_STEPS, ["profile", "edit", "qexec", "--model", "step/step-5", "--thinking", "minimal"]],
    env: QZ,
    quizsLive: {},
    commands: [doctor(), doctor(null, true)],
    expect: ["Quizs 没有 step 这条路由（认的是 deepseek、minimax、stepfun、glm）", "思考级别 minimal 不在 Quizs 认的范围里", "没有设 QUIZS_LIVE_PLAN"],
  },
  {
    name: "quizs 的 doctor：找不到原生组件、live plan 缺 final_response_reserve_ms",
    spec: QZ_SPEC,
    extra: QZ_STEPS,
    env: { ...QZ, QUIZS_NATIVE: NO_NATIVE },
    quizsLive: { "plan.json": { final_response_reserve_ms: null } },
    commands: [doctor(), doctor(null, true)],
    expect: ["找不到 Quizs 的原生组件（worktree-runner.exe、worktree-fs.exe）", "live plan 里没有 final_response_reserve_ms（正整数毫秒）", "有未就绪的角色"],
  },
  {
    name: "quizs 的 doctor 与 probe：providers list 退出 0 却不是那个 schema（版本读不出，问题照 config quizs providers 的说法，probe 不算 ok）；信箱里没有 live 文件、环境也没给",
    spec: { ...QZ_SPEC, providers: { out: "not json" } },
    extra: QZ_STEPS,
    env: QZ,
    commands: QZ_READS,
    expect: ["quizs providers list 失败（输出不是 quizs.providers.v1 的 JSON 对象）：not json", "没有设 QUIZS_LIVE_PLAN", '\\"version_exit_code\\": 0', '\\"ok\\": false'],
  },
  {
    name: "quizs 的 probe：providers list 退出码不是 0（报错先脱敏）",
    spec: { ...QZ_SPEC, providers: { err: `USAGE bad option sk-${"q".repeat(24)}`, code: 2 } },
    extra: QZ_STEPS,
    env: QZ,
    quizsLive: {},
    commands: [probe("qz"), probe("qz", true), doctor()],
    expect: ["quizs providers list 失败（退出码 2）：USAGE bad option <redacted>", '\\"version_exit_code\\": 2'],
  },
  {
    name: "quizs 的 doctor 与 probe：QUIZS_CMD 不是 JSON（照 run 的说法记一行，找不到命令，不崩）",
    spec: QZ_SPEC,
    extra: QZ_STEPS,
    env: { ...QZ, QUIZS_CMD: "quizs" },
    quizsLive: {},
    commands: QZ_READS,
    expect: ["ERROR Expecting value: line 1 column 1 (char 0)", "找不到 runtime qz 的命令"],
  },
  {
    name: "quizs 的 doctor：QUIZS_CMD 不是字符串数组",
    spec: QZ_SPEC,
    extra: QZ_STEPS,
    env: { ...QZ, QUIZS_CMD: "[1]" },
    quizsLive: {},
    commands: [doctor(), doctor(null, true)],
    expect: ["ERROR QUIZS_CMD 要是非空的字符串列表（JSON）", "找不到 runtime qz 的命令"],
  },
  {
    name: "quizs 的 doctor 与 probe：没设 QUIZS_CMD，用本机文件里的命令（来源 local）",
    spec: QZ_SPEC,
    extra: [...QZ_STEPS, ["runtime", "add", "qz", "--adapter", "quizs", "--command", JSON.stringify(["node", join(BIN, "fake-pi.mjs")])]],
    env: { QUIZS_CMD: undefined, QUIZS_NATIVE: NATIVE },
    quizsLive: {},
    commands: QZ_READS,
    expect: ["就绪 · profile qexec · runtime qz（quizs，local node ", "qz（quizs，来源 local）：b1"],
  },
  {
    name: "quizs 的 doctor 与 probe：没设 QUIZS_CMD、PATH 上也没有 quizs",
    spec: QZ_SPEC,
    extra: QZ_STEPS,
    env: { QUIZS_CMD: undefined, QUIZS_NATIVE: NATIVE },
    quizsLive: {},
    commands: QZ_READS,
    expect: ["找不到 runtime qz 的命令"],
  },
];

interface StepResult {
  readonly label: string;
  readonly result: Record<string, unknown>;
}

function runReads(scenario: Scenario, index: number): void {
  const repo = gitRepo(join(ROOT, "reads", `s${index}`));
  setup(repo, [...BASE_STEPS, ...(scenario.extra ?? [])]);
  writeRecord(repo, "t-probe", 1, RECORD);
  writeRecord(repo, "t-bad", 1, { ...RECORD, thinking: 3 });
  writeRecord(repo, "t-qz", 1, QZ_RECORD);
  for (const name of scenario.liveDirs ?? []) mkdirSync(join(repo, ".agent", "mailbox", "quizs-live", name), { recursive: true });
  const quizsLive = scenario.quizsLive;
  for (const [name, base] of quizsLive === undefined ? [] : Object.entries(QZ_LIVE)) {
    const change = quizsLive?.[name];
    if (change === null) continue;
    const merged: Record<string, unknown> = { ...base, ...change };
    for (const [key, value] of Object.entries(change ?? {})) if (value === null) delete merged[key];
    const dir = join(repo, ".agent", "mailbox", "quizs-live", "stepfun");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), JSON.stringify(merged));
  }
  const stateDir = join(repo, ".agent", "mailbox", "quizs-state");
  if (scenario.permitStore === "plain") writeFileSync(stateDir, "不是目录");
  if (scenario.permitStore === "empty" || scenario.permitStore === "file") mkdirSync(stateDir, { recursive: true });
  if (scenario.permitStore === "file") writeFileSync(join(stateDir, "provider-permits.sqlite"), "");
  writeFileSync(join(BIN, "fake-pi.json"), JSON.stringify(scenario.spec));
  if (scenario.localScript) {
    copyFileSync(join(BIN, "fake-pi.mjs"), join(repo, "fake-pi.mjs"));
    copyFileSync(join(BIN, "fake-pi.json"), join(repo, "fake-pi.json"));
  }
  const saved = Object.fromEntries(Object.keys(scenario.env ?? {}).map((name) => [name, process.env[name]]));
  for (const [name, value] of Object.entries(scenario.env ?? {})) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    const results = RUNNERS.map((runner) => {
      const log = join(ROOT, "logs", `s${index}-${runner}.jsonl`);
      mkdirSync(dirname(log), { recursive: true });
      process.env["FAKE_PI_LOG"] = log;
      const steps: StepResult[] = scenario.commands.map((command) => ({ label: command.label, result: shown(run(runner, repo, command), repo) }));
      return { steps, log: existsSync(log) ? readFileSync(log, "utf8") : "" };
    });
    const python = results[0] as (typeof results)[number];
    const output = JSON.stringify(python.steps);
    for (const fragment of scenario.expect) expect(output, `${scenario.name}：${fragment}`).toContain(fragment);
    for (const fragment of scenario.lacks ?? []) expect(output, `${scenario.name}：不该有 ${fragment}`).not.toContain(fragment);
    for (const fragment of scenario.expectLog ?? []) expect(python.log, `${scenario.name}：假 pi 收到 ${fragment}`).toContain(fragment);
    for (const fragment of scenario.lacksLog ?? []) expect(python.log, `${scenario.name}：假 pi 不该收到 ${fragment}`).not.toContain(fragment);
    for (const [position, other] of results.slice(1).entries()) {
      const differ = other.steps.findIndex((step, at) => JSON.stringify(step) !== JSON.stringify(python.steps[at]));
      expect(differ === -1 ? null : { runner: RUNNERS[position + 1], python: python.steps[differ], other: other.steps[differ] }, scenario.name).toEqual(null);
      expect(other.log, `${scenario.name}：假 pi 收到的参数与环境`).toEqual(python.log);
    }
  } finally {
    delete process.env["FAKE_PI_LOG"];
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe.runIf(WIN)("runtime probe、models、doctor、quizs providers|live", () => {
  for (const [index, scenario] of SCENARIOS.entries()) {
    it(scenario.name, () => runReads(scenario, index));
  }

  it("配置无效、不在 Git 仓库里", () => {
    writeFileSync(join(BIN, "fake-pi.json"), JSON.stringify(GOOD));
    const invalid = gitRepo(join(ROOT, "invalid"));
    writeFileSync(join(invalid, ".agent", "dispatch.config.json"), JSON.stringify({ runtimes: { pi: { adapter: "nope" } } }));
    const plain = join(ROOT, "plain");
    mkdirSync(plain, { recursive: true });
    const problems: unknown[] = [];
    for (const repo of [invalid, plain]) {
      for (const command of [probe("pi"), models("pi"), doctor(), scan(), scan(true), quizs("providers"), quizs("live")]) {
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

describe.runIf(WIN)("runtime scan", () => {
  it("第 214 轮：PATH 上有 quizs（npm 样式的 .cmd）：版本是 providers list 的 build_id，不跑 --version；--add 一并登记", () => {
    writeFileSync(join(BIN, "fake-pi.json"), JSON.stringify({ ...GOOD, providers: { out: JSON.stringify(PROVIDERS) } }));
    const qbin = join(ROOT, "qbin");
    mkdirSync(qbin, { recursive: true });
    writeFileSync(join(qbin, "quizs.cmd"), ["@echo off", `node "${join(BIN, "fake-pi.mjs")}" %*`, ""].join(String.fromCharCode(13, 10)));
    const saved = process.env["PATH"];
    process.env["PATH"] = `${qbin};${saved ?? ""}`;
    try {
      const results = RUNNERS.map((runner: Runner) => {
        const repo = gitRepo(join(ROOT, "scan-quizs", runner));
        setup(repo, [["runtime", "add", "pi", "--adapter", "pi"]]);
        const log = join(ROOT, "logs", `scan-quizs-${runner}.jsonl`);
        mkdirSync(dirname(log), { recursive: true });
        process.env["FAKE_PI_LOG"] = log;
        const steps = [scan(), scan(false, true), scan(true)].map((command) => ({ label: command.label, result: shown(run(runner, repo, command), repo) }));
        return { steps, state: state(repo), quizsCalls: readFileSync(log, "utf8").split(LF).filter((line) => line.includes('"providers"')).length };
      });
      const python = results[0] as (typeof results)[number];
      const output = JSON.stringify(python.steps);
      for (const fragment of ["quizs.CMD（b1）", '\\"version\\": \\"b1\\"', "已登记：claude-code、codex、quizs"]) expect(output, fragment).toContain(fragment);
      expect(python.quizsCalls, "每次扫描问一次 providers list").toBe(3);
      for (const other of results.slice(1)) expect(other).toEqual(python);
    } finally {
      delete process.env["FAKE_PI_LOG"];
      process.env["PATH"] = saved;
    }
  });

  it("三种实现各在一个新仓库里扫描、登记：每一步的输出与最后的状态都与 Python 一致", () => {
    writeFileSync(join(BIN, "fake-pi.json"), JSON.stringify(GOOD));
    const results = RUNNERS.map((runner: Runner) => {
      const repo = gitRepo(join(ROOT, "scan", runner));
      setup(repo, [["runtime", "add", "pi", "--adapter", "pi"]]);
      const steps = [scan(), scan(false, true), scan(true), scan(true, true), scan(true, false, true)].map((command) => ({ label: command.label, result: shown(run(runner, repo, command), repo) }));
      return { steps, state: state(repo) };
    });
    const python = results[0] as (typeof results)[number];
    const output = JSON.stringify(python.steps);
    for (const fragment of ["pi.CMD（", "pi 0.80.4", "claude 9.9.9 (fake)", "[WinError 216]", "PATH 上没有", "已登记：claude-code、codex", "已登记：没有新的"]) {
      expect(output, fragment).toContain(fragment);
    }
    for (const other of results.slice(1)) expect(other).toEqual(python);
  });
});

