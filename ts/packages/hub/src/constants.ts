// 七端 hub 的常量（迁移第 ⑤a 片，kit_hub.py 1–131 行与 ROSTER）：退出码、信件类型、阶段与依赖、审核的退回对象、名册。
// 取值逐项照 kit_hub.py；名册的选型理由见那里的注释，这里不重复。
export const EXIT_OK = 0;
export const EXIT_FAIL = 1;
export const EXIT_USAGE = 2;
export const EXIT_BLOCKED = 3;

export const OWNER = "站主";
export const KERNEL = "内核";
export const COORDINATOR = "womovie-c8";
/** 发信人的 ASCII 别名：只用在 msg-id 与文件名里（与 @themis/base/clock 的 SENDER_ALIAS 相同）。 */
export const SENDER_ALIAS: Readonly<Record<string, string>> = { [OWNER]: "owner", [KERNEL]: "kernel" };

export const WORKER_TYPES = ["交付", "返工完成", "提问", "阻塞", "交接", "进度"] as const;
export const COORDINATOR_TYPES = ["开工", "返工", "通过", "等待", "停止", "汇报", "提问"] as const;
export const OWNER_TYPES = ["任务", "回复", "停止"] as const;
export const KERNEL_TYPES = ["核验", "阻塞"] as const;
/** 第 112 轮：内核代办例行流转时发给工人的信。 */
export const ROUTED_TYPES = ["开工", "返工", "通过"] as const;
/** 发给工人时只登记、不唤醒。 */
export const INFO_TYPES = ["通过", "等待", "停止"] as const;
export const FIELDS = ["摘要", "提交", "验证", "偏离", "需协调人决定", "证据"] as const;
export const VERDICT_FIELDS = ["结论", "退回", "阻塞项"] as const;
/** 第 111 轮：给后面阶段的提醒，内核原样附进下游各回合的输入。 */
export const HANDOFF_FIELD = "下游须知";
export const KERNEL_FIELDS = ["内核核验"] as const;
export const KNOWN_FIELDS: readonly string[] = [...FIELDS, ...VERDICT_FIELDS, HANDOFF_FIELD, ...KERNEL_FIELDS];
export const MAX_BODY_LINES = 40;
/** 站主一封信的字数上限（send 的正文）。 */
export const MAX_OWNER_CHARS = 2000;
export const VERDICTS = ["通过", "返工"] as const;

export const STAGES: readonly (readonly [string, string])[] = [
  ["1-plan", "planner-opus"],
  ["2-contract", "contract-glm"],
  ["3-gate-pre", "gate-sonnet"],
  ["3j-jev", "jev-judge"],
  ["4-audit-pre", "audit-sonnet"],
  ["5-exec", "exec-step"],
  ["6-gate-post", "gate-sonnet"],
  ["6j-jev", "jev-judge"],
  ["7-audit-post", "audit-sonnet"],
];
export const STAGE_ORDER: readonly string[] = STAGES.map(([suffix]) => suffix);
export const STAGE_WORKER: Readonly<Record<string, string>> = Object.fromEntries(STAGES);
/** 阶段之间的数据依赖：上游重新交付，下游（传递闭包）的结论一律作废。 */
export const DEPENDS: Readonly<Record<string, readonly string[]>> = {
  "1-plan": [],
  "2-contract": ["1-plan"],
  "3-gate-pre": ["2-contract"],
  "3j-jev": ["2-contract"],
  "4-audit-pre": ["3-gate-pre", "3j-jev"],
  "5-exec": ["4-audit-pre"],
  "6-gate-post": ["5-exec"],
  "6j-jev": ["5-exec"],
  "7-audit-post": ["6-gate-post", "6j-jev"],
};
/** 交付通过后由内核接着跑的 JEV。 */
export const AUTO_JEV: Readonly<Record<string, string>> = { "2-contract": "3j-jev", "6-gate-post": "6j-jev" };
/** 执行端以外的阶段，协调人最多让它返工几次。 */
export const MAX_STAGE_REWORKS = 3;
export const WORKER_RETRIES_AFTER_TIMEOUT = 2;
/** 第 180 轮：只读的岗位超时之后，内核开新会话重做那一回合收到的话。 */
export const TIMEOUT_RESTART_NOTE = "上一回合跑满时限，什么也没交出，作废了；这一回合是内核开的新会话。先把确定的部分交出来，"
  + "没核实的写进交付信：只读要用的文件，不要从头调查，读够了就交差。";
/** 审核端“退回”的对象 → 阶段（键序就是报错里列出的次序）。 */
export const RETURN_TARGETS: Readonly<Record<string, string>> = {
  合同端: "2-contract",
  门禁端: "3-gate-pre",
  战后门禁: "6-gate-post",
  执行端: "5-exec",
  规划端: "1-plan",
};
/** 工人这一回合没交付就停下了：阶段转为 paused，协调人可以再开工。 */
export const PAUSE_TYPES = ["提问", "阻塞", "交接", "进度"] as const;
/** 阶段已经开工时拒收开工、返工的理由。 */
export const BUSY_GUARD = "已经开工、还没交付";
/** 第 112 轮：交付通过之后例行的下一步；审核端按结论另算，执行端只在检查通过时。 */
export const ROUTINE_NEXT: Readonly<Record<string, string>> = {
  "1-plan": "2-contract",
  "2-contract": "3-gate-pre",
  "3-gate-pre": "4-audit-pre",
  "5-exec": "6-gate-post",
  "6-gate-post": "7-audit-post",
};
/** IT-06：任务档位（L2 为完整七端流水线，L1 为轻量 4 阶段：2-contract → 5-exec → 6-gate-post → 7-audit-post）。 */
export const TASK_TIERS = ["L1", "L2"] as const;
export type TaskTier = (typeof TASK_TIERS)[number];
export const L1_STAGE_ORDER: readonly string[] = ["2-contract", "5-exec", "6-gate-post", "7-audit-post"];
export const L1_DEPENDS: Readonly<Record<string, readonly string[]>> = {
  "2-contract": [],
  "5-exec": ["2-contract"],
  "6-gate-post": ["5-exec"],
  "7-audit-post": ["6-gate-post"],
};
export const L1_ROUTINE_NEXT: Readonly<Record<string, string>> = {
  "2-contract": "5-exec",
  "5-exec": "6-gate-post",
  "6-gate-post": "7-audit-post",
};
/** IT-06：JEV 模式（off 关闭、advisory 仅参考、gating 触发 action 阈值时拦截进入审核）。 */
export const JEV_MODES = ["off", "advisory", "gating"] as const;
export type JevMode = (typeof JEV_MODES)[number];
/** IT-06：同一阶段连续返工达到此次数时触发 Clean Reboot（归档旧 state.md 并注入干净重启说明）。 */
export const CLEAN_REBOOT_REWORK_THRESHOLD = 2;

export interface RosterSpec {
  readonly role: string;
  readonly label: string;
  readonly adapter: "quizs" | "dispatcher" | "jev";
  readonly provider?: string;
  readonly model?: string;
  readonly thinking?: string;
  readonly effort?: string;
  readonly tools?: readonly string[];
  readonly allowed_rules?: readonly string[];
  readonly timeout?: number;
  readonly workspace?: "base" | "stage";
  readonly routing?: "kernel";
  /** 第 154 轮：这个岗位的配置来自配置中心的哪个 profile；照名册缺省跑时没有这一项。 */
  readonly binding_profile?: string;
}

/** 七个岗位（键序与 kit_hub.ROSTER 相同：协调人在前；全部使用 quizs / Broker v2，无 fallback，工具矩阵对齐设计文档 §5.1）。 */
export const ROSTER: Readonly<Record<string, RosterSpec>> = {
  [COORDINATOR]: {
    role: "coordinator", label: "调度代理端（协调人）", adapter: "quizs", provider: "deepseek", model: "deepseek-flash", thinking: "high",
    tools: ["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"], timeout: 600, workspace: "base", routing: "kernel",
  },
  "planner-opus": {
    role: "planner", label: "规划端", adapter: "quizs", provider: "deepseek", model: "deepseek-flash", thinking: "high",
    tools: ["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"], timeout: 2400, workspace: "base",
  },
  "contract-glm": {
    role: "contract", label: "合同端", adapter: "quizs", provider: "minimax", model: "MiniMax-M3.1-Flash", thinking: "high",
    tools: ["fs_read", "fs_list", "fs_search", "fs_write", "fs_patch", "state_record", "mail_send"], timeout: 2400, workspace: "base",
  },
  "gate-sonnet": {
    role: "gate", label: "门禁端", adapter: "quizs", provider: "stepfun", model: "step-5", thinking: "high",
    tools: ["fs_read", "fs_list", "fs_search", "fs_write", "fs_patch", "bash_exec", "state_record", "mail_send"], timeout: 2400, workspace: "stage",
  },
  "audit-sonnet": {
    role: "audit", label: "审核端", adapter: "quizs", provider: "minimax", model: "MiniMax-M3.1-Flash", thinking: "max",
    tools: ["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"], timeout: 2400, workspace: "stage",
  },
  "exec-step": { role: "exec", label: "执行端", adapter: "dispatcher", provider: "stepfun", model: "step-5", thinking: "high" },
  "jev-judge": { role: "jev", label: "JEV 端", adapter: "jev" },
};
export const WORKERS: readonly string[] = Object.keys(ROSTER).filter((name) => name !== COORDINATOR);
const EXEC = ROSTER["exec-step"] as RosterSpec;
export const EXECUTOR: readonly [string, string, string] = [EXEC.provider ?? "", EXEC.model ?? "", EXEC.thinking ?? ""];
export const CONTRACT_EXECUTOR_LINE = `- executor: ${EXECUTOR[0]}/${EXECUTOR[1]} · thinking ${EXECUTOR[2]}`;
export const ROLE_EXECUTOR_LINE = "- executor: role:execution";

// --- 回合审计（第 ⑤c 片） ---------------------------------------------------------------------

/** 第 169 轮：交差的 letter 给模型看英文键，内核收下时按这张表换回中文栏目（kit_hub.py 的 LETTER_KEYS，逐项相同）。 */
export const LETTER_KEYS: readonly (readonly [string, string])[] = [
  ["summary", "摘要"], ["commits", "提交"], ["verification", "验证"], ["deviations", "偏离"],
  ["needs_coordinator_decision", "需协调人决定"], ["downstream_notes", "下游须知"], ["evidence", "证据"],
  ["conclusion", "结论"], ["return_to", "退回"], ["blockers", "阻塞项"],
];
/** 第 56 轮：审计读不出来的行不再静默跳过（%d 是行数）。 */
export const UNREADABLE_STREAM = "事件流里有 %d 行读不出来（不是 JSON 对象）：审计看不全这一回合，按越界处理";
/** 工人可以按路径读的主工作区子树（第 88 轮）：已经装好的依赖，只许只读工具读。 */
export const DEPENDENCY_DIRS: readonly string[] = ["ts/node_modules", "desktop/web/node_modules"];

// --- 回合启动与输入（第 ⑤d 片）：kit_hub.py 的同名常量 ---------------------------------------------------------------

/** 回合输入超过这个长度就写进文件，命令行只给路径（Windows 命令行上限约 32K 字符）。 */
export const MAX_INLINE_PROMPT = 20000;
/** 只有内核调决策 API 时需要它；工人与调度器子进程一律拿不到。 */
export const DECISIONS_KEY_ENV = "TYPESAFE_API_KEY";
export const THEMIS_DECISIONS_KEY_ENV = "THEMIS_DECISIONS_API_KEY";
/** 工人进程不继承的会话变量：让 hub 无论从哪里启动，工人的行为都一样。 */
export const WORKER_ENV_DROP: readonly string[] = [DECISIONS_KEY_ENV, THEMIS_DECISIONS_KEY_ENV, "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"];
/** 模板读到空文件时再读几次（合入内核时文件正被替换，第 26 轮）。 */
export const TEMPLATE_READ_TRIES = 5;
/** 回合的只读输入目录（第 88 轮）：worktree 根目录下的 <仓库名>-hub-inputs/<键>；%s 是仓库名。 */
export const INPUTS_DIR = "%s-hub-inputs";
export const INPUTS_INDEX = "INPUTS.json";
/** 单个文件超过这么大就不复制进输入目录，清单里记进 skipped。 */
export const INPUT_FILE_LIMIT = 4 * 1024 * 1024;
/** 第 219 轮：不复制进输入目录的子目录，按 [上一级目录名, 目录名] 认，清单里不记：Quizs 执行端的会话库 <attempt>/quizs/session（理由见 kit_hub.py）。 */
export const INPUT_PRUNED_DIRS: readonly (readonly [string, string])[] = [["quizs", "session"]];
/** 第 151 轮：quizs 回合的提示里逐个列出快照里的文件，最多这么多个；再多就按目录合计 */
export const SNAPSHOT_MANIFEST_LIMIT = 200;
/** 交差格式（逐字进提示词）。 */
export const OUTPUT_SPECS: Readonly<Record<string, string>> = {
  coordinator: "通过 `fs_write` 写入 `draft/coordinator-letters.json`（JSON 数组：`[{\"to\": \"<收信人>\", \"type\": \"开工|返工|通过|等待|停止|汇报|提问\", \"task_id\": \"<阶段任务或主任务>\", \"in_reply_to\": \"<msg-id 或 none>\", \"摘要\": \"…\", \"提交\": \"无\", \"验证\": \"…\", \"偏离\": \"无\", \"需协调人决定\": \"无\", \"证据\": \"…\", \"brief\": \"<开工、返工时必填：下一阶段任务书的 Markdown 全文>\"}]`）与 `draft/state.md`（进度断点 Markdown），然后调用 `mail_send`（`to`: `\"womovie-c8\"` 或目标收信人，不输出正文的孤立 JSON 代码块）；当 `exec.gate_claim` 为真时，可另写 `draft/triage-verdict.json`（裁决记录，版本常量 `themis.triage.v1`，含 `schema_version`、`task_id`、`decision`、`normative_contract_quote`、`gate_test_file`、`gate_test_quote`、`adjudication_note` 七字段，`decision` 三选一且对应目标阶段：`REJECT_GATE_CLAIM` 驳回并返工 `5-exec`、`APPROVE_GATE_HOTFIX` 放行 `3-gate-pre` 热修补、`REWIND_CONTRACT` 退回 `2-contract`），仅用于 `exec.gate_claim` 立案裁决；当执行端 `5-exec` 累计失败 ≥2 次或出现回归震荡时，可另写 `draft/tombstone.json`（墓志铭，版本常量 `themis.tombstone.v1`，含 `schema_version`、`task_id`、`strategy`、`falsified_approaches`、`overlooked_repo_anchors` 五字段，`strategy` 二选一：`ORACLE_RESET_WITH_TOMBSTONE` 断链重置或 `KEEP_REWORK_CHAIN` 沿用链（需满足严格单调递减且无回归）），用于约束执行端避开已证伪路径并锚定干净基线；当暂停中的工人发来 `提问`/`阻塞` 且答案已在仓库代码、规范合同或规划报告中明确存在时，先用 `fs_search`/`fs_read` 核实原文并另写可选旁路 `draft/repo-bounce.json`（版本常量 `themis.repo-bounce.v1`，含 `schema_version`、`task_id`、`citations`（`source_kind`: `CODEBASE|NORMATIVE_CONTRACT|PLAN_REPORT`）、`grounding_note`）直接打回，严禁未经检索转抛站主或无原文引用脑补；确需站主拍板且选项可收敛为 2–3 个确定动作时，可随给站主的 `提问` 另写可选旁路 `draft/ballot.json`（版本常量 `themis.ballot.v1`，含 `schema_version`、`ballot_id`、`task_id`、`question_summary`、`verified_context`、`options`、`recommended_key`），动作仅限四原语 `CHECK_FACTS_AND_START`、`OWNER_REWORK_STAGE`、`GRANT_BUDGET_AND_EXEC`（`extra_attempts` 为追加次数 `\"1\"`/`\"2\"`，非绝对上限）、`STOP_TASK`，站主可用 `--choice` 或回信首行 `选 <key>` 单跳恢复（自由文本回退交协调人）；当战前门禁上报 `gate_pre_status: \"BLOCKED_SIGNATURE_GAP\"` 与 `signature_gaps`（并在正常交付时可用 `bound_surface_ids` 绑定合同 `surface_policy`/`public_surface` 编号）时，同版规划第 1 次由内核自动直退 `2-contract` 并递增 `auto_signature_rewinds`，第 2 次上报时唤醒协调人核查是合同漏补公开签名还是门禁过度索要内部私有细节并据此发返工，`auto_signature_rewinds` 与 `signature_gaps` 在 `1-plan` 重交后重置",
  worker: "通过 `fs_write`（合同端与门禁端另可用 `fs_patch`）将 `report.md`、`state.md` 等产物写入 `draft/`（按 `下游须知` 需要可写入 `draft/downstream-notes.txt`），然后调用 `mail_send`（`to=\"womovie-c8\"`, `kind=\"DELIVERY\"|\"REWORK_DONE\"|\"QUESTION\"|\"BLOCKED\"|\"HANDOFF\"`, `disposition=\"DELIVERED\"|\"BLOCKED\"|\"QUESTION\"|\"HANDOFF\"`, `in_reply_to=\"<msg-id>\"`, `summary`, `commit_oid`, `verification`, `deviation`, `decision_needed`, `evidence_ids`）交差；不在正文输出孤立 JSON 代码块",
  audit: "通过 `fs_write` 写入 `draft/report.md`、`draft/state.md` 与 `draft/review.json`（`{\"conclusion\": \"通过|返工\", \"return_to\": \"合同端|门禁端|战后门禁|执行端|规划端|无\", \"blockers\": \"…\", \"downstream_notes\": \"…\", \"stub_penetration_matrix\": [{\"dod_id\": \"D01\", \"normative_dod_quote\": \"…\", \"minimal_stub_hypothesis\": \"…\", \"killing_test_file\": \"tests/…|KERNEL_SCOPE_OR_REVIEW|HOLLOW_OR_MISSING_ASSERTION\", \"killing_test_line_or_case\": \"L42|KERNEL_MECHANICAL_GATE|HOLLOW_OR_MISSING_ASSERTION\", \"killing_assertion_quote\": \"…|KERNEL_MECHANICAL_GATE|HOLLOW_OR_MISSING_ASSERTION\"}], \"fanout_review_checks\": [{\"warning_target\": \"…\", \"disposition\": \"COMPATIBLE_AS_IS|REQUIRES_CONTRACT_REWIND\", \"evidence_note\": \"…\"}], \"defect_rulings\": [{\"test\": \"…\", \"ruling\": \"CONFIRMED_CONTRACT_BUG|DISMISSED_UNDEFINED_BOUNDARY|DISMISSED_GATE_TEST_DEFECT\", \"normative_evidence_quote\": \"…\", \"note\": \"…\"}], \"structured_blockers\": [{\"blocker_id\": \"B1\", \"return_target\": \"规划端|合同端|门禁端|战后门禁|执行端\", \"blocker_kind\": \"UNMET_CONTRACT_CLAUSE|COUNTEREXAMPLE_TRACE|EQUIVALENT_MUTANT_FALLACY\", \"clause_or_mutant_id\": \"…\", \"normative_quote\": \"…|MUTATION_EQUIVALENCE_CHALLENGE\", \"target_file\": \"MISSING_FILE|HOLLOW_OR_MISSING_ASSERTION|NORMATIVE_CONTRACT|PLAN_REPORT|…\", \"target_quote\": \"MISSING_TARGET|HOLLOW_OR_MISSING_ASSERTION|…\", \"counterexample_input\": \"…\", \"corrupted_state\": \"…\"}], \"equivalence_rulings\": [{\"mutation_name\": \"…\", \"ruling\": \"UPHOLD_EQUIVALENT|OVERTURN_NOT_EQUIVALENT\", \"proof_file\": \"…\", \"non_self_proof_quote\": \"…\", \"counterexample_or_guard_note\": \"…\"}]}`；`review_schema_v2`（以及战后门禁的 `gate_post_schema_v2`）由内核自动打标，工人禁止手写；判 `返工` 必须填 1..20 条唯一 `blocker_id` 的三要素 `structured_blockers`、`return_target` 去重集合须与 `return_to` 完全一致、一审只能退规划端/合同端/门禁端、`normative_quote` 必须取自规范合同正文（禁 `## Repo navigation`/`## Rework`/`## Retry`/`## Tombstone`）、`counterexample_input`/`corrupted_state` 禁空泛套话/禁以 - 或 + 开头/禁代码围栏与 diff 行、退回执行端必须给出具体错误返回或异常或状态损坏推演且禁止纯命名/函数拆分/风格/类型已非空的防御性判空阻塞项；终审存在存活等价变异且判 `通过` 时必须按 `mutation_name` 1:1 填 `equivalence_rulings`（`UPHOLD_EQUIVALENT` 禁复读变异自身 `old`，`NON_CONTRACTUAL_LOG_OR_METRIC` 仅豁免自指锁，`OVERTURN_NOT_EQUIVALENT` 禁止判 `通过`）；非对应阶段数组可省略或写 `[]`），然后调用 `mail_send`（`to=\"womovie-c8\"`, `kind=\"DELIVERY\"|\"QUESTION\"|\"BLOCKED\"`, `disposition=\"DELIVERED\"|\"QUESTION\"|\"BLOCKED\"`, `in_reply_to=\"<msg-id>\"`, `summary`, `verification`, `deviation`, `decision_needed`, `evidence_ids`）交差；J3：审核快照已隐藏裸概率；仅结论 `返工` 不需要填写 `jev_advisory_rebuttals`；仅结论 `通过` 且存在靶向清单时必须在 `draft/review.json` 填写 `jev_advisory_rebuttals`，逐项覆盖清单 `question_id`。原句：仅结论 `通过` 且存在靶向清单时必须填写 `jev_advisory_rebuttals`，逐项覆盖清单 `question_id`。每项四字段：`question_id`、`evidence_source`（`NORMATIVE_CONTRACT` 或工作树相对 POSIX 路径）、`evidence_quote`（精确连续原文子串，至少 8 字符）、`rebuttal_note`（10..240 码点，禁以 `-` 或 `+` 开头与代码围栏）。先独立依据规范合同与工作树源码取证；判 `返工` 不需要填写；显式异构独立审核且未校准降级时无清单；`review_schema_v2` 由内核自动打标、禁止手写；在 `draft/review.json` 提交。",
};
/** 各岗位另加的输出要求（逐字进提示词）。 */
export const ROLE_EXTRA_OUTPUT: Readonly<Record<string, string>> = {
  planner: "另写入 `draft/external-facts.json`（JSON 数组：`[{\"fact\": \"<计划依赖的仓库外事实>\", \"source\": \"<出处>\", \"verified\": \"<核实的命令与结果；没核实就写“未核实”>\"}]`，没有仓库外事实就写 `[]`）；可另写 `draft/repo-navigation.json`（JSON 数组，1..15 条，每条含 `nav_id`、`kind`、`file`、`verbatim_anchor`（目标文件内唯一命中的 1..35 行原文，严禁手数行号）、`note`），内核校验唯一命中并自动解算行号，直通合同只读的 `## Repo navigation` 节喂给 `5-exec`",
  contract: "另写入 `draft/contract.md`（合同 Markdown 全文；若需声明推旧门禁 `gate_compat` 或 `downstream_notes`，可另写 `draft/contract-meta.json`：`{\"gate_compat\": [{\"file\": \"<tests/test_gate_tNNN_baseline.py>\", \"test\": \"<用例名或函数名>\", \"old\": \"<原值>\", \"new\": \"<新值>\"}], \"downstream_notes\": \"…\"}`）；涉及新增/变更公开入口时，另在 `draft/contract-meta.json` 同时填写 `surface_policy`（`FROZEN_PUBLIC_SURFACE`/`EXISTING_ENTRYPOINTS_ONLY`/`CLI_OR_HTTP_SURFACE`）与 `public_surface`（`surface_id`/`kind`/`entry_path`/`exact_signature`），由内核同步写入合同 `## Public surface` 节；不要在合同正文中手写 `## Repo navigation`，内核自动继承 `1-plan` 核实过的代码地图并生成只读节；如需剔除超范围规划锚点或补充新锚点，在 `draft/contract-meta.json` 中填写 `omit_plan_nav_ids`（如 `[\"NAV-2\"]`）与 `extra_navigation`（如 `EX-1`），同样只给 `verbatim_anchor`、严禁手数行号，由内核反查行号后合入",
  gate: "战前模式另在工作目录根（`src`）写 `positive.patch`（基线上静态片段写实、动态函数只返回固定哨兵假值如 `-999` / `\"__STUB__\"`，不抛异常不写完整算法，git diff 格式；Low IL 沙箱下亦可写入 `tmp/positive.patch` 由内核免转录同步），并在 `draft/gate-pre.json` 写 `{\"static_tests\": [\"<tests/test_gate_tNNN_baseline.py::…>\"], \"dynamic_tests\": [\"<tests/test_gate_tNNN_baseline.py::…>\"], \"positive_patch_file\": \"positive.patch\"}`（static_tests 与 dynamic_tests 互斥且并集精确覆盖 --collect-only 全量参数化 nodeid；静态非空或基线动态短路时必须交 positive.patch；可另填 `gate_pre_status`、`bound_surface_ids`、`signature_gaps`，合同缺可测公开签名时必须报 `BLOCKED_SIGNATURE_GAP` 退回合同端，不得在 `positive.patch` 新增合同未冻结的公开导出符号）；"
    + "战后模式另在工作目录根（`src`）写 `mutation-spec.json`（`{\"commands\": [{\"id\": \"W1\", \"argv\": [\"python\", \"-m\", \"pytest\", \"<文件>\", \"-q\"]}], \"mutations\": [{\"name\": \"…\", \"file\": \"<相对路径>\", \"old\": \"<原文片段>\", \"new\": \"<改坏后的片段>\"}]}`），并在 `draft/gate-post.json` 写 `{\"mutation_spec_file\": \"mutation-spec.json\", \"unmutated\": [...], \"mutation_meta\": [{\"name\": \"…\", \"category\": \"WIRING_OR_REGISTRATION|BRANCH_OR_BOUNDARY|STATE_OR_DATAFLOW|LITERAL_OR_CONST\", \"equivalent_kind\": \"NONE|DEAD_DEFENSIVE_BRANCH|OBSERVATIONALLY_IDENTICAL_MATH|NON_CONTRACTUAL_LOG_OR_METRIC|EXHAUSTIVE_NEVER_BRANCH|IDEMPOTENT_FAST_PATH|DEFENSIVE_UPSTREAM_GUARD\", \"equivalent_guard_file\": \"\", \"equivalent_guard_quote\": \"\"}], \"candidate_defects\": [{\"test\": \"…\", \"contract\": \"…\", \"where\": \"<file:line>\", \"dod_id\": \"D01\", \"normative_quote\": \"…\", \"candidate_quote\": \"…\"}]}`（`gate_post_schema_v2` 由内核自动打标，工人禁止手写；含 `equivalent` 存活变异时必须在 `mutation_meta` 选非 `NONE` 的 `equivalent_kind` 并填非自指 `equivalent_guard_file`/`equivalent_guard_quote`，供终审 `equivalence_rulings` 1:1 核销 `UPHOLD_EQUIVALENT`/`OVERTURN_NOT_EQUIVALENT`）。动态总配额为 `[M, max(M+4, min(24, M+4+ceil(L/25)))]`、单文件上限 `max(5, min(12, 3+ceil(fileChangedLines/20)))`；禁纯 `console`/`logger`/`log` 的 `debug`/`info`/`warn`/`trace` 日志噪音变异；非接线变异必须落在 `candidate.patch` 修改 Hunk（上下 3 行）内；有新建源码文件或跨模块 `import`/`export`/`require` 接线变更时必含至少 1 条 `WIRING_OR_REGISTRATION`；已有非等价变异的文件禁写 `equivalent` 且全局 `equivalent` 最多 2 条。即使提交了 `candidate_defects`，也必须在 `tests/test_gate_<t>_whitebox.py` 保留至少 1 条覆盖正常契约路径的正向绿灯用例（内核会在 `--deselect` 排除红灯用例后在剩余全绿测试集上跑真实变异杀死矩阵）；每条变异缺省要被每条 command 抓住（静态检查碰不到的行为改动加 `expect_missed`，等价改写加 `equivalent`）；交差前用 `bash_exec`（`cwd` 设为 `build/` 或 `tmp/`，通过参数引用 `src/` 文件）把每条 command 跑一遍都要退出 0",
  audit: "在 `draft/review.json` 填写 `conclusion`（`\"通过\"` 或 `\"返工\"`）、`return_to`（`\"合同端|门禁端|战后门禁|执行端|规划端\"`，一审只能退回规划端、合同端、门禁端；不是返工写 `\"无\"`）与 `blockers`（逐条列出必须改的问题；不是返工写 `\"无\"`；`review_schema_v2` 与战后 `gate_post_schema_v2` 由内核组装交付物时自动打标，工人禁止手写）；判 `返工` 时必须在 `draft/review.json` 填写 1..20 条唯一 `blocker_id` 的三要素 `structured_blockers`（九字段：`blocker_id`、`return_target`、`blocker_kind`（`UNMET_CONTRACT_CLAUSE`/`COUNTEREXAMPLE_TRACE`/`EQUIVALENT_MUTANT_FALLACY`）、`clause_or_mutant_id`、`normative_quote`、`target_file`（支持 `MISSING_FILE`、`HOLLOW_OR_MISSING_ASSERTION`、`NORMATIVE_CONTRACT`、`PLAN_REPORT` 或相对路径）、`target_quote`（`MISSING_FILE` 时固定填 `MISSING_TARGET`）、`counterexample_input`、`corrupted_state`：`return_target` 去重集合须与 `return_to` 完全一致；`normative_quote` 必须取自规范合同正文，终审退战后门禁推翻伪等价可填 `MUTATION_EQUIVALENCE_CHALLENGE`；`counterexample_input` 与 `corrupted_state` 禁空泛套话、禁以 - 或 + 开头、禁代码围栏与 `- ` / `+ ` diff 行；退回执行端必须给出具体错误返回或异常或状态损坏推演，禁止纯命名/函数拆分/风格/类型已非空的防御性判空阻塞项）；一审（`4-audit-pre`，热修补增量一审除外）另须在 `draft/review.json` 按合同 `definition_of_done` 1:1 填写 `stub_penetration_matrix`（每条含 `dod_id`、`normative_dod_quote`、`minimal_stub_hypothesis`、`killing_test_file`、`killing_test_line_or_case`、`killing_assertion_quote`：`minimal_stub_hypothesis` 用单段叙述说明最小作弊假说，严禁以 diff 的 `- ` 或 `+ ` 开头或夹带代码围栏；`killing_test_line_or_case` 必须带显式 1-based 行号如 `L42` 或 `test_x:L119` 并指向含真实断言语句的具体行；纯 scope/review 元数据 DoD 填 `KERNEL_SCOPE_OR_REVIEW` + `KERNEL_MECHANICAL_GATE`；退回门禁端且确属空心漏测时成对填 `HOLLOW_OR_MISSING_ASSERTION` 并在 `阻塞项` 点名对应 `dod_id`），当生效合同含 `fanout_audit_warnings` 时另须填写 `fanout_review_checks`（含 `REQUIRES_CONTRACT_REWIND` 时必须退回合同端），同时核对门禁测试是否越界依赖未列入公开契约面（`public_surface`）的内部实现细节并核对 `bound_surface_ids`；终审须复核门禁声明的 `equivalent`、`expect_missed`、`unmutated`，当存在存活等价变异声明且判 `通过` 时必须在 `draft/review.json` 按 `mutation_name` 精确 1:1 填写 `equivalence_rulings`（五字段：`mutation_name`、`ruling`：`UPHOLD_EQUIVALENT`/`OVERTURN_NOT_EQUIVALENT`、`proof_file`、`non_self_proof_quote`、`counterexample_or_guard_note`；`UPHOLD_EQUIVALENT` 禁复读变异自身 `old` 原文，`NON_CONTRACTUAL_LOG_OR_METRIC` 仅豁免自指锁，`OVERTURN_NOT_EQUIVALENT` 禁止判 `通过`），且当输入存在门禁端举证的候选缺陷时必须在 `draft/review.json` 填写与 `candidate_defects` 精确 1:1 对应的 `defect_rulings`（每条含 `test`、`ruling`：`CONFIRMED_CONTRACT_BUG`/`DISMISSED_UNDEFINED_BOUNDARY`/`DISMISSED_GATE_TEST_DEFECT`、`normative_evidence_quote`、`note`；`CONFIRMED_CONTRACT_BUG` 必须附规范合同真实原文子串，合同未定义边界时写 `ABSENT_IN_NORMATIVE_CONTRACT`；当全部候选缺陷均被驳回、`deselected_mutations_ok` 为真且无其他阻塞项时可直接判 `结论: \"通过\"` 零返工结项）；J3：审核快照已隐藏裸概率；仅结论 `返工` 不需要填写 `jev_advisory_rebuttals`；仅结论 `通过` 且存在靶向清单时必须在 `draft/review.json` 填写 `jev_advisory_rebuttals`，逐项覆盖清单 `question_id`。原句：仅结论 `通过` 且存在靶向清单时必须填写 `jev_advisory_rebuttals`，逐项覆盖清单 `question_id`。每项四字段：`question_id`、`evidence_source`（`NORMATIVE_CONTRACT` 或工作树相对 POSIX 路径）、`evidence_quote`（精确连续原文子串，至少 8 字符）、`rebuttal_note`（10..240 码点，禁以 `-` 或 `+` 开头与代码围栏）。先独立依据规范合同与工作树源码取证；判 `返工` 不需要填写；显式异构独立审核且未校准降级时无清单；`review_schema_v2` 由内核自动打标、禁止手写；在 `draft/review.json` 提交。",
};
export const GATE_CONTRACT_CHECKS_EXTRA_OUTPUT =
  "战后校验模式（`contract_checks`）：保持工作目录只读，使用 `bash_exec` 在候选工作区运行合同中的必要检查，并在 `draft/report.md`、`draft/state.md` 与 `draft/gate-post.json`（`{\"candidate_defects\": [...]}`；全部通过时写 `{}`）写明核验结论（无需编写 `tests/test_gate_<t>_whitebox.py` 或 `mutation-spec.json`）。";
/** 第 96 轮：这几个 pi 岗位带 --no-context-files，读不到 AGENTS.md，内核把“通用工程要求”一节拼进它们的角色提示词。 */
export const ENGINEERING_ROLES: readonly string[] = ["contract", "gate", "audit"];
export const ENGINEERING_HEADING = "## 通用工程要求（所有代理）";
/** 合同的总预算给这一版至少留几次 attempt：一次失败之后还能返工给执行端。 */
export const MIN_ATTEMPTS_LEFT = 2;
/** 第 233 轮（候选 #112①）：ts 包里跑整套 vitest 的检查要限并发。合同端写 Validation commands 的说明与 GATE_PITFALLS 都用这一句。 */
export const VITEST_WORKERS_NOTE = "ts 包里跑整套 vitest 的检查，一律带 `--maxWorkers=4 --minWorkers=1`（两个一起给：vitest 2.1.8 只给 max 会 RangeError；"
  + "默认按核数开 worker，每个再起 Python/Node/Bun 子进程，本机 16 核、提交上限 20 GB 跑不下）";
/** 第 237 轮（候选 #121②）：合同端的“合同要求”里推旧门禁一代时给 gate_compat 的那一条。 */
export const GATE_COMPAT_NOTE = "- 推旧门禁一代（改别的主任务的 tests/test_gate_*_baseline.py）时，交差输出里另给 gate_compat，一处改动一条：file 写门禁文件，"
  + "test 写用例名或函数名（模块级的写“（模块级）”），old 照基线上的文件逐字抄这一行（去掉行首缩进），new 写改成的这一行；"
  + "新增一行 old 写空串，删掉一行 new 写空串，跨几行的改动拆成每行一条。内核把它附在合同末尾，执行端交差后拿候选在旧门禁上的改动"
  + "与它逐条对账，多的、少的写进交付信（只报告）。不推旧门禁就不给。";
/** 门禁测试实际撞过的坑（第 52 轮）：开工时交给门禁端自查。 */
export const GATE_PITFALLS: readonly string[] = [
  "只用已安装版本里有的 API：先在 node_modules 里查。@testing-library/dom 10.4.0 的 fireEvent 没有 hashChange，要写 fireEvent(window, new HashChangeEvent('hashchange'))（T011）。",
  "每个探针文件自带它用到的辅助函数：探针之间不共享作用域，在一个探针里定义、另一个里调用会报 ReferenceError（T011）。",
  "期望值要算出来，不凭印象手写：排序后的数组按 JS 默认排序（UTF-16 码元序，'candidate.patch' 在 'checks/…' 前面）；依赖夹具的数量从夹具数，别写死（T011 的 setDetail 只给 1 行却断言 8 个选项；T012 的仓库数没算上保存进桩的那一个）。",
  "卸载、清理对准被测的那个根：用 mountApp / render 返回的结果，不要另渲染一个空元素再卸载它（T011）。",
  "jsdom 的局限：属性选择器匹配不了含 <、> 的值（改成遍历元素、比较 getAttribute）；写 location.hash 会用 setTimeout(fn, 0) 派发 hashchange，假计时器下它是一个挂起的计时器，数计时器之前先推进掉（T011、T012）。",
  "字样、白名单这类扫描不能误伤合同要求的元素：例如「待验收」分组胶囊含“验收”二字（T011）。",
  "用例之间不留状态：模块级的桩、mock 覆盖、计时器、地址在每条用例开头重置，cleanup 之后重挂载要拿到新的数据。",
  "同一行为在合同里只认一种说法：两条断言对同一行为的要求互相矛盾时，先发提问（T010 的 K25 与 D09）。",
  "辅助函数收几个参数就只传几个：rowOf 只收一个参数，logsCatRow 把覆盖值当第二个参数传进去，被悄悄丢掉，D05「取不到写—」、D09「checks 为 -」的夹具都没生效（T011）。写完夹具，先断言夹具本身取到了想要的值。",
  "断言命令文本照真实的连接方式写：信封的 command 按空格连接（logs cat <task>/<attempt> <路径>），正则别写成路径里的斜杠（T011 的 D06）。",
  "只断言合同写明的内容：合同没规定的细节（例如出错时读哪个文件、显示哪条路径）不写死；一条用例里不同时要求互斥的两种状态（T011 的 TRANS：既要缺省选中 ui-readonly-api，又要页面上有 logs-cat 的表，少点了一下）。",
  "流水线夹具在“候选里还没有本片的文件”时提前返回，后面起 vitest、跑探针的那段代码在基线上一次也跑不到，写错了要等执行端交付才炸（T042 的 Pipeline 少一个 group()，4 条流水线用例 AttributeError）：交付前在工作区里临时放一份最小的桩文件，让夹具完整走一遍（红只许红在 vitest 自己的结果上，不许是夹具代码报错），跑完删掉桩。",
  // 第 183 轮：T047 的门禁冻住了 T048 要改的文件，T048 开工前站主只好先改两份旧门禁（候选 #61）
  "基准测试落地后一直留在仓库里当回归门禁（之后每一片的 R01 都跑它），只钉本片带来的行为：合同 forbidden_paths 里的文件由调度器的范围检查管（越界数必须为 0），不要再按字节冻结它们，也不要断言它们“不出现某某”；列头整组、桩数据字节这类逐字的形状留给执行端写的前端测试（后面的片能照合同改），门禁里钉“含这几列、次序如此”。后面的片合法改到这些地方时，旧门禁必红，只能由站主先改门禁（T047 的 S10 冻结 RolesPage、RolesView，S07、S09 逐字钉十列，T048 加一列之前站主改了两份门禁）。",
  // 第 192 轮：T048 的 S05、T053 的 S01 静态记号与合同钉死的写法对不上，执行端写对了照样红，每次都热修补再派一轮（候选 #71）
  "静态记号检查（源码里有没有某段写法）的正则或子串，交付前拿合同“写法钉死”的那一行原样试一遍，要匹配得上：原始字符串里点号前只写一个反斜杠（写两个匹配的是字面反斜杠加任意字符），记号也别多带合同写法里没有的括号（T053 的 S01、T048 的 S05：执行端照合同写对了照样红，热修补之后再派一轮）。",
  // 第 194 轮：T055 的门禁探针取文档里第一个提示，读到的是对话框头部关闭钮的，执行端禁用关闭钮来迁就探针（候选 #75）
  "悬停提示按触发元素自己的 aria-describedby 取（照 t023 门禁的 tipOf：悬停 Tooltip 的包裹元素、推进 400ms，读触发元素 aria-describedby 指向的那个元素），不要取文档里第一个 [role=tooltip]：对话框打开时焦点落在头部关闭钮上，它自带的提示「关闭（Esc）」会先出来（T055 的 hoverTip 先取到它，执行端只好在作业运行时禁用对话框的关闭钮来迁就探针）。",
  // 第 195 轮：T054、T055 的门禁逐字钉了 JobKind 那一行，T055 还反查 t045 的「运行时页 1」，T056 加第四类作业只好连带改两份旧门禁（候选 #76）
  "后面的片还会接着扩的东西（联合类型的成员、KINDS 这类数组、白名单、“还剩几个禁用入口”这类计数），门禁只核对「含这几项」或「旧值已经不在」，不逐字钉整行，也不钉新的计数（确切的值留给包内测试，后面的片照合同改）；兼容性一节反查别的门禁、包内测试改得对不对时也照此写（T054、T055 的门禁逐字钉了 JobKind 那一行，T055 还反查 t054 的那一行与 t045 的「运行时页 1」，T056 加第四类作业时只好连带改 t054、t055 两份旧门禁）。",
  // 第 197 轮：T057 的门禁探针重挂载后没重新输入就点 [核验]，却期望发出上一次的记录值，与合同“不记住上次的值”打架（候选 #79）
  "卸载再挂载之后，组件自己的状态是新的（受控文本框的内容、没保存的选择都回到初值）：合同没写预填或记住上次的值时，重挂载之后要操作就先重新输入；交付前把每一步期望发出的请求与合同的“不做”、“值不合格不发请求”对一遍（T057 的 (h) 重挂载后没输入就点 [核验]，却期望发出上一次的记录值：实现只能记住上次的值，正好是合同写明不做的；执行端为凑它写了回退，自己按合同写的测试随即红了）。",
  // 第 197 轮：T057 的门禁探针在换值再点之后才把假服务改成 failed，作业库创建后立刻查一次，这个答案查不到（候选 #79）
  "探针要改假服务的答案（作业状态、返回的信封）时，放在触发请求的那次点击之前：作业库重新创建之后会立刻（0 毫秒）查一次，新作业当场落定、轮询随即停止，点击之后才改的答案永远查不到；合同不许改作业库的查询节奏时更要如此（T057 的 (h) 换值再点之后才改成 failed，执行端只好改 jobStore 的查询节奏来迁就）。",
  // 第 201 轮：T063 的单位探针用 new URL(…, import.meta.url) 读 Table.css，这套 Windows + vitest 下一读就抛 TypeError（候选 #83）
  "探针读仓库里的文件时按 process.cwd() 拼路径（探针在 desktop/web 下跑，例如 path.resolve(process.cwd(), 'src/components/Table.css')），不要用 new URL('…', import.meta.url)：这套 Windows + vitest 下 import.meta.url 不是 file: 地址，readFileSync 读之前就抛 TypeError（The URL must be of scheme file）。这一步在基线上常常跑不到，交付前照上面“放一份最小的桩文件让夹具完整走一遍”那条把探针跑一遍（T063 的 probe:units 就红在这里，执行端 1800 秒用满、白扣一次 attempt）。",
  // 第 203 轮：T066 门禁 S01 用裸子串 "themisShell" not in text，hostSettings.ts 里 T063 留下的合法 import 路径也含这个词（候选 #85）
  "否定断言（不许读 window.X、不许调某个接口）照既有门禁的正则写，例如 window\\s*\\.\\s*themisShell，不要用裸子串：被扫的文件里合法的 import 路径、类型名、注释都可能含这个词。交付前拿基线上的被扫文件试一遍这条断言：基线上的文件已经含这个词时，裸子串在基线上就红，红的却不是“本片还没做”，任何正确的实现也过不了（T066 的 S01 把 hostSettings.ts 里 import type { ShellAppearance } from '../shellpages/themisShell' 判成违规，执行端举证合同矛盾，多走一轮门禁热修补）。",
  // 第 228 轮：T078 一审的 B2、B3、B5、B7 与 attempt-001 的 G01，T075 的 D06 第三条（候选 #95①）：任何实现都过不了的八处写法
  "先剥掉注释再查的静态检查，不要去找只在注释里出现的词：剥掉之后那个词就不在了，任何实现都红（T078 一审的 B2：剥掉注释后查「10 个 Tab」「Ctrl+1…9」，这两个词只在头注释里）。要钉注释里的说法，就单独读注释来查。",
  "合同里的「…」（U+2026）是省略占位，不是字面量：照合同拿记号去查时，把「…」那一段换成通配，或只查它前后的部分（T078 的 B3 把 `<KeyValueList items={…} />` 逐字当记号查，真代码只能写成 `items={items}`，永远对不上）。",
  "查 JS/TS 源码里的记号时，引号照合同“写法钉死”的那一行原样写；合同没有钉死引号的，单引号、双引号两种都认（T078 的 B5 只认双引号，合同写的是单引号）。",
  "应用级探针派发事件（键盘、点击）之后，先等一拍重渲染再断言 DOM，照同一份门禁里键盘探针的 `await settle()` 写（T078 的 B7）。",
  "同一条用例里挂载两次时，按调用次数断言要在第二次挂载之前 mockClear，或者只数第二次挂载之后的增量：beforeEach 里的清零管不到用例中间（T075 的 D06 第三条，候选 #95①）。",
  "用例自己先 preventDefault 了（例如在 window 上挂了 capture 监听器），就不能再用 `!e.defaultPrevented` 断言“处理函数没拦”：事件已经被用例拦掉，这个值恒为 false。要断言“没有动作”：回调没调、计数没变、焦点没动（T078 attempt-001 的 G01，探针「四个键共同的拦截条件」）。",
  "用例里手工加进 document 的夹具（appendChild 的假模态框之类）放进 try/finally 移除，或在 afterEach 里统一清掉：testing-library 的 cleanup 只卸载 render 出来的树，中途一条断言抛出就会留下夹具，把后面的用例带红（同一个 T078 探针：残留的空 [role=dialog] 让说明框的两条用例也红了）。",
  "门禁里要和探针打印的条数相等的常量，从探针本身推出来（数它调了几次），不要手数（T078 的 NODE_CHECKS 写 34，探针实际 eq 了 35 次，任何实现都红）。",
  // 第 233 轮（候选 #112①）：T083 合同的 V03 整套 vitest 不限并发，内核两次基线核验都没跑完
  `${VITEST_WORKERS_NOTE}（T083 的 V03 不限并发，内核两次基线核验都没跑完）。`,
];
/** 第 38 轮：pi 的模型接口限流时扣信退避（秒），连着限流太多次就照旧按接口报错交给站主。 */
export const THROTTLE_BACKOFF_SECONDS = 300;
export const THROTTLE_BACKOFF_MAX = 3600;
export const THROTTLE_MAX_HOLDS = 5;
/** 第 158 轮：模型接口的临时报错照限流扣信退避（从 THROTTLE_BACKOFF_SECONDS 起加倍），连着这么多次还不好才交给站主；扣信不写信给站主。 */
export const TRANSIENT_MAX_HOLDS = 3;
export const TRANSIENT_HOLD_REASON = "模型接口临时报错";
/** 第 179 轮：提供方集群过载（529、overloaded_error）单独一类，扣 5 次（5、10、20、40、60 分钟）才交给站主；同 kit_hub.py 的 OVERLOAD_*。 */
export const OVERLOAD_MAX_HOLDS = 5;
export const OVERLOAD_HOLD_REASON = "模型接口过载";
/**
 * 限流报错里写着重置时刻（智谱的 1308：“…将在 2026-11-06 18:44:51 重置”）时扣到那之后一会儿，不再加倍试探。这个时刻不带时区，
 * 是北京时间：T026 的门禁端 08:42Z 撞上、报 18:44:51，10:59Z 的扣信到点接着做成了；按 UTC 读要到 18:44Z 才解除。
 * 换算出来已经过去、或在 24 小时以外的不认，照旧退避（时区读错了也只是早醒一次，下一回合照旧退避）。
 */
export const THROTTLE_RESET_OFFSET = 8 * 3600;
export const THROTTLE_RESET_MARGIN = 60;
export const THROTTLE_RESET_HORIZON = 86400;
/** 第 209 轮：Quizs 载体的公用常量下沉到调度器（@themis/dispatcher/quizs），这里照旧以同名导出；第 210 轮加上 Quizs 写的两个 provider_code；
 *  第 212 轮（执行端迁 Quizs 阶段 D4）加上执行端也用的证书余量、工具结果预览、live status 时限、每回合的 plan 与交差 schema 的文件名、
 *  代码块交差的策略名。 */
export {
  QUIZS_CACHE_DIR, QUIZS_CACHE_MARK, QUIZS_CERT_MARGIN, QUIZS_JOB_FILE,
  QUIZS_JOB_LIMITS, QUIZS_LIVE_FILES, QUIZS_LIVE_NAMES, QUIZS_LIVE_ROOT, QUIZS_MAIN_TAIL, QUIZS_NATIVE_ENV, QUIZS_NATIVE_FILES, QUIZS_OUTPUT_CUT,
  QUIZS_OUTPUT_FILE, QUIZS_OUTPUT_LIMITS, QUIZS_OVERLOADED, QUIZS_PROFILE_FILE, QUIZS_PROFILE_IDS, QUIZS_STATE_DIR, QUIZS_STATUS_TIMEOUT,
  QUIZS_TOOL_PREVIEW, QUIZS_TURN_PLAN, QUIZS_WORKTREE_LIMITS,
} from "@themis/dispatcher/quizs";
/** 第 143 轮：quizs 每回合的预算。Quizs 默认请求 8 次、单次输入 512 KiB、单次回应 256 KiB；DeepSeek 的流式回应每个输出 token 约 290 字节，
 *  256 KiB 不到 900 个 token 就掐断（P2a 实测），协调人每回合开新会话还得重读输入。实际上限取它与 live plan 的较小者 */
export const QUIZS_TURN_BUDGETS: readonly (readonly [string, string])[] = [
  // 第 145 轮：请求 24 → 32、工具调用 48（P2a 30 个回合里 2 个用完 24 次请求还没交差，都是输入多的回合）
  // 第 152 轮：单次回应与单个对象放到 8 MiB（Quizs 的上限）：认证的单次输出上限从 8192 放到 16384 个 token，写满约 5.1 MB 的流（每个 token 约 313 字节）
  ["--max-requests", "32"], ["--max-tool-calls", "48"], ["--max-input-bytes", "2097152"], ["--max-response-bytes", "8388608"], ["--max-object-bytes", "8388608"],
];
/** 第 145 轮：quizs 因模型的做法结束回合的错误类别（不是环境问题）：记成交差不合格，内核带着这段说明当场重交一次。 */
export const QUIZS_BEHAVIOR_ERRORS: Readonly<Record<string, string>> = {
  BUDGET_EXHAUSTED: "这一回合用完了请求或工具调用的预算还没交差。重交时少翻目录，只读要用的文件，尽早写入 draft/ 并调用 mail_send 交差",
  // 第 198 轮：工作区模式里被拒的命令超过每回合的上限也是这一类
  POLICY: "调了没有授权的工具，或者被拒的命令超过了每回合的上限（门禁的 bash_exec 没有 shell，cwd 仅限 build/ 或 tmp/，只收 `python -m pytest`、`python -c`、"
    + "`python 文件.py`、`node 文件` 与只读 git）。交差请写入 draft/ 并调用 mail_send",
  TOOL_ERROR: "工具参数不合格式（JSON、路径写法或字段），回合被 Quizs 结束。重交时照工具说明写参数",
  // 第 149 轮：P2b 30 个回合里 1 个这样结束（回应完整、是工具调用，Quizs 不认）；提供方回应残缺也归这一类，同样重来一次
  PROVIDER_FORMAT: "Quizs 读不了模型这一次的回应，回合被结束（多半是工具调用的参数不是合法 JSON、不合工具说明里的格式）。重交时照工具说明写参数，读够了就写 draft/ 并调用 mail_send",
  // 第 149 轮：Quizs 的 fenced 交差策略自己先让模型改一次，还不对就这样结束
  FINAL_OUTPUT_FORMAT: "没有在结束前通过 mail_send 交差。重交时先写好 draft/ 产物，再调用 mail_send 交差",
  // 第 152 轮：P2c 30 个回合里有协调人把单次输出上限全用在思考上（finish_reason 是 length），Quizs 报成 UPSTREAM 加 provider_code；这是模型这一次的做法，不是接口坏了
  OUTPUT_TOKEN_LIMIT: "这一次的回应写到单次输出的上限被截断了（思考也算在里面），回合被结束。重交时少想多写：要用的文件读完就直接写 draft/ 并调用 mail_send，任务书只写下一阶段要用的内容",
  // 第 187 轮：工具结果整页进对话之后，读得太多会先撑满单次请求的输入上限（live plan 的 max_input_bytes）
  CONTEXT_BUDGET_EXCEEDED: "这一回合读进对话的内容撑满了单次请求的输入上限，回合被结束。重交时用 fs_read / fs_list 只读要用的文件与段落，同一处不重复读，读够了就写 draft/ 并调用 mail_send",
};
/** 第 241 轮（候选 #127）：kit_hub.QUIZS_CONTRACT_OUTPUT_CUT：合同端写到单次输出上限时的那一句。 */
export const QUIZS_CONTRACT_OUTPUT_CUT = "这一次的回应写到单次输出的上限被截断了（思考也算在里面），回合被结束。合同长时请用 fs_write / fs_patch 分段写入 draft/contract.md，再调用 mail_send 交差";
/** 第 202 轮（候选 #84）：Quizs 回报的上游连接错（请求发出去没拿到任何响应）的 error_class，api_error 里带它；归第 158 轮的临时报错一类扣信重试。 */
export const QUIZS_UPSTREAM_CONNECTION = "UPSTREAM_CONNECTION";
/** 第 225 轮：单纯的上游错（error_class 恰是 UPSTREAM、没带具体原因：上游的结果不明）也归第 158 轮的临时报错一类（11-25 10:18Z T074 的合同端
 *  在 Quizs 上以退出码 4、UPSTREAM 结束，阶段标了 failed）。记号是 api_error（“quizs 退出码 4（UPSTREAM）”）里带全角括号的整段：光写 UPSTREAM
 *  还会命中 UPSTREAM_CONNECTION（上一条已认）、UPSTREAM_TLS（证书或主机名校验失败，不是临时的）与带具体原因的（“UPSTREAM，STREAM_ERROR”这类）。 */
export const QUIZS_UPSTREAM = "（UPSTREAM）";
/** 第 229 轮：Quizs 因这一回合自己的预算结束回合（退出码 5、error_class 后面没有具体原因）的两种 api_error：截止时刻到了被取消，门禁端一条
 *  命令的原始输出超过 output-limits.json 的 raw_bytes（Quizs 只在工作区模式的命令输出超限时报它）。11-26 T077 两次都被写成“模型接口报错”。 */
export const QUIZS_CANCELLED = "quizs 退出码 5（CANCELLED）";
export const QUIZS_OUTPUT_STOP = "quizs 退出码 5（OUTPUT_BUDGET_EXCEEDED）";
/** 第 235 轮（候选 #118）：Quizs 起工作区模式的回合先核对工作区的隔离，上一个回合被打断、没还原时以这一句结束（退出码 7；11-28 22:06Z T087 的门禁前段）。 */
export const QUIZS_ISOLATION_UNRESTORED = "quizs 退出码 7（ISOLATION_UNRESTORED）";
/** 第 229 轮：撞上预算之后重做时，按停下的那一项给的做法（kit_hub 的 BUDGET_STOP_ADVICE）。 */
export const BUDGET_STOP_ADVICE = {
  timeout: "- 这一回合的时限没有变：先把确定的部分做完并交出来，没做完的写进交付信。",
  output: "- 一条命令的原始输出超过上限，整个回合就结束：跑测试加 -q、只跑相关的用例，看 diff 与日志只取要的几行（git diff --stat、grep），不整份打印。",
} as const;
/** 第 142 轮：quizs 排队超时＝提供方的并发名额被占（Quizs 对一个提供方账户只开 1 个名额；结果不明的请求一直占着，要站主核实后释放）。 */
export const QUIZS_PERMIT_HELD = "quizs 退出码 5（QUEUE_TIMEOUT）：提供方的并发名额被占着。要么另一个 quizs 回合正在用（等它结束即可）；"
  + "要么之前有一次请求结果不明（例如 DeepSeek 回了 500 或连接中途断开），Quizs 不判定它已结束，名额一直占着，之后的回合都会排队超时。"
  + "站主处理：在信箱目录下运行 quizs permits list --provider-state-dir quizs-state 看占着的是哪一条；状态是 unknown_remote 的，"
  + "先到 DeepSeek 后台核实那次请求已经结束，再运行 quizs permits release --provider-state-dir quizs-state --attempt-id <那一条的 attempt_id> --confirm-terminal 释放";
/** 第 204 轮（候选 #86）：排队超时之后问 Quizs（live status --provider-state-dir）这一档的名额被谁占着。占着的里头有已退出进程留下的、
 *  去掉它们本来有空位，就是被孤儿名额堵住了：有替补的岗位记歇息标记（这么多秒内直接用替补）、按临时报错扣信，重办时走替补。
 *  11-20 MiniMax 那一档 4 个名额全被这种占满（11-16 一次被取消、11-20 三次断线），之后每个 MiniMax 回合都排队 180 秒后失败。 */
export const QUIZS_PERMIT_ORPHANED = "quizs 排队超时：这一档的并发名额被已退出进程留下的结果不明请求占着（容量 %d、占用 %d、其中已退出 %d），之后 %d 分钟改用替补。"
  + "站主释放：先到服务商后台核实那几次请求已经结束，再在信箱目录下运行 quizs permits list --provider-state-dir quizs-state，"
  + "对 owner_alive 为 false 的 unknown_remote 逐条运行 quizs permits release --provider-state-dir quizs-state --attempt-id <attempt_id> --confirm-terminal";
export const QUIZS_ORPHAN_DOWN_SECONDS = 3600;
/** 第 150 轮：quizs 自己没起来（result 事件的退出码 2：plan、证书、参数这类配置问题，请求没有发出去）时，名册写了替补的岗位
 *  记下这个标记（信箱的 quizs-state 下），协调人这一回合当场换替补重办；之后这么多秒内直接用替补，到点再试 quizs */
/** 第 156 轮：标记按提供方分开（down-<提供方>.json）：MiniMax 的 live 文件坏了，不该把协调人（DeepSeek）也推去替补。 */
export const QUIZS_DOWN_FILE = "down-%s.json";
export const QUIZS_DOWN_SECONDS = 900;
/** 第 198 轮：门禁每回合的预算。 */
export const QUIZS_WORKTREE_BUDGETS: readonly (readonly [string, string])[] = [
  ["--max-requests", "160"], ["--max-tool-calls", "128"], ["--max-input-bytes", "2097152"], ["--max-response-bytes", "8388608"], ["--max-object-bytes", "8388608"],
];
/** 第 198 轮：开门禁回合之前在 Medium 预装 ts/node_modules 的时限（实测三：执行域的低完整性令牌建不了 symlink）。 */
export const QUIZS_PREPARE_TIMEOUT = 300;
/** 第 198 轮：门禁在 quizs v2 上的工具说明。 */
export const QUIZS_WORKTREE_NOTE: readonly string[] = [
  "", "## 这一回合的工具（Quizs Broker v2）", "",
  "- 可用工具：`fs_read`、`fs_list`、`fs_search`、`fs_write`、`fs_patch`、`bash_exec`、`state_record`、`mail_send`。",
  "- `bash_exec` 只收白名单前缀/参数，没有 shell：管道、重定向、&&、cd、变量都没有，也跑不了 ls、cat、head、grep、rm 这类命令；`cwd` 仅限 `build/` 或 `tmp/`（不可设为 `src/`），可通过参数引用 `src/` 文件。"
    + "看文件用 `fs_read`、`fs_list`、`fs_search`（`fs_search` 支持在 `src/`、`inputs/`、`deps/` 中按正则或字面量检索文本与行号）；改文件用 `fs_write`、`fs_patch`（按阶段规则写入授权的 `src/...` 与 `draft/...`）。",
  "- `bash_exec` 只收这几种：`python -m pytest …`（只认报告类选项，-q、-rfE 都行）、`python -c 代码`、`python 文件.py …`、`node 文件.mjs …`、`bun test …`、`npm view` 与只读 git（status、log、diff、show、rev-parse、ls-files）。",
  "- 战前门禁可直接复用官方只读探针库 `scripts/hub/gate_probe.py`（`tests/conftest.py` 已自动把当前 worktree 的 `scripts/hub` 注入 `sys.path`）：`from gate_probe import run_capture, run_bun_probe, run_node_test_probe, make_vitest_pipeline`（Vitest 探针用 `pipeline.assert_case(\"目标用例标题\")`），不再手搓 `bun:test` 字符串替换或 `marker_present()` 提前跳过。",
  "- 自己建的临时文件用 `python -c` 调 os.remove 删掉；不进仓库的探针、脚本交付前都要删。",
  "- 被拒的命令什么也没跑，结果里写明被拒的是哪个参数、这里收什么：照它改。",
];
/** 第 241 轮（候选 #127）：合同端在 quizs Broker v2 上的工具说明（没有 bash_exec，只写草稿产物）。 */
export const QUIZS_CONTRACT_NOTE: readonly string[] = [
  "",
  "## 这一回合的工具（Quizs Broker v2）",
  "",
  "- 可用工具：`fs_read`、`fs_list`、`fs_search`、`fs_write`、`fs_patch`、`state_record`、`mail_send`（没有 `bash_exec`）。",
  "- 看文件用 `fs_read`、`fs_list`、`fs_search`（工作区用 `src/<路径>`，只读输入用 `inputs/<路径>`；`fs_search` 支持按正则或字面量检索文本与行号）；`fs_write`、`fs_patch` 只用来写 `draft/` 产物（`draft/report.md`、`draft/state.md`、`draft/contract.md`、可选 `draft/contract-meta.json`），`src/` 一律不写。",
  "- 合同长时可用 `fs_write` 先写 `draft/contract.md` 第一段，再用 `fs_patch` 分段追加，最后调用 `mail_send` 交差。",
];
/** 第 156 轮：算工作目录的树时用的临时索引（回合目录里，用完就删）。 */
export const QUIZS_VIEW_INDEX = "view.index";
/** Quizs 当场按 schema 退回的记录（final_schema_rejected 事件，action 是 repair 或 deliver）写进这一回合的 warnings，带上头三条错误。 */
export const QUIZS_SCHEMA_NOTES: Readonly<Record<string, string>> = {
  repair: "交差 JSON 不合 schema，quizs 在回合里退回修了一次：%s",
  deliver: "交差 JSON 修过仍不合 schema（或来不及修），quizs 原样交回、由内核复核：%s",
};
/**
 * 第 177 轮：Quizs 当场退回解析不了的最后回答（final_format_rejected 事件；Quizs M8 起，给了 --final-schema 时退回的那一次修正写明哪里坏了：代码块
 * 外有字、代码块不止一个、JSON 在第几个字符解析不下去），也写进这一回合的 warnings，带上头三条原因。
 */
export const QUIZS_FORMAT_NOTE = "交差 JSON 解析不了，quizs 在回合里退回修了一次：%s";
/** 第 136 轮：被花费上限扣下的信，解除时刻写成一个不会自己到点的值；站主用 task cap 提高上限时改成当时。 */
export const SPEND_CAP_UNTIL = "2100-01-01T00:00:00Z";
