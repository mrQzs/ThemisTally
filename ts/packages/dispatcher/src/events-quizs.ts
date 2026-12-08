// Quizs 执行端的事件流摘要（第 210 轮，执行端迁 Quizs 阶段 D2；Python 那一份是 pi_dispatch.py 的“Quizs 的事件流摘要”一节）：
// summarizeQuizsEvents 写出与 pi 的 events-summary.json 相同的键、键序与值的类型，末尾加 carrier 与 quizs 一块；交回的最后回答照旧
// 交给 extractReport。两边写出的 JSON 字节是契约：键的次序、int 与 float 之分、按码点排序与截断都照 Python。
import { pyGet, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyReadBytes } from "@themis/base/pyio";
import { PyJsonError, type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { pyExists } from "@themis/base/pypath";
import { compilePy } from "@themis/base/pyregex";
import { cmpCodePoints, codePoints } from "@themis/base/pyre";
import { redactSecrets } from "@themis/base/secrets";
import { EVENT_PATTERNS as P } from "./event-patterns.ts";
import { USAGE_KEYS, ambiguityDomainWords, ambiguityMentions, blankBytes, interpretationMentions, parseLine, splitBytes } from "./events.ts";
import { runCapture } from "./process-env.ts";
import { QUIZS_OUTPUT_CUT, quizsErrorReason } from "./quizs.ts";

const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);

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
    // 第 224 轮：键序同 pi 的摘要。Quizs 的事件不按消息记档位：实际发出的档位是 quizs.thinking.mapped，status 读它
    ["assistant_thinking_levels", []],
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

/** 名额被已退出进程留下的结果不明请求占着时，站主怎么释放（同 hub 的 QUIZS_PERMIT_ORPHANED；第 212 轮写在 run-quizs.ts，第 213 轮挪来）。 */
export const QUIZS_RELEASE_HINT = "站主释放：先到服务商后台核实那几次请求已经结束，再在信箱目录下运行 quizs permits list --provider-state-dir "
  + "quizs-state，对 owner_alive 为 false 的 unknown_remote 逐条运行 quizs permits release --provider-state-dir "
  + "quizs-state --attempt-id <attempt_id> --confirm-terminal";
/** 停下时最后一个请求还在途（截止或 CTRL_BREAK 打在请求中途）：run 与 collect --recover 打这一条 NOTE，摘要列进复审需要关注。 */
export const QUIZS_IN_FLIGHT_NOTE = "quizs 停下时最后一个请求还在途、结果不明：这一档的并发名额可能留成已退出进程的 unknown_remote，之后的回合"
  + "会排队。" + QUIZS_RELEASE_HINT;
/** 第 213 轮：交候选之前问工作区隔离的只读探针（worktree-runner.exe --isolation-status --cwd）的时限（秒）；Quizs 自己等 5 秒。 */
export const QUIZS_ISOLATION_TIMEOUT = 30;
export const QUIZS_PROBE_UNRESTORED = "隔离探针报告工作区的隔离没有恢复（worktree-runner --isolation-status 退出码 %s）：工作区不能直接交出，先修复"
  + "（worktree-runner --repair-isolation）或核对它的完整性标签";
export const QUIZS_PROBE_UNKNOWN = "隔离探针没有给出结论（worktree-runner --isolation-status 退出码 %s）：看不出工作区的隔离有没有恢复，交出之前先核对"
  + "它的完整性标签";
/** 第 213 轮：摘要的备注：Quizs 的事件流没有命令原文，pi 摘要里按命令文字查的几项都是空的（见 QUIZS_COMMAND_EVIDENCE）。 */
export const QUIZS_DIGEST_NOTE = "Quizs 的事件流只记工具参数的摘要（command_evidence 是 digest_only）：可疑命令、临时路径、工作副本外路径与掩盖退出码"
  + "这几项都查不了，G2 只凭候选的范围与运行前后主仓库的指纹";

/** quizs_in_flight（第 213 轮）：Quizs 停下时最后一个请求还在途（摘要的 quizs.request_in_flight_at_end）。pi 的摘要总是 false。 */
export function quizsInFlight(summary: PyValue): boolean {
  const block = pyGet(summary, "quizs");
  return block instanceof Map && block.get("request_in_flight_at_end") === true;
}

/**
 * quizs_isolation_verdict（第 213 轮）：隔离探针（worktree-runner --isolation-status）输出的读法，照 Quizs 自己的 nativeWorktreeIsolation：
 * 逐行读到第一行读不出的为止，最后一条 isolation 说了算。它说 restored、退出码又是 0 才算恢复（restored）；说 restored 或 isolation_unrestored
 * 的其余情形是没恢复（unrestored）；没有这一条或状态不认得是没有结论（unknown：起不来、超时与 ISOLATION_STATE 错误都是这样）。
 */
export function quizsIsolationVerdict(code: number, out: string): string {
  let state: PyValue = null;
  for (const raw of out.split(LF)) {
    const line = raw.endsWith(CR) ? raw.slice(0, -1) : raw;
    if (!line) continue;
    let event: PyValue;
    try {
      event = loads(line);
    } catch (error) {
      if (error instanceof PyJsonError && error.kind !== "RecursionError") break; // 同 Quizs：读不出的一行之后都不算
      throw error;
    }
    if (event instanceof Map && event.get("type") === "isolation") state = event.get("state") ?? null;
  }
  if (state !== "restored" && state !== "isolation_unrestored") return "unknown";
  return code === 0 && state === "restored" ? "restored" : "unrestored";
}

/**
 * quizs_probe_isolation（第 213 轮，设计第 0 节最后一条）：事件流里没有 result（被杀、恢复收集）时工作区的隔离状态不明，交候选之前用这一轮
 * 的原生 runner 只读问一次（worktree-runner.exe --isolation-status --cwd <worktree>），按 quizsIsolationVerdict 读，结果记进摘要的
 * quizs.isolation（source probe）。没恢复与没有结论都记成问题，G1 不过。起进程之前就失败的不问。
 */
export async function quizsProbeIsolation(summary: PyDict, runInfo: PyValue, workDir: string): Promise<void> {
  const block = summary.get("quizs");
  const isolation = block instanceof Map ? (block.get("isolation") ?? null) : null;
  const command = pyGet(runInfo, "command");
  if (!(isolation instanceof Map) || isolation.get("state") !== "unknown" || pyTruthy(pyGet(runInfo, "spawn_error"))) return;
  if (!Array.isArray(command) || !command.slice(0, -1).includes("--worktree-runner")) return;
  const runner = command[command.indexOf("--worktree-runner") + 1];
  if (typeof runner !== "string") return;
  const [code, out] = await runCapture([runner, "--isolation-status", "--cwd", workDir], { timeout: QUIZS_ISOLATION_TIMEOUT });
  const state = quizsIsolationVerdict(code, out);
  (block as PyDict).set("isolation", record([["state", state], ["source", "probe"], ["exit_code", BigInt(code)]]));
  const problems = summary.get("problems") as string[];
  if (state === "unrestored") problems.push(QUIZS_PROBE_UNRESTORED.replace("%s", String(code)));
  else if (state === "unknown") problems.push(QUIZS_PROBE_UNKNOWN.replace("%s", String(code)));
  summary.set("ok", problems.length === 0);
}

/** quizs_summary_lines（第 213 轮）：摘要与复审骨架里 Quizs 一块的四行（退出与截止、思考档位与请求、退回与拒绝、隔离与在途）；pi 的摘要是空的。 */
export function quizsSummaryLines(summary: PyValue): string[] {
  const block = pyGet(summary, "quizs");
  if (!(block instanceof Map)) return [];
  const field = (table: PyDict, key: string): PyValue => table.get(key) ?? null;
  const shown = (value: PyValue, empty = "未记录"): string => (value === null ? empty : pyStrValue(value));
  const counted = (table: PyValue): string =>
    table instanceof Map && table.size > 0 ? [...table].map(([key, value]) => `${pyStrValue(key)} ${pyStrValue(value)}`).join("、") : "无";
  const yesNo = (value: PyValue): string => (pyTruthy(value) ? "是" : "否");
  const reason = pyTruthy(field(block, "reason")) ? `，${pyStrValue(field(block, "reason"))}` : "";
  const thinkingValue = field(block, "thinking");
  const thinking: PyDict = thinkingValue instanceof Map ? thinkingValue : new Map();
  const isolationValue = field(block, "isolation");
  const isolation: PyDict = isolationValue instanceof Map ? isolationValue : new Map();
  const probe = isolation.has("exit_code") ? `，探针退出码 ${pyStrValue(field(isolation, "exit_code"))}` : "";
  return [
    `- quizs：退出码 ${shown(field(block, "exit_code"))} · stop_reason ${shown(field(block, "stop_reason"))} · 错误 ${shown(field(block, "error_class"), "无")}${reason}` +
      ` · 取消来源 ${shown(field(block, "cancel_source"), "无")} · 到了截止：${yesNo(field(block, "deadline_reached"))}（截止 ${shown(field(block, "deadline_ms"))} 毫秒）`,
    `- quizs 的思考档位：要求 ${shown(field(thinking, "requested"))} · 映射 ${shown(field(thinking, "mapped"))} · 生效 ${shown(field(thinking, "effective"), "未回报")}` +
      ` · 物理请求 ${shown(field(block, "physical_attempts"))} 次 · 用量不明的请求 ${shown(field(block, "usage_unknown_attempts"))} 次`,
    `- quizs 的退回：被拒的调用 ${counted(field(block, "rejected_calls"))} · 执行报告 schema 退回 ${counted(field(block, "schema_rejections"))}` +
      ` · 格式退回 ${shown(field(block, "format_rejections"))} 次`,
    `- 工作区隔离：${shown(field(isolation, "state"))}（来源 ${shown(field(isolation, "source"))}${probe}）· 结束时请求在途：${yesNo(field(block, "request_in_flight_at_end"))}`,
  ];
}

/** quizs_summary_notes（第 213 轮）：摘要里 Quizs 的 [复审需要关注, 备注]：请求在途时的释放步骤；证据只有参数摘要的说明与 Quizs 当场退回执行报告
 *  的记录（quizs.warnings）。pi 的摘要两样都是空的。 */
export function quizsSummaryNotes(summary: PyValue): [string[], string[]] {
  const block = pyGet(summary, "quizs");
  if (!(block instanceof Map)) return [[], []];
  const listed = block.get("warnings");
  const warnings = Array.isArray(listed) ? listed : [];
  return [quizsInFlight(summary) ? [QUIZS_IN_FLIGHT_NOTE] : [], [QUIZS_DIGEST_NOTE, ...warnings.map((item) => pyStrValue(item))]];
}
