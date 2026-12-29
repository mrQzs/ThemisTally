"""T121 E1 黑盒基准：执行报告瘦身、围栏抢救、直接文件尾块与 collect 回填。

只调用基线公开入口及合同 PS-1..PS-3；目标导出在用例内动态 import。
动态探针使用官方 run_bun_probe；基线缺导出属于预期，收集阶段不导入它们。
"""

from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"


def probe(body, timeout=180):
    return run_bun_probe(
        'import assert from "node:assert/strict";\n' + body,
        cwd=str(TS), timeout=timeout,
    )


FIXTURE = r'''
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join, basename } = await import("node:path");
const { initFileAttributes } = await import("@themis/base/native");
await initFileAttributes();
const root = mkdtempSync(join(tmpdir(), "themis-t121-"));
const py = (v) => v instanceof Map ? v : Array.isArray(v) ? v.map(py)
  : v && typeof v === "object" ? new Map(Object.entries(v).map(([k, x]) => [k, py(x)])) : v;
const { loads, dumps } = await import("@themis/base/pyjson");
const readJson = (file) => loads(readFileSync(file, "utf8"));
const meta = py({ task_id: "T121", plan_version: 3, attempt_id: "att_meta", worktree: root,
  base_sha: "0".repeat(40) });
meta.set("plan_version", 3n);
const contract = py({ authorization: { executor: ["local_test"] }, checks: [],
  definition_of_done: [{ id: "D01" }] });
const executor = py({ tools: ["bash"] });
try {
'''
FOOTER = "\n} finally { rmSync(root, { recursive: true, force: true }); }\n"


RUN_FIXTURE = r'''
const { execFileSync } = await import("node:child_process");
const { initFileAttributes } = await import("@themis/base/native");
await initFileAttributes();
const repoDir = join(root, "repo"), workDir = join(root, "worktree");
const runDir = join(repoDir, ".agent", "runs", "T121", "attempt-001");
mkdirSync(repoDir);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true,
  env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "NUL" } }).trim();
git(repoDir, "init", "-q"); git(repoDir, "config", "user.email", "test@example.invalid");
git(repoDir, "config", "user.name", "Test");
writeFileSync(join(repoDir, "README.md"), "# test\n"); git(repoDir, "add", "-A"); git(repoDir, "commit", "-q", "-m", "init");
const baseSha = git(repoDir, "rev-parse", "HEAD");
git(repoDir, "worktree", "add", "-q", "-b", "att-001", workDir, baseSha);
mkdirSync(runDir, { recursive: true });
writeFileSync(join(runDir, "plan.md"), "# T121\n\n## Goal\ncollect integration\n");
writeFileSync(join(runDir, "state.txt"), "RUNNING\n");
writeFileSync(join(workDir, "changed.txt"), "real worktree change\n");
const collectMeta = py({ task_id: "T121", plan_version: 3, attempt_id: "attempt-001", base_sha: baseSha,
  worktree: workDir, repository: repoDir, platform: process.platform, python: "bun" });
collectMeta.set("plan_version", 3n);
const collectContract = py({ scope: { allowed_modified_files: ["**"], allowed_new_files: ["**"],
  allowed_deleted_files: [], forbidden_paths: [], dependency_changes: "forbidden" }, checks: [], budget: { max_wall_seconds: 120 },
  authorization: { executor: [] }, definition_of_done: [{ id: "D01", text: "evidence" }],
  executor: { role: "execution", provider: "stepfun", model: "step-5", thinking: "high", tools: ["bash"] } });
collectContract.get("budget").set("max_wall_seconds", 120n);
collectContract.get("budget").set("max_wall_seconds_total", 1200n);
collectContract.get("budget").set("max_wall_seconds_per_attempt", 600n);
const collectExecutor = py({ provider: "stepfun", model: "step-5", thinking: "high", tools: ["bash"], context_files: "none" });
const collectSummary = py({ ok: true, problems: [], warnings: [], complete: true, terminal_event: "mail_send",
  lines: 0n, final_stop_reason: "stop", auto_retries: [], compactions: 0n, assistant_messages: 1n,
  tool_calls: {}, tool_errors: 0n, requested_model: { provider: "stepfun", model: "step-5", thinking: "high" },
  actual_models: [{ provider: "stepfun", model: "step-5" }], response_models: [], model_match: true,
  provider_thinking_levels: [], thinking_evidence: "provider_reported",
  usage: { input: 100n, output: 50n, cacheRead: 0n, cacheWrite: 0n, totalTokens: 150n },
  cost: { total: null, status: "unknown", known: false }, command_evidence: "broker_ipc", carrier: "quizs",
  quizs: { exit_code: 0n, normalized_code: 0n, stop_reason: "stop", error_class: null, reason: null,
    cancel_source: null, deadline_reached: false, deadline_ms: 60000n,
    thinking: { requested: "high", mapped: "high", effective: "high" }, physical_attempts: 1n,
    usage_unknown_attempts: 0n, rejected_calls: {}, schema_rejections: {}, format_rejections: 0n,
    isolation: { state: "restored", source: "broker" }, request_in_flight_at_end: false, warnings: [] } });
const commands = Array.from({ length: 12 }, (_, i) => "cmd" + i);
collectSummary.set("shell_commands", commands);
const collectInfo = py({ exit_code: 0n, timed_out: false, wall_seconds: 1.25,
  broker_summary: collectSummary, broker_final_text: "" });
'''


def test_dynamic_collect_integrates_salvage_hydrate_before_decision():
    """D07 EX-2a：真实临时 git worktree collect 的抢救→回填→决策时序。"""
    probe(FIXTURE + RUN_FIXTURE + r'''
const { collect } = await import("./packages/dispatcher/src/collect.ts");
const { Repo } = await import("./packages/dispatcher/src/repo.ts");
writeFileSync(join(runDir, "run.json"), JSON.stringify({ exit_code: 0, timed_out: false, wall_seconds: 1.25 }));
const slim = '{"executor_status":"completed","dod_evidence_map":{"D01":{"status":"done","impl_location":"changed.txt:1#x"}}}';
collectInfo.set("broker_final_text", "# report\n```json\n" + slim + "``");
let captured = null;
const sessions = () => ({
  mode: "on",
  batteries: new Map([["report-screen", { thresholds: new Map() }]]),
  records: [],
  settings: { model: "test" },
  async ask(_battery, state) {
    captured = state;
    assert.ok(existsSync(join(runDir, "scope.json")), "scope 必须先写盘");
    assert.ok(existsSync(join(runDir, "executor-report.json")), "extractReport 抢救须先写盘");
    const atDecision = readJson(join(runDir, "executor-report.json"));
    assert.equal(atDecision.get("task_id"), "T121", "hydrate 必须先于 decideReportScreen");
    return new Map();
  },
});
const state = await collect(new Repo(repoDir), runDir, collectMeta, collectContract,
  collectExecutor, collectInfo, sessions, { reportScreen: () => null });
assert.equal(state, "NEEDS_REVIEW");
const status = readJson(join(runDir, "report-status.json"));
assert.equal(status.get("status"), "json_ok"); assert.equal(status.get("fence_salvaged"), true);
assert.equal(status.has("interpretations_missing"), false);
const scope = readJson(join(runDir, "scope.json"));
const report = readJson(join(runDir, "executor-report.json"));
assert.deepEqual(scope.get("files").map((x) => x.get("path")), ["changed.txt"]);
assert.deepEqual(report.get("changed_files"), scope.get("files").map((x) => x.get("path")));
assert.equal(typeof report.get("plan_version"), "bigint"); assert.equal(report.get("plan_version"), 3n);
assert.deepEqual(report.get("self_checks"), commands.slice(-10));
assert.equal(report.get("dod")[0].get("id"), "D01");
assert.ok(captured, "真实 collect 必须调用决策会话");
const map = captured.get("executor_report").get("dod_evidence_map");
assert.ok(map instanceof Map); assert.ok(map.has("D01"));
assert.equal(map.get("D01").get("status"), "done");
''' + FOOTER)


def test_dynamic_collect_keeps_legacy_three_field_dod_and_hydrates():
    """D07 EX-2b：真实 collect 兼容旧三字段 dod，空 finalText 保持 missing。"""
    probe(FIXTURE + RUN_FIXTURE + r'''
const { collect } = await import("./packages/dispatcher/src/collect.ts");
const { Repo } = await import("./packages/dispatcher/src/repo.ts");
const legacyDod = [{ id: "D01", status: "done", note: "legacy note" }];
writeFileSync(join(runDir, "executor-report.json"), JSON.stringify({
  executor_status: "completed", dod: legacyDod, changed_files: ["explicit.txt"],
}), "utf8");
let captured = null;
const sessions = () => ({
  mode: "on", batteries: new Map([["report-screen", { thresholds: new Map() }]]),
  records: [], settings: { model: "test" },
  async ask(_battery, state) { captured = state; return new Map(); },
});
const state = await collect(new Repo(repoDir), runDir, collectMeta, collectContract,
  collectExecutor, collectInfo, sessions, { reportScreen: () => null });
assert.equal(state, "NEEDS_REVIEW");
assert.equal(readJson(join(runDir, "report-status.json")).get("status"), "missing");
const report = readJson(join(runDir, "executor-report.json"));
assert.deepEqual(report.get("dod").map((x) => Object.fromEntries(x)), legacyDod);
assert.equal(report.has("dod_evidence_map"), false);
assert.deepEqual(report.get("changed_files"), ["explicit.txt"]);
assert.equal(report.get("task_id"), "T121");
assert.equal(typeof report.get("plan_version"), "bigint");
assert.equal(report.get("self_checks").length, 10);
assert.ok(captured);
assert.equal(captured.get("executor_report").has("dod_evidence_map"), false);
''' + FOOTER)


def test_dynamic_run_quizs_reads_direct_report_into_final_text():
    """D03：真实 runQuizs 只替换外部执行器/会话边界，验证磁盘直接文件尾块。"""
    probe(FIXTURE + RUN_FIXTURE + r'''
const { mkdirSync: makeRaw, rmSync: removeRaw } = await import("node:fs");
const { mock } = await import("bun:" + "test");
const { pathToFileURL } = await import("node:url");
assert.equal(existsSync(join(runDir, "run.json")), false, "fixture 不应预建 run.json");
const nativeDir = join(root, "native"); makeRaw(nativeDir);
for (const name of ["worktree-runner.exe", "worktree-fs.exe", "broker-pipe.exe"]) writeFileSync(join(nativeDir, name), "fixture");
const mailbox = join(repoDir, ".agent", "mailbox"), liveDir = join(mailbox, "quizs-live", "stepfun");
makeRaw(liveDir, { recursive: true });
const livePlan = { plan_id: "p121", turn_timeout_ms: 600000, final_response_reserve_ms: 10000 };
for (const [name, value] of [["plan.json", livePlan], ["profile.json", { id: "stepfun-cn-step-plan" }], ["qualification.json", {}]])
  writeFileSync(join(liveDir, name), JSON.stringify(value));
const cacheDir = join(mailbox, "quizs-cache", "exec"); makeRaw(cacheDir, { recursive: true });
writeFileSync(join(cacheDir, ".low-labelled"), "fixture");
const fakeQuizs = join(root, "fake-quizs.mjs");
writeFileSync(fakeQuizs, `console.log(JSON.stringify({ state: "ready", profile: { model: "step-5", thinking: ["high"], valid_until: "2100-01-01T00:00:00Z" }, plan: { final_response_policy: "v2_mail_send", expires_at_ms: 4102444800000 }, certificate: { expires_at_ms: 4102444800000 } }));\n`);
process.env.THEMIS_QUIZS_CMD = JSON.stringify([process.execPath, fakeQuizs]);
process.env.THEMIS_NATIVE_DIR = nativeDir;
const direct = '{"executor_status":"completed","dod_evidence_map":{"D01":{"status":"done"}},"interpretations":[]}';
const old = '{"executor_status":"blocked","dod":[]}';
const draftDir = join(runDir, "quizs", "draft");
const directReport = join(draftDir, "executor-report.json");
assert.equal(existsSync(join(runDir, "quizs")), false, "launchPrep 负责创建 draft");
let activeCase = null;
class BoundaryBroker {
  static async open() { return new BoundaryBroker(); }
  ensureTask() {}
  reopenTaskIfWaitingOrBlocked() {}
  get stateDir() { return join(root, "boundary-state"); }
  get controlDb() { return { listAttemptToolCalls: () => [], getTerminalOutboxMessage: () => null,
    summarizeAttemptAdjudication: () => ({ rejectedCalls: {}, schemaRejections: {}, warnings: [] }) }; }
  async launchWorker(request) {
    assert.equal(request.roots.draft, draftDir, "真实 runQuizs 的 Broker 草稿目录");
    const launch = request.roots.draft;
    writeFileSync(join(request.roots.draft, "report.md"), activeCase.report, "utf8");
    if (existsSync(directReport)) removeRaw(directReport, { recursive: true, force: true });
    if (activeCase.raw !== undefined) writeFileSync(directReport, activeCase.raw, "utf8");
    else if (activeCase.unreadable) makeRaw(directReport, { recursive: true });
    return { attemptId: "att_boundary", launchId: "lch_boundary", fence: 1, finalized: true,
      logicalDisposition: "DELIVERED", normalizedCode: 0, rawExitCode: 0, cleanupStatus: "COMPLETE",
      leaseExpired: false, subReason: null, telemetry: null };
  }
  async close() {}
}
const brokerPath = join(process.cwd(), "packages", "broker", "src", "index.ts");
const actualBroker = await import(pathToFileURL(brokerPath).href);
await mock.module(brokerPath, () => ({ ...actualBroker, BrokerKernel: BoundaryBroker }));
const { runQuizs } = await import("./packages/dispatcher/src/run-quizs.ts");
const { Repo } = await import("./packages/dispatcher/src/repo.ts");
const run = { repo: new Repo(repoDir), runDir, meta: collectMeta, contract: collectContract,
  executor: collectExecutor, binding: null, config: new Map(), env: new Map(Object.entries(process.env)),
  removed: [], requested: null, claim: () => 600n, exceptionName: (error) => error?.name ?? "Error" };
const out = { print() {}, write() {} };
removeRaw(join(runDir, "run.json"), { force: true });
for (const item of [
  { name: "valid-old-block", report: "# report\n```json\n" + old + "\n```\n", raw: direct },
  { name: "valid-empty-report", report: "", raw: direct },
  { name: "missing", report: "# keep\n" },
  { name: "bad", report: "# keep\n", raw: "{bad" },
  { name: "empty", report: "# keep\n", raw: "" },
  { name: "array", report: "# keep\n", raw: "[]" },
  { name: "unreadable", report: "# keep\n", unreadable: true },
]) {
  activeCase = item;
  removeRaw(join(runDir, "quizs"), { recursive: true, force: true });
  let exit, thrown = null;
  assert.equal(existsSync(join(runDir, "run.json")), false, item.name + " 用例开始不得有 run.json");
  try { exit = await runQuizs(run, out, { localCommand: () => null }, () => null, { reportScreen: () => null }); }
  catch (error) { thrown = error; }
  const preflight = existsSync(join(runDir, "preflight", "preflight.json"))
    ? readJson(join(runDir, "preflight", "preflight.json")) : null;
  assert.equal(thrown, null, "fixture preflight: " + dumps(preflight) + " thrown=" + thrown);
  const info = readJson(join(runDir, "run.json"));
  assert.equal(info.has("spawn_error"), false, item.name + " 不应产生 spawn_error\n" + dumps(info));
  const finalText = info.get("broker_final_text");
  assert.equal(typeof finalText, "string", item.name + " 必须写 broker_final_text");
  if (item.raw === direct) {
    assert.ok(finalText.lastIndexOf(direct) > finalText.lastIndexOf(old), "直接文件须成为最后完整块");
    assert.ok(finalText.trimEnd().endsWith("```"), "最后块须闭合");
    if (item.report === "") assert.ok(finalText.startsWith("```json\n"));
  } else {
    assert.equal(finalText, item.report, item.name + " 不得改变 report.md 文本");
  }
  removeRaw(join(runDir, "run.json"));
  for (const name of ["candidate.patch", "candidate.json", "changes.json", "scope.json", "events-summary.json", "report-status.json", "observations.json"])
    removeRaw(join(runDir, name), { force: true });
}
''' + FOOTER)


def test_dynamic_hydrate_scope_and_bidirectional_dod_sync():
    """D05/D06：bigint/字段回填、错误类型保留、map/dod 双向无损归一化。"""
    probe(FIXTURE + r'''
const { hydrateExecutorReportWithScope } = await import("./packages/dispatcher/src/collect.ts");
const hydrate = (name, value, m = meta, s = py({ files: [{ path: "b.ts" }, null, { path: "a.ts" }, { path: 2 }] }),
  e = py({ shell_commands: Array.from({ length: 12 }, (_, i) => i === 2 ? null : "cmd" + i) })) => {
  const dir = join(root, name); mkdirSync(dir);
  const file = join(dir, "executor-report.json");
  if (value !== undefined) writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value), "utf8");
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  hydrateExecutorReportWithScope(dir, m, s, e);
  let parsed = null;
  if (existsSync(file)) {
    try { parsed = readJson(file); } catch { parsed = null; }
  }
  return { file, before, report: parsed };
};
const entry = { status: "done", impl_location: "ts/a.ts:1-2#x", test_name: "ts/a.test.ts::case",
  check_ids: ["V01", 9, null, "V02"], local_result: "exit=0\r\n4 passed", files: ["ts/a.ts"], extra: 7 };
let out = hydrate("slim", { executor_status: "completed", dod_evidence_map: { D01: entry } });
let r = out.report;
assert.equal(r.get("task_id"), "T121"); assert.equal(typeof r.get("plan_version"), "bigint");
assert.equal(r.get("plan_version"), 3n); assert.equal(r.get("attempt_id"), "att_meta");
assert.deepEqual(r.get("changed_files"), ["b.ts", "a.ts"]);
assert.deepEqual(r.get("self_checks"), ["cmd3", "cmd4", "cmd5", "cmd6", "cmd7", "cmd8", "cmd9", "cmd10", "cmd11"]);
for (const key of ["contract_conflicts", "interpretations", "unresolved_questions", "limitations"]) assert.deepEqual(r.get(key), []);
let map = r.get("dod_evidence_map"); assert.ok(map instanceof Map);
assert.deepEqual([...map.get("D01").keys()], ["status", "impl_location", "test_name", "check_ids", "local_result", "files", "extra"]);
assert.deepEqual(map.get("D01").get("check_ids"), ["V01", "V02"]);
assert.equal(map.get("D01").get("extra"), 7n);
let dod = r.get("dod"); assert.ok(Array.isArray(dod)); assert.deepEqual([...dod[0].keys()],
  ["id", "status", "impl_location", "test_name", "check_ids", "local_result", "note"]);
assert.equal(dod[0].get("note"), "[checks:V01,V02] impl=ts/a.ts:1-2#x | test=ts/a.test.ts::case | exit=0  4 passed");
const once = dumps(r); hydrateExecutorReportWithScope(join(root, "slim"), meta,
  py({ files: [{ path: "b.ts" }, { path: "a.ts" }] }), py({ shell_commands: ["cmd3", "cmd4", "cmd5", "cmd6", "cmd7", "cmd8", "cmd9", "cmd10", "cmd11"] }));
assert.equal(dumps(readJson(join(root, "slim", "executor-report.json"))), once, "幂等");
out = hydrate("fallback", { executor_status: "completed", dod_evidence_map: { D01: {} } }, py({}), py({ files: "bad" }), py({ shell_commands: "bad" }));
r = out.report;
assert.equal(r.get("attempt_id"), "fallback"); assert.deepEqual(r.get("changed_files"), []); assert.deepEqual(r.get("self_checks"), []);
assert.equal(r.get("plan_version"), undefined); assert.equal(r.get("dod")[0].get("status"), "not_done");
assert.equal(r.get("dod")[0].get("note"), "[checks:-] impl=- | test=- | -");
const explicit = { task_id: "mine", plan_version: 1, attempt_id: "mine-a", changed_files: ["mine.ts"],
  self_checks: [{ id: "V1" }], interpretations: [1], unresolved_questions: "wrong-type", limitations: null,
  executor_status: "completed", dod_evidence_map: { D01: { status: "done" } }, dod: [{ id: "OLD", status: "blocked", note: "keep" }] };
out = hydrate("explicit", explicit); r = out.report;
for (const key of ["task_id", "plan_version", "attempt_id", "changed_files", "self_checks", "interpretations", "unresolved_questions", "dod"]) assert.deepEqual(r.get(key), loads(JSON.stringify(explicit[key])), key);
assert.deepEqual(r.get("limitations"), []); assert.ok(r.get("dod_evidence_map") instanceof Map);
const wrong = { task_id: 2, plan_version: {}, attempt_id: 3, changed_files: "bad", self_checks: 7,
  executor_status: "completed", dod_evidence_map: { D01: { status: 3, impl_location: {}, test_name: null, check_ids: "bad", local_result: 2 } } };
out = hydrate("wrong", wrong); r = out.report;
for (const key of ["task_id", "plan_version", "attempt_id", "changed_files", "self_checks"]) assert.deepEqual(r.get(key), loads(JSON.stringify(wrong[key])), key);
map = r.get("dod_evidence_map"); assert.equal(map.get("D01").get("status"), "not_done");
assert.ok(map.get("D01").get("impl_location") instanceof Map); assert.equal(map.get("D01").get("test_name"), "");
assert.equal(map.get("D01").get("check_ids"), "bad"); assert.equal(map.get("D01").get("local_result"), 2n);
out = hydrate("array-map", { executor_status: "completed", dod_evidence_map: [
  { dod_id: " D02 ", status: "done", files: ["x"] }, { dod_id: "D02", status: "blocked" },
  { dod_id: " " }, { status: "done" }, { dod_id: 2 }, null, { dod_id: "D01", status: "done" }], dod: null });
r = out.report; map = r.get("dod_evidence_map");
assert.deepEqual([...map.keys()], ["D02", "D01"]); assert.equal(map.get("D02").get("status"), "done"); assert.deepEqual(map.get("D02").get("files"), ["x"]);
assert.deepEqual(r.get("dod").map((x) => x.get("id")), ["D02", "D01"]);
out = hydrate("bad-map", { executor_status: "completed", dod_evidence_map: [{ status: "done" }] });
assert.ok(Array.isArray(out.report.get("dod_evidence_map"))); assert.equal(out.report.has("dod"), false);
const legacy = [{ id: "D03", status: "done", impl_location: "x:1#f" },
  { id: "D03", status: "blocked", test_name: "ignored" }, { id: "D04", status: "done", note: "old" }, { id: " ", test_name: "bad" }, null];
out = hydrate("reverse", { executor_status: "completed", dod: legacy }); r = out.report;
assert.ok(r.get("dod_evidence_map") instanceof Map); assert.deepEqual([...r.get("dod_evidence_map").keys()], ["D03"]);
assert.equal(r.get("dod_evidence_map").get("D03").get("status"), "done"); assert.deepEqual(r.get("dod"), loads(JSON.stringify(legacy)));
out = hydrate("three-field", { executor_status: "completed", dod: [{ id: "D01", status: "done", note: "old" }] });
assert.equal(out.report.has("dod_evidence_map"), false); assert.deepEqual(out.report.get("dod"), loads(JSON.stringify([{ id: "D01", status: "done", note: "old" }])));
for (const [name, value] of [["missing", undefined], ["bad-json", "{bad"], ["array", []], ["null", null], ["scalar", 4]]) {
  out = hydrate(name, value);
  if (value === undefined) assert.equal(out.before, null); else assert.equal(readFileSync(out.file, "utf8"), out.before, name + " 原样保留");
}
''' + FOOTER)


def test_dynamic_instruction_templates_render_slim_report_contract():
    """D01：真实 Pi/Quizs 渲染瘦身、五个前缀各一次且直接文件指引存在。"""
    probe(FIXTURE + r'''
const ins = await import("./packages/dispatcher/src/instruction.ts");
const quizs = await import("./packages/dispatcher/src/instruction-quizs.ts");
const prefixes = ["## 最后一条消息必须是执行报告", "只输出一份报告：",
  "然后给出一个 JSON 代码块", "`interpretations` 列出", '  "executor_status": '];
for (const prefix of prefixes) assert.equal(ins.TEMPLATE.split("\n").filter((x) => x.startsWith(prefix)).length, 1, prefix);
assert.equal(ins.TEMPLATE.split("\n").filter((x) => x.startsWith("11. plan.md 末尾有内核追加的 Rework 一节（")).length, 1);
assert.deepEqual([...quizs.QUIZS_INSTRUCTION_EDITS.get('  "executor_status": ')], [null]);
const piText = ins.renderInstruction(meta, contract, executor, 600);
const quizsText = quizs.renderQuizsInstruction(meta, contract, executor, 600, 60000n);
for (const text of [piText, quizsText]) {
  assert.ok(text.includes("dod_evidence_map"));
  assert.ok(/自动.*回填/u.test(text));
  for (const key of ["status", "impl_location", "test_name", "check_ids", "local_result"])
    assert.ok(text.includes('"' + key + '"'), key);
  for (const key of ["task_id", "plan_version", "attempt_id", "changed_files", "self_checks", "dod"])
    assert.equal(text.includes('"' + key + '":'), false, "旧示例字段 " + key);
}
assert.ok(piText.includes("不超过 5 行中文要点"));
assert.ok(piText.includes("deleted:相对路径"));
assert.ok(piText.includes("binary:相对路径"));
assert.ok(piText.includes("SCOPE_OR_REVIEW"));
assert.ok(quizsText.includes("draft/executor-report.json"));
assert.ok(quizsText.includes("draft/report.md"));
assert.ok(quizsText.includes("draft/state.md"));
assert.ok(quizsText.includes("mail_send"));
assert.equal(quizsText.includes('  "summary": '), false);
''' + FOOTER)


def test_dynamic_salvage_and_extract_report_are_strict_and_lossless():
    """D02：字符串/转义感知抢救，成功落 fence_salvaged，残缺 JSON 绝不补写。"""
    probe(FIXTURE + r'''
const { salvageUnclosedJsonFenceBlock, extractReport } = await import("./packages/dispatcher/src/events.ts");
const obj = '{"executor_status":"completed","dod_evidence_map":{"D01":{"status":"done","note":"{x}\\\"y\\\\z"}}}';
for (const suffix of ["", "`", "``", " \t\r\n``\n"]) {
  const text = "前言\n```json \t\n" + obj + suffix;
  assert.equal(salvageUnclosedJsonFenceBlock(text), obj, "原文子串 " + JSON.stringify(suffix));
}
for (const text of [
  "```json", "```json\r\n" + obj, "```json x\n" + obj, "```json\n[]",
  "```json\n" + obj.slice(0, -1), "```json\n" + obj + " prose",
  "```json\n" + obj + "```", "```json\n" + obj.slice(0, 7) + '{"x":1}',
]) assert.equal(salvageUnclosedJsonFenceBlock(text), null, JSON.stringify(text));
const earlier = '{"executor_status":"partial","dod":[{"id":"D01","status":"done","note":"old"}]}';
assert.equal(salvageUnclosedJsonFenceBlock("```json\n" + earlier + "\n```\n```json\n" + obj), obj, "只取最后围栏");
const runDir = join(root, "salvage"); mkdirSync(runDir);
let status = extractReport("```json\n" + obj + "``", runDir);
assert.equal(status.get("status"), "json_ok");
assert.equal(status.get("fence_salvaged"), true);
assert.equal(status.get("interpretations_missing"), undefined);
let saved = readJson(join(runDir, "executor-report.json"));
assert.deepEqual(saved.get("interpretations"), []);
const normal = join(root, "normal"); mkdirSync(normal);
status = extractReport("```json\n" + obj + "\n```", normal);
assert.equal(status.get("fence_salvaged"), undefined);
for (const [name, body] of [
  ["unbalanced", obj.slice(0, -1)], ["junk", obj + " prose"],
  ["bad-syntax", '{"executor_status":"completed","dod":[]} trailing'],
  ["no-status", '{"dod":[]}'], ["no-evidence", '{"executor_status":"completed"}'],
]) {
  const dir = join(root, name); mkdirSync(dir);
  assert.equal(extractReport("```json\n" + body, dir).get("status"), "no_json", name);
  assert.equal(existsSync(join(dir, "executor-report.json")), false, name + " 不写盘");
}
const oldDir = join(root, "old"); mkdirSync(oldDir);
status = extractReport("```json\n" + earlier + "\n```", oldDir);
assert.equal(status.get("interpretations_missing"), true);
assert.equal(readJson(join(oldDir, "executor-report.json")).has("interpretations"), false);
const priority = join(root, "priority"); mkdirSync(priority);
status = extractReport("```json\n" + earlier + "\n```\n```json\n" + obj, priority);
assert.equal(status.get("executor_status"), "partial");
assert.equal(status.get("fence_salvaged"), undefined, "已有完整块不进入抢救");
''' + FOOTER)


def test_dynamic_broker_rejects_bad_direct_report_in_same_attempt():
    """D04：executor DELIVERED 早拦可恢复、attempt RUNNING，修复后可同回合终结。"""
    probe(FIXTURE + r'''
const { randomUUID } = await import("node:crypto");
const { BrokerAdjudicator } = await import("./packages/broker/src/adjudicator.ts");
const { ControlDb, sha256Prefixed } = await import("./packages/broker/src/control-db.ts");
const { issueLaunchTicket } = await import("./packages/broker/src/ticket.ts");
const { canonicalJson } = await import("./packages/base/src/jcs.ts");
const { utcNow } = await import("./packages/base/src/clock.ts");
const { V2_TOOLS } = await import("./packages/contracts/src/quizs/v2-tools.ts");
const schemasDir = join(process.cwd(), "..", "scripts", "hub", "schemas");
const valid = '{"executor_status":"completed","dod_evidence_map":{"D01":{"status":"done"}},"interpretations":[]}';
const send = async (name, raw, disposition = "DELIVERED", repair = false) => {
  const dir = join(root, `broker-${name}-${randomUUID()}`), draftDir = join(dir, "draft");
  for (const d of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(draftDir, "report.md"), "# report\n", "utf8");
  writeFileSync(join(draftDir, "state.md"), "# state\n", "utf8");
  const file = join(draftDir, "executor-report.json");
  if (raw !== null) writeFileSync(file, raw, "utf8");
  const db = ControlDb.open(join(dir, "control.db"));
  try {
    const attemptId = `att_${randomUUID()}`, sessionId = `sess_${randomUUID()}`, now = utcNow();
    const manifest = { schema_version: "2.0", launch_id: `lch_${randomUUID()}`, project_id: "p",
      task_id: "T121-4-exec", attempt_id: attemptId, worker_name: "exec-step", role: "executor", attempt_purpose: "STAGE",
      session_id: sessionId, phase: "EXECUTE", stage_revision: 1, state_version: 2, kernel_epoch: "epoch", fence: 1,
      config_revision: 1, policy_sha256: sha256Prefixed("p"), prompt_artifact_id: "a", context_artifact_ids: [],
      source_manifest_sha256: sha256Prefixed("s"), role_tools: [...V2_TOOLS], read_roots: ["src", "build", "tmp", "draft"],
      write_rules: [{ root: "draft", pattern: "**", actions: ["create"] }], deny_rules: [], backend_profile: "TOOLS_ONLY",
      provider_ref: "loopback-sse", model_id: "v", requested_thinking_level: "off", degradation_policy: "reject",
      limits: { timeout_ms: 60000, command_timeout_ms: 10000, memory_limit_bytes: 536870912, pids_limit: 32,
        max_tool_calls: 64, max_inference_calls: 16, log_limit_bytes: 1048576, total_log_limit_bytes: 4194304,
        context_budget_tokens: 32000, output_budget_tokens: 4096 }, inbox_msg_ids: [], carry_source: null, runner_profiles: {} };
    const sha = sha256Prefixed(canonicalJson(manifest));
    db.db.prepare("INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', ?, 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)").run("T121-4-exec", "EXECUTE", manifest.policy_sha256, now, now);
    db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)").run(sessionId, "T121-4-exec", "executor", now);
    db.db.prepare("INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w', ?, ?, 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)").run(attemptId, "T121-4-exec", sessionId, "executor", "EXECUTE", Math.floor(performance.now()) + 60000, sha, sha256Prefixed("ws"), now);
    const adj = new BrokerAdjudicator({ controlDb: db, repoRoot: dir, kernelEpoch: "epoch", hubSchemasDir: schemasDir });
    adj.registerAttempt({ manifest, launchManifestSha256: sha, roots: { src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft: draftDir }, turnDeadlineMonoMs: Math.floor(performance.now()) + 60000, requireRoleSchemaValidation: false });
    const peer = { clientPid: process.pid, processStartId: "t121" };
    const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch: "epoch", grantManifestSha256: sha });
    const boot = await adj.handleRpc("worker.bootstrap", { ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "t121", launch_manifest_sha256: sha }, peer);
    assert.equal("error" in boot, false, JSON.stringify(boot));
    let index = 0;
    const mail = async (disp) => (await adj.handleRpc("worker.tool", { attempt_id: attemptId, kernel_epoch: "epoch", fence: 1,
      call_id: "c" + (index++), accepted_response_id: "r", call_index: index, operation_key: `op_${randomUUID()}`, tool: "mail_send",
      arguments: { to: "womovie-c8", kind: disp === "QUESTION" ? "QUESTION" : "DELIVERY", disposition: disp, summary: "T121", verification: "T121",
        deviation: "无", decision_needed: "无", evidence_ids: [], in_reply_to: null, candidate_manifest_sha256: sha256Prefixed("candidate"), commit_oid: null } }, peer)).result;
    let env = await mail(disposition);
    if (repair && env.ok === false) { writeFileSync(file, valid, "utf8"); env = await mail(disposition); }
    const status = db.db.prepare("SELECT status FROM attempts WHERE attempt_id = ?").get(attemptId).status;
    const rejected = db.db.prepare("SELECT COUNT(*) AS n FROM events WHERE attempt_id = ? AND kind = 'tool.mail_send.rejected'").get(attemptId).n;
    return { env, status, outbox: db.getTerminalOutboxMessage(attemptId) ?? null, rejected };
  } finally { db.close(); }
};
for (const [name, raw] of [
  ["missing", null], ["valid", valid], ["legacy", '{"executor_status":"completed","dod":[]}'],
]) {
  const r = await send(name, raw); assert.equal(r.env.ok, true, name + ": " + JSON.stringify(r.env));
  assert.equal(r.status, "FINALIZED"); assert.ok(r.outbox);
}
for (const [name, raw] of [
  ["syntax", "{bad"], ["empty", ""], ["space", " \n"], ["array", "[]"], ["null", "null"],
  ["number", "42"], ["map-array", '{"dod_evidence_map":[]}'], ["map-null", '{"dod_evidence_map":null}'],
  ["map-string", '{"dod_evidence_map":"bad"}'],
]) {
  const r = await send(name, raw);
  assert.equal(r.env.ok, false, name + " 必须拒收"); assert.equal(r.env.code, "VALIDATION_REJECTED", name);
  assert.equal(r.env.retryable, true, name); assert.equal(r.env.error.message, "draft/executor-report.json must be a valid JSON object", name);
  assert.equal(r.status, "RUNNING", name); assert.equal(r.outbox, null, name + " 无终局 outbox");
  assert.ok(r.rejected >= 1, name + " 追加 rejected 事件");
}
const retry = await send("repair", "{bad", "DELIVERED", true);
assert.equal(retry.env.ok, true, JSON.stringify(retry.env)); assert.equal(retry.status, "FINALIZED");
const question = await send("question", "{bad", "QUESTION");
assert.equal(question.env.ok, true, JSON.stringify(question.env));
''' + FOOTER)


def test_dynamic_direct_report_block_priority_and_invalid_passthrough():
    """D03：合法直接对象成为最后 JSON 块，坏输入原样返回且不抛错。"""
    probe(FIXTURE + r'''
const { appendDirectExecutorReportBlock } = await import("./packages/dispatcher/src/run-quizs.ts");
const { extractReport } = await import("./packages/dispatcher/src/events.ts");
const direct = '{"executor_status":"completed","dod_evidence_map":{"D01":{"status":"done"}},"interpretations":[]}';
const old = '{"executor_status":"blocked","dod":[]}';
for (const report of ["", " \n", "正文\n```json\n" + old + "\n```\n"]) {
  const text = appendDirectExecutorReportBlock(report, " \n" + direct + "\n ");
  assert.equal(appendDirectExecutorReportBlock(report, direct), text);
  const dir = join(root, "x" + Math.random()); mkdirSync(dir);
  assert.equal(extractReport(text, dir).get("executor_status"), "completed", "直接文件优先");
  assert.equal(text.trimEnd().endsWith("```"), true);
  assert.equal(text.lastIndexOf(direct) > text.lastIndexOf(old), true);
}
for (const raw of [null, "", "  \n", "{bad", "[]", "null", "42", '"text"'])
  assert.equal(appendDirectExecutorReportBlock("keep\n", raw), "keep\n", String(raw));
''' + FOOTER)
