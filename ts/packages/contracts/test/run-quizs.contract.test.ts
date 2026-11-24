// run 的 Quizs 分支（第 212 轮，执行端迁 Quizs 阶段 D4）：按角色写的合同、版本记录的 adapter 是 quizs 时，run 不起 pi，改起
// quizs worker turn。每个场景按三份实现（Python、Node、Bun）各建一份相同的仓库（固定作者与时间，提交号相同）、合同对与 live 文件，
// 种好版本记录（adapter quizs、provider stepfun、model step-5-preview：prepare 用已有的记录、不去解析绑定，阶段 D 设计第 1 节；
// 第 214 轮配置中心放开 quizs 的执行角色之后，另有一例从真的 config 命令绑起），先用 Python 的 prepare 建好 attempt（三边相同），再跑同一条 run。quizs 一律是 tests/stub_quizs.py
// （QUIZS_CMD 指向它），原生组件是两个空文件（QUIZS_NATIVE），不调真实的 Quizs，也不碰任何提供方。比退出码、标准输出与标准错误、
// .agent/runs 下的全部证据：路径、时间、pid、用时与交给 Quizs 的截止换成占位符；重要的值另外直接断言。不写转义序列。
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PYTHON, TS_CONTEXT, json, sha } from "./attempt-fixtures.ts";
import { CONTEXT as CONFIG_CONTEXT, run as runConfig } from "./config-cli.ts";
import { REPO as KIT, runPythonCli } from "./harness.ts";
import { type Json, jsonOf, mdOf } from "./plan-fixtures.ts";
import { LF, type Runner, newRepo, normalize, put, removeCreated, runCommand, snapshotDir, tempDir } from "./repo-fixtures.ts";

afterAll(() => removeCreated());

const STUB = join(KIT, "tests", "stub_quizs.py");
const PI_STUB = join(KIT, "tests", "stub_pi.py");
const RUN_REL = ".agent/runs/t1/attempt-001";
const RUNNERS: readonly Runner[] = ["python", "node", "bun"];
const SEP = String.fromCharCode(92);
/** stub_quizs 的 live status 报的“现在”（2026-01-01T00:00:00Z）：比它早到期的证书是 expired。 */
const STUB_NOW_MS = 1767225600000;
/** 撑不完这一轮的到期时刻：载入时之后十分钟。时限 1200 秒再加 60 秒才够，所以总是不够；只看 60 秒余量的写法在前面的用例跑上
 *  九分钟之内都会放过（变异 T07 先前用两分钟，跑到这一例时已经过了一分半，看不出来）。只取一次，三边的报错文字相同。 */
const SOON_MS = Date.now() + 600_000;
const FAR_MS = 4102444800000;
/** 两个空文件当原生组件（stub 只看在不在）；另一个空目录当找不到。 */
const NATIVE = realpathSync.native(tempDir("rq-native"));
for (const name of ["worktree-runner.exe", "worktree-fs.exe"]) put(NATIVE, name, "");
const NO_NATIVE = realpathSync.native(tempDir("rq-native-none"));
const TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"];
const PLAN_ID = "tt-stepfun-1795413130419";
const REPORT_FIELDS = ["task_id", "plan_version", "attempt_id", "executor_status", "summary", "changed_files", "self_checks", "dod",
  "contract_conflicts", "interpretations", "unresolved_questions", "limitations"];
const NO_RESULT = "没有 result 事件：quizs 没有交回结局（事件流可能被截断，或进程被中断）";
/** 空的 worktree-runner.exe 起不来：两边的 run_capture 都记退出码 126（OSError），没有 isolation 那一行。 */
const PROBE_UNKNOWN = "隔离探针没有给出结论（worktree-runner --isolation-status 退出码 126）：看不出工作区的隔离有没有恢复，交出之前先核对它的完整性标签";

/** 一套 live 文件（续期脚本写的三个文件名；只有 stub 与预检看的键）。 */
const LIVE: Record<string, Json> = {
  "profile.json": { id: "stepfun-cn-step-plan", revision: "stepfun-chat-v1-20261025", model: "step-5-preview", thinking: ["low", "medium", "high"],
    valid_until: "2100-01-01T00:00:00.000Z", concurrency_limit: 4 },
  "plan.json": { schema_version: "quizs.live-plan.v1", plan_id: PLAN_ID, purpose: "qualified", model: "step-5-preview", credential_ref: "quizs:provider:stepfun",
    expires_at_ms: FAR_MS, max_requests: 600, max_tool_calls: 512, max_input_bytes: 4194304, max_output_tokens: 64000, turn_timeout_ms: 7200000,
    queue_timeout_ms: 900000, final_response_policy: "fenced_json_final_once_v1", final_response_reserve_ms: 300000 },
  "qualification.json": { schema_version: "quizs.qualification.v1", issued_at_ms: STUB_NOW_MS, expires_at_ms: FAR_MS, implementation_digest: "stub-build",
    capabilities: { max_output_tokens: 64000 } },
};
const RECORD: Json = {
  role: "execution", profile: "exec-quizs", runtime: "quizs", adapter: "quizs", provider: "stepfun", model: "step-5-preview", thinking: "high",
  created_at: "2026-01-01T00:00:00Z", created_by_attempt: "attempt-001", active_preset: null, config_sha256: null,
};

interface At {
  readonly repo: string;
  readonly wt: string;
  readonly runDir: string;
}

interface Case {
  readonly label: string;
  readonly status: number;
  /** 最后的状态（state.json）。 */
  readonly state: string;
  readonly scenario?: string;
  /** run 的 --timeout。 */
  readonly timeout?: number;
  /** 运行 run 时的环境变量：undefined 删掉。 */
  readonly env?: Record<string, string | undefined>;
  /** 版本记录改的字段。 */
  readonly record?: Json;
  readonly tools?: readonly string[];
  /** live 文件改的字段（null 删掉这个键）；值是 null 时整个文件不写。 */
  readonly live?: Record<string, Json | null>;
  /** 信箱里放名额库（空文件，live status 才带 --provider-state-dir）与 stub 读的占用。 */
  readonly permits?: Json;
  /** prepare 之后、run 之前动手。 */
  readonly before?: (at: At) => void;
  readonly text?: string | readonly string[];
  readonly shows?: Record<string, string | readonly string[]>;
  /** 交给 check 的是第一份实现的证据（路径换成占位符，没换时间与截止）。 */
  readonly check?: (raw: Record<string, string>, output: string) => void;
  /** 第 213 轮：run 之后再跑的一步（各边照样比）：review 写复审骨架（门禁的机械部分与载体的字样）；recover 先把状态改回 RUNNING、
   *  删掉 run.json（当作调度器在收集之前退出了），再 collect --recover。 */
  readonly then?: "review" | "recover";
  readonly thenStatus?: number;
  /** then 那一步的输出与复审骨架里要有的文字。 */
  readonly thenText?: string | readonly string[];
  /** 第 214 轮：不种版本记录，先用真的 config 命令（Python）登记 quizs 的 runtime、profile 并绑 execution，prepare 自己解析绑定、写记录；
   *  run 之前各边再跑一次 config doctor --json（同一个 QUIZS_CMD 与原生组件，各边照样比）。 */
  readonly configured?: boolean;
}

/** 第 214 轮：configured 那一例里配置中心写的东西（照 kit_install 的忽略规则），不进 git status。 */
const CONFIG_IGNORED = [".agent/config-history/", ".agent/audit/", ".agent/.config.lock/", ".agent/dispatch.local.json"];
/** 第 214 轮：configured 那一例的配置命令：quizs 的 runtime 与 profile，绑 execution。 */
const CONFIGURE: readonly (readonly string[])[] = [
  ["runtime", "add", "qz", "--adapter", "quizs"],
  ["profile", "add", "qexec", "--runtime", "qz", "--model", "stepfun/step-5-preview", "--thinking", "high"],
  ["role", "set", "execution", "qexec"],
];

/** 照 run.contract 的口径换掉用时、pid、随机后缀与执行说明的哈希，再换掉交给 Quizs 的截止（各自取的时刻）。 */
function scrub(text: string): string {
  return text
    .replace(/"wall_seconds": [0-9.e-]+/gu, '"wall_seconds": <S>')
    .replace(/"pid": [0-9]+/gu, '"pid": <PID>')
    .replace(/用时 [0-9]+ ms/gu, "用时 <MS> ms")
    .replace(/用时 [0-9]+[.][0-9]+s/gu, "用时 <S>s")
    .replace(/用时 [0-9]+[.][0-9]+ s/gu, "用时 <S> s")
    .replace(new RegExp(`("--deadline",${LF} *")[0-9]+"`, "gu"), '$1<DEADLINE>"')
    .replace(/"deadline_ms": [0-9]+/gu, '"deadline_ms": <DEADLINE>')
    .replace(/截止 [0-9]+ 毫秒/gu, "截止 <DEADLINE> 毫秒")
    // 第 214 轮：configured 那一例的版本记录带配置文件的哈希，各边的 worktree_root 不同
    .replace(/"config_sha256": "[0-9a-f]{64}"/gu, '"config_sha256": "<CONFIG>"')
    .replace(/配置 sha256 [0-9a-f]+/gu, "配置 sha256 <CONFIG>")
    .replace(/^[0-9]+$/gmu, "<PID>");
}

/** 第 214 轮：configured 那一例的配置（Python 的 config 命令，夹具，不在比较之列）；绑 execution 那一步不再警告未接通。 */
function configure(repo: string): void {
  withEnv({ CODEKIT_ACTOR: "user", CODEKIT_SECRET_STORE: "off" }, () => {
    for (const step of CONFIGURE) {
      const done = runPythonCli(["--repo", repo, "config", ...step], repo);
      const output = done.stdout.toString("utf8") + done.stderr.toString("utf8");
      if (done.status !== 0) throw new Error(`配置失败：${step.join(" ")}：${output}`);
      expect(output, step.join(" ")).not.toContain("没有接通");
    }
  });
}

function withEnv<T>(env: Record<string, string | undefined>, body: () => T): T {
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const apply = (values: Record<string, string | undefined>): void => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(env);
  try {
    return body();
  } finally {
    apply(saved);
  }
}

/** 一份 PREPARED 的 attempt：按角色写的合同、种好的版本记录、信箱里的 live 文件，Python 的 prepare 建的（三边相同）。 */
function prepared(runner: Runner, item: Case): { at: At; paths: Record<string, string> } {
  const ignored = [".agent/runs/", ".agent/mailbox/", ".agent/dispatch.config.json", ...(item.configured ? CONFIG_IGNORED : []), ""];
  const { repo, head } = newRepo(`rq-${runner}`, { ".gitignore": ignored.join(LF) });
  const wtRoot = realpathSync.native(tempDir(`rqwt-${runner}`));
  const data = jsonOf("t1", head);
  data["executor"] = { role: "execution", tools: item.tools ?? TOOLS, context_files: "project" };
  const jsonText = json(data);
  put(repo, ".agent/plans/t1.v1.md", mdOf("t1", head, { executor: "role:execution" }));
  put(repo, ".agent/plans/t1.v1.json", jsonText);
  put(repo, ".agent/dispatch.config.json", json({ worktree_root: wtRoot, kill_grace_seconds: 1 }));
  if (item.configured) configure(repo);
  else put(repo, ".agent/runs/t1/binding-v1.json", json({ ...RECORD, contract_json_sha256: sha(jsonText), ...item.record }));
  const live = join(repo, ".agent", "mailbox", "quizs-live", "stepfun");
  for (const [name, base] of Object.entries(LIVE)) {
    const change = item.live?.[name];
    if (change === null) continue;
    const merged: Json = { ...base, ...change };
    for (const [key, value] of Object.entries(change ?? {})) if (value === null) delete merged[key];
    put(live, name, json(merged));
  }
  if (item.permits !== undefined) {
    const state = join(repo, ".agent", "mailbox", "quizs-state");
    put(state, "provider-permits.sqlite", "");
    put(state, "stub-permits.json", json(item.permits));
  }
  const prep = runPythonCli(["--repo", repo, "prepare", "t1.v1"], repo);
  if (prep.status !== 0) throw new Error(`prepare 失败：${prep.stdout.toString("utf8")}${prep.stderr.toString("utf8")}`);
  const runDir = join(repo, ...RUN_REL.split("/"));
  const wt = (JSON.parse(readFileSync(join(runDir, "meta.json"), "utf8")) as { worktree: string }).worktree;
  item.before?.({ repo, wt, runDir });
  return { at: { repo, wt, runDir }, paths: { "<REPO>": repo, "<WT>": wt, "<WTROOT>": wtRoot, "<NATIVE>": NATIVE, "<NONATIVE>": NO_NATIVE } };
}

function runCase(item: Case): void {
  const results = [];
  let raw: Record<string, string> = {};
  for (const runner of RUNNERS) {
    const { at, paths } = prepared(runner, item);
    // pi 也指向桩：哪里把这一轮错送到 pi 的路上（变异就会），起的也是 stub_pi，不是 PATH 上真的 pi
    const env = {
      QUIZS_CMD: JSON.stringify([PYTHON, STUB]), QUIZS_NATIVE: NATIVE, STUB_SCENARIO: item.scenario ?? "ok", PI_DISPATCH_PI_CMD: JSON.stringify([PYTHON, PI_STUB]),
      QUIZS_LIVE_PLAN: undefined, QUIZS_PROVIDER_PROFILE: undefined, QUIZS_QUALIFICATION: undefined, ...item.env,
    };
    const argv = ["run", RUN_REL, ...(item.timeout === undefined ? [] : ["--timeout", String(item.timeout)])];
    const doctor = item.configured ? withEnv(env, () => doctorOf(runner, at.repo, paths)) : null;
    const result = withEnv(env, () => runCommand(runner, at.repo, argv, { command: ["run"], run_dir: RUN_REL, timeout: item.timeout ?? null, context: TS_CONTEXT }));
    const follow = item.then === undefined ? null : withEnv(env, () => followUp(item.then as "review" | "recover", runner, at, paths));
    const evidence = Object.fromEntries(Object.entries(snapshotDir(join(at.repo, ".agent", "runs"), paths)).map(([key, value]) => [key.replace("t1/attempt-001/", ""), value]));
    if (runner === "python") raw = evidence;
    // 截止各自取时刻、比之前换成占位符：这里核对每一边的 --deadline、run-started.json 与摘要里记的是同一个数
    const started = evidence["run-started.json"] === undefined ? null : parsed<Started>(evidence, "run-started.json");
    const summarized = evidence["events-summary.json"] === undefined ? null : parsed<Summary>(evidence, "events-summary.json").quizs["deadline_ms"];
    const deadline = started === null ? null : [argOf(started.command, "--deadline") === String(started.deadline_ms), summarized === started.deadline_ms];
    results.push({
      deadline,
      follow,
      doctor,
      status: result.status,
      stdout: scrub(normalize(result.stdout.toString("utf8"), paths)),
      stderr: scrub(normalize(result.stderr.toString("utf8"), paths)),
      evidence: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, scrub(value)])),
      cache: existsSync(join(at.repo, ".agent", "mailbox", "quizs-cache", "exec")),
    });
  }
  for (const result of results.slice(1)) expect(result).toEqual(results[0]);
  const first = results[0] as (typeof results)[number];
  const output = first.stdout + first.stderr;
  expect(first.status, JSON.stringify({ ...first, evidence: undefined })).toBe(item.status);
  expect(first.evidence["state.json"], output).toContain(`"state": "${item.state}"`);
  for (const wanted of typeof item.text === "string" ? [item.text] : item.text ?? []) expect(output).toContain(wanted);
  for (const [rel, wanted] of Object.entries(item.shows ?? {})) {
    const content = first.evidence[rel];
    expect(content, `证据 ${rel}`).toBeDefined();
    for (const piece of typeof wanted === "string" ? [wanted] : wanted) expect(content, `证据 ${rel}`).toContain(piece);
  }
  if (item.state === "PREPARED") {
    // 预检不过：没有领取，没有起 quizs，没有执行说明
    expect(Object.keys(first.evidence).filter((rel) => rel.startsWith("claim/") || rel.startsWith("quizs/") || ["run-started.json", "run.json", "instruction.md", "events.jsonl"].includes(rel))).toEqual([]);
    expect(first.evidence["history.jsonl"]).toContain('"event": "preflight_failed"');
    expect(output).toContain("预检失败：attempt 保持 PREPARED，未计入尝试次数。修正环境后可再次 run。");
  } else {
    expect(first.cache, "执行端的缓存根是 quizs-cache/exec").toBe(true);
    expect(first.deadline, "--deadline、run-started.json 与摘要的 quizs.deadline_ms 是同一个数").toEqual([true, true]);
  }
  if (first.follow !== null) {
    const shown = first.follow.stdout + first.follow.stderr + first.follow.review;
    expect(first.follow.status, shown).toBe(item.thenStatus);
    for (const wanted of typeof item.thenText === "string" ? [item.thenText] : item.thenText ?? []) expect(shown).toContain(wanted);
  }
  if (first.doctor !== null) {
    // config doctor 起的是 run 要起的同一个 quizs：版本取 providers list 的 build_id，就绪取 live status，execution 已接通、全部就绪
    expect(first.doctor.status, first.doctor.stdout + first.doctor.stderr).toBe(0);
    const answer = JSON.parse(first.doctor.stdout) as { ready: boolean; roles: Record<string, unknown>[] };
    const row = answer.roles.find((entry) => entry["role"] === "execution") ?? {};
    expect([answer.ready, row["adapter"], row["source"], row["version"], row["connected"], row["model_listed"], row["auth_ready"], row["thinking_supported"], row["problems"]])
      .toEqual([true, "quizs", "env", "stub-build", true, true, true, true, []]);
  }
  item.check?.(raw, output);
}

/** 第 214 轮：configured 那一例在 run 之前跑的 config doctor --json（照比较口径换过）。 */
function doctorOf(runner: Runner, repo: string, paths: Record<string, string>): { status: number; stdout: string; stderr: string } {
  const done = runConfig(runner, repo, {
    label: "doctor --json", argv: ["doctor", "--json"], args: (root) => ({ command: ["config", "doctor"], repo: root, record: null, json: true, context: CONFIG_CONTEXT }),
  });
  return { status: done.status, stdout: scrub(normalize(done.stdout.toString("utf8"), paths)), stderr: scrub(normalize(done.stderr.toString("utf8"), paths)) };
}

/** run 之后的那一步（见 Case.then），交回退出码、输出与复审骨架（照比较口径换过）。 */
function followUp(then: "review" | "recover", runner: Runner, at: At, paths: Record<string, string>): { status: number; stdout: string; stderr: string; review: string } {
  let done;
  if (then === "recover") {
    put(at.runDir, "state.json", json({ state: "RUNNING", at: "2026-01-01T00:00:00Z" }));
    rmSync(join(at.runDir, "run.json"));
    done = runCommand(runner, at.repo, ["collect", RUN_REL, "--recover"], { command: ["collect"], run_dir: RUN_REL, recover: true, context: TS_CONTEXT });
  } else {
    done = runCommand(runner, at.repo, ["review-draft", RUN_REL], { command: ["review-draft"], run_dir: RUN_REL, out: null, force: false, context: TS_CONTEXT });
  }
  const review = join(at.repo, ".agent", "reviews", "t1", "attempt-001.md");
  return {
    status: done.status,
    stdout: scrub(normalize(done.stdout.toString("utf8"), paths)),
    stderr: scrub(normalize(done.stderr.toString("utf8"), paths)),
    review: existsSync(review) ? scrub(normalize(readFileSync(review, "utf8"), paths)) : "",
  };
}

/** argv 里旗标后面的那个值。 */
const argOf = (cmd: readonly string[], flag: string): string | undefined => cmd[cmd.indexOf(flag) + 1];
const parsed = <T>(raw: Record<string, string>, rel: string): T => JSON.parse(raw[rel] as string) as T;
interface Started {
  readonly command: string[];
  readonly timeout_seconds: number;
  readonly deadline_seconds: number;
  readonly deadline_ms: number;
  readonly carrier: string;
}
interface Summary {
  readonly final_stop_reason: string | null;
  readonly ok: boolean;
  readonly problems: string[];
  readonly quizs: Record<string, unknown>;
}

/** 正常跑完：参数、每回合的文件与收集的结果都照设计第 2、4 节。 */
function checkOk(raw: Record<string, string>): void {
  const started = parsed<Started>(raw, "run-started.json");
  const cmd = started.command;
  expect(cmd.slice(0, 4)).toEqual([PYTHON, STUB, "worker", "turn"]);
  const flags = cmd.filter((part) => part.startsWith("--"));
  expect(new Set(flags).size, "每个旗标只出现一次").toBe(flags.length);
  expect(Object.fromEntries(["--provider", "--model", "--thinking", "--tools", "--session-id", "--max-requests", "--max-tool-calls", "--max-input-bytes",
    "--max-response-bytes", "--max-object-bytes", "--tool-preview-bytes", "--heartbeat-ms", "--max-format-recoveries", "--max-command-denials"].map((flag) => [flag, argOf(cmd, flag)]))).toEqual({
    "--provider": "stepfun", "--model": "step-5-preview", "--thinking": "high", "--tools": TOOLS.join(","), "--session-id": "exec-t1.v1.a001",
    "--max-requests": "600", "--max-tool-calls": "512", "--max-input-bytes": "4194304", "--max-response-bytes": "8388608", "--max-object-bytes": "8388608",
    "--tool-preview-bytes": "65536", "--heartbeat-ms": "15000", "--max-format-recoveries": "16", "--max-command-denials": "12",
  });
  expect(flags.includes("--worktree") && !flags.includes("--on-unsupported")).toBe(true);
  const run = ["<REPO>", ".agent", "runs", "t1", "attempt-001", "quizs"].join(SEP);
  expect([argOf(cmd, "--cwd"), argOf(cmd, "--readonly-root"), argOf(cmd, "--system-append"), argOf(cmd, "--prompt"), argOf(cmd, "--session-dir"),
    argOf(cmd, "--live-plan"), argOf(cmd, "--final-schema"), argOf(cmd, "--output-limits")]).toEqual([
    "<WT>", `${run}${SEP}inputs`, `${run}${SEP}system.md`, `@${run}${SEP}prompt.md`, `${run}${SEP}session`, `${run}${SEP}live-plan.json`,
    `${run}${SEP}final-schema.json`, `${run}${SEP}output-limits.json`]);
  const mailbox = ["<REPO>", ".agent", "mailbox"].join(SEP);
  expect([argOf(cmd, "--provider-state-dir"), argOf(cmd, "--provider-profile"), argOf(cmd, "--worktree-runner")]).toEqual([
    `${mailbox}${SEP}quizs-state`, [mailbox, "quizs-live", "stepfun", "profile.json"].join(SEP), `<NATIVE>${SEP}worktree-runner.exe`]);
  // 时限 1200 秒：余量 min(60, max(5, 120)) = 60，截止 E = min(1140, 7200) = 1140；--deadline 是领取时的毫秒数加 E 秒
  expect([started.timeout_seconds, started.deadline_seconds, started.carrier]).toEqual([1200, 1140, "quizs"]);
  expect(argOf(cmd, "--deadline")).toBe(String(started.deadline_ms));
  expect(started.deadline_ms).toBeGreaterThan(Date.now() + 900_000);
  expect(parsed<Summary>(raw, "events-summary.json").quizs["deadline_ms"]).toBe(started.deadline_ms);
  // 每回合的文件
  expect(raw["quizs/prompt.md"]).toBe(`${raw["plan.md"] as string}${LF}${raw["instruction.md"] as string}`);
  expect([raw["quizs/inputs/plan.md"], raw["quizs/inputs/instruction.md"]]).toEqual([raw["plan.md"], raw["instruction.md"]]);
  const plan = parsed<Json>(raw, "quizs/live-plan.json");
  expect(plan).toEqual({ ...LIVE["plan.json"], plan_id: `${PLAN_ID}.t1.v1.a001` });
  expect(Object.keys(plan)).toEqual(Object.keys(LIVE["plan.json"] as Json));
  const schema = parsed<{ type: string; required: string[]; properties: Record<string, Json> }>(raw, "quizs/final-schema.json");
  expect([schema.type, schema.required]).toEqual(["object", REPORT_FIELDS]);
  expect([schema.properties["task_id"], schema.properties["plan_version"], schema.properties["attempt_id"], schema.properties["executor_status"]]).toEqual([
    { const: "t1" }, { const: 1 }, { const: "t1.v1.a001" }, { enum: ["completed", "blocked", "partial"] }]);
  expect(parsed<Json>(raw, "quizs/output-limits.json")).toEqual({ raw_bytes: 4194304, summary_bytes: 4096, envelope_bytes: 8192 });
  expect(parsed<Json>(raw, "quizs/job-limits.json")).toEqual({ activeProcessLimit: 128, memoryLimitBytes: 8589934592, basis: "tt-exec" });
  expect(parsed<Json>(raw, "quizs/command-profile.json")["cacheRoot"]).toBe([mailbox, "quizs-cache", "exec"].join(SEP));
  expect(raw["quizs/system.md"]).toContain(`## 仓库的规则文件（AGENTS.md）${LF}${LF}下面是工作目录里的规则文件`);
  expect(raw["quizs/system.md"]?.endsWith(`# AGENTS${LF}`)).toBe(true);
  const summary = parsed<Summary>(raw, "events-summary.json");
  expect([summary.ok, summary.final_stop_reason, summary.problems]).toEqual([true, "stop", []]);
}

const preflightFailed = (label: string, problem: string, extra: Partial<Case> = {}): Case => ({
  label, status: 3, state: "PREPARED", text: `PREFLIGHT ${problem}`, shows: { "preflight/preflight.json": ['"ok": false', problem] }, ...extra,
});

const CASES: Case[] = [
  // --- 跑完 ---
  {
    label: "正常跑完：NEEDS_REVIEW，退出码 0", status: 0, state: "NEEDS_REVIEW", text: ["RUNNING t1.v1.a001（时限 1200s）", "NEEDS_REVIEW t1.v1.a001", "Summary: "],
    shows: {
      "instruction.md": ["你是本任务的执行器，在 Quizs 的工作区模式下运行。", "单轮时限：1140 秒", "只剩 5 分钟时 Quizs 收回工具", "自检照抄（bash 的 argv）"],
      "report-status.json": ['"status": "json_ok"', '"executor_status": "completed"'], "scope.json": '"ok": true', "changes.json": '"path": "src/a.ts"',
      "events-summary.json": ['"carrier": "quizs"', '"deadline_ms": <DEADLINE>'], "preflight/preflight.json": ['"ok": true', '"carrier": "quizs"'],
      "preflight/quizs-live-status.json": ['"exit_code": 0', '"state": "ready"'], "preflight/context-files.json": ['"carrier": "quizs"', '"scope": "worktree"'],
      "executor.json": '"provider": "stepfun"', "run.json": ['"exit_code": 0', '"timed_out": false'],
      // 第 213 轮：摘要按载体称呼进程，加 quizs 的四行与参数摘要的备注；有 result、隔离已恢复，不跑探针（两个空的 .exe 跑了就会失败）
      "summary.md": ["- quizs 退出码：0 · 用时 <S>s / 上限 1200s", "- quizs：退出码 0 · stop_reason COMPLETED · 错误 无 · 取消来源 无 · 到了截止：否（截止 <DEADLINE> 毫秒）",
        "- quizs 的思考档位：要求 high · 映射 high · 生效 未回报 · 物理请求 2 次 · 用量不明的请求 0 次",
        "- quizs 的退回：被拒的调用 无 · 执行报告 schema 退回 无 · 格式退回 0 次", "- 工作区隔离：restored（来源 result）· 结束时请求在途：否",
        "Quizs 的事件流只记工具参数的摘要（command_evidence 是 digest_only）"],
    },
    then: "review", thenStatus: 0,
    thenText: ["- 运行（quizs）：退出码 0 · 用时 <S> s / 上限 1200 s · 正常结束", "- quizs：退出码 0 · stop_reason COMPLETED", "| G1 执行完整 | passed |"],
    check: checkOk,
  },
  {
    label: "名额都被活着的回合占着：只打 NOTE，照常跑", status: 0, state: "NEEDS_REVIEW", permits: { capacity: 4, occupied: 4, orphaned: 0 },
    text: "NOTE  这一档的并发名额现在都被活着的 quizs 回合占着（容量 4、占用 4）", shows: { "preflight/quizs-live-status.json": '"orphaned": 0' },
  },
  {
    label: "最后回答格式不对（退出 4）：报告从最后一段文字救回，事件流不算 ok", status: 1, state: "NEEDS_REVIEW", scenario: "noformat",
    shows: { "report-status.json": '"status": "json_ok"', "executor-report.json": '"attempt_id": "t1.v1.a001"' },
    check: (raw) => {
      const summary = parsed<Summary>(raw, "events-summary.json");
      expect([summary.final_stop_reason, summary.problems, summary.quizs["format_rejections"]]).toEqual(["FINAL_OUTPUT_FORMAT", ["quizs 退出码 4（FINAL_OUTPUT_FORMAT）"], 1]);
    },
  },
  {
    label: "到了交给 Quizs 的截止（退出 5）：TIMEOUT，打请求在途的提示", status: 1, state: "TIMEOUT", scenario: "deadline",
    text: ["TIMEOUT t1.v1.a001", "NOTE  quizs 停下时最后一个请求还在途、结果不明", "quizs permits release --provider-state-dir quizs-state"],
    check: (raw) => {
      const summary = parsed<Summary>(raw, "events-summary.json");
      expect([summary.quizs["deadline_reached"], summary.quizs["request_in_flight_at_end"], summary.quizs["cancel_source"]]).toEqual([true, true, "deadline"]);
      expect(parsed<{ timed_out: boolean }>(raw, "run.json").timed_out, "调度器自己的时限没到").toBe(false);
    },
  },
  {
    label: "写到单次输出上限（退出 4）：final_stop_reason 是 length", status: 1, state: "NEEDS_REVIEW", scenario: "cutoff",
    check: (raw) => {
      const summary = parsed<Summary>(raw, "events-summary.json");
      expect([summary.final_stop_reason, summary.quizs["reason"]]).toEqual(["length", "OUTPUT_TOKEN_LIMIT"]);
      expect(raw["changes.json"]?.trim()).toBe("[]");
    },
  },
  {
    label: "上一次 attempt 写到上限被截断、一个文件没改：Quizs 版执行说明照样加那一段（第 182 轮）", status: 0, state: "NEEDS_REVIEW",
    before: ({ runDir }) => {
      put(join(runDir, ".."), "attempt-000/events-summary.json", json({ final_stop_reason: "length" }));
      put(join(runDir, ".."), "attempt-000/changes.json", json([]));
    },
    shows: { "instruction.md": ["## 上一次 attempt（attempt-000）", "不要反复推演；报告从简。"], "quizs/prompt.md": "## 上一次 attempt（attempt-000）" },
  },
  {
    label: "名额排队超时（退出 5、没有回复）：INFRA_FAILURE", status: 1, state: "INFRA_FAILURE", scenario: "queue", text: "INFRA_FAILURE t1.v1.a001",
    check: (raw) => expect(parsed<Summary>(raw, "events-summary.json").final_stop_reason).toBe("QUEUE_TIMEOUT"),
  },
  {
    label: "Quizs 自己没起来（退出 2）：INFRA_FAILURE", status: 1, state: "INFRA_FAILURE", scenario: "startfail", shows: { "stderr.log": "Quizs prototype: USAGE: Unsupported route" },
    check: (raw) => expect(parsed<Summary>(raw, "events-summary.json").final_stop_reason).toBe("USAGE"),
  },
  // --- 第 213 轮：信号、隔离与恢复收集（时限 12 秒：余量 5 秒，截止 E = 7 秒；预留 1 秒才过得了预检） ---
  {
    label: "挂住、接了 CTRL_BREAK：TIMEOUT，有 result（cancel_source signal），隔离照 result、不跑探针", status: 1, state: "TIMEOUT", scenario: "hang",
    timeout: 12, live: { "plan.json": { final_response_reserve_ms: 1000 } }, text: ["RUNNING t1.v1.a001（时限 12s）", "TIMEOUT t1.v1.a001"],
    shows: { "instruction.md": ["单轮时限：7 秒", "只剩 1 分钟时 Quizs 收回工具"], "run.json": ['"timed_out": true', '"ctrl_break": "sent"', '"exit_code": 5'],
      "summary.md": ["- quizs 退出码：5", "- 工作区隔离：restored（来源 result）· 结束时请求在途：否"] },
    check: (raw) => {
      const summary = parsed<Summary>(raw, "events-summary.json");
      expect([summary.problems, summary.quizs["cancel_source"], summary.quizs["isolation"]]).toEqual([
        ["quizs 退出码 5（CANCELLED）"], "signal", { state: "restored", source: "result" }]);
    },
  },
  {
    label: "挂住、不理 CTRL_BREAK、被杀（没有 result）：空的 runner 上隔离探针确定失败（退出码 126），记成问题，G1 不过", status: 1, state: "TIMEOUT",
    scenario: "hardhang", timeout: 12, live: { "plan.json": { final_response_reserve_ms: 1000 } },
    text: ["TIMEOUT t1.v1.a001", "NOTE  quizs 停下时最后一个请求还在途、结果不明"],
    shows: { "summary.md": ["- 工作区隔离：unknown（来源 probe，探针退出码 126）· 结束时请求在途：是", "## 复审需要关注", "quizs permits release --provider-state-dir quizs-state"] },
    then: "review", thenStatus: 0,
    thenText: ["- 运行（quizs）：退出码 ", "| G1 执行完整 | failed | 工具：不通过；运行超时；quizs 退出码为 ", "隔离探针没有给出结论（worktree-runner --isolation-status 退出码 126）"],
    check: (raw) => {
      const summary = parsed<Summary>(raw, "events-summary.json");
      expect([summary.problems, summary.quizs["isolation"], summary.quizs["request_in_flight_at_end"], summary.ok]).toEqual([
        [NO_RESULT, PROBE_UNKNOWN], { state: "unknown", source: "probe", exit_code: 126 }, true, false]);
    },
  },
  {
    label: "收尾时工作区的隔离没恢复（退出 7）：隔离问题，G1 不过；有 result，不跑探针", status: 1, state: "NEEDS_REVIEW", scenario: "unrestored",
    shows: { "summary.md": ["- quizs：退出码 7 · stop_reason INTERNAL_ERROR · 错误 ISOLATION_UNRESTORED", "- 工作区隔离：unrestored（来源 result）"] },
    then: "review", thenStatus: 0, thenText: ["| G1 执行完整 | failed | 工具：不通过；quizs 退出码为 7；", "quizs 报告工作区的隔离没有恢复（isolation_unrestored）"],
    check: (raw) => {
      const summary = parsed<Summary>(raw, "events-summary.json");
      expect([summary.problems.length, summary.quizs["isolation"]]).toEqual([2, { state: "unrestored", source: "result" }]);
    },
  },
  {
    label: "调度器在收集之前退出：collect --recover 照 run-started.json 补 run.json（截止照带），没有结局就跑探针，打在途提示", status: 1,
    state: "CANCELLED", scenario: "hardhang", timeout: 12, live: { "plan.json": { final_response_reserve_ms: 1000 } },
    then: "recover", thenStatus: 0, thenText: ["CANCELLED（恢复收集；事件可能不完整）", "NOTE  quizs 停下时最后一个请求还在途、结果不明"],
    shows: { "run.json": ['"recovered": true', '"interrupted": true', '"carrier": "quizs"'], "candidate.json.partial": '"tree"', "history.jsonl": '"event": "recovered_collection"' },
    check: (raw) => {
      const summary = parsed<Summary>(raw, "events-summary.json");
      expect([summary.problems, summary.quizs["isolation"]]).toEqual([[NO_RESULT, PROBE_UNKNOWN], { state: "unknown", source: "probe", exit_code: 126 }]);
      const run = parsed<{ timed_out: boolean; deadline_ms: number }>(raw, "run.json");
      expect([run.timed_out, run.deadline_ms]).toEqual([false, parsed<Started>(raw, "run-started.json").deadline_ms]);
    },
  },
  // --- 第 214 轮：配置中心放开 quizs 的执行角色，从真的 config 命令绑起 ---
  {
    label: "config 命令绑 quizs（runtime、profile、role set execution）：doctor 就绪，prepare 写出 adapter quizs 的版本记录，run 走 Quizs 分支",
    status: 0, state: "NEEDS_REVIEW", configured: true, text: ["RUNNING t1.v1.a001（时限 1200s）", "NEEDS_REVIEW t1.v1.a001"],
    shows: { "run.json": '"carrier": "quizs"', "summary.md": "- quizs：退出码 0 · stop_reason COMPLETED" },
    check: (raw) => {
      const record = parsed<Record<string, unknown>>(raw, "t1/binding-v1.json");
      expect([record["role"], record["profile"], record["runtime"], record["adapter"], record["provider"], record["model"], record["thinking"]])
        .toEqual(["execution", "qexec", "qz", "quizs", "stepfun", "step-5-preview", "high"]);
      expect(parsed<{ executor_binding: Record<string, unknown> }>(raw, "meta.json").executor_binding["adapter"]).toBe("quizs");
    },
  },
  // --- 预检不过：留在 PREPARED，不领取 ---
  preflightFailed("live 文件过期（live status 报 expired）", "Quizs 的 live 文件现在不能用（live status 报 expired，QUALIFICATION_EXPIRED）",
    { live: { "qualification.json": { expires_at_ms: STUB_NOW_MS - 1 } } }),
  preflightFailed("证书撑不完这一轮的时限再加 60 秒", `资格证书撑不完这一轮（${SOON_MS} 毫秒时到期）：这一轮的时限 1200 秒再加 60 秒`,
    { live: { "qualification.json": { expires_at_ms: SOON_MS } } }),
  preflightFailed("提供方档案的 valid_until 撑不完这一轮", `提供方档案撑不完这一轮（valid_until ${new Date(SOON_MS).toISOString()}）`,
    { live: { "profile.json": { valid_until: new Date(SOON_MS).toISOString() } } }),
  preflightFailed("plan 不是代码块交差", "live plan 的交差策略是 last_request_without_tools，执行端要 fenced_json_final_once_v1",
    { live: { "plan.json": { final_response_policy: "last_request_without_tools" } } }),
  preflightFailed("plan 没有 final_response_reserve_ms", "live plan 里没有 final_response_reserve_ms（正整数毫秒）",
    { live: { "plan.json": { final_response_reserve_ms: null } } }),
  preflightFailed("工具里有 powershell", "Quizs 的工作区模式没有这些工具：powershell（只有 bash、read、grep、find、ls、edit、write）",
    { tools: [...TOOLS, "powershell"] }),
  preflightFailed("provider 不是 Quizs 的路由", "Quizs 没有 step 这条路由（认的是 deepseek、minimax、stepfun、glm）", { record: { provider: "step" } }),
  preflightFailed("档案不认这个思考档位", "思考级别 high 不在提供方档案认的 low、medium 里", { live: { "profile.json": { thinking: ["low", "medium"] } } }),
  preflightFailed("--timeout 1：时间不够", "时间不够：这一轮的时限 1 秒，交给 Quizs 的截止 -4 秒", { timeout: 1 }),
  preflightFailed("找不到原生组件", "找不到 Quizs 的原生组件（worktree-runner.exe、worktree-fs.exe）", { env: { QUIZS_NATIVE: NO_NATIVE } }),
  preflightFailed("名额被已退出进程的请求堵住", "这一档的并发名额被已退出进程留下的结果不明请求堵住了（容量 4、占用 4、其中已退出 2）",
    { permits: { capacity: 4, occupied: 4, orphaned: 2 } }),
  preflightFailed("信箱里没有这个提供方的 live 文件，环境也没给", "没有设 QUIZS_LIVE_PLAN",
    { live: { "profile.json": null, "plan.json": null, "qualification.json": null } }),
];

describe("run 的 Quizs 分支", () => {
  for (const item of CASES) it(item.label, () => runCase(item), 240_000);
});
