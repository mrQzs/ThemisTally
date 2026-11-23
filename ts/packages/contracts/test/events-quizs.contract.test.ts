// Quizs 执行端的事件流摘要（第 210 轮，执行端迁 Quizs 阶段 D2）：pi_dispatch.summarize_quizs_events 与 @themis/dispatcher/events-quizs
// 的 summarizeQuizsEvents。语料：
//   - 手写的事件流，盖住阶段 D 设计第 3 节表里的每一行：正常交差、写到输出上限（"length"）、各类失败与 error_class、没有 result、
//     解析不了的行与截断的最后一行、工具调用 / 工具错误 / 被拒的调用、重试、用量为 null 或缺失、模型与档位不符、多出来的工具、
//     隔离没恢复、最后回答里的文本工具调用、正文里的歧义与自定解读（最后一条消息的正文不算歧义）；
//   - 按种子生成的事件流，再按行、按字节改坏（删行、重复、截断、坏字节、CRLF、换值的类型）；
//   - 主仓库信箱里真实的 Quizs 回合事件流（只读；没有时跳过这一条）。
// 每条先由 Python 回答，Node、Bun 逐字一致；重要的值另外直接断言；摘要的键与键序对照 pi 的 summarize_events。
// 不写转义序列，特殊字符用 ch() 拼。
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { PyValue } from "@themis/base/pyjson";
import { QUIZS_THINKING_UNREPORTED } from "@themis/dispatcher/events-quizs";
import { type Tagged, fromTagged } from "../src/tagged.ts";
import { type ProbeRequest, type ProbeResult, REPO, prng, removeDir, runAgreeing, scratchDir } from "./harness.ts";

const ch = (...codes: number[]): string => String.fromCodePoint(...codes);
const LF = ch(10);
const CR = ch(13);
const FENCE = "`".repeat(3);
const ROOT = scratchDir("events-quizs");
const MODEL = "step-5-preview";
const TOOLS = ["read", "grep", "find", "ls", "edit", "write", "bash"];
const EXECUTOR = { provider: "stepfun", model: MODEL, thinking: "high", tools: TOOLS };
// 合同正文里 ambiguous 出现两次（对齐任务的领域用语）；停止条件一节里的“矛盾”不算
const PLAN_TEXT = ["# TASK: quizs-exec", "", "## Goal", "对齐结果的 ambiguous 状态照旧（对齐任务的领域用语）：ambiguous。", "",
  "## Stop conditions", "合同前后矛盾时停止。", ""].join(LF);
const NO_MODEL = `实际模型 无 与要求 stepfun/${MODEL} 不一致或缺失`;
const NO_RESULT = "没有 result 事件：quizs 没有交回结局（事件流可能被截断，或进程被中断）";

afterAll(() => removeDir(ROOT));

// --- 请求与结果的编码 ----------------------------------------------------------------------------

type Tag = { t: string; [key: string]: unknown };
const tagStr = (value: string): Tag => ({ t: "str", v: value });
/** 普通 JSON 值换成带标签的编码（数字都当 int）。 */
function tagOf(value: unknown): Tag {
  if (value === null) return { t: "none" };
  if (typeof value === "boolean") return { t: "bool", v: value };
  if (typeof value === "string") return tagStr(value);
  if (typeof value === "number") return { t: "int", hex: (value < 0 ? "-" : "") + Math.abs(value).toString(16) };
  if (Array.isArray(value)) return { t: "list", v: value.map(tagOf) };
  return { t: "dict", v: Object.entries(value as Record<string, unknown>).map(([key, item]) => [tagStr(key), tagOf(item)]) };
}

/** 探针交回的值换成普通的 JS 值：int 在安全范围内换成 number（超出的写成字符串），dict 换成对象。 */
function plain(value: PyValue): unknown {
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [String(key), plain(item)]));
  return value;
}

type Summary = Record<string, unknown>;
const summaryOf = (result: ProbeResult): Summary => plain(fromTagged(result["summary"] as Tagged)) as Summary;
/** 用点连起来的路径取值（数字段是列表的下标）。 */
function at(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((node, part) => (node !== null && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), value);
}

/** 事件流写进自己的目录，交回 summarize_quizs 的请求；events 为 null 时不写文件（文件不在）。 */
function summarizeRequest(name: string, events: Uint8Array | null, executor: unknown = EXECUTOR, planText = PLAN_TEXT): ProbeRequest {
  const dir = join(ROOT, "streams", name);
  mkdirSync(dir, { recursive: true });
  if (events !== null) writeFileSync(join(dir, "events.jsonl"), events);
  return { op: "events.call", fn: "summarize_quizs", events: join(dir, "events.jsonl"), executor: tagOf(executor), plan_text: planText };
}

/** 两份结果的不同之处：摘要只列出不同的键（values 为真时带上两边的值），别的截一段原文。 */
function difference(python: ProbeResult | undefined, other: ProbeResult | undefined, values: boolean): Record<string, unknown> {
  const tags = (result: ProbeResult | undefined): [Tag, Tag][] | undefined => (result?.["summary"] as { v: [Tag, Tag][] } | undefined)?.v;
  const [a, b] = [tags(python), tags(other)];
  if (!a || !b) return values ? { python: JSON.stringify(python).slice(0, 600), other: JSON.stringify(other).slice(0, 600) } : { shape: "summary missing" };
  const keyed = (entries: [Tag, Tag][]): Map<unknown, string> => new Map(entries.map(([key, value]) => [key["v"], JSON.stringify(value)]));
  const [left, right] = [keyed(a), keyed(b)];
  const keys = [...new Set([...left.keys(), ...right.keys()])].filter((key) => left.get(key) !== right.get(key));
  if (!values) return { keys: keys.map(String), final_text_same: python?.["final_text"] === other?.["final_text"] };
  return Object.fromEntries(keys.map((key) => [String(key), { python: left.get(key)?.slice(0, 700), other: right.get(key)?.slice(0, 700) }]));
}

/** 分批交给三套实现（探针进程有 60 秒的时限），以 Python 为准汇总结果与不一致。 */
function agree(requests: readonly ProbeRequest[], size = 40, values = true): ProbeResult[] {
  const python: ProbeResult[] = [];
  const samples: unknown[] = [];
  let mismatches = 0;
  for (let start = 0; start < requests.length; start += size) {
    const batch = runAgreeing(requests.slice(start, start + size));
    python.push(...batch.python);
    mismatches += batch.mismatches.length;
    samples.push(...batch.mismatches.slice(0, 1).map((item) => ({ impl: item.impl, index: start + item.index, ...difference(item.python, item.other, values) })));
  }
  expect(samples.slice(0, 2), `共 ${mismatches} 条不一致`).toEqual([]);
  return python;
}

// --- Quizs 的事件 --------------------------------------------------------------------------------

/** 键照 Quizs 的规范 JSON 排好（Quizs 写事件时按键排序）。 */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]));
}

let seq = 0;
type Event = Record<string, unknown>;
/** 一条 Quizs 事件：信封（schema_version、event_id、session_id、turn_id、seq、at）加类型与内容。 */
function ev(type: string, payload: Record<string, unknown> = {}): Event {
  seq += 1;
  return sortKeys({
    schema_version: "quizs.prototype.v3", event_id: `00000000-0000-4000-8000-${seq.toString(16).padStart(12, "0")}`, session_id: "exec-attempt-001",
    turn_id: "11111111-1111-4111-8111-111111111111", seq, at: "2026-11-23T08:00:00.000Z", type, ...payload,
  }) as Event;
}

const DIGEST = "a".repeat(64);
const THINKING = { requested: "high", mapped: "high", effective: null, verification_status: "unknown", mapping_rule_ref: "stepfun.high", degradation: null };
const USAGE = { total_input: 120000, cache_read: 80000, cache_write: 1000, output: 3000, reasoning: null, cost_microusd: null, cost_source: "unknown", currency: "USD", unknown_attempts: 0 };
const ids = (n: number): Record<string, string> => ({ logical_request_id: `l${n}`, physical_attempt_id: `p${n}` });
/** init：字符串是工具名，别的原样放进 tools（造坏的工具项）。 */
const init = (tools: readonly unknown[] = TOOLS): Event => ev("init", {
  test_only: false, provider: "stepfun-cn-step-plan", model: MODEL, thinking: THINKING, budgets: { max_requests: 600 },
  tools: tools.map((name) => (typeof name === "string" ? { name, schema_digest: DIGEST } : name)),
});
const request = (n: number): Event => ev("request", { ...ids(n), prepared: { body_digest: DIGEST } });
/** transport：200 是 SSE 正常收尾；429、529 这类 HTTP 错误码答完了但不是 SSE；null 是发出之后被取消或断线（Quizs 在回合收尾时写，
 *  protocol_completed 都是 false，信箱里的真实回合就是这样）。 */
const transport = (n: number, status: number | null = 200): Event =>
  ev("transport", { ...ids(n), transport: "https_sse", http_status: status, protocol_completed: status === 200, response_bytes: status === null ? 0 : 2048 });
const answered = (n: number): Event[] => [transport(n), ev("provider_response", { ...ids(n), evidence: { finish_reason: "stop" } }),
  ev("usage", { ...ids(n), observation: { total_input: 1000, output: 10 } })];
/** 一条助手消息：text 为空时没有 message_delta（Quizs 只在有文字时写）。 */
const message = (n: number, text: string, calls: number): Event[] => [ev("message_start", { ...ids(n), role: "assistant" }),
  ...(text ? [ev("message_delta", { text })] : []), ev("message_end", { model: MODEL, complete: true, tool_calls: calls })];
const toolCall = (id: string, name: unknown): Event => ev("tool_call", { call_id: id, name, arguments_digest: DIGEST, authorized: true });
const toolResult = (id: string): Event => ev("tool_result", { call_id: id, effect_status: "completed", object_ref: DIGEST, preview: "ok", truncated: false, total_bytes: 2 });
/** 一个请求的来回：发出、回应、助手消息，再逐个调工具。 */
function step(n: number, text: string, tools: readonly string[] = []): Event[] {
  return [request(n), ...answered(n), ...message(n, text, tools.length), ...tools.flatMap((name, index) => [toolCall(`c${n}-${index}`, name), toolResult(`c${n}-${index}`)])];
}
const result = (fields: Record<string, unknown>): Event => ev("result", {
  thinking: THINKING, actual_model: MODEL, usage: USAGE, physical_attempts: 2, tool_calls: 2, test_only: false, external_requests: 2, external_cost_microusd: null,
  local_http_attempts: 0, cache: { observed: true, source: "provider_reported" }, elapsed_ms: 60000, not_started_tool_calls: [], not_started_tool_calls_count: 0, ...fields,
});
const completed = (finalText: string, fields: Record<string, unknown> = {}): Event =>
  result({ stop_reason: "COMPLETED", exit_code: 0, error_class: null, final_text: finalText, ...fields });
const failed = (code: number, stop: string, errorClass: string, fields: Record<string, unknown> = {}): Event =>
  result({ stop_reason: stop, exit_code: code, error_class: errorClass, final_text: "", ...fields });
/** Quizs 起不来时 main 写的那一条 result：没有回合，session_id 与 turn_id 是 null、seq 是 1，也没有用量与档位。 */
const fatal = (code: number, stop: string, errorClass: string): Event => sortKeys({
  schema_version: "quizs.prototype.v3", event_id: "00000000-0000-4000-8000-ffffffffffff", session_id: null, turn_id: null, seq: 1, type: "result",
  at: "2026-11-23T08:00:00.000Z", stop_reason: stop, exit_code: code, error_class: errorClass, final_text: "",
}) as Event;
const jsonl = (events: readonly unknown[]): Buffer => Buffer.from(events.map((event) => (typeof event === "string" ? event : JSON.stringify(event))).join(LF) + LF, "utf8");
/** 第一条满足条件的事件在事件流里的行号（从 1 数）。 */
const lineOf = (events: readonly Event[], test: (event: Event) => boolean): number => events.findIndex(test) + 1;

// --- 手写的事件流 --------------------------------------------------------------------------------

const REPORT_JSON = JSON.stringify({ task_id: "quizs-exec", executor_status: "completed", contract_conflicts: ["第 3 步与第 5 步前后不一致"], unresolved_questions: [], interpretations: [] });
const REPORT = ["执行报告：合同第 3 步与第 5 步前后不一致，已写进 contract_conflicts；按我的理解第 4 步只改解析。", FENCE + "json", REPORT_JSON, FENCE].join(LF);
const EARLY = "合同的步骤 2 有歧义，我理解为只改 parser。";
const RESCUED = ["我做完了，报告在下面。", FENCE + "json", REPORT_JSON, FENCE].join(LF);
const BAD = [FENCE + "json", '{"summary": 1}', FENCE].join(LF);
const OK_EVENTS = [init(), ...step(1, EARLY, ["read", "bash"]), ...step(2, REPORT), completed(REPORT)];
const MENTION_EVENTS = [init(), ...step(1, "the contract's ambiguous state is fine", ["read"]), ...step(2, EARLY, ["read"]), ...step(3, "没有矛盾，合同很清楚。", ["read"]),
  ...step(4, "", ["read"]), ...step(5, "合同里的步骤 3 与步骤 5 矛盾，已列进 contract_conflicts。I'll go with step 5."), completed("合同里的步骤 3 与步骤 5 矛盾，已列进 contract_conflicts。I'll go with step 5.")];
const CANCELLED_AT_DEADLINE = { cancel_source: "deadline", error_details: { cancel_source: "deadline" } };
const QUIZS_OK = {
  "quizs.exit_code": 0, "quizs.stop_reason": "COMPLETED", "quizs.error_class": null, "quizs.reason": null, "quizs.cancel_source": null, "quizs.deadline_reached": false,
  "quizs.rejected_calls": {}, "quizs.schema_rejections": {}, "quizs.format_rejections": 0, "quizs.request_in_flight_at_end": false,
  "quizs.isolation": { state: "restored", source: "result" }, "quizs.usage_source": "result", "quizs.command_evidence": "digest_only", "quizs.warnings": [],
};

interface Scenario {
  readonly name: string;
  readonly events: Buffer | null;
  readonly executor?: unknown;
  /** 要核对的值：键是用点连起来的路径（quizs.exit_code），final_text 指交回的最后回答。 */
  readonly expect: Readonly<Record<string, unknown>>;
}

const SCENARIOS: Scenario[] = [
  {
    name: "ok", events: jsonl(OK_EVENTS), expect: {
      problems: [], ok: true, carrier: "quizs", final_text: REPORT, final_stop_reason: "stop", final_error: null, terminal_event: "result", complete: true,
      truncated: false, parse_error_lines: [], session_header: null, lines: OK_EVENTS.length, assistant_messages: 2, tool_calls: { read: 1, bash: 1 }, tool_errors: 0,
      auto_retries: [], compactions: 0, system_prompt_sections: [], stderr_flags: [], shell_commands: [], suspicious_commands: [], temp_path_uses: [],
      temp_path_use_count: 0, cache_dir_cleanups: [], outside_worktree_paths: [], own_run_paths: [], masked_exit_commands: [], temp_dirs_without_cleanup: [],
      usage: { input: 39000, output: 3000, cacheRead: 80000, cacheWrite: 1000, totalTokens: 123000 }, "cost.total": null, "cost.status": "unknown", "cost.unpriced_messages": 2,
      requested_model: { provider: "stepfun", model: MODEL, thinking: "high" }, actual_models: [{ provider: "stepfun", model: MODEL }], response_models: [MODEL],
      model_match: true, provider_thinking_levels: [], thinking_evidence: QUIZS_THINKING_UNREPORTED, ambiguity_domain_words: ["ambigu"],
      ambiguity_mention_count: 1, "ambiguity_mentions.0.keyword": "歧义", "ambiguity_mentions.0.kind": "text", "ambiguity_mentions.0.message": 0,
      "ambiguity_mentions.0.line": lineOf(OK_EVENTS, (event) => event["text"] === EARLY),
      // 报告里的“前后不一致”不算（最后一条消息），自定解读照 pi 不排除最后一条
      interpretation_mention_count: 2, "interpretation_mentions.0.keyword": "我理解为", "interpretation_mentions.1.keyword": "按我的理解", "interpretation_mentions.1.message": 1,
      event_counts: { init: 1, request: 2, transport: 2, provider_response: 2, usage: 2, message_start: 2, message_delta: 2, message_end: 2, tool_call: 2, tool_result: 2, result: 1 },
      ...QUIZS_OK, "quizs.physical_attempts": 2, "quizs.usage_unknown_attempts": 0, "quizs.thinking.mapped": "high", "quizs.thinking.effective": null,
    },
  },
  {
    name: "cutoff", events: jsonl([init(), ...step(1, "先读合同。", ["read"]), request(2), ...answered(2),
      failed(4, "UPSTREAM_ERROR", "UPSTREAM", { retry_at: null, error_details: { retry_at: null, provider_code: "OUTPUT_TOKEN_LIMIT" } })]), expect: {
      final_stop_reason: "length", final_error: "UPSTREAM，OUTPUT_TOKEN_LIMIT", final_text: "先读合同。", problems: ["quizs 退出码 4（UPSTREAM，OUTPUT_TOKEN_LIMIT）"],
      ok: false, complete: true, "quizs.reason": "OUTPUT_TOKEN_LIMIT", "quizs.request_in_flight_at_end": false, "quizs.exit_code": 4, "quizs.stop_reason": "UPSTREAM_ERROR",
    },
  },
  {
    name: "noformat", events: jsonl([init(), ...step(1, "开始改。", ["edit"]), ...step(2, RESCUED), ev("final_format_rejected", { ...ids(2), errors: ["代码块外有文字", "代码块不止一个"] }),
      ...step(3, RESCUED), failed(4, "UPSTREAM_ERROR", "FINAL_OUTPUT_FORMAT", { physical_attempts: 3 })]), expect: {
      final_text: RESCUED, final_stop_reason: "FINAL_OUTPUT_FORMAT", final_error: "FINAL_OUTPUT_FORMAT", problems: ["quizs 退出码 4（FINAL_OUTPUT_FORMAT）"],
      assistant_messages: 3, "quizs.format_rejections": 1, "quizs.warnings": ["执行报告的 JSON 解析不了，quizs 在回合里退回修了一次：代码块外有文字；代码块不止一个"],
    },
  },
  {
    name: "schema-repair", events: jsonl([init(), ...step(1, BAD), ev("final_schema_rejected", { ...ids(1), errors: ["/summary 必须是字符串", "缺少 dod", "缺少 self_checks", "缺少 limitations"], action: "repair" }),
      ...step(2, REPORT), completed(REPORT)]), expect: {
      problems: [], ok: true, final_text: REPORT, "quizs.schema_rejections": { repair: 1 },
      "quizs.warnings": ["执行报告的 JSON 不合 schema，quizs 在回合里退回修了一次：/summary 必须是字符串；缺少 dod；缺少 self_checks"],
    },
  },
  {
    name: "schema-deliver", events: jsonl([init(), ...step(1, BAD), ev("final_schema_rejected", { ...ids(1), errors: ["缺少 dod"], action: "deliver" }),
      ev("final_schema_rejected", { ...ids(1), errors: ["x"], action: "fix" }), completed(BAD)]), expect: {
      problems: [], final_text: BAD, "quizs.schema_rejections": { deliver: 1, fix: 1 }, "quizs.warnings": ["执行报告的 JSON 修过仍不合 schema（或来不及修），quizs 原样交回：缺少 dod"],
    },
  },
  {
    name: "deadline", events: jsonl([init(), ...step(1, "开始跑测试。", ["bash"]), request(2), ev("heartbeat", { phase: "provider", elapsed_ms: 1000, remaining_ms: 0 }),
      transport(2, null), failed(5, "CANCELLED", "CANCELLED", CANCELLED_AT_DEADLINE)]), expect: {
      final_stop_reason: "CANCELLED", final_error: "CANCELLED", final_text: "开始跑测试。", problems: ["quizs 退出码 5（CANCELLED）"],
      "quizs.cancel_source": "deadline", "quizs.deadline_reached": true, "quizs.request_in_flight_at_end": true,
    },
  },
  {
    // 截止落在排队里：请求没有发出去（之后没有 transport），名额不会成孤儿
    name: "deadline-queued", events: jsonl([init(), ...step(1, "开始跑测试。", ["bash"]), request(2), ev("queued", { ...ids(2), position: 1 }),
      failed(5, "CANCELLED", "CANCELLED", CANCELLED_AT_DEADLINE)]), expect: {
      "quizs.deadline_reached": true, "quizs.request_in_flight_at_end": false, final_text: "开始跑测试。",
    },
  },
  {
    name: "upstream-connection", events: jsonl([init(), ...step(1, "先读合同。", ["read"]), request(2), transport(2, null),
      failed(4, "UPSTREAM_ERROR", "UPSTREAM_CONNECTION")]), expect: {
      final_error: "UPSTREAM_CONNECTION", final_stop_reason: "UPSTREAM_CONNECTION", problems: ["quizs 退出码 4（UPSTREAM_CONNECTION）"],
      "quizs.request_in_flight_at_end": true,
    },
  },
  {
    // 流到一半断了：状态码 200、protocol_completed 为 false，结果不明
    name: "stream-cut", events: jsonl([init(), ...step(1, "先读合同。", ["read"]), request(2),
      ev("transport", { ...ids(2), transport: "https_sse", http_status: 200, protocol_completed: false, response_bytes: 512 }),
      failed(4, "UPSTREAM_ERROR", "PROVIDER_FORMAT", { error_details: { decoder_reason: "STREAM_TRUNCATED" } })]), expect: {
      final_error: "PROVIDER_FORMAT，STREAM_TRUNCATED", "quizs.request_in_flight_at_end": true,
    },
  },
  {
    name: "signal", events: jsonl([init(), ...step(1, "开始跑测试。", ["read"]), toolCall("c9", "bash"),
      failed(5, "CANCELLED", "CANCELLED", { cancel_source: "signal", error_details: { cancel_source: "signal" } })]), expect: {
      tool_calls: { read: 1, bash: 1 }, "quizs.cancel_source": "signal", "quizs.deadline_reached": false, "quizs.request_in_flight_at_end": false,
    },
  },
  {
    name: "queue", events: jsonl([init(), request(1), ev("queued", { ...ids(1), scope: DIGEST, position: 1, occupied: 4, capacity: 4 }),
      failed(5, "CANCELLED", "QUEUE_TIMEOUT", { actual_model: null, physical_attempts: 0, cancel_source: "budget_controller", cancel_reason: "QUEUE_TIMEOUT",
        error_details: { cancel_source: "budget_controller", cancel_reason: "QUEUE_TIMEOUT" } })]), expect: {
      assistant_messages: 0, final_text: "", final_stop_reason: "QUEUE_TIMEOUT", actual_models: [], model_match: false,
      problems: ["quizs 退出码 5（QUEUE_TIMEOUT）", NO_MODEL], "quizs.request_in_flight_at_end": false, "quizs.physical_attempts": 0,
    },
  },
  {
    name: "startfail", events: jsonl([fatal(2, "USAGE_ERROR", "USAGE")]), expect: {
      complete: true, terminal_event: "result", final_stop_reason: "USAGE", final_error: "USAGE", event_counts: { result: 1 },
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }, problems: ["quizs 退出码 2（USAGE）", NO_MODEL],
      "quizs.exit_code": 2, "quizs.thinking": null, "quizs.physical_attempts": null, "quizs.usage_unknown_attempts": null, "quizs.usage_source": "unknown",
      "quizs.isolation": { state: "restored", source: "result" },
    },
  },
  {
    name: "noresult", events: jsonl([init(), ...step(1, "还在改。", ["edit"]), request(2)]), expect: {
      complete: false, terminal_event: null, final_stop_reason: null, final_error: null, final_text: "还在改。", problems: [NO_RESULT], model_match: true,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }, "quizs.exit_code": null, "quizs.stop_reason": null,
      "quizs.isolation": { state: "unknown", source: null }, "quizs.request_in_flight_at_end": true, "quizs.usage_source": "unknown",
    },
  },
  {
    name: "truncated", events: Buffer.concat([jsonl(OK_EVENTS.slice(0, -1)), Buffer.from(JSON.stringify(OK_EVENTS[OK_EVENTS.length - 1]), "utf8").subarray(0, 300)]), expect: {
      truncated: true, parse_error_lines: [OK_EVENTS.length], complete: false, final_text: REPORT,
      problems: ["事件流有 1 行无法解析", "事件流最后一行不完整（可能被截断）", NO_RESULT],
    },
  },
  {
    name: "garbage", events: jsonl([...OK_EVENTS.slice(0, 3), "not json", "[1, 2]", "", "   ", ch(0xfeff) + "{}", "null", ...OK_EVENTS.slice(3)]), expect: {
      parse_error_lines: [4, 5, 8, 9], lines: OK_EVENTS.length + 4, final_text: REPORT, problems: ["事件流有 4 行无法解析"],
    },
  },
  {
    name: "tools", events: jsonl([init(),
      request(1), ...answered(1), ...message(1, "先看文件再跑命令。", 3), toolCall("c1", "read"), toolResult("c1"), toolCall("c2", "bash"),
      ev("tool_error", { ...ids(1), call_id: "c2", name: "bash", arguments_digest: DIGEST, error_class: "COMMAND_FAILED", effect_status: "failed", reason: "EXIT_NONZERO", object_ref: DIGEST, preview: "x", truncated: false, total_bytes: 1 }),
      ev("tool_error", { ...ids(1), call_id: "c3", name: "edit", arguments_digest: DIGEST, error_class: "BATCH_STOPPED", effect_status: "not_started", reason: "BATCH_STOPPED", object_ref: DIGEST, preview: "x", truncated: false, total_bytes: 1 }),
      request(2), ...answered(2), ...message(2, "", 2),
      ev("tool_batch_rejected", { ...ids(2), calls: [{ call_id: "c4", name: "bash", arguments_digest: DIGEST, reason: "COMMAND_DENIED", effect_status: "not_started", field: null },
        { call_id: "c5", name: "grep", arguments_digest: DIGEST, reason: "BATCH_REJECTED", effect_status: "not_started", field: null }] }),
      request(3), ...answered(3), ...message(3, "", 1),
      ev("tool_batch_rejected", { ...ids(3), calls: [{ call_id: "c6", name: "grep", arguments_digest: DIGEST, reason: "INVALID_REGEX", effect_status: "not_started" }, "not a call"] }),
      ...step(4, REPORT), completed(REPORT)]), expect: {
      tool_calls: { read: 1, bash: 1 }, tool_errors: 5, problems: [], assistant_messages: 4,
      "quizs.rejected_calls": { COMMAND_DENIED: 1, BATCH_REJECTED: 1, INVALID_REGEX: 1, None: 1 },
    },
  },
  {
    name: "policy", events: jsonl([init(), ...step(1, "跑一下。"), failed(6, "POLICY_DENIED", "POLICY", { call_id: "c1", error_details: { call_id: "c1", tool_name: "bash" } })]), expect: {
      final_error: "POLICY", final_stop_reason: "POLICY", "quizs.reason": null, problems: ["quizs 退出码 6（POLICY）"],
    },
  },
  {
    name: "format-tool", events: jsonl([init(), ...step(1, "改文件。", ["read"]),
      failed(4, "UPSTREAM_ERROR", "PROVIDER_FORMAT", { error_details: { format_reason: "INVALID_ARGUMENT_JSON", tool_name: "edit" } })]), expect: {
      final_error: "PROVIDER_FORMAT，INVALID_ARGUMENT_JSON，工具 edit", "quizs.reason": "INVALID_ARGUMENT_JSON，工具 edit",
      problems: ["quizs 退出码 4（PROVIDER_FORMAT，INVALID_ARGUMENT_JSON，工具 edit）"],
    },
  },
  {
    name: "decoder", events: jsonl([init(), ...step(1, "改文件。"),
      failed(4, "UPSTREAM_ERROR", "PROVIDER_FORMAT", { error_details: { format_reason: "", decoder_reason: "SSE_FRAME", tool_name: 7 } })]), expect: {
      final_error: "PROVIDER_FORMAT，SSE_FRAME", "quizs.reason": "SSE_FRAME",
    },
  },
  {
    name: "retry", events: jsonl([init(), request(1), transport(1, 529),
      ev("retry", { logical_request_id: "l1", previous_attempt_id: "p1", next_attempt_no: 2, reason: "overloaded_error", wait_ms: 10000 }),
      ...step(2, REPORT), completed(REPORT)]), expect: {
      auto_retries: [{ attempt: 2, error: "overloaded_error", wait_ms: 10000 }], problems: [], ok: true,
    },
  },
  {
    name: "overload-held", events: jsonl([init(),
      request(1), transport(1, 529), ev("retry", { logical_request_id: "l1", previous_attempt_id: "p1", next_attempt_no: 2, reason: "overloaded_error", wait_ms: 10000 }),
      request(2), transport(2, 529), ev("retry", { logical_request_id: "l1", previous_attempt_id: "p2", next_attempt_no: 3, reason: "overloaded_error", wait_ms: 30000 }),
      request(3), transport(3, 529),
      failed(3, "QUOTA_HELD", "RATE_LIMIT", { actual_model: null, physical_attempts: 3, retry_at: null, retry_at_source: "unknown",
        error_details: { retry_at: null, provider_code: "overloaded_error", retry_at_source: "unknown" } })]), expect: {
      final_stop_reason: "RATE_LIMIT", final_error: "RATE_LIMIT，overloaded_error", "quizs.reason": "overloaded_error", "auto_retries.1.attempt": 3,
      "quizs.request_in_flight_at_end": false, assistant_messages: 0, problems: ["quizs 退出码 3（RATE_LIMIT，overloaded_error）", NO_MODEL],
    },
  },
  {
    name: "usage-null", events: jsonl([init(), ...step(1, REPORT), completed(REPORT, { usage: { ...USAGE, total_input: null, cache_read: null, cache_write: null, output: null, unknown_attempts: 1 } })]), expect: {
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }, problems: [], "quizs.usage_source": "unknown", "quizs.usage_unknown_attempts": 1,
    },
  },
  {
    name: "usage-partial", events: jsonl([init(), ...step(1, REPORT), completed(REPORT, { usage: { total_input: 500, cache_read: null, output: true } })]), expect: {
      usage: { input: 500, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 500 }, "quizs.usage_source": "result", "quizs.usage_unknown_attempts": null,
    },
  },
  {
    name: "model-mismatch", events: jsonl([init(), ...step(1, "先读。", ["read"]), request(2), ...answered(2),
      failed(4, "UPSTREAM_ERROR", "MODEL_MISMATCH", { actual_model: "step-4-flash" })]), expect: {
      actual_models: [{ provider: "stepfun", model: "step-4-flash" }, { provider: "stepfun", model: MODEL }], response_models: ["step-4-flash", MODEL], model_match: false,
      problems: ["quizs 退出码 4（MODEL_MISMATCH）", `实际模型 stepfun/step-4-flash、stepfun/${MODEL} 与要求 stepfun/${MODEL} 不一致或缺失`],
    },
  },
  {
    name: "model-requested", events: jsonl(OK_EVENTS), executor: { ...EXECUTOR, model: "step-5" }, expect: {
      model_match: false, requested_model: { provider: "stepfun", model: "step-5", thinking: "high" }, problems: [`实际模型 stepfun/${MODEL} 与要求 stepfun/step-5 不一致或缺失`],
    },
  },
  {
    name: "thinking-low", events: jsonl([init(), ...step(1, REPORT), completed(REPORT, { thinking: { ...THINKING, effective: "low", verification_status: "provider_reported" } })]), expect: {
      provider_thinking_levels: ["low"], thinking_evidence: "provider_reported", problems: ["提供商报告的思考级别 low 与要求的 high 不一致"], "quizs.thinking.effective": "low",
    },
  },
  {
    name: "thinking-high", events: jsonl([init(), ...step(1, REPORT), completed(REPORT, { thinking: { ...THINKING, effective: "high", verification_status: "provider_reported" } })]), expect: {
      provider_thinking_levels: ["high"], thinking_evidence: "provider_reported", problems: [],
    },
  },
  {
    name: "extra-tools", events: jsonl([init(["read", "edit", "bash", "bash", { schema_digest: DIGEST }]), ...step(1, REPORT), completed(REPORT)]),
    executor: { ...EXECUTOR, tools: ["read", "edit"] }, expect: { problems: ["quizs 给模型的工具里有执行端没要的 bash、None"] },
  },
  {
    name: "no-tools-executor", events: jsonl([init(["read", "edit", "bash"]), ...step(1, REPORT), completed(REPORT)]),
    executor: { provider: "stepfun", model: MODEL, thinking: "high" }, expect: { problems: [], ok: true },
  },
  {
    name: "isolation", events: jsonl([init(), ...step(1, "跑测试。", ["bash"]),
      failed(7, "INTERNAL_ERROR", "COMMAND_UNKNOWN", { error_details: { isolation_state: "isolation_unrestored", worktree_handoff_allowed: false } })]), expect: {
      "quizs.isolation": { state: "unrestored", source: "result" },
      problems: ["quizs 退出码 7（COMMAND_UNKNOWN）", "quizs 报告工作区的隔离没有恢复（isolation_unrestored）：工作区不能直接交出，先核对它的完整性标签"],
    },
  },
  {
    name: "isolation-handoff", events: jsonl([init(), ...step(1, REPORT), completed(REPORT, { error_details: { worktree_handoff_allowed: false } })]), expect: {
      "quizs.isolation": { state: "unrestored", source: "result" }, problems: ["quizs 报告工作区的隔离没有恢复（isolation_unrestored）：工作区不能直接交出，先核对它的完整性标签"],
    },
  },
  {
    name: "textcall", events: jsonl([init(), ...step(1, "改好了 <tool_call><function=edit>"), completed("改好了 <tool_call><function=edit>")]), expect: {
      problems: ["最后的回答里有未执行的工具调用（<tool_call>）：模型把工具调用写成了文本，Quizs 没有执行，回合随之结束，运行没有做完"],
    },
  },
  { name: "empty", events: Buffer.alloc(0), expect: { lines: 0, event_counts: {}, problems: ["事件流为空", NO_RESULT, NO_MODEL], final_text: "" } },
  { name: "missing", events: null, expect: { lines: 0, problems: ["事件流为空", NO_RESULT, NO_MODEL] } },
  {
    name: "mentions", events: jsonl(MENTION_EVENTS), expect: {
      ambiguity_domain_words: ["ambigu"], ambiguity_mention_count: 1, "ambiguity_mentions.0.keyword": "歧义", "ambiguity_mentions.0.message": 1,
      "ambiguity_mentions.0.line": lineOf(MENTION_EVENTS, (event) => event["text"] === EARLY), interpretation_mention_count: 2,
      "interpretation_mentions.1.keyword": "I'll go with", "interpretation_mentions.1.message": 4, assistant_messages: 5, problems: [],
    },
  },
  {
    name: "mentions-tail", events: jsonl([init(), ...step(1, EARLY, ["read"]), ...step(2, "", ["bash"]), failed(5, "CANCELLED", "CANCELLED", CANCELLED_AT_DEADLINE)]), expect: {
      // 最后一条助手消息只调工具、没有文字：前一条的歧义照旧算；最后的回答取最后一段文字
      ambiguity_mention_count: 1, "ambiguity_mentions.0.message": 0, final_text: EARLY,
    },
  },
  {
    name: "two-results", events: jsonl([init(), ...step(1, REPORT), failed(4, "UPSTREAM_ERROR", "UPSTREAM"), completed(REPORT)]), expect: {
      final_stop_reason: "stop", problems: [], final_text: REPORT, "event_counts.result": 2,
    },
  },
  {
    name: "weird-exit", events: jsonl([init(), ...step(1, REPORT), completed(REPORT, { exit_code: "0", error_class: 5, stop_reason: 0 })]), expect: {
      "quizs.exit_code": null, "quizs.error_class": null, "quizs.stop_reason": null, final_stop_reason: null, final_error: "None", final_text: REPORT,
      problems: ["quizs 退出码 None（None）"],
    },
  },
];

// --- 按种子生成的事件流 ----------------------------------------------------------------------------

function pick<T>(next: () => number, items: readonly T[]): T {
  return items[Math.floor(next() * items.length)] as T;
}

const SAYING_PIECES = [
  "合同的步骤 2 有歧义", "没有矛盾", "前后不一致", "说法不一", "含义不明", "the plan is ambiguous", "contradiction in step 4", "inconsistent with the spec",
  "我理解为", "按我的理解", "自行裁定", "I'll go with", "we'll assume", "my interpretation", "judgment call", "矛盾：无。", ": none found.", " 合同", " contract",
  " DoD", "。", "，", LF, LF + LF, " ", "<tool_call>", "<function=edit>", "sk-" + "c".repeat(32), ch(0x1f600), ch(0xd800), ch(0x2028), "x".repeat(120),
  FENCE + "json" + LF + "{}" + LF + FENCE,
];

function saying(next: () => number): string {
  let out = "";
  const count = 1 + Math.floor(next() * 10);
  for (let index = 0; index < count; index += 1) out += pick(next, SAYING_PIECES);
  return out;
}

const RESULTS: ((next: () => number) => Event)[] = [
  (next) => completed(saying(next)),
  () => failed(4, "UPSTREAM_ERROR", "UPSTREAM", { error_details: { provider_code: "OUTPUT_TOKEN_LIMIT", retry_at: null } }),
  () => failed(3, "QUOTA_HELD", "RATE_LIMIT", { error_details: { provider_code: "overloaded_error" } }),
  (next) => failed(4, "UPSTREAM_ERROR", "PROVIDER_FORMAT", { error_details: { format_reason: pick(next, ["INVALID_ARGUMENT_JSON", "", null]),
    decoder_reason: pick(next, ["SSE_FRAME", 5, undefined]), tool_name: pick(next, ["edit", 7, undefined]) } }),
  (next) => failed(5, "CANCELLED", pick(next, ["CANCELLED", "QUEUE_TIMEOUT", "BUDGET_EXHAUSTED"]), { cancel_source: pick(next, ["deadline", "signal", "budget_controller", 3]) }),
  () => failed(6, "POLICY_DENIED", "POLICY", { error_details: { tool_name: "bash" } }),
  () => failed(4, "UPSTREAM_ERROR", "FINAL_OUTPUT_FORMAT"),
  (next) => failed(4, "UPSTREAM_ERROR", "MODEL_MISMATCH", { actual_model: pick(next, ["step-4", MODEL, null, "", 5]) }),
  (next) => completed(saying(next), { thinking: { ...THINKING, effective: pick(next, ["high", "low", null, "", 3]) } }),
  (next) => failed(7, "INTERNAL_ERROR", "INTERNAL", { error_details: { isolation_state: pick(next, ["isolation_unrestored", "restored"]),
    worktree_handoff_allowed: pick(next, [false, true, 0, null]) } }),
  () => fatal(2, "USAGE_ERROR", "USAGE"),
  (next) => completed(saying(next), { usage: pick(next, [null, {}, { total_input: null }, { total_input: 10, cache_read: 3, cache_write: "2", output: 1.5 }, USAGE]) }),
];

const RAW_TOKENS = ["NaN", "Infinity", "-Infinity", "123456789012345678901234567890", "1e400", "-0.0", "1.5", "0"];

/** 把 JSON 里随便一个叶子换成别的类型；raw 标记的值在写出时换成 Python 认、JSON.stringify 写不出的原文（同 events 契约）。 */
function mutateValue(next: () => number, value: unknown, depth = 0): unknown {
  if (value !== null && typeof value === "object" && depth < 6) {
    if (Array.isArray(value)) {
      if (!value.length) return value;
      const copy = [...value];
      const index = Math.floor(next() * copy.length);
      copy[index] = mutateValue(next, copy[index], depth + 1);
      return copy;
    }
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) return value;
    const index = Math.floor(next() * entries.length);
    const [key, item] = entries[index] as [string, unknown];
    if (next() < 0.1) return Object.fromEntries(entries.filter((_, position) => position !== index));
    return { ...(value as object), [key]: mutateValue(next, item, depth + 1) };
  }
  return pick(next, [
    null, true, false, 0, 7, -3, "x", "", "None", [], {}, [1, "a"], { a: 1 }, "@@RAW@@", "@@RAW@@",
    typeof value === "number" ? String(value) : 5, typeof value === "string" ? `${value}${value}` : "stop",
  ]);
}

function serialize(next: () => number, value: unknown): string {
  return JSON.stringify(value).split('"@@RAW@@"').map((part, index) => (index ? pick(next, RAW_TOKENS) : "") + part).join("");
}

/** 一份按种子生成的事件流：先编出事件（有的请求没有回应、有的回合没有 result），再改坏几处值，最后按行、按字节改坏。 */
function seededStream(next: () => number): Buffer {
  const events: unknown[] = [];
  if (next() < 0.9) events.push(init(pick(next, [TOOLS, ["read", "bash"], [...TOOLS, "powershell"], [], ["read", 5, { name: null }]])));
  const steps = Math.floor(next() * 6);
  for (let n = 1; n <= steps; n += 1) {
    events.push(request(n));
    const roll = next();
    if (roll < 0.1) events.push(ev("queued", { ...ids(n), position: 1 }));
    else if (roll < 0.25) {
      events.push(ev("retry", { logical_request_id: `l${n}`, previous_attempt_id: `p${n}`, next_attempt_no: pick(next, [2, 3, "4", null]),
        reason: pick(next, ["overloaded_error", "sk-" + "a".repeat(30), 7]), wait_ms: pick(next, [10000, 30000, -1, 1.5]) }));
    }
    if (next() < 0.12) { // 这个请求没等到回应：有的发出去之后被取消或断线（不完整的 transport），有的还在排队
      if (next() < 0.5) events.push(ev("transport", { ...ids(n), http_status: pick(next, [null, 200, 429, "500"]), protocol_completed: pick(next, [false, true, null]) }));
      continue;
    }
    events.push(...answered(n).filter(() => next() < 0.8));
    const tools = Array.from({ length: Math.floor(next() * 3) }, () => pick<unknown>(next, ["read", "bash", "edit", "grep", 5, null]));
    events.push(...message(n, next() < 0.6 ? saying(next) : "", tools.length));
    for (const [index, name] of tools.entries()) {
      const id = `c${n}-${index}`;
      const kind = next();
      events.push(toolCall(id, name));
      if (kind < 0.6) events.push(toolResult(id));
      else if (kind < 0.8) events.push(ev("tool_error", { ...ids(n), call_id: id, name, effect_status: pick(next, ["failed", "not_started", "FAILED"]), error_class: "X" }));
      else events.push(ev("tool_batch_rejected", { ...ids(n), calls: pick<unknown>(next, [[{ name, reason: pick(next, ["COMMAND_DENIED", "BATCH_REJECTED", null]) }], [], "x", [7, { reason: 5 }]]) }));
    }
    const extra = next();
    if (extra < 0.08) {
      events.push(ev("final_schema_rejected", { ...ids(n), errors: pick<unknown>(next, [["缺少 dod"], ["a", "b", "c", "d"], "x", ["sk-" + "b".repeat(30)], [7, null]]),
        action: pick(next, ["repair", "deliver", "fix", null]) }));
    } else if (extra < 0.15) {
      events.push(ev("final_format_rejected", { ...ids(n), errors: pick<unknown>(next, [["代码块外有文字"], [], null, [1, null], ["x".repeat(400)]]) }));
    }
    if (next() < 0.3) events.push(ev("heartbeat", { phase: pick(next, ["provider", "tools", "queued"]), elapsed_ms: 1, remaining_ms: 1 }));
  }
  if (next() < 0.85) events.push(pick(next, RESULTS)(next));
  let lines = events.map((event) => (next() < 0.12 ? serialize(next, mutateValue(next, event)) : JSON.stringify(event)));
  const rounds = Math.floor(next() * 3);
  for (let round = 0; round < rounds; round += 1) {
    const where = Math.floor(next() * (lines.length + 1));
    const roll = next();
    if (roll < 0.3) lines.splice(where, 1);
    else if (roll < 0.5) lines.splice(where, 0, lines[where] ?? "");
    else lines.splice(where, 0, pick(next, ["", " ", ch(0x0b), ch(0xa0), "[]", "null", "{}", ch(0xfeff) + "{}", "{", '{"type": "result"}', '{"type": 5}']));
  }
  if (next() < 0.15) lines = lines.map((line) => line + CR);
  let bytes = Buffer.from(lines.join(LF) + (next() < 0.9 ? LF : ""), "utf8");
  const roll = next();
  if (roll < 0.12 && bytes.length) bytes = bytes.subarray(0, Math.floor(next() * bytes.length));
  else if (roll < 0.2) bytes = Buffer.concat([bytes, Buffer.from([0xff, 0xfe, 0x0a, 0xc3, 0x28, 0x0a])]);
  return bytes;
}

const SEEDED_EXECUTORS: unknown[] = [
  EXECUTOR, { provider: "stepfun", model: MODEL, thinking: "high" }, { ...EXECUTOR, tools: ["read", 7, null] }, { provider: null, model: 5, thinking: null, tools: "bash" },
  { ...EXECUTOR, thinking: "low" },
];

// --- 测试 -----------------------------------------------------------------------------------------

describe("summarize_quizs_events", () => {
  it("手写的事件流：设计第 3 节表里的每一行，Python 的值逐项核对，三边逐字一致", () => {
    const requests = SCENARIOS.map((scenario) => summarizeRequest(scenario.name, scenario.events, scenario.executor ?? EXECUTOR));
    const python = agree(requests);
    SCENARIOS.forEach((scenario, index) => {
      const outcome = python[index] as ProbeResult;
      expect(outcome.ok, `${scenario.name}：${JSON.stringify(outcome).slice(0, 300)}`).toBe(true);
      const summary = summaryOf(outcome);
      for (const [path, want] of Object.entries(scenario.expect)) {
        expect(path === "final_text" ? outcome["final_text"] : at(summary, path), `${scenario.name} ${path}`).toEqual(want);
      }
      expect(summary["ok"], `${scenario.name} ok`).toBe((summary["problems"] as unknown[]).length === 0);
    });
  }, 180_000);

  it("CRLF 的事件流与 LF 的一样；最后的回答交给原样的 extract_report 照旧解析得出报告", () => {
    const crlf = Buffer.from(jsonl(OK_EVENTS).toString("utf8").split(LF).join(CR + LF), "utf8");
    const [plainLf, plainCrlf, rescued] = agree([
      summarizeRequest("crlf-lf", jsonl(OK_EVENTS)), summarizeRequest("crlf-crlf", crlf), summarizeRequest("crlf-noformat", (SCENARIOS.find((item) => item.name === "noformat") as Scenario).events),
    ]) as [ProbeResult, ProbeResult, ProbeResult];
    expect(plainCrlf).toEqual(plainLf);
    const reports = [plainLf, rescued].map((outcome, index) => {
      const dir = join(ROOT, "reports", String(index));
      mkdirSync(dir, { recursive: true });
      return { op: "events.call", fn: "extract_report", text: outcome["final_text"], run_dir: dir };
    });
    const [fromOk, fromRescue] = agree(reports).map((outcome) => plain(fromTagged(outcome["value"] as Tagged))) as [Summary, Summary];
    expect(fromOk).toMatchObject({ status: "json_ok", executor_status: "completed", contract_conflicts: 1 });
    expect(fromRescue).toMatchObject({ status: "json_ok", executor_status: "completed", contract_conflicts: 1 });
  }, 120_000);

  it("第 212 轮：交给 Quizs 的截止（collect 从 run.json 取）原样记进 quizs.deadline_ms，紧跟在 deadline_reached 后面；不给是 null", () => {
    const deadline = (SCENARIOS.find((item) => item.name === "deadline") as Scenario).events;
    const requests = [
      { ...summarizeRequest("deadline-given", deadline), deadline_ms: tagOf(1795413130419) },
      { ...summarizeRequest("deadline-ok", jsonl(OK_EVENTS)), deadline_ms: tagOf(1795413130419) },
      summarizeRequest("deadline-absent", jsonl(OK_EVENTS)),
      { ...summarizeRequest("deadline-odd", jsonl(OK_EVENTS)), deadline_ms: tagOf("1795413130419") },
    ];
    const blocks = agree(requests).map((outcome) => summaryOf(outcome)["quizs"] as Record<string, unknown>);
    expect(blocks.map((block) => [block["deadline_reached"], block["deadline_ms"]])).toEqual([
      [true, 1795413130419], [false, 1795413130419], [false, null], [false, "1795413130419"],
    ]);
    const keys = Object.keys(blocks[0] as Record<string, unknown>);
    expect(keys[keys.indexOf("deadline_reached") + 1]).toBe("deadline_ms");
  }, 60_000);

  it("键与键序同 pi 的 summarize_events（两边都不是 null 的值类型相同），末尾加 carrier 与 quizs", () => {
    const dir = join(ROOT, "pi");
    mkdirSync(dir, { recursive: true });
    const piEvents = [
      { type: "session", version: 3, id: "s1", timestamp: "2026-11-23T08:00:00.000Z", cwd: dir },
      { type: "agent_start" },
      { type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "完成" }], provider: "stepfun", model: MODEL, stopReason: "stop",
        usage: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 12, cost: { total: 0.5 } } } },
      { type: "tool_execution_start", toolCallId: "t1", toolName: "read", args: { path: "a.txt" } },
      { type: "tool_execution_end", toolCallId: "t1", isError: false },
      { type: "agent_end", willRetry: false },
      { type: "agent_settled" },
    ];
    writeFileSync(join(dir, "events.jsonl"), jsonl(piEvents));
    const piRequest = {
      op: "events.call", fn: "summarize", events: join(dir, "events.jsonl"), work_dir: dir, executor: tagOf({ provider: "stepfun", model: MODEL, thinking: "high" }),
      stderr: null, expects_settled: true, allowed_outside: [], plan_text: "", protected_roots: [],
    };
    const [pi, quizs] = agree([piRequest, summarizeRequest("keys", jsonl(OK_EVENTS))]) as [ProbeResult, ProbeResult];
    const entries = (outcome: ProbeResult): [Tag, Tag][] => (outcome["summary"] as { v: [Tag, Tag][] }).v;
    const piKeys = entries(pi).map(([key]) => key["v"]);
    const quizsKeys = entries(quizs).map(([key]) => key["v"]);
    expect(quizsKeys.slice(0, -2)).toEqual(piKeys);
    expect(quizsKeys.slice(-2)).toEqual(["carrier", "quizs"]);
    const piTypes = new Map(entries(pi).map(([key, value]) => [key["v"], value.t]));
    const clashes = entries(quizs).filter(([key, value]) => piTypes.has(key["v"]) && value.t !== "none" && piTypes.get(key["v"]) !== "none" && piTypes.get(key["v"]) !== value.t);
    expect(clashes.map(([key, value]) => `${String(key["v"])}: ${value.t} / ${String(piTypes.get(key["v"]))}`)).toEqual([]);
    const usage = (outcome: ProbeResult): string[] => ((entries(outcome).find(([key]) => key["v"] === "usage")?.[1]["v"] ?? []) as [Tag, Tag][]).map(([key, value]) => `${String(key["v"])}:${value.t}`);
    expect(usage(quizs)).toEqual(usage(pi));
  }, 120_000);

  it("嵌套太深的一行照 Python 崩溃（RecursionError），三边一致", () => {
    const [deep] = agree([summarizeRequest("deep", jsonl([init(), "[".repeat(100000)]))]) as [ProbeResult];
    expect(deep.ok).toBe(false);
    expect(deep.error).toBe("RecursionError");
  });

  it("按种子生成的事件流与改坏的变体：三边逐字一致，Python 从不崩溃，各种结局都走到", () => {
    const next = prng(21023);
    const requests: ProbeRequest[] = [];
    for (let index = 0; index < 240; index += 1) {
      requests.push(summarizeRequest(`seed-${index}`, seededStream(next), pick(next, SEEDED_EXECUTORS), pick(next, [PLAN_TEXT, ""])));
    }
    const python = agree(requests, 40);
    expect(python.filter((outcome) => !outcome.ok).map((outcome) => JSON.stringify(outcome).slice(0, 300))).toEqual([]);
    const summaries = python.map(summaryOf);
    const reached = (test: (summary: Summary) => boolean): number => summaries.filter(test).length;
    const nonEmpty = (path: string) => (summary: Summary): boolean => {
      const value = at(summary, path);
      return Array.isArray(value) ? value.length > 0 : value !== null && typeof value === "object" && Object.keys(value).length > 0;
    };
    for (const path of ["parse_error_lines", "auto_retries", "ambiguity_mentions", "interpretation_mentions", "quizs.rejected_calls", "quizs.schema_rejections",
      "quizs.warnings", "tool_calls", "actual_models", "provider_thinking_levels"]) {
      expect(reached(nonEmpty(path)), path).toBeGreaterThan(0);
    }
    for (const stop of ["stop", "length", null]) expect(reached((summary) => summary["final_stop_reason"] === stop), String(stop)).toBeGreaterThan(0);
    for (const state of ["restored", "unrestored", "unknown"]) expect(reached((summary) => at(summary, "quizs.isolation.state") === state), state).toBeGreaterThan(0);
    expect(reached((summary) => summary["ok"] === true)).toBeGreaterThan(0);
    expect(reached((summary) => summary["truncated"] === true)).toBeGreaterThan(0);
    expect(reached((summary) => at(summary, "quizs.request_in_flight_at_end") === true)).toBeGreaterThan(0);
    expect(reached((summary) => at(summary, "quizs.usage_source") === "unknown" && summary["complete"] === true)).toBeGreaterThan(0);
  }, 600_000);

  it("主仓库信箱里真实的 Quizs 回合事件流（只读；不一致时只报不同的键）", () => {
    const streams = mainStreams();
    if (!streams.length) return;
    const requests = streams.map((file) => ({ op: "events.call", fn: "summarize_quizs", events: file, executor: tagOf(EXECUTOR), plan_text: "" }));
    const python = agree(requests, 4, false);
    expect(python.every((outcome) => outcome.ok)).toBe(true);
  }, 300_000);
});

/** 主仓库（git 的公共目录的上一级）信箱里一小时前就写完的 Quizs 回合事件流：最小的 4 份与最大的 2 份。 */
function mainStreams(): string[] {
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: REPO, encoding: "utf8" }).stdout.trim();
  const turns = join(common, "..", ".agent", "mailbox", "turns");
  if (!common || !existsSync(turns)) return [];
  const found: [string, number][] = [];
  const settled = Date.now() - 3600_000;
  for (const agent of readdirSync(turns)) {
    if (!statSync(join(turns, agent)).isDirectory()) continue;
    for (const turn of readdirSync(join(turns, agent)).sort().slice(-40)) {
      const file = join(turns, agent, turn, "stream.jsonl");
      if (!existsSync(file)) continue;
      const stat = statSync(file);
      if (stat.size > 0 && stat.mtimeMs < settled && head(file).includes('"type":"init"')) found.push([file, stat.size]);
    }
  }
  found.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  return [...found.slice(0, 4), ...found.slice(-2)].map(([file]) => file);
}

/** 文件开头的 64 KiB（Quizs 的事件流第一行是 init，规范 JSON 的 type 排在约 6 KB 长的这一行的末尾；pi、claude 回合的不是）。 */
function head(file: string): string {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(65536);
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

// --- 第 213 轮：隔离探针（worktree-runner --isolation-status）输出的读法 ------------------------------

describe("quizs_isolation_verdict（第 213 轮，照 Quizs 的 nativeWorktreeIsolation）", () => {
  const line = (value: unknown): string => JSON.stringify(value);
  const restored = line({ type: "isolation", state: "restored" });
  const unrestored = line({ type: "isolation", state: "isolation_unrestored" });
  // [说明, 退出码, 输出, 结论]
  const rows: [string, number, string, string][] = [
    ["退出码 0、说 restored：恢复", 0, restored + LF, "restored"],
    ["说 restored 而退出码 7：没恢复", 7, restored + LF, "unrestored"],
    ["退出码 0、说 isolation_unrestored：没恢复", 0, unrestored + LF, "unrestored"],
    ["退出码 7、只有 ISOLATION_STATE 错误：没有结论", 7, line({ type: "error", reason: "ISOLATION_STATE" }) + LF, "unknown"],
    ["起不来（126，没有输出）：没有结论", 126, "", "unknown"],
    ["超时（124）之前说过 restored：没恢复", 124, restored + LF, "unrestored"],
    ["最后一条 isolation 说了算，CRLF 行尾与空行跳过", 0, [unrestored, "", restored, ""].join(CR + LF), "restored"],
    ["最后一条 isolation 的状态不认得：没有结论", 0, [restored, line({ type: "isolation", state: "dirty" })].join(LF), "unknown"],
    ["读不出的一行之后都不算", 0, [unrestored, "{", restored].join(LF), "unrestored"],
  ];
  it("三套实现逐字一致，结论照表", () => {
    const python = agree(rows.map(([, code, out]) => ({ op: "events.call", fn: "quizs_isolation_verdict", code, out })));
    expect(python.map((result, index) => [rows[index]?.[0], result["value"]])).toEqual(rows.map(([label, , , want]) => [label, want]));
  });
});
