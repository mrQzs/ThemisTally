// Quizs 执行端的事件流摘要（第 210 轮，执行端迁 Quizs 阶段 D2；Python 那一份是 pi_dispatch.py 的“Quizs 的事件流摘要”一节）：
// summarizeQuizsEvents 写出与 pi 的 events-summary.json 相同的键、键序与值的类型，末尾加 carrier 与 quizs 一块；交回的最后回答照旧
// 交给 extractReport。两边写出的 JSON 字节是契约：键的次序、int 与 float 之分、按码点排序与截断都照 Python。
import { pyGet, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyReadBytes } from "@themis/base/pyio";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { pyExists } from "@themis/base/pypath";
import { compilePy } from "@themis/base/pyregex";
import { cmpCodePoints, codePoints } from "@themis/base/pyre";
import { redactSecrets } from "@themis/base/secrets";
import { EVENT_PATTERNS as P } from "./event-patterns.ts";
import { USAGE_KEYS, ambiguityDomainWords, ambiguityMentions, blankBytes, interpretationMentions, parseLine, splitBytes } from "./events.ts";
import { QUIZS_OUTPUT_CUT, quizsErrorReason } from "./quizs.ts";

/** 第 210 轮：Quizs 的 tool_call 只带参数的摘要（arguments_digest），没有命令原文：pi 摘要里按命令文字查的几项（shell_commands 到
 *  temp_dirs_without_cleanup）在 Quizs 的摘要里都是空的，quizs 一块记下证据只有摘要；G2 照旧靠主仓库的指纹。 */
export const QUIZS_COMMAND_EVIDENCE = "digest_only";
/** 第 210 轮：提供方回报了思考档位，Quizs 才写 result.thinking.effective（StepFun 不回报）。 */
export const QUIZS_THINKING_UNREPORTED = "not_reported：Quizs 的 result.thinking.effective 为空（提供方不回报思考档位），只能确认请求的级别与"
  + " Quizs 照提供方档案映射的级别（result.thinking.mapped）";
/** 第 210 轮：Quizs 当场退回执行报告的记录（final_schema_rejected 的 action、final_format_rejected）写进 quizs.warnings，带上头三条原因。 */
export const QUIZS_REPORT_SCHEMA_NOTES: Readonly<Record<string, string>> = {
  repair: "执行报告的 JSON 不合 schema，quizs 在回合里退回修了一次：%s",
  deliver: "执行报告的 JSON 修过仍不合 schema（或来不及修），quizs 原样交回：%s",
};
export const QUIZS_REPORT_FORMAT_NOTE = "执行报告的 JSON 解析不了，quizs 在回合里退回修了一次：%s";
/** 第 210 轮：请求之后见到其中任何一个，提供方就答完了这个请求（transport 另看 answered）。Quizs 一个回合里的请求一个接一个发。 */
export const QUIZS_RESPONSE_EVENTS: readonly string[] = ["message_start", "usage", "provider_response", "retry"];

const TEXTUAL_TOOL_CALL = compilePy(P.TEXTUAL_TOOL_CALL_RE);
const isDict = (value: PyValue | undefined): value is PyDict => value instanceof Map;
const get = (dict: PyDict, key: string): PyValue => dict.get(key) ?? null;
const record = (pairs: [string, PyValue][]): PyDict => new Map(pairs);
const firstPoints = (text: string, count: number): string => codePoints(text).slice(0, count).join("");
/** counts[key] = counts.get(key, 0) + 1。 */
const bump = (counts: PyDict, key: string): void => {
  counts.set(key, ((counts.get(key) as bigint | undefined) ?? 0n) + 1n);
};

/** _quizs_int：Quizs 事件里的退出码与计数，是整数（布尔不算）才认，别的当没有。 */
const quizsInt = (value: PyValue): bigint | null => (typeof value === "bigint" ? value : null);

/** _quizs_answered：这条 transport 说明提供方答完了：SSE 正常收尾，或者回了 HTTP 错误码（429、529 之类）。请求发出之后被截止、CTRL_BREAK
 *  取消或者断线时，Quizs 也写一条 transport（protocol_completed 为 false，没有状态码或者是 200）：那个请求结果不明，名额记成 unknown_remote。 */
function answered(event: PyDict): boolean {
  const status = get(event, "http_status");
  return get(event, "protocol_completed") === true || (typeof status === "bigint" && status >= 400n);
}

/** _quizs_rejection_errors：Quizs 退回执行报告时写明的头三条原因（各截 300 字），用分号连起来、脱敏。 */
function rejectionErrors(event: PyDict): string {
  const errors = get(event, "errors");
  return redactSecrets((Array.isArray(errors) ? errors : []).slice(0, 3).map((error) => firstPoints(pyStrValue(error), 300)).join("；"));
}

/**
 * summarize_quizs_events：解析 Quizs 执行端的 JSONL 事件流，交回（摘要, 最后的回答）。摘要的键、键序与值的类型同 summarizeEvents，
 * 末尾加 carrier 与 quizs 一块（阶段 D 设计第 3 节）；按命令文字查的几项都是空的（见 QUIZS_COMMAND_EVIDENCE）。
 * 最后的回答（第 4 节）：退出 0 取 result.final_text；失败时 Quizs 把它清空，改取最后一段 message_delta 的文字（Quizs 每条助手消息
 * 至多一段 message_delta、带整段文字），格式失败或截止时也救得回执行报告。歧义与自定解读照 summarizeEvents 的匹配跑在 message_delta
 * 的文字上（Quizs 不给思考文本），最后一条助手消息的正文照旧不算歧义的提及。executor 有 tools 列表时，init 里多出来的工具记成问题。
 * deadlineMs 是交给 Quizs 的 --deadline（第 212 轮，collect 从 run.json 取），原样记进 quizs 一块。
 */
export function summarizeQuizsEvents(eventsPath: string, executor: PyDict, planText = "", deadlineMs: PyValue = null): [PyDict, string] {
  const data = pyExists(eventsPath) ? pyReadBytes(eventsPath) : Buffer.alloc(0);
  const lines = splitBytes(data);
  const counts: PyDict = new Map();
  const parseErrors: number[] = [];
  const domainWords = ambiguityDomainWords(planText);
  const provider = pyStrValue(get(executor, "provider"));
  const listed = get(executor, "tools");
  const wanted = Array.isArray(listed) ? new Set(listed.filter((name): name is string => typeof name === "string")) : null;
  const unexpected: string[] = [];
  const endModels: PyValue[] = [];
  const toolCounts: PyDict = new Map();
  let toolErrors = 0;
  const rejected: PyDict = new Map();
  const retries: PyDict[] = [];
  const schemaRejections: PyDict = new Map();
  let formatRejections = 0;
  const warnings: string[] = [];
  let mentions: PyDict[] = [];
  const interpretations: PyDict[] = [];
  let lastText = "";
  let flight: "waiting" | "unanswered" | null = null;
  let result: PyDict | null = null;
  for (const [index, raw] of lines.entries()) {
    const number = index + 1;
    if (blankBytes(raw)) continue;
    const event = parseLine(raw);
    if (!isDict(event)) {
      parseErrors.push(number);
      continue;
    }
    const kind = pyStrValue(get(event, "type"));
    bump(counts, kind);
    if (kind === "request") flight = "waiting"; // 可能还在排队，也可能已经发出去
    else if (QUIZS_RESPONSE_EVENTS.includes(kind) || (kind === "transport" && answered(event))) flight = null;
    else if (kind === "transport") flight = "unanswered";
    const text = get(event, "text");
    if (kind === "init" && wanted !== null) {
      const tools = get(event, "tools");
      for (const tool of Array.isArray(tools) ? tools : []) {
        const name = isDict(tool) ? get(tool, "name") : null;
        const shown = pyStrValue(name);
        if (!(typeof name === "string" && wanted.has(name)) && !unexpected.includes(shown)) unexpected.push(shown);
      }
    } else if (kind === "message_delta" && typeof text === "string") {
      // 记在它所属的那条助手消息名下：这条消息的 message_end 还在后面
      const message = record([["content", text]]);
      for (const item of ambiguityMentions(message, number, domainWords)) mentions.push(item.set("message", BigInt(endModels.length)));
      for (const item of interpretationMentions(message, number)) interpretations.push(item.set("message", BigInt(endModels.length)));
      lastText = text;
    } else if (kind === "message_end") {
      endModels.push(get(event, "model"));
    } else if (kind === "tool_call") {
      bump(toolCounts, pyStrValue(get(event, "name")));
    } else if (kind === "tool_error" && get(event, "effect_status") === "failed") {
      toolErrors += 1; // 同一批里没跑的调用（not_started）不算
    } else if (kind === "tool_batch_rejected") {
      const calls = get(event, "calls");
      for (const call of Array.isArray(calls) ? calls : []) {
        toolErrors += 1;
        bump(rejected, isDict(call) ? pyStrValue(get(call, "reason")) : "None");
      }
    } else if (kind === "retry") {
      retries.push(record([
        ["attempt", get(event, "next_attempt_no")],
        ["error", firstPoints(redactSecrets(pyStrValue(pyGet(event, "reason", ""))), 300)],
        ["wait_ms", get(event, "wait_ms")],
      ]));
    } else if (kind === "final_schema_rejected") {
      const action = pyStrValue(get(event, "action"));
      bump(schemaRejections, action);
      const note = Object.hasOwn(QUIZS_REPORT_SCHEMA_NOTES, action) ? QUIZS_REPORT_SCHEMA_NOTES[action] : undefined;
      if (note !== undefined) warnings.push(note.replace("%s", () => rejectionErrors(event)));
    } else if (kind === "final_format_rejected") {
      formatRejections += 1;
      warnings.push(QUIZS_REPORT_FORMAT_NOTE.replace("%s", () => rejectionErrors(event)));
    } else if (kind === "result") {
      result = event;
    }
  }

  const truncated = data.length > 0 && data[data.length - 1] !== 10;
  const outcome: PyDict = result ?? new Map();
  const exitCode = quizsInt(get(outcome, "exit_code"));
  const errorValue = get(outcome, "error_class");
  const errorClass = typeof errorValue === "string" ? errorValue : null;
  const reason = quizsErrorReason(outcome);
  const shown = reason ? `${pyStrValue(errorClass)}，${reason}` : pyStrValue(errorClass);
  const failed = result !== null && exitCode !== 0n;
  let stopReason: string | null = null;
  // "length" 是 hub 与下一次执行说明的截断提示认的值（pi 的 stopReason 也是它）
  if (result !== null) stopReason = exitCode === 0n ? "stop" : reason === QUIZS_OUTPUT_CUT ? "length" : errorClass;
  const finalValue = get(outcome, "final_text");
  const finalText = exitCode === 0n && typeof finalValue === "string" ? finalValue : lastText;
  const assistant = endModels.length;
  mentions = mentions.filter((item) => !(item.get("message") === BigInt(assistant - 1) && item.get("kind") === "text"));
  const requested: [PyValue, PyValue] = [get(executor, "provider"), get(executor, "model")];
  // 每条消息的模型配上请求的提供方；模型不符时 Quizs 在 message_end 之前就结束回合，那个模型只在 result.actual_model 里
  const reported = get(outcome, "actual_model");
  const models = pyTruthy(reported) ? [...endModels, reported] : endModels;
  const pairs = new Map<string, [string, string]>();
  for (const model of models) {
    const pair: [string, string] = [provider, pyStrValue(model)];
    pairs.set(JSON.stringify(pair), pair);
  }
  const actual = [...pairs.values()].sort((a, b) => cmpCodePoints(a[0], b[0]) || cmpCodePoints(a[1], b[1]));
  const responseModels = [...new Set(models.filter((model) => pyTruthy(model)).map((model) => pyStrValue(model)))].sort(cmpCodePoints);
  const modelMatch = actual.length > 0 && actual.every(([name, model]) => name === requested[0] && model === requested[1]);
  const thinkingValue = get(outcome, "thinking");
  const thinking = isDict(thinkingValue) ? thinkingValue : null;
  const effective = thinking !== null ? get(thinking, "effective") : null;
  const levels = pyTruthy(effective) ? [pyStrValue(effective)] : [];
  const requestedThinking = get(executor, "thinking");
  const usageValue = get(outcome, "usage");
  const usage: PyDict = isDict(usageValue) ? usageValue : new Map();
  const totalInput = quizsInt(get(usage, "total_input"));
  const [cacheRead, cacheWrite, output] = ["cache_read", "cache_write", "output"].map((key) => quizsInt(get(usage, key)) ?? 0n) as [bigint, bigint, bigint];
  // 同 hub 的回合审计：total_input 含缓存读写
  const tokens = totalInput === null
    ? record(USAGE_KEYS.map((key): [string, PyValue] => [key, 0n]))
    : record([["input", totalInput - cacheRead - cacheWrite], ["output", output], ["cacheRead", cacheRead], ["cacheWrite", cacheWrite],
      ["totalTokens", totalInput + output]]);
  const detailsValue = get(outcome, "error_details");
  const details: PyDict = isDict(detailsValue) ? detailsValue : new Map();
  let isolation: PyDict;
  if (get(details, "isolation_state") === "isolation_unrestored" || get(details, "worktree_handoff_allowed") === false) {
    isolation = record([["state", "unrestored"], ["source", "result"]]);
  } else if (result !== null) {
    isolation = record([["state", "restored"], ["source", "result"]]);
  } else {
    isolation = record([["state", "unknown"], ["source", null]]);
  }
  const cancelValue = get(outcome, "cancel_source");
  const cancelSource = typeof cancelValue === "string" ? cancelValue : null;
  const problems: string[] = [];
  if (!data.length) problems.push("事件流为空");
  if (parseErrors.length) problems.push(`事件流有 ${parseErrors.length} 行无法解析`);
  if (truncated) problems.push("事件流最后一行不完整（可能被截断）");
  if (result === null) problems.push("没有 result 事件：quizs 没有交回结局（事件流可能被截断，或进程被中断）");
  const mismatchedLevels = levels.filter((level) => level !== requestedThinking);
  if (mismatchedLevels.length) problems.push(`提供商报告的思考级别 ${mismatchedLevels[0] as string} 与要求的 ${pyStrValue(requestedThinking)} 不一致`);
  if (failed) problems.push(`quizs 退出码 ${pyStrValue(exitCode)}（${firstPoints(redactSecrets(shown), 300)}）`);
  const textualCall = TEXTUAL_TOOL_CALL.search(finalText);
  if (textualCall !== null) {
    problems.push(`最后的回答里有未执行的工具调用（${textualCall.group}）：模型把工具调用写成了文本，Quizs 没有执行，回合随之结束，运行没有做完`);
  }
  if (!modelMatch) {
    const seen = actual.map(([name, model]) => `${name}/${model}`).join("、") || "无";
    problems.push(`实际模型 ${seen} 与要求 ${requested.map((value) => pyStrValue(value)).join("/")} 不一致或缺失`);
  }
  if (unexpected.length) problems.push(`quizs 给模型的工具里有执行端没要的 ${unexpected.join("、")}`);
  if (isolation.get("state") === "unrestored") {
    problems.push("quizs 报告工作区的隔离没有恢复（isolation_unrestored）：工作区不能直接交出，先核对它的完整性标签");
  }
  const stopValue = get(outcome, "stop_reason");
  const summary = record([
    ["lines", BigInt(lines.filter((line) => !blankBytes(line)).length)],
    ["event_counts", counts],
    ["parse_error_lines", parseErrors.slice(0, 50).map((value) => BigInt(value))],
    ["truncated", truncated],
    ["session_header", null], // Quizs 没有 pi 的 session 事件
    ["terminal_event", result !== null ? "result" : null],
    ["complete", result !== null],
    ["final_stop_reason", stopReason],
    ["final_error", failed ? redactSecrets(shown) : null],
    ["requested_model", record([["provider", requested[0]], ["model", requested[1]], ["thinking", requestedThinking]])],
    ["actual_models", actual.map(([name, model]) => record([["provider", name], ["model", model]]))],
    ["response_models", responseModels],
    ["provider_thinking_levels", levels],
    ["thinking_evidence", levels.length ? "provider_reported" : QUIZS_THINKING_UNREPORTED],
    ["model_match", modelMatch],
    ["assistant_messages", BigInt(assistant)],
    ["tool_calls", toolCounts],
    ["tool_errors", BigInt(toolErrors)],
    ["auto_retries", retries],
    ["compactions", 0n],
    ["system_prompt_sections", []],
    ["usage", tokens],
    ["cost", record([["total", null], ["status", "unknown"], ["unpriced_messages", BigInt(assistant)], ["note", "Quizs 不回报费用；以提供商或套餐的账单为准"]])],
    ["stderr_flags", []],
    ["shell_commands", []],
    ["suspicious_commands", []],
    ["temp_path_uses", []],
    ["temp_path_use_count", 0n],
    ["cache_dir_cleanups", []],
    ["outside_worktree_paths", []],
    ["own_run_paths", []],
    ["ambiguity_mention_count", BigInt(mentions.length)],
    ["ambiguity_domain_words", domainWords],
    ["ambiguity_mentions", mentions.slice(0, 20)],
    ["interpretation_mention_count", BigInt(interpretations.length)],
    ["interpretation_mentions", interpretations.slice(0, 20)],
    ["masked_exit_commands", []],
    ["temp_dirs_without_cleanup", []],
    ["problems", problems],
    ["ok", !problems.length],
    ["carrier", "quizs"],
    [
      "quizs",
      record([
        ["exit_code", exitCode],
        ["stop_reason", typeof stopValue === "string" ? stopValue : null],
        ["error_class", errorClass],
        ["reason", reason || null],
        ["cancel_source", cancelSource],
        ["deadline_reached", cancelSource === "deadline"],
        ["deadline_ms", deadlineMs],
        ["thinking", thinking],
        ["physical_attempts", quizsInt(get(outcome, "physical_attempts"))],
        ["rejected_calls", rejected],
        ["schema_rejections", schemaRejections],
        ["format_rejections", BigInt(formatRejections)],
        // 最后一个请求发出去了却没答完（Quizs 写了不完整的 transport），或者事件流断在它后面、没有 result：名额可能成了
        // unknown_remote 的孤儿。有 result 而请求之后没有 transport 的没发出去（排队超时、派发之前就取消），不算
        ["request_in_flight_at_end", flight === "unanswered" || (flight === "waiting" && result === null)],
        ["isolation", isolation],
        ["usage_unknown_attempts", quizsInt(get(usage, "unknown_attempts"))],
        ["usage_source", totalInput !== null ? "result" : "unknown"],
        ["command_evidence", QUIZS_COMMAND_EVIDENCE],
        ["warnings", warnings],
      ]),
    ],
  ]);
  return [summary, finalText];
}

/** quizs_deadline_stop（第 212 轮）：Quizs 到了交给它的截止时刻自己收尾（result 的 cancel_source 是 deadline，退出码 5）。调度器的
 *  时限还没到，run.json 的 timed_out 是 false，collect 照样记 TIMEOUT。pi 的摘要没有 quizs 一块，总是 false。 */
export function quizsDeadlineStop(summary: PyDict): boolean {
  const block = summary.get("quizs");
  return block instanceof Map && block.get("deadline_reached") === true;
}
