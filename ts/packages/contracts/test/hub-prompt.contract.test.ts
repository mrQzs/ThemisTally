// 第 ⑤d1 片的契约（迁移计划第 ⑤ 步）：回合输入与交差核对。kit_hub.py 的 render_template、role_prompt、engineering_rules、
// transitional_section（含 E6 的前端过渡用例）、external_facts_section、input_path、turn_prompt、letter_from_output、delivered_output、
// interface_problem、delivery_problem、worker_file_problem、worker_env、regression_gates、next_contract_version、budget_usage 交给
// Python、Node、Bun，逐字比带标签的结果（崩溃比类型，HubError 比文字与退出码）。语料：
//   - tests/test_kit_hub.py 里用到这些函数的用例：Python 探针跑一遍、记下顶层调用（Hub 记成仓库路径），三边在同一份文件上重放；
//     用例里改过的内核全局（模板目录、HERE、read_text 的替身）重放时已经撤销，要点在那上面的几条另有手写的对照；
//   - 手写的对照：模板目录与内核仓库两边设同一个值；模板读到空文件、文件正被替换；worker_env 在设了假 key 的环境里只比名字
//     （迁移计划第 0 节：不比值，比对失败时 vitest 会把两边打印出来）；
//   - 按种子生成：第 ⑤a 片的随机主任务状态再加回合输入用到的字段，乘全部岗位、有无输入目录、四种续接、报错与代办说明；临时仓库里
//     有任务书、state.md、runs 证据、提交过的门禁基准（含 Unicode 数字的文件名：ls-tree 照 Git 缺省给它加引号，不算回归测试）；
//   - transitional_section：生成的门禁测试与前端测试（三种引号、链式调用、多行参数、说明行的前缀，标题与空白里带 U+FEFF、
//     0x1c–0x1f、0x85、U+2028、U+2029 与非 ASCII 字母）。
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { COORDINATOR, ENGINEERING_HEADING, OWNER, ROSTER, STAGE_ORDER, STAGE_WORKER } from "@themis/hub/constants";
import { DELIVER_EXTENSION, GUARD_EXTENSION, SCHEMA_DIR } from "@themis/hub/kernel";
import { afterAll, describe, expect, it } from "vitest";
import { type Tagged, fromTagged, toTagged } from "../src/tagged.ts";
import { IMPLS, type Impl, PYTHON, type ProbeRequest, type ProbeResult, REPLAY_TIMEOUT, REPO, prng, removeDir, runBatch, runProbe, scratchDir } from "./harness.ts";
import { taskStateKit } from "./hub-fixtures.ts";
import { newRepo, put, removeCreated } from "./repo-fixtures.ts";

const C = (...codes: number[]): string => String.fromCodePoint(...codes);
const TAB = C(9);
const LF = C(10);
const CR = C(13);
const DQ = C(34);
const BT = C(96);
const FACE = C(0x1f600);
const ROOT = scratchDir("prompt");
const LONG = realpathSync.native(ROOT);
afterAll(() => {
  removeDir(ROOT);
  removeCreated();
});

/** 字面量写成 Python 的值：整数是 int，带 F() 的是 float，对象是 dict。 */
class Float {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}
const F = (value: number): Float => new Float(value);
function py(value: unknown): PyValue {
  if (value instanceof Float) return value.value;
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "bigint") return value;
  if (typeof value === "number") return Number.isInteger(value) ? BigInt(value) : value;
  if (Array.isArray(value)) return value.map(py);
  if (value instanceof Map) return value as PyDict;
  return new Map(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, py(item)]));
}
const dict = (...entries: [string, PyValue][]): PyDict => new Map(entries);
const call = (fn: string, args: readonly unknown[], extra: Record<string, unknown> = {}): ProbeRequest => ({ op: "hub.prompt", fn, args: args.map((arg) => toTagged(py(arg))), ...extra });
const valueOf = (result: ProbeResult | undefined): PyValue => fromTagged(result?.["value"] as Tagged);

/** 三边各跑一遍、逐个比；交回 Python 的结果。okShare：至少这一份比例的请求要正常交回（别让两边一样地早早失败也算一致）。 */
function agree(requests: readonly ProbeRequest[], okShare = 0.5, impls: readonly Impl[] = IMPLS): ProbeResult[] {
  const [python, ...others] = impls.map((impl) => runBatch(impl, requests, REPLAY_TIMEOUT));
  for (const [index, other] of others.entries()) {
    const bad = requests.map((_, at) => at).filter((at) => JSON.stringify(python?.[at]) !== JSON.stringify(other[at]));
    // 提示词很长：从第一处不同的位置前后各取一段
    const window = (left: string, right: string): [string, string] => {
      let first = 0;
      while (first < left.length && left[first] === right[first]) first += 1;
      const from = Math.max(0, first - 300);
      return [left.slice(from, first + 300), right.slice(from, first + 300)];
    };
    const shown = bad.slice(0, 2).map((at) => {
      const [ours, theirs] = window(JSON.stringify(python?.[at]), JSON.stringify(other[at]));
      return { at, fn: requests[at]?.["fn"], python: ours, other: theirs };
    });
    expect(shown, `${impls[index + 1]?.name} 与 Python 不同（共 ${bad.length} 处）`).toEqual([]);
  }
  const ok = (python ?? []).filter((result) => result.ok).length;
  expect(ok, JSON.stringify((python ?? []).filter((result) => !result.ok).slice(0, 3))).toBeGreaterThanOrEqual(Math.ceil(requests.length * okShare));
  return python as ProbeResult[];
}

// --- 一、pytest 的场景 -----------------------------------------------------------------------------------------

const TESTS = [
  "test_contract_delivery_is_refused_when_the_budget_leaves_one_attempt", "test_planner_sees_the_transitional_gate_assertions",
  "test_planner_sees_the_transitional_frontend_cases", "test_planner_sizes_the_slice_against_one_attempt",
  "test_gate_rules_keep_the_regression_tests_valid_after_integration", "test_gate_post_judges_mutations_from_the_record",
  "test_gate_post_checks_the_anchors_before_mutating", "test_candidate_defects_go_to_the_final_review_which_cannot_pass_them",
  "test_review_history_survives_rework_and_seals_the_next_round", "test_kernel_writes_the_contract_version_and_base_it_assigns",
  "test_contract_runs_the_earlier_gates_as_regression_checks", "test_the_regression_check_timeout_follows_the_gate_count", // 第 177 轮
  "test_mutations_must_cover_the_changed_files",
  "test_unverified_external_facts_wait_for_the_owner", "test_legacy_task_without_external_facts_is_not_blocked",
  "test_a_turn_killed_midway_restarts_in_a_new_session_and_is_requeued_only_once", "test_requeue_leaves_unread_and_kernel_run_stages_alone",
  "test_a_hotfix_gate_redelivery_keeps_the_version_and_the_original_baseline", "test_role_prompt_only_renders_the_workers_own_duties",
  "test_engineering_rules_from_committed_agents_md_reach_the_pi_roles", "test_the_committed_agents_md_has_the_engineering_rules",
  "test_planner_may_only_run_npm_view", "test_worker_env_drops_the_decision_key_and_host_session_vars",
  "test_template_read_waits_out_a_file_being_replaced", "test_new_attempt_gate_post_starts_from_the_previous_whitebox",
  "test_decisions_are_attached_to_the_contract_and_shown_to_the_contract_writer", "test_the_gate_hotfix_turn_carries_the_executors_words",
  "test_worker_prompts_state_the_turn_time_limit", "test_a_timed_out_voided_turn_is_resumed_not_restarted",
  "test_a_voided_turn_that_did_not_time_out_gets_no_resume_hint", "test_the_owners_rework_words_reach_the_reworked_stage_verbatim",
  "test_an_audit_turn_hands_in_through_deliver", "test_downstream_notes_ride_along_to_every_later_turn",
  "test_the_prompt_says_how_to_hand_in", "test_unreadable_lines_are_not_counted_as_unreadable_deliveries",
  "test_the_redo_prompt_after_a_budget_stop_says_what_is_already_in_the_workspace", // 第 229 轮
  "test_the_first_review_reads_the_static_assertions_against_the_positive_patch", // 第 241 轮：一审的输入带上门禁端交的正例
];
/** 当时的结果与 Python 重放对不上的用例（第一次跑出来的清单，覆盖审计里记 PARTIAL）；多了少了都要看过再改。 */
// 改过 HERE、换过 read_text 的两条另有手写的对照；经 Engine 的三条多回合之后文件已变，记 PARTIAL
const DRIFTED: string[] = [
  "test_a_timed_out_voided_turn_is_resumed_not_restarted",
  "test_engineering_rules_from_committed_agents_md_reach_the_pi_roles",
  "test_template_read_waits_out_a_file_being_replaced",
  "test_the_owners_rework_words_reach_the_reworked_stage_verbatim",
  "test_unverified_external_facts_wait_for_the_owner",
];
const FUNCTIONS = ["turn_prompt", "role_prompt", "engineering_rules", "render_template", "transitional_section", "external_facts_section", "input_path",
  "letter_from_output", "delivered_output", "interface_problem", "delivery_problem", "worker_file_problem", "worker_env", "regression_gates",
  "next_contract_version", "budget_usage"];

/** 采样当时的结果与 Python 重放对不上的用例：重放读的是用例跑完时的文件、用例改过的全局已经撤销，这几条不算重放过那个场景。 */
function drifted(calls: readonly { test: string; result: string }[], python: readonly ProbeResult[]): string[] {
  return [...new Set(calls.filter((item, at) => JSON.stringify(JSON.parse(item.result)) !== JSON.stringify(python[at])).map((item) => item.test))].sort();
}

function pytestCalls(): { test: string; fn: string; args: PyValue[]; result: string }[] {
  const tmp = join(ROOT, "samples");
  mkdirSync(tmp, { recursive: true });
  const recorded = runProbe(PYTHON, { op: "hub.audit_samples", tests: TESTS, functions: FUNCTIONS, tmp });
  expect(recorded.ok, JSON.stringify(recorded).slice(0, 2000)).toBe(true);
  const value = valueOf(recorded) as PyDict;
  expect(value.get("skipped")).toEqual([]);
  return (value.get("calls") as PyDict[]).map((item) => ({ test: item.get("test") as string, fn: item.get("fn") as string, args: item.get("args") as PyValue[], result: item.get("result") as string }));
}

describe("第 ⑤d1 片：pytest 的场景（样例只有 tests/test_kit_hub.py 这一个来源）", () => {
  it("记到的顶层调用三边重放逐字相同", () => {
    const calls = pytestCalls();
    expect(new Set(calls.map((item) => item.fn)).size, "用到的函数").toBeGreaterThan(10);
    const python = agree(calls.map((item) => ({ op: "hub.prompt", fn: item.fn, args: item.args.map(toTagged) })), 0.8);
    expect(drifted(calls, python), "当时的结果与 Python 重放").toEqual(DRIFTED);
  }, 600_000);
});

// --- 二、手写的对照：模板目录、内核仓库、空模板、环境 ---------------------------------------------------------------

/** 一个提交过 AGENTS.md 的内核仓库；工作区里的 AGENTS.md 再改成没提交的样子（站主改了还没提交：不跟着变）。 */
function kernelRepo(name: string, committed: string): string {
  const { repo } = newRepo(`prompt-kernel-${name}`, { "AGENTS.md": committed });
  writeFileSync(join(repo, "AGENTS.md"), `没提交的改动${LF}`);
  return repo;
}

describe("第 ⑤d1 片：手写的对照", () => {
  it("全部岗位的角色提示词（真的模板与内核仓库）；没有这个岗位时报 KeyError", () => {
    const results = agree([...Object.keys(ROSTER), "nobody"].map((agent) => call("role_prompt", [agent])), 0.8);
    expect(results.at(-1)).toMatchObject({ ok: false, error: "KeyError" });
  });

  it("模板目录两边设同一个值：角色段只留自己的、占位符逐个代入（值里带 $& 与 $1）、CRLF、没有结尾换行的角色段", () => {
    const dir = join(LONG, "templates");
    const block = (role: string, body: string, end = LF): string => `<!-- 角色:${role} -->${LF}${body}<!-- /角色 -->${end}`;
    put(dir, "worker.md", ["# {{名字}}（{{角色}}）", "", block("gate", `门禁的职责 {{名字}}{{名字}}${LF}`), block("audit", `审核的职责${LF}`),
      block("contract", `合同的职责${CR}${LF}第二行${CR}${LF}`), "共同的规则：协调人是 {{协调人}}，仓库 {{仓库}}", block("planner", "末尾的规划段", "")].join(LF));
    put(dir, "coordinator.md", `协调人 {{名字}}：{{未知}} 原样留着${LF}`);
    put(dir, "odd.md", `${block("Gate", "大写的角色名不算")}${block("gate", "跨两段")}${block("gate", "第二段")}`);
    const values = dict(["名字", "gate-sonnet"], ["角色", "门禁端 $& $1 $$"], ["协调人", COORDINATOR], ["仓库", "{{名字}}"]);
    const extra = { template_dir: dir };
    agree([
      ...["gate", "audit", "contract", "planner", "nobody", null].map((role) => call("render_template", ["worker.md", values, role], extra)),
      call("render_template", ["coordinator.md", values, null], extra), call("render_template", ["odd.md", values, "gate"], extra),
      ...[...Object.keys(ROSTER)].map((agent) => call("role_prompt", [agent], { ...extra, kernel_root: kernelRepo("plain", `# AGENTS${LF}`) })),
    ]);
  });

  it("模板读不到（文件在但是空的、文件不在）：重读 TEMPLATE_READ_TRIES 次之后报 HubError，带模板的路径", () => {
    const dir = join(LONG, "templates-empty");
    put(dir, "worker.md", "");
    const results = agree([call("render_template", ["worker.md", dict(), null], { template_dir: dir }), call("render_template", ["gone.md", dict(), null], { template_dir: dir })], 0);
    expect(results.map((result) => result["error"])).toEqual(["HubError", "HubError"]);
  });

  it("模板正被替换（第 26 轮）：第一次读到空文件，0.3 秒后有了内容，重读拿到的是新内容", () => {
    const dir = join(LONG, "templates-replaced");
    const file = join(dir, "worker.md");
    const mark = join(dir, "started");
    const shown = IMPLS.map((impl) => {
      put(dir, "worker.md", "");
      rmSync(mark, { force: true });
      // 另起一个进程，等探针写下“开始了”的标记再过 0.3 秒写上内容：第一次读一定是空的，重读第二次之前有了内容
      // （探针是同步跑的，这个进程里的计时器等不到；不等标记的话，探针起得慢，第一次读就已经有内容了）
      const writer = `const fs = require("fs"); const wait = () => fs.existsSync(${JSON.stringify(mark)}) ? setTimeout(() => fs.writeFileSync(${JSON.stringify(file)}, "替换之后的 {{名字}}"), 300) : setTimeout(wait, 10); wait();`;
      spawn(process.execPath, ["-e", writer], { stdio: "ignore" });
      return runProbe(impl, call("render_template", ["worker.md", dict(["名字", "x"]), null], { template_dir: dir, started: mark }));
    });
    expect(shown.map((result) => (result.ok ? valueOf(result) : result))).toEqual(IMPLS.map(() => "替换之后的 x"));
  });

  it("内核仓库两边设同一个值：取已提交的“通用工程要求”一节；在文件末尾、标题后没有换行、不是仓库时报 HubError", () => {
    const rules = `${ENGINEERING_HEADING}${LF}${LF}- 测试测真实实现。${LF}- 少用 mock。${LF}`;
    const kernels = [
      kernelRepo("middle", `# AGENTS${LF}${LF}## 角色判定${LF}${LF}- 略${LF}${LF}${rules}${LF}## 规划端${LF}${LF}- 只给规划端${LF}`),
      kernelRepo("last", `# AGENTS${LF}${LF}${rules}`),
      kernelRepo("no-newline", `# AGENTS${LF}${LF}${ENGINEERING_HEADING}`),
      kernelRepo("crlf", `# AGENTS${CR}${LF}${CR}${LF}${ENGINEERING_HEADING}${CR}${LF}${CR}${LF}- 一条${CR}${LF}`),
    ];
    const plain = join(LONG, "not-a-repo");
    mkdirSync(plain, { recursive: true });
    const requests = [...kernels, plain].flatMap((kernel) => [
      call("engineering_rules", [], { kernel_root: kernel }),
      ...["contract-glm", "gate-sonnet", "audit-sonnet", "planner-opus", COORDINATOR].map((agent) => call("role_prompt", [agent], { kernel_root: kernel })),
    ]);
    const results = agree(requests, 0.4);
    expect(results.filter((result) => result["error"] === "HubError").length).toBeGreaterThanOrEqual(8);
  });

  it("worker_env：去掉决策 API 的 key、宿主会话变量与配置的 env_remove（只比名字，环境里的值是假的）", () => {
    const fake: Record<string, string> = {
      TYPESAFE_API_KEY: "fake-value", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SSE_PORT: "1", THEMIS_TEST_DROP: "x", THEMIS_TEST_KEEP: "y",
    };
    const saved = Object.fromEntries(Object.keys(fake).map((name) => [name, process.env[name]]));
    Object.assign(process.env, fake);
    try {
      const results = agree([call("worker_env", [null]), call("worker_env", [dict()]), call("worker_env", [dict(["env_remove", ["THEMIS_TEST_DROP"]])])]);
      const names = valueOf(results[2]) as string[];
      expect(names).toContain("THEMIS_TEST_KEEP");
      expect(names.filter((name) => ["TYPESAFE_API_KEY", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT", "THEMIS_TEST_DROP"].includes(name))).toEqual([]);
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});

// --- 三、过渡断言 ---------------------------------------------------------------------------------------------

/** 一个带过渡断言的工作区：门禁测试里的 test_transitional_*，前端测试里标题带“（过渡）”的用例。 */
function transitionalWorkspace(name: string, oddDir = true): string {
  const root = join(LONG, name);
  put(root, "tests/test_gate_t001_a.py", [
    "def test_transitional_one():", `    ${DQ.repeat(3)}还没有字体文件${DQ.repeat(3)}`, "    assert True", "",
    "def test_transitional_two(tmp_path,", "                          monkeypatch) -> None:", "    r'''原始串的说明'''", "",
    "def test_transitional_three():  # 没有说明", "    pass", "",
    `${TAB}def test_transitional_tab(x): u${DQ.repeat(3)}同一行的不算说明${DQ.repeat(3)}`, "",
    "def test_transitional_four():", `    ${DQ}单个引号不算${DQ}`, "",
    "def test_transitional_ünï():", `    R${DQ.repeat(3)}  "带引号的说明" ${DQ.repeat(3)}`, "",
    "def test_transitional_five():   ", `${TAB}  U'''   '''`, "",
    // 说明以空白加引号开头：前缀认错时多留下的那个引号挡在空白前面，去引号时去不掉
    "def test_transitional_six():", `    u${DQ.repeat(3)} '带引号' ${DQ.repeat(3)}`, "",
    "def test_not_transitional():", "    pass", "",
  ].join(LF));
  put(root, "tests/test_gate_t002_b.py", `def test_transitional_crlf():${CR}${LF}    ${DQ.repeat(3)}CRLF 的说明${DQ.repeat(3)}${CR}${LF}`);
  put(root, "tests/other_test.py", ["def test_transitional_ignored():", "    pass", ""].join(LF));
  const specials = [C(0xfeff), C(0x1c), C(0x1d), C(0x1e), C(0x1f), C(0x85), C(0x2028), C(0x2029), "É", "ж"];
  put(root, "desktop/web/tests/a.test.tsx", [
    `describe(${DQ}分组（过渡）${DQ}, () => {`,
    `  it('单引号的（过渡）标题', () => {});`,
    `  test.only(${BT}反引号（过渡）${BT}, () => {});`,
    `  it.skip.each(${DQ}链式调用（过渡）${DQ})`,
    `  it(${DQ}没有标记${DQ}, () => {});`,
    `  it(${DQ}引号里有'别的'引号（过渡）${DQ}, () => {});`,
    `  it(${DQ}没闭合的（过渡）`,
    `  describe (${DQ}括号前有空格（过渡）${DQ})`,
    ...specials.map((char, index) => `${index % 2 ? TAB : " "}it(${char}${DQ}特殊字符 ${char} 在标题里（过渡）${char}${DQ})`),
    ...specials.map((char) => `it(${DQ}标题里 ${char}（过渡）${DQ})`),
  ].join(LF));
  put(root, "desktop/web/tests/sub/deep/b.test.ts", `${LF}${LF}test(${BT}深处的（过渡）${BT})${LF}`);
  put(root, "desktop/web/tests/c.test.tsx.bak", `it('备份文件也算（过渡）')${LF}`);
  put(root, "desktop/web/tests/plain.ts", `it('名字不像测试（过渡）')${LF}`);
  // 名字像测试文件的目录：Python 的 read_text 读它撞上 PermissionError、按共享冲突重试好几次才交回空串（TS 当场交回空串），
  // 结果一样；回合输入那一节一个状态就要读一次，不放
  if (oddDir) mkdirSync(join(root, "desktop", "web", "tests", "d.test.ts"), { recursive: true });
  return root;
}

describe("第 ⑤d1 片：过渡断言（门禁测试与前端测试，E6）", () => {
  it("生成的门禁测试与前端测试：用例名、说明行、标题与行号逐字相同；没有测试目录时是空的", () => {
    const results = agree([call("transitional_section", [transitionalWorkspace("trans")]), call("transitional_section", [join(LONG, "nothing")])]);
    const lines = valueOf(results[0]) as string[];
    expect(lines.filter((item) => item.startsWith("- " + BT)).length).toBeGreaterThan(15);
  });
});

// --- 四、按种子生成的回合输入 ---------------------------------------------------------------------------------------

interface PromptRepo {
  readonly repo: string;
  readonly head: string;
  readonly workspace: string;
  readonly inputs: string;
}

/** 回合输入用的临时仓库：门禁基准（自己的、别的片的、Unicode 数字的）、任务书与 state.md、runs 证据。 */
function promptRepo(): PromptRepo {
  const digits = C(0x0661, 0x0662);
  const { repo, head } = newRepo("prompt-repo", {
    "tests/test_gate_t001_baseline.py": "x = 1", "tests/test_gate_t024_baseline.py": "x = 1", "tests/test_gate_t7_baseline.py": "x = 1",
    [`tests/test_gate_t${digits}_baseline.py`]: "x = 1", "tests/test_gate_t001_whitebox.py": "x = 1", "tests/other.py": "x = 1",
  });
  for (const task of ["T001", "T024", "T1000"]) {
    put(repo, `.agent/mailbox/tasks/${task}/brief.md`, `# 站主的任务书 ${task}${LF}做 X${LF}`);
    if (task !== "T024") put(repo, `.agent/mailbox/tasks/${task}/state.md`, `# 协调人的断点 ${task}${LF}等合同端交付${LF}`); // 第 151 轮：协调人的提示附上它
    for (const [index, suffix] of STAGE_ORDER.entries()) {
      if (index % 2 === 0) put(repo, `.agent/mailbox/tasks/${task}-${suffix}/brief.md`, `# 任务书 ${suffix}${LF}${FACE}${LF}`);
      if (index % 3 === 0) put(repo, `.agent/mailbox/tasks/${task}-${suffix}/state.md`, `# 断点${LF}做到第 ${index} 步${LF}`);
    }
  }
  const runs = ".agent/runs/t001-desktop-ui";
  put(repo, `${runs}/attempt-001/claim/x`, "");
  put(repo, `${runs}/attempt-001/run.json`, `{"wall_seconds": 12.7}`);
  put(repo, `${runs}/attempt-002/claim/reservation.json`, `{"timeout_seconds": 600}`);
  put(repo, `${runs}/attempt-003/run.json`, `{"wall_seconds": 99}`);
  put(repo, `${runs}/attempt-x/claim/x`, "");
  put(repo, ".agent/runs/_shadow/latest.json", "{}");
  return { repo, head, workspace: transitionalWorkspace("prompt-ws", false), inputs: join(LONG, "inputs", "T001-x") };
}

function promptKit(seed: number, where: PromptRepo) {
  const rnd = prng(seed);
  const kit = taskStateKit(rnd, where.repo);
  const { pick, maybe, hex } = kit;
  const odd = <T>(items: readonly T[], strange: PyValue): PyValue => (maybe(0.08) ? strange : (pick(items) as PyValue));
  const state = (): PyDict => {
    const ts = kit.state();
    if (maybe(0.5)) ts.set("base_head", where.head);
    for (const [, record] of ts.get("stages") as PyDict) {
      if (maybe(0.15)) (record as PyDict).set("timed_out", maybe(0.8));
      if (maybe(0.1)) (record as PyDict).set("owner_text", dict(["msg", `m${hex(4)}`], ["text", odd(["只改 6 处", `两行${LF}原话`], 5n)]));
    }
    if (maybe(0.3)) {
      ts.set("routed", Array.from({ length: 1 + Math.floor(rnd() * 2) }, () => dict(["at", "2026-10-31T00:00:00Z"],
        ["moves", odd([["开工 → planner-opus（T001-1-plan）"], [], ["a", "b"]], [3n])], ["letters", pick<PyValue>([["m1.md"], ["m1.md", "m2.md"], []])])));
    }
    if (maybe(0.3)) ts.set("decisions", [dict(["msg", "m9"], ["text", odd(["Q1：用 A", `多行${LF}决定`], 4n)])]);
    if (maybe(0.3)) {
      ts.set("hotfix", dict(["claims", odd([[], ["测试 X 错了"], ["a", "b"]], [5n])],
        ["run_dir", pick<PyValue>([`${where.repo}/.agent/runs/t1/attempt-001`, "", null, "D:/x/attempt-002"])]));
    }
    const gatePost = ts.get("gate_post") as PyDict;
    if (maybe(0.4)) gatePost.set("whitebox_file", pick<PyValue>(["tests/test_gate_t001_whitebox.py", `${where.repo}/tests/x.py`]));
    if (maybe(0.4)) gatePost.set("mutate_record", ".agent/mailbox/tasks/T001-6-gate-post/mutate.json");
    if (maybe(0.4)) gatePost.set("whitebox_log", pick<PyValue>(["", ".agent/x.log", null]));
    if (maybe(0.5)) gatePost.set("defects", odd([[], [dict(["test", "test_a"], ["where", "src/a.ts:3"], ["contract", "要 X"])]], ["d1"]));
    for (const key of ["equivalent", "expect_missed", "unmutated"]) if (maybe(0.3)) gatePost.set(key, odd([[], ["M1：等价"], ["a", "b"]], [1n]));
    if (maybe(0.3)) gatePost.set("mutate_spec", pick<PyValue>([`${where.repo}/.agent/mailbox/tasks/T001-6-gate-post/mutation-spec.json`, ".agent/x.json"]));
    if (maybe(0.4)) {
      (ts.get("workspaces") as PyDict).set(pick(["post-attempt-001", "post-", "post-attempt-002"]), dict(["whitebox_seeded", pick<PyValue>(["tests/w.py", "", null])]));
    }
    if (maybe(0.4)) {
      const facts = dict(["items", pick<PyValue>([[], [dict(["fact", "库 X 有 Y"], ["source", pick<PyValue>(["官网", "", null])], ["verified", pick<PyValue>(["未核实", "npm view 看过", null])])]])]);
      if (maybe()) facts.set("checked_at", "2026-10-31T00:00:00Z").set("checked", pick<PyValue>([["f1"], [], null])).set("checked_msg", pick<PyValue>(["m7", null]));
      ts.set("external_facts", facts);
    }
    if (maybe(0.4)) {
      ts.set("audit_history", Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => dict(["stage", pick(["4-audit-pre", "7-audit-post"])],
        ["verdict", pick(["通过", "返工"])], ["blockers", pick<PyValue>(["1. 改 X", "", null])])));
    }
    const contract = ts.get("contract") as PyDict;
    if (maybe(0.6)) contract.set("version", pick<PyValue>([1n, 3n, "2", 2.7, null, 0n, true]));
    if (maybe(0.4)) contract.set("dispatched", maybe());
    return ts;
  };
  const letter = (): string => ["---", "msg-id: m1", `from: ${pick([OWNER, "planner-opus"])}`, `to: ${COORDINATOR}`, "task-id: T001", "in-reply-to: none",
    `type: ${pick(["任务", "交付", "任务书"])}`, "---", "摘要: 做 X", ""].join(LF);
  const requests = (ts: PyDict): ProbeRequest[] => {
    const task = String(ts.get("task"));
    return Object.keys(ROSTER).map((agent) => {
      const own = STAGE_ORDER.filter((suffix) => STAGE_WORKER[suffix] === agent);
      const taskId = agent === COORDINATOR ? task : maybe(0.85) && own.length ? `${task}-${pick(own)}` : pick([task, `${task}-4-audit-pre`, `${task}-${pick(STAGE_ORDER)}`]);
      const resume = pick<PyValue>([null, null, dict(["routing", true]), dict(["session", "s1"], ["turn", "turn-1"]), dict(["turn", "turn-2"]), dict()]);
      return call("turn_prompt", [where.repo, ts, agent, taskId, Array.from({ length: Math.floor(rnd() * 3) }, letter), where.workspace,
        pick<PyValue>([null, "", "缺 report"]), maybe() ? where.inputs : null, resume, pick<PyValue>([null, "", "这一批有提问"])]);
    });
  };
  return { state, requests };
}

describe("第 ⑤d1 片：按种子生成的回合输入", () => {
  const where = promptRepo();
  it.each([1, 2, 3])("种子 %i：30 个主任务状态 × 全部岗位 × 输入目录、续接、报错与代办说明", (seed) => {
    const kit = promptKit(seed, where);
    agree(Array.from({ length: 30 }, () => kit.requests(kit.state())).flat(), 0.6);
  }, 600_000);

  it("回合输入的小件：路径换到输入目录、回归测试、合同版本、预算、仓库外事实", () => {
    const { repo, head, inputs } = where;
    const ts = (extra: [string, PyValue][] = []): PyDict => dict(["task", "T001"], ["base_head", head], ["contract_task", "t001-desktop-ui"], ...extra);
    agree([
      ...[join(repo, ".agent", "mailbox", "tasks", "T001", "brief.md"), repo, `${repo}/x/../../elsewhere`, "D:/other/x.md", "", "relative/x.md",
        repo.toLowerCase(), join(repo, ".."), `${repo}${C(0)}x`].flatMap((path) => [call("input_path", [repo, inputs, path]), call("input_path", [repo, null, path])]),
      call("regression_gates", [repo, ts()]), call("regression_gates", [repo, ts([["task", "T024"]])]), call("regression_gates", [repo, ts([["base_head", "deadbeef"]])]),
      ...[dict(), dict(["version", 2n]), dict(["version", 2n], ["validated", true]), dict(["version", "3"], ["dispatched", false]), dict(["version", 2.7], ["dispatched", true]),
        dict(["version", null]), dict(["version", "x"])].map((contract) => call("next_contract_version", [dict(["contract", contract])])),
      call("budget_usage", [repo, ts()]), call("budget_usage", [repo, ts([["contract_task", "none"]])]), call("budget_usage", [repo, ts([["contract_task", "_shadow"]])]),
      ...[null, dict(), dict(["items", []]), dict(["items", [dict(["fact", "f"], ["source", ""], ["verified", null])]], ["checked_at", "t"], ["checked", ["a", "b"]], ["checked_msg", "m"]),
        dict(["items", null], ["checked_at", ""]), ["列表"]].map((record) => call("external_facts_section", [dict(["external_facts", record as PyValue])])),
    ], 0.7);
  });

  it("第 151 轮：快照里的文件清单（没有清单、逐个列、按目录合计、有没复制进来的文件）", () => {
    const dirs = ["none", "few", "many", "odd", "edge"].map((name) => join(ROOT, "manifest", name));
    for (const dir of dirs) mkdirSync(dir, { recursive: true });
    const index = (files: [string, number][], skipped: [string, number][] = []): string =>
      JSON.stringify({ files: files.map(([path, bytes]) => ({ path, bytes })), skipped: skipped.map(([path, bytes]) => ({ path, bytes })) }, null, 1);
    const odd: [string, number] = [`甲/乙${FACE}.md`, 3];
    writeFileSync(join(dirs[1] as string, "INPUTS.json"), index([[".agent/mailbox/tasks/T001/brief.md", 12], ["top.md", 0]]).split(LF).join(CR + LF));
    writeFileSync(join(dirs[2] as string, "INPUTS.json"),
      index([...Array.from({ length: 200 }, (_, n): [string, number] => [`a/b/f${n}.log`, n]), ["root.md", 5], ["a/x.md", 7], odd], [["big.jsonl", 9000000]]));
    writeFileSync(join(dirs[3] as string, "INPUTS.json"), index([odd, ["Z.md", 1], ["a.md", 2]], [["big.jsonl", 9000000], ["b2.jsonl", 1]]));
    writeFileSync(join(dirs[4] as string, "INPUTS.json"), index(Array.from({ length: 200 }, (_, n): [string, number] => [`a/b/f${n}.log`, n])));
    const results = agree(dirs.map((dir) => call("snapshot_manifest", [dir])), 1).map((result) => valueOf(result) as string[]);
    expect(results[0]).toEqual([]);
    expect(results[1]?.[3]).toContain("一共 2 个文件，都列在下面");
    expect(results[1]).toContain("- top.md（0 字节）");
    expect(results[2]?.slice(5)).toEqual(["- ./（1 个文件，5 字节）", "- a/（1 个文件，7 字节）", "- a/b/（200 个文件，19900 字节）", "- 甲/（1 个文件，3 字节）",
      "- 另有 1 个文件太大、没有复制进来，名单在 SKIPPED.md。"]);
    expect(results[3]?.at(-1)).toBe("- 另有 2 个文件太大、没有复制进来，名单在 SKIPPED.md。");
    expect(results[4]?.at(-1)).toBe("- a/b/f199.log（199 字节）"); // 正好到上限还是逐个列
    // quizs 载体的整份提示：名册照采样的做法换掉（协调人去掉替补，载体就是 quizs），输入目录有清单、没清单、文件多、没有输入目录
    const bare = Object.fromEntries(Object.entries(ROSTER[COORDINATOR] as object).filter(([key]) => key !== "fallback"));
    const kit = promptKit(151, where);
    const prompts = agree([dirs[1], dirs[0], dirs[2], null, dirs[1], dirs[1]].map((inputs) => {
      const ts = kit.state();
      return call("turn_prompt", [where.repo, ts, COORDINATOR, String(ts.get("task")), [], where.workspace, null, inputs ?? null, null, null], { roster: { [COORDINATOR]: bare } });
    }), 1).map((result) => String(valueOf(result)));
    expect(prompts[0]).toContain("- 只读快照：");
    expect(prompts[0]).toContain("- top.md（0 字节）");
    expect(prompts[1]).not.toContain("## 快照里的文件");
    expect(prompts[2]).toContain("下面按目录合计");
    expect(prompts[3]).not.toContain("- 只读快照：");
    expect(prompts.every((prompt) => prompt.includes("## 交差（最后的回答写一个 json 代码块）"))).toBe(true);
    expect(prompts.some((prompt) => prompt.includes("# 协调人的断点"))).toBe(true);
  });

  it("第 198 轮：门禁在 quizs 上走工作区模式：输入清单写 root \"inputs\"、附工具说明，交差那一句换说法（改了名册，不进采样名单）", () => {
    const dir = join(ROOT, "manifest198");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "INPUTS.json"), JSON.stringify({ files: [{ path: ".agent/plans/t001.v1.md", bytes: 12 }], skipped: [{ path: "big.bin", bytes: 9 }] }));
    const [live] = agree([call("snapshot_manifest", [dir, false, true])], 1).map((result) => valueOf(result) as string[]);
    expect(live?.slice(0, 2)).toEqual(["", "## 只读输入目录里的文件（内核）"]);
    expect(live).toContain("- .agent/plans/t001.v1.md（12 字节）");
    expect(live).toContain("- 另有 1 个文件太大、没有复制进来，名单在 SKIPPED.md（也在只读输入目录里）。");
    expect(live).toContain("## 这一回合的工具（Quizs 的工作区模式）");
    const kit = promptKit(198, where);
    const ts = kit.state();
    const roster = { "gate-sonnet": { ...(ROSTER["gate-sonnet"] as object), adapter: "quizs", provider: "glm" } };
    const [prompt] = agree([call("turn_prompt", [where.repo, ts, "gate-sonnet", `${String(ts.get("task"))}-3-gate-pre`, [], where.workspace, null, dir, null, null],
      { roster })], 1).map((result) => String(valueOf(result)));
    expect(prompt).toContain("read、grep、find、ls 加 `root: \"inputs\"`");
    expect(prompt).toContain("## 只读输入目录里的文件（内核）");
    expect(prompt).toContain("这一回合能用的工具见上面“这一回合的工具”一节。");
    expect(prompt).not.toContain("- 只读快照：");
  });

  it("第 156 轮：读仓库的岗位用仓库视图（清单只列叠上去的输入、提示换一句）；live 文件按提供方找，“没起来”的标记按提供方分", () => {
    const dirs = ["v-few", "v-many"].map((name) => join(ROOT, "manifest", name));
    for (const dir of dirs) mkdirSync(dir, { recursive: true });
    const index = (files: [string, number][]): string => JSON.stringify({ files: files.map(([path, bytes]) => ({ path, bytes })), skipped: [] });
    writeFileSync(join(dirs[0] as string, "INPUTS.json"), index([[".agent/mailbox/tasks/T001/brief.md", 12], ["top.md", 0]]));
    writeFileSync(join(dirs[1] as string, "INPUTS.json"), index(Array.from({ length: 201 }, (_, n): [string, number] => [`a/f${n}.md`, n])));
    const manifests = agree(dirs.flatMap((dir) => [call("snapshot_manifest", [dir, true]), call("snapshot_manifest", [dir, false])]), 1)
      .map((result) => valueOf(result) as string[]);
    expect(manifests[0]?.slice(0, 2)).toEqual(["", "## 叠在仓库上的输入（内核）"]);
    expect(manifests[0]?.at(-1)).toBe("- top.md（0 字节）");
    expect(manifests[1]?.[1]).toBe("## 快照里的文件（内核）");
    expect(manifests[2]?.at(-1)).toBe("- 另有 1 个，用 ls 看。");
    // 合同端、审核端换到 quizs（MiniMax）时的整份提示是仓库视图那一句；协调人照旧是输入快照（第 151 轮那一条）
    const kit = promptKit(156, where);
    const prompts = agree(["contract-glm", "audit-sonnet"].map((agent) => {
      const ts = kit.state();
      const stage = agent === "contract-glm" ? "2-contract" : "4-audit-pre";
      const roster = { [agent]: { ...(ROSTER[agent] as object), adapter: "quizs", provider: "minimax" } };
      return call("turn_prompt", [where.repo, ts, agent, `${String(ts.get("task"))}-${stage}`, [], where.workspace, null, dirs[0] as string, null, null], { roster });
    }), 1).map((result) => String(valueOf(result)));
    for (const prompt of prompts) {
      expect(prompt).toContain("- 只读快照：根目录是这一回合工作目录此刻冻成的整棵仓库");
      expect(prompt).toContain("## 叠在仓库上的输入（内核）");
      expect(prompt).toContain("## 交差（最后的回答写一个 json 代码块）");
    }
    // 第 176 轮（候选 #51）：审核端的示例 letter 末尾就是结论、退回、阻塞项，说明写明在 letter 里面；合同端照旧是 worker 示例
    // （test_the_audit_example_carries_its_three_extra_keys_inside_the_letter 改了名册，不进上面的采样名单）
    expect(prompts[1]).toContain('"evidence": "<证据>", "conclusion": "<结论>", "return_to": "<退回>", "blockers": "<阻塞项>"}, "report"');
    expect(prompts[1]).toContain("在 letter 的花括号里面，不和 report 平级");
    expect(prompts[0]).not.toContain('"conclusion"');
    // live 文件：信箱的 quizs-live/<提供方>/ 三份齐了才用；不全退回环境给的那一套，那一套认得出是别家的就不用
    const box = join(ROOT, "live156");
    const own = join(box, "quizs-live", "minimax");
    const kept = join(ROOT, "live156-env");
    for (const dir of [own, kept, join(box, "quizs-state")]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(kept, "plan.json"), JSON.stringify({ plan_id: "p" }));
    writeFileSync(join(kept, "profile.json"), JSON.stringify({ id: "deepseek-api" }));
    writeFileSync(join(kept, "qualification.json"), JSON.stringify({ expires_at_ms: 9000000000000 }));
    const env = { QUIZS_CMD: JSON.stringify(["quizs"]), QUIZS_LIVE_PLAN: join(kept, "plan.json"), QUIZS_PROVIDER_PROFILE: join(kept, "profile.json"),
      QUIZS_QUALIFICATION: join(kept, "qualification.json") };
    const files = (provider: string, given: Record<string, string>, hub: string | null = box): ProbeRequest => call("quizs_live_files", [hub, provider], { env: given });
    const first = agree([files("minimax", {}), files("deepseek", env), files("minimax", env), files("stepfun", env, null)], 1).map((result) => valueOf(result) as PyValue[]);
    expect(first[0]).toEqual([null, "没有设 QUIZS_LIVE_PLAN"]);
    expect((first[1]?.[0] as PyDict).get("--provider-profile")).toBe(env.QUIZS_PROVIDER_PROFILE);
    expect(first[2]).toEqual([null, "环境给的 live 文件是 deepseek-api 的，没有 minimax 的（信箱的 quizs-live/minimax/ 不全）"]);
    expect(first[3]?.[1]).toBe("环境给的 live 文件是 deepseek-api 的，没有 stepfun 的（信箱的 quizs-live/stepfun/ 不全）");
    writeFileSync(join(own, "plan.json"), JSON.stringify({ plan_id: "m" }));
    writeFileSync(join(own, "profile.json"), JSON.stringify({ id: "minimax-m-plan" }));
    expect(valueOf(agree([files("minimax", env)], 1)[0]), "两份不算一套").toEqual([null, "环境给的 live 文件是 deepseek-api 的，没有 minimax 的（信箱的 quizs-live/minimax/ 不全）"]);
    writeFileSync(join(own, "qualification.json"), JSON.stringify({ expires_at_ms: 9000000000000 }));
    const state = join(box, "quizs-state");
    const now = 1800000000;
    const unready = (provider: string, given: Record<string, string> = env): ProbeRequest => call("quizs_unready", [now, 600, state, provider], { env: given });
    writeFileSync(join(state, "down-deepseek.json"), JSON.stringify({ until: now + 500, reason: "quizs 退出码 2（USAGE）" }));
    const second = agree([files("minimax", env), unready("minimax"), unready("deepseek"), unready("minimax", { ...env, QUIZS_CMD: "" })], 1).map((result) => valueOf(result));
    expect(((second[0] as PyValue[])[0] as PyDict).get("--live-plan")).toBe(join(own, "plan.json"));
    expect(second[1], "DeepSeek 的标记不拦 MiniMax").toBe(null);
    expect(second[2]).toBe(`quizs 刚才自己没起来（quizs 退出码 2（USAGE）），到纪元秒 ${now + 500} 为止用替补`);
    expect(second[3]).toBe("没有设 QUIZS_CMD");
  });

  it("第 154 轮：配了岗位绑定之后，提示按绑定写（合同端的 executor 一行，第 216 轮执行端绑 quizs 时是 role:execution；协调人绑到没有替补的 quizs 时用代码块交差）", () => {
    const file = join(where.repo, ".agent", "dispatch.config.json");
    const kit = promptKit(154, where);
    mkdirSync(join(where.repo, ".agent"), { recursive: true });
    const config = {
      runtimes: { pi: { adapter: "pi" }, qz: { adapter: "quizs" } },
      profiles: {
        "pi-glm": { runtime: "pi", model: { provider: "zhipu", id: "glm-x" }, options: { thinking: "low" } },
        "qz-step": { runtime: "qz", model: { provider: "stepfun", id: "step-5" }, options: { thinking: "low" } },
      },
      hub_roles: { exec: { profile: "pi-glm" }, coordinator: { profile: "qz-step" } },
    };
    writeFileSync(file, JSON.stringify(config));
    try {
      const found = new Map<string, string[]>();
      for (let round = 0; round < 8; round += 1) {
        const results = agree(kit.requests(kit.state()));
        Object.keys(ROSTER).forEach((agent, at) => {
          const value = results[at]?.ok ? valueOf(results[at]) : null; // 随机的主任务状态里有两边一样报错的，跳过
          if (typeof value === "string") found.set(agent, [...(found.get(agent) ?? []), value]);
        });
      }
      const contract = (found.get("contract-glm") ?? []).filter((prompt) => prompt.includes("executor 行照抄"));
      expect(contract.length).toBeGreaterThan(0);
      expect(contract.every((prompt) => prompt.includes("- executor: zhipu/glm-x · thinking low"))).toBe(true);
      const coordinator = found.get(COORDINATOR) ?? [];
      expect(coordinator.length).toBeGreaterThan(0);
      expect(coordinator.every((prompt) => prompt.includes("## 交差（最后的回答写一个 json 代码块）"))).toBe(true);
      // 第 216 轮：执行端绑到 quizs 上，合同端照抄的 executor 一行是按角色写的那一行
      writeFileSync(file, JSON.stringify({ ...config, hub_roles: { ...config.hub_roles, exec: { profile: "qz-step" } } }));
      const byRole: string[] = [];
      for (let round = 0; round < 8 && !byRole.length; round += 1) {
        const results = agree(kit.requests(kit.state()));
        const at = Object.keys(ROSTER).indexOf("contract-glm");
        const value = results[at]?.ok ? valueOf(results[at]) : null;
        if (typeof value === "string" && value.includes("executor 行照抄")) byRole.push(value);
      }
      expect(byRole.length).toBeGreaterThan(0);
      expect(byRole.every((prompt) => prompt.includes("executor 行照抄：`- executor: role:execution`；"))).toBe(true);
    } finally {
      rmSync(file, { force: true });
    }
  });
});

// --- 第 154 轮：七端各岗位的绑定来自配置中心 -----------------------------------------------------------------------

describe("第 154 轮：岗位绑定", () => {
  it("没配、配了几个岗位、协调人直接绑 pi、整份校验不过、不是 JSON、执行端绑 quizs：绑定、叠出来的名册与 executor 一行三边相同", () => {
    const base = {
      runtimes: { pi: { adapter: "pi" }, qz: { adapter: "quizs" }, cc: { adapter: "claude-code" } },
      profiles: {
        "pi-glm": { runtime: "pi", model: { provider: "zhipu", id: "glm-x" }, options: { thinking: "low" } },
        "pi-flash": { runtime: "pi", model: { provider: "dsf", id: "deepseek-flash" } },
        "qz-step": { runtime: "qz", model: { provider: "stepfun", id: "step-5" }, options: { thinking: "low" } },
        "cc-sonnet": { runtime: "cc", model: { provider: "anthropic", id: "claude-sonnet-5-5" }, options: { thinking: "high" } },
      },
    };
    const cases: [string, string | null][] = [
      ["none", null],
      ["empty", JSON.stringify(base)],
      ["bound", JSON.stringify({ ...base, hub_roles: {
        gate: { profile: "pi-glm" }, planner: { profile: "cc-sonnet" }, coordinator: { profile: "qz-step", fallback: "pi-flash" }, exec: { profile: "pi-glm" },
      } })],
      ["pi-coordinator", JSON.stringify({ ...base, hub_roles: { coordinator: { profile: "pi-flash" }, audit: { profile: "pi-flash" } } })],
      // r3 第 200 轮：门禁端放开了 quizs，整份校验不过的样例换成执行端绑 quizs；第 216 轮执行端也放开了，再换成规划端绑 pi（规划端只许 claude-code）
      ["refused", JSON.stringify({ ...base, hub_roles: { planner: { profile: "pi-flash" } } })],
      ["notjson", "{不是 JSON"],
      // 第 216 轮（执行端迁 Quizs 阶段 F1）：执行端绑 quizs：合同按角色写，没有三元组；执行端的载体照旧是调度器
      ["quizs-exec", JSON.stringify({ ...base, hub_roles: { exec: { profile: "qz-step" } } })],
    ];
    const repos = cases.map(([name, config]) => {
      const repo = join(ROOT, "bindings", name);
      mkdirSync(join(repo, ".agent"), { recursive: true });
      if (config !== null) writeFileSync(join(repo, ".agent", "dispatch.config.json"), config);
      return repo;
    });
    const results = agree(repos.map((repo) => call("hub_bound", [repo])), 1).map((result) => valueOf(result) as PyDict);
    const posts = results.map((result) => result.get("posts"));
    expect(posts).toEqual([[], [], ["coordinator", "exec", "gate", "planner"], ["audit", "coordinator"], [], [], ["exec"]]);
    const spec = (at: number, agent: string): PyValue[] => ((results[at]?.get("specs") as PyValue[][]).find((row) => row[0] === agent) ?? []) as PyValue[];
    // 没配时就是名册；配了只换载体、提供方、模型、档位与替补，工具、时限、工作目录不变
    expect(results[1]?.get("specs")).toEqual(results[0]?.get("specs"));
    expect(spec(2, "gate-sonnet").slice(1, 8)).toEqual(["pi", "zhipu", "glm-x", "low", null, null, "pi-glm"]);
    expect(spec(2, "gate-sonnet").slice(8)).toEqual(spec(0, "gate-sonnet").slice(8));
    expect(spec(2, "planner-opus").slice(1, 8)).toEqual(["claude", null, "claude-sonnet-5-5", null, "high", null, "cc-sonnet"]);
    expect(spec(2, COORDINATOR).slice(1, 8)).toEqual(["quizs", "stepfun", "step-5", "low", null, ["pi", "dsf", "deepseek-flash", "high"], "qz-step"]);
    expect(spec(2, "exec-step").slice(1, 5)).toEqual(["dispatcher", "zhipu", "glm-x", "low"]); // 执行端的载体永远是调度器
    expect(spec(3, COORDINATOR).slice(1, 8)).toEqual(["pi", "dsf", "deepseek-flash", "high", null, null, "pi-flash"]); // 直接绑 pi：没有替补
    expect(results[2]?.get("executor")).toEqual([["zhipu", "glm-x", "low"], "- executor: zhipu/glm-x · thinking low"]);
    expect(results[4]?.get("specs")).toEqual(results[0]?.get("specs")); // 整份校验不过：当作没配
    expect(results[5]?.get("executor")).toEqual(results[0]?.get("executor"));
    expect(results[6]?.get("executor")).toEqual([null, "- executor: role:execution"]);
    expect(spec(6, "exec-step").slice(1, 8)).toEqual(["dispatcher", "stepfun", "step-5", "low", null, null, "qz-step"]);
  });
});

// --- 五、交差核对与写给协调人的信 ---------------------------------------------------------------------------------

const ROLES: string[] = readdirSync(SCHEMA_DIR).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));

describe("第 ⑤d1 片：交差核对与写给协调人的信", () => {
  it("每个岗位的 schema 复核交上来的参数；没交时的说明；内核读不到参数、pi 一条回复都没有的接口报错", () => {
    const rnd = prng(41);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)] as T;
    const fill = (node: PyValue, depth = 0): PyValue => {
      const properties = (node as PyDict).get("properties");
      if (!(properties instanceof Map) || depth > 3) return pick<PyValue>(["无", "", "交付", "通过", 3n, FACE, null, ["a"], "x".repeat(70)]);
      return new Map([...properties].filter(() => rnd() < 0.9).map(([key, sub]) => [key as string, fill(sub, depth + 1)]));
    };
    expect(ROLES.length, "协调人与各工人岗位的 schema").toBeGreaterThanOrEqual(5);
    const requests: ProbeRequest[] = [];
    for (const role of [...ROLES, "nobody"]) {
      requests.push(call("delivered_output", [role, null]), call("delivery_problem", [role]), call("role_schema", [role]));
      const schema = ROLES.includes(role) ? (valueOf(runProbe(PYTHON, call("role_schema", [role]))) as PyDict) : dict();
      for (let index = 0; index < 6; index += 1) requests.push(call("delivered_output", [role, fill(schema)]));
    }
    for (const adapter of ["pi", "claude"]) {
      for (const audit of [dict(["delivered", null], ["delivered_unreadable", "details 不是对象"]), dict(["delivered_unreadable", ""]), dict(["models", []]), dict(["models", ["m"]]), dict()]) {
        for (const result of [dict(["exit_code", 1n]), dict(["exit_code", 0n]), dict(["exit_code", null]), dict(["exit_code", 2n], ["timed_out", true]), dict(["exit_code", false]), dict(["exit_code", 0]), dict()]) {
          requests.push(call("interface_problem", [dict(["adapter", adapter]), audit, result]));
        }
      }
    }
    agree(requests, 0.6);
  });

  it("第 169 轮：给模型看的 schema 换英文键；收下时换回中文；退回的原因与没交上的说法", () => {
    const rnd = prng(169);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)] as T;
    const fill = (node: PyValue, depth = 0): PyValue => {
      const properties = (node as PyDict).get("properties");
      if (!(properties instanceof Map) || depth > 3) return pick<PyValue>(["无", "", "交付", "通过", 3n, FACE, null, ["a"], "x".repeat(70)]);
      return new Map([...properties].filter(() => rnd() < 0.9).map(([key, sub]) => [key as string, fill(sub, depth + 1)]));
    };
    const requests: ProbeRequest[] = [];
    for (const role of [...ROLES, "nobody"]) {
      requests.push(call("tool_schema", [role]));
      const schema = ROLES.includes(role) ? (valueOf(runProbe(PYTHON, call("tool_schema", [role]))) as PyDict) : dict();
      for (let index = 0; index < 6; index += 1) {
        const filled = fill(schema);
        requests.push(call("delivered_output", [role, filled, pick(["pi", "claude", "quizs"]), dict()]));
        if (filled instanceof Map) requests.push(call("chinese_letter", [filled]));
      }
    }
    const letters = [
      dict(["summary", "a"], ["摘要", "b"]), dict(["摘要", "b"], ["summary", "a"]), dict(["evidence", "e"], ["type", "交付"], ["unknown", 1n]),
      dict(["blockers", "1"], ["return_to", "门禁端"], ["conclusion", "返工"]), dict(),
    ];
    for (const letter of letters) requests.push(call("chinese_letter", [dict(["letter", letter], ["report", "r"])]));
    for (const other of [dict(["letter", "不是对象"]), dict(["report", "r"]), dict(["letter", null])]) requests.push(call("chinese_letter", [other]));
    const refused = `Validation failed for tool "deliver":${LF}  - letter: must have required properties summary${LF}${LF}Received arguments:${LF}{"letter": {}}`;
    for (const text of [refused, "x", "", `${TAB}多  行${LF}${CR}${LF}原因${C(0x3000)}在这`, "Received arguments 在开头", FACE.repeat(450), `a${C(0x85)}b${C(0xa0)}c`]) {
      requests.push(call("refusal_reason", [text]));
    }
    const audits = [dict(), dict(["deliver_refusals", [3n, 5n]], ["deliver_last_refusal", "letter: must have required properties summary"]),
      dict(["deliver_refusals", [1n]]), dict(["deliver_refusals", [1n]], ["deliver_last_refusal", ""]),
      dict(["deliver_refusals", []], ["deliver_last_refusal", "x"]), dict(["deliver_refusals", null])];
    for (const adapter of ["pi", "claude", "quizs"]) {
      for (const audit of audits) requests.push(call("no_delivery_problem", [adapter, audit]), call("delivered_output", ["audit", null, adapter, audit]));
    }
    agree(requests, 0.6);
  });

  it("交差工具的文件：原样、不在、被改过（载入时的哈希只取前 12 位）、不是交差工具的文件", () => {
    const changed = join(LONG, "changed", "deliver.ts");
    put(join(LONG, "changed"), "deliver.ts", "被改过的扩展");
    put(join(LONG, "changed"), "other.ts", "别的文件");
    agree([DELIVER_EXTENSION, GUARD_EXTENSION, changed, join(LONG, "changed", "gone.ts"), join(LONG, "changed", "other.ts")].map((path) => call("worker_file_problem", [path])), 0.2);
  });

  it("工人的输出折成信：信头、各字段去掉两头空白、结论三项有才加；letter 不是对象、值不是字符串", () => {
    const rnd = prng(43);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)] as T;
    const value = (): PyValue => pick<PyValue>(["  有空白  ", "", "无", FACE, 3n, null, ["列", "表"], `多行${LF}值`, 1.5, true]);
    const requests: ProbeRequest[] = [];
    for (let index = 0; index < 60; index += 1) {
      const letter = new Map<string, PyValue>([...["type", "in_reply_to", "摘要", "提交", "验证", "偏离", "需协调人决定", "证据", "结论", "退回", "阻塞项", "下游须知", "多余"]]
        .filter(() => rnd() < 0.7).map((key) => [key, value()]));
      const data = pick<PyValue>([dict(["letter", letter]), dict(["letter", "不是对象"]), dict(), dict(["letter", letter], ["report", "r"])]);
      requests.push(call("letter_from_output", [pick(Object.keys(ROSTER)), pick(["T001-1-plan", "T001", ""]), data]));
    }
    requests.push(call("letter_from_output", ["planner-opus", "T001", ["不是字典"]]));
    agree(requests, 0.8);
  });
});

// --- 六、第 229 轮：撞上预算的回合 ----------------------------------------------------------------------------------

describe("第 229 轮：撞上预算的回合（时限、门禁的命令输出）与 claude 回合的 token", () => {
  const CANCELLED = "quizs 退出码 5（CANCELLED）";
  const OUTPUT = "quizs 退出码 5（OUTPUT_BUDGET_EXCEEDED）";
  const TIME_SOURCE = "上限取这一回合 live plan 的 turn_timeout_ms 与名册时限的较小者";
  const OUTPUT_SOURCE = "上限是这一回合 output-limits.json 的 raw_bytes（内核给门禁回合定的命令输出上限）";
  /** 一个回合目录：给了的文件照原样写。 */
  const turnDir = (name: string, files: Record<string, string> = {}): string => {
    const dir = join(ROOT, "budget229", "turns", name);
    mkdirSync(dir, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
    return dir;
  };
  /** 一个工作目录：files 提交成 HEAD（commit 为假时不提交），changes 再改到工作目录里（null 是删掉）。 */
  const workspace = (name: string, files: Record<string, string | Buffer>, changes: Record<string, string | Buffer | null> = {}, commit = true): string => {
    const repo = join(ROOT, "budget229", "ws", name);
    mkdirSync(repo, { recursive: true });
    const git = (...args: string[]): void => {
      const done = spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd: repo, windowsHide: true });
      expect(done.status, `git ${args.join(" ")}：${String(done.stderr)}`).toBe(0);
    };
    git("init", "-q");
    git("config", "core.autocrlf", "false");
    const write = (entries: Record<string, string | Buffer | null>): void => {
      for (const [rel, data] of Object.entries(entries)) {
        if (data === null) {
          rmSync(join(repo, rel));
        } else {
          mkdirSync(join(repo, rel, ".."), { recursive: true });
          writeFileSync(join(repo, rel), data);
        }
      }
    };
    write(files);
    if (commit) {
      git("add", "-A");
      git("commit", "-q", "-m", "base");
    }
    write(changes);
    return repo;
  };

  it("quizs_budget_stop：时限跑满 95% 才算、上限取 plan 与名册时限的较小者；命令输出带不带 token 数；数读不出、别的报错是 null", () => {
    const plan = turnDir("plan", { "live-plan.json": JSON.stringify({ plan_id: "p.t", turn_timeout_ms: 2400000 }) });
    const limits = turnDir("limits", { "output-limits.json": JSON.stringify({ raw_bytes: 262144, summary_bytes: 4096, envelope_bytes: 8192 }) });
    const plans = [JSON.stringify({ turn_timeout_ms: "2400000" }), JSON.stringify({ turn_timeout_ms: true }), JSON.stringify({ turn_timeout_ms: 0 }),
      JSON.stringify({ turn_timeout_ms: -5 }), JSON.stringify({ turn_timeout_ms: 2400000.5 }), JSON.stringify({ plan_id: "p" }), "不是 JSON", C(0xfeff) + JSON.stringify({ turn_timeout_ms: 2400000 }),
      JSON.stringify([2400000])].map((text, at) => turnDir(`plan-bad-${at}`, { "live-plan.json": text }));
    const outs = [JSON.stringify({ raw_bytes: "262144" }), JSON.stringify({ raw_bytes: 0 }), JSON.stringify({ raw_bytes: true }), JSON.stringify({})]
      .map((text, at) => turnDir(`limits-bad-${at}`, { "output-limits.json": text }));
    const tools = dict(["read", 2n], ["grep", 1n]);
    const usage = dict(["input", 101915n], ["cacheRead", 585216n], ["cacheWrite", 0n], ["output", 32073n]);
    const cases: unknown[][] = [
      [plan, CANCELLED, F(2393.251), null, tools, 2400], [plan, CANCELLED, F(2280), null, dict(), 2400], [plan, CANCELLED, F(2279.9), null, tools, 2400],
      [plan, CANCELLED, F(1150), null, tools, 1200], [plan, CANCELLED, 2393, null, tools, 2400], [plan, CANCELLED, null, null, tools, 2400],
      [plan, CANCELLED, true, null, tools, 2400],
      [limits, OUTPUT, F(512.024), usage, dict(["bash", 9n], ["edit", 3n]), 2400], [limits, OUTPUT, F(512.024), null, tools, 2400],
      [limits, OUTPUT, F(512.024), dict(["output", true]), tools, 2400], [limits, OUTPUT, F(512.024), dict(["output", 0n]), tools, 2400],
      [limits, CANCELLED, F(2393.251), null, tools, 2400], [plan, OUTPUT, F(512.024), null, tools, 2400],
      [plan, "quizs 退出码 5（CANCELLED，STREAM_ERROR）", F(2393.251), null, tools, 2400], [plan, "quizs 退出码 4（UPSTREAM）", F(2393.251), null, tools, 2400],
      [plan, CANCELLED, F(2393.251), null, dict(["read", 2n], ["x", "3"], ["y", true], ["z", 1.5]), 2400],
      ...plans.map((dir) => [dir, CANCELLED, F(2393.251), null, tools, 2400]), [turnDir("empty"), CANCELLED, F(2393.251), null, tools, 2400],
      ...outs.map((dir) => [dir, OUTPUT, F(512.024), usage, tools, 2400]), [turnDir("empty"), OUTPUT, F(512.024), usage, tools, 2400],
    ];
    const results = agree(cases.map((args) => call("quizs_budget_stop", args)), 1).map((result) => valueOf(result));
    const stop = (kind: string, reason: string, source: string, used: string): PyDict => dict(["kind", kind], ["reason", reason], ["source", source], ["usage", used]);
    expect(results[0]).toEqual(stop("timeout", "回合时限用尽：跑了 2393 秒，上限 2400 秒", TIME_SOURCE, "跑了 2393 秒，工具调用 3 次（read 2、grep 1），模型输出没有回报"));
    expect(results[1]).toEqual(stop("timeout", "回合时限用尽：跑了 2280 秒，上限 2400 秒", TIME_SOURCE, "跑了 2280 秒，工具调用 0 次，模型输出没有回报"));
    expect(results[2]).toBeNull();
    expect((results[3] as PyDict).get("reason")).toBe("回合时限用尽：跑了 1150 秒，上限 1200 秒");
    expect((results[4] as PyDict).get("reason")).toBe("回合时限用尽：跑了 2393 秒，上限 2400 秒");
    expect(results.slice(5, 7)).toEqual([null, null]);
    const cut = "命令输出超过上限：一条命令的原始输出超过 262144 字节，Quizs 结束了回合";
    expect(results[7]).toEqual(stop("output", `${cut}（本回合模型输出 32073 token）`, OUTPUT_SOURCE, "跑了 512 秒，工具调用 12 次（bash 9、edit 3），模型输出 32073 token"));
    expect(results[8]).toEqual(stop("output", cut, OUTPUT_SOURCE, "跑了 512 秒，工具调用 3 次（read 2、grep 1），模型输出没有回报"));
    expect((results[9] as PyDict).get("reason")).toBe(cut);
    expect((results[10] as PyDict).get("reason")).toBe(`${cut}（本回合模型输出 0 token）`);
    expect(results.slice(11, 15)).toEqual([null, null, null, null]);
    expect((results[15] as PyDict).get("usage")).toBe("跑了 2393 秒，工具调用 2 次（read 2），模型输出没有回报");
    expect(results.slice(16)).toEqual(Array.from({ length: plans.length + outs.length + 2 }, () => null));
  });

  it("claude_usage：照 pi 的键名取 result 帧的 usage（不看 modelUsage）；input_tokens 或 output_tokens 不是整数时 null，缓存两项没回报记 0", () => {
    const real = dict(["input_tokens", 46n], ["cache_creation_input_tokens", 111693n], ["cache_read_input_tokens", 1642911n], ["output_tokens", 34428n],
      ["output_tokens_details", dict(["thinking_tokens", 20024n])]);
    const results = agree([
      dict(["usage", real], ["modelUsage", dict(["claude-opus-5-5", dict(["inputTokens", 999n], ["outputTokens", 99999n])])]), dict(), dict(["usage", ["列表"]]),
      dict(["usage", null]), dict(["usage", dict(["output_tokens", 5n])]), dict(["usage", dict(["input_tokens", 3n], ["output_tokens", 4n])]),
      dict(["usage", dict(["input_tokens", true], ["output_tokens", 4n])]), dict(["usage", dict(["input_tokens", 1.5], ["output_tokens", 4n])]),
      dict(["usage", dict(["input_tokens", 3n], ["output_tokens", 4n], ["cache_read_input_tokens", "x"], ["cache_creation_input_tokens", -2n])]),
    ].map((result) => call("claude_usage", [result])), 1).map((result) => valueOf(result));
    expect(results[0]).toEqual(dict(["input", 46n], ["cacheRead", 1642911n], ["cacheWrite", 111693n], ["output", 34428n]));
    expect(results.slice(1, 5)).toEqual([null, null, null, null]);
    expect(results[5]).toEqual(dict(["input", 3n], ["cacheRead", 0n], ["cacheWrite", 0n], ["output", 4n]));
    expect(results.slice(6, 8)).toEqual([null, null]);
    expect(results[8]).toEqual(dict(["input", 3n], ["cacheRead", 0n], ["cacheWrite", -2n], ["output", 4n]));
  });

  it("重做的输入里那一节：会改文件的岗位列出工作目录的改动（二进制、删除、新文件、多于 20 个、战后门禁不算候选的文件），读不出写读不出；只读岗位写不改文件", () => {
    const base = { "a.py": `x${LF}y${LF}`, "b.bin": Buffer.from([0, 1, 2]), "keep.py": `k${LF}` };
    const pre = workspace("pre", base, { "a.py": `x${LF}z${LF}`, "b.bin": Buffer.from([0, 1, 3]), "keep.py": null, "tests/new_test.py": `t${LF}` });
    const post = workspace("post", base, { "a.py": `candidate${LF}`, "cand.py": `c${LF}`, "tests/test_gate_t001_whitebox.py": `w${LF}` });
    const clean = workspace("clean", base);
    const unborn = workspace("unborn", base, {}, false);
    const plain = join(ROOT, "budget229", "ws", "plain");
    mkdirSync(plain, { recursive: true });
    const many = workspace("many", base, Object.fromEntries(Array.from({ length: 22 }, (_, n) => [`f${String(n).padStart(2, "0")}.txt`, "n"])));
    const direct = agree([call("workspace_changes", [pre, []]), call("workspace_changes", [pre, ["a.py", "tests/new_test.py"]]), call("workspace_changes", [clean, []]),
      call("workspace_changes", [unborn, []]), call("workspace_changes", [plain, []])], 1).map((result) => valueOf(result));
    expect(direct).toEqual(["共 4 个文件：a.py（+1 -1）、b.bin（二进制）、keep.py（+0 -1）、tests/new_test.py（新文件）", "共 2 个文件：b.bin（二进制）、keep.py（+0 -1）",
      "没有", "读不出（git 报错）", "读不出（git 报错）"]);
    const where = promptRepo();
    const ts = promptKit(229, where).state();
    const task = String(ts.get("task"));
    const stages = ts.get("stages") as PyDict;
    const outStop = dict(["kind", "output"], ["reason", "命令输出超过上限：一条命令的原始输出超过 262144 字节，Quizs 结束了回合（本回合模型输出 32073 token）"],
      ["source", OUTPUT_SOURCE], ["usage", "跑了 512 秒，工具调用 27 次（read 7、grep 6、bash 9、ls 2、edit 3），模型输出 32073 token"], ["turn", "20261126T113705008915Z-edcd"]);
    const timeStop = dict(["kind", "timeout"], ["reason", "回合时限用尽：跑了 2393 秒，上限 2400 秒"], ["source", TIME_SOURCE],
      ["usage", "跑了 2393 秒，工具调用 30 次（read 13、grep 14、find 2、ls 1），模型输出没有回报"], ["turn", "20261126T075632417921Z-a06d"]);
    (stages.get("3-gate-pre") as PyDict).set("budget_stop", outStop);
    (stages.get("4-audit-pre") as PyDict).set("budget_stop", timeStop);
    (stages.get("6-gate-post") as PyDict).set("budget_stop", timeStop);
    (stages.get("2-contract") as PyDict).delete("budget_stop");
    (ts.get("exec") as PyDict).set("run_dir", join(where.repo, ".agent", "runs", "t001-desktop-ui", "attempt-001"));
    (ts.get("workspaces") as PyDict).set("post-attempt-001", dict(["baseline_status", [[" M", "a.py"], ["??", "cand.py"]]]));
    const prompt = (agent: string, suffix: string, path: string): ProbeRequest => call("turn_prompt", [where.repo, ts, agent, `${task}-${suffix}`, [], path, null, null, null, null]);
    const prompts = agree([prompt("gate-sonnet", "3-gate-pre", pre), prompt("gate-sonnet", "6-gate-post", post), prompt("audit-sonnet", "4-audit-pre", pre),
      prompt("gate-sonnet", "3-gate-pre", clean), prompt("gate-sonnet", "3-gate-pre", unborn), prompt("gate-sonnet", "3-gate-pre", plain),
      prompt("gate-sonnet", "3-gate-pre", many), prompt("contract-glm", "2-contract", pre)], 1).map((result) => String(valueOf(result)));
    const changes = "- 工作区里已有的改动（相对 HEAD，含没跟踪的新文件）：";
    expect(prompts[0]).toContain([
      "## 上一回合撞上预算中断（内核）", "",
      "- 上一回合（20261126T113705008915Z-edcd）命令输出超过上限：一条命令的原始输出超过 262144 字节，Quizs 结束了回合（本回合模型输出 32073 token），什么也没交出。",
      "- 用量：跑了 512 秒，工具调用 27 次（read 7、grep 6、bash 9、ls 2、edit 3），模型输出 32073 token。",
      `${changes}共 4 个文件：a.py（+1 -1）、b.bin（二进制）、keep.py（+0 -1）、tests/new_test.py（新文件）。`,
      "- 先看工作区，已改好的不要重做；不要重读整份大文件（先 grep 定位、再按段读），也不要整份重写文件（用 edit 只改要改的几处）。",
      "- 一条命令的原始输出超过上限，整个回合就结束：跑测试加 -q、只跑相关的用例，看 diff 与日志只取要的几行（git diff --stat、grep），不整份打印。",
    ].join(LF));
    expect(prompts[1]).toContain(`${changes}共 1 个文件：tests/test_gate_t001_whitebox.py（新文件）。`);
    expect(prompts[1]).toContain("- 这一回合的时限没有变：先把确定的部分做完并交出来，没做完的写进交付信。");
    expect(prompts[2]).toContain(["- 用量：跑了 2393 秒，工具调用 30 次（read 13、grep 14、find 2、ls 1），模型输出没有回报。",
      "- 这个岗位不改文件：只读要用的文件与段落，不要重读整份大文件（先 grep 定位、再按段读），读够了就交差。",
      "- 这一回合的时限没有变：先把确定的部分做完并交出来，没做完的写进交付信。"].join(LF));
    expect(prompts[2]).not.toContain(changes);
    expect(prompts[3]).toContain(`${changes}没有。`);
    expect(prompts[4]).toContain(`${changes}读不出（git 报错）。`);
    expect(prompts[5]).toContain(`${changes}读不出（git 报错）。`);
    expect(prompts[6]).toContain(`${changes}共 22 个文件：${Array.from({ length: 20 }, (_, n) => `f${String(n).padStart(2, "0")}.txt（新文件）`).join("、")}，另有 2 个没列出。`);
    expect(prompts[7]).not.toContain("上一回合撞上预算中断");
  });
});

