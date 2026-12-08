// 第 ⑤c 片（迁移计划第 ⑤ 步）：回合审计。kit_hub.py 的 turn_cost_usd、jsonl_lines、stream_events、session_cut_short、
// claude_session_effort、claude_path_rule、audit_claude_stream、path_forms、pi_reach_problem、guard_config、audit_pi_stream、
// pi_supported_flags、pi_flags_problem。事件是 json.loads 读出来的任意值：取键、遍历、放进集合、排序都照 Python 的语义
// （不是字典时 .get 抛 AttributeError，放进集合的值不可散列时抛 TypeError），崩溃与 Python 同型；交回的字典键序与 Python 相同。
import { readText } from "@themis/base/fsutil";
import { jsonlLines } from "@themis/base/jsonl";
import { PyCrash, pyFloatOf, pyGet, pyItem, pyIter, pyRound, pyStrValue, pyTruthy, pyTypeName } from "@themis/base/pyfmt";
import { type PyDict, type PyKey, PyJsonError, type PyValue, loads } from "@themis/base/pyjson";
import { abspath, expanduser, normcase, purePathStr, pyResolve } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, pyLower, pySplit, pyStrip } from "@themis/base/pyre";
import { pyEq } from "@themis/base/pyvalue";
import { PyKeyedDict, hashKey } from "@themis/base/pyset";
import { globPaths } from "@themis/dispatcher/instruction";

const BS = String.fromCharCode(92);
const WIN = process.platform === "win32";
const SEP = WIN ? BS : "/";
const UNREADABLE_KINDS = new Set(["ValueError", "JSONDecodeError", "RecursionError"]);

export const CLAUDE_USAGE_KEYS: readonly (readonly [string, string])[] = [
  ["input", "input_tokens"], ["cacheRead", "cache_read_input_tokens"], ["cacheWrite", "cache_creation_input_tokens"], ["output", "output_tokens"],
];

export function claudeUsage(result: PyDict): PyDict | null {
  const usage = pyGet(result, "usage");
  if (!(usage instanceof Map)) return null;
  const counts = CLAUDE_USAGE_KEYS.map(([key, name]): [string, PyValue] => [key, usage.get(name) ?? null]);
  const isInt = (value: PyValue): value is bigint => typeof value === "bigint";
  if (!isInt(counts[0]?.[1] ?? null) || !isInt(counts[3]?.[1] ?? null)) return null;
  return new Map<PyKey, PyValue>(counts.map(([key, value]) => [key, isInt(value) ? value : 0n]));
}

export function turnCostUsd(adapter: string, session: PyValue, reported: PyValue): [number | null, number | null] {
  if (reported === null) return [null, null];
  const total = pyFloatOf(reported);
  if (adapter !== "claude") return [total, null];
  const previous = pyGet(session, "cost_usd_total");
  if (previous === null || total < pyFloatOf(previous)) return [total, total];
  return [pyRound(total - pyFloatOf(previous), 6) as number, total];
}

export function* eachEvent(lines: readonly string[], counter: { unreadable: number }): Generator<PyDict> {
  for (const raw of lines) {
    const line = pyStrip(raw);
    if (!line) continue;
    let event: PyValue | undefined;
    try {
      event = loads(line);
    } catch (error) {
      if (!(error instanceof PyJsonError && UNREADABLE_KINDS.has(error.kind))) throw error;
    }
    if (event instanceof Map) yield event;
    else counter.unreadable += 1;
  }
}

export function streamEvents(lines: readonly string[]): [PyDict[], number] {
  const counter = { unreadable: 0 };
  return [[...eachEvent(lines, counter)], counter.unreadable];
}

export function sessionCutShort(hubRoot: string, agent: string, _adapter: string, sessionId: string): boolean {
  const paths = globPaths(purePathStr(hubRoot, "sessions", agent), [`*_${sessionId}.jsonl`]);
  const last = paths.sort(comparePaths).at(-1);
  if (last === undefined) return false;
  const lines = jsonlLines(readText(last)).filter((line) => pyStrip(line));
  if (lines.length && !streamEvents(lines.slice(-1))[0].length) return true;
  let entry: PyDict | undefined;
  for (const event of eachEvent(lines, { unreadable: 0 })) if (pyEq(pyGet(event, "type"), "message")) entry = event;
  if (entry === undefined) return false;
  const message = or(pyGet(entry, "message"), new Map());
  return pyEq(pyGet(message, "role"), "assistant") && pyEq(pyGet(message, "stopReason"), "toolUse");
}

export function refusalReason(text: string): string {
  return codePoints(pySplit(text.split("Received arguments")[0] ?? "").join(" ")).slice(0, 400).join("");
}

export function pathForms(path: string): string[] {
  const text = pyResolve(purePathStr(path));
  const forms = new Set([pyLower(text), pyLower(text.split(BS).join("/"))]);
  const chars = codePoints(text);
  if (chars.length > 2 && chars[1] === ":") forms.add(pyLower(`/${chars[0]}${chars.slice(2).join("").split(BS).join("/")}`));
  return [...forms].sort((a, b) => codePoints(b).length - codePoints(a).length || cmpCodePoints(a, b));
}

function or(value: PyValue, fallback: PyValue): PyValue {
  return pyTruthy(value) ? value : fallback;
}

export function comparePaths(a: string, b: string): number {
  const parts = (path: string): string[] => (WIN ? pyLower(path) : path).split(SEP);
  const left = parts(a);
  const right = parts(b);
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const order = cmpCodePoints(left[index] as string, right[index] as string);
    if (order) return order;
  }
  return left.length - right.length;
}

export function stripChars(text: string, chars: string): string {
  return stripRight(stripLeft(text, chars), chars);
}

function stripLeft(text: string, chars: string): string {
  let start = 0;
  while (start < text.length && chars.includes(text[start] as string)) start += 1;
  return text.slice(start);
}

function stripRight(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1] as string)) end -= 1;
  return text.slice(0, end);
}

export function pyDictOf(value: PyValue): PyKeyedDict {
  const out = new PyKeyedDict();
  if (value instanceof Map) {
    for (const [key, item] of value) out.set(key, item);
    return out;
  }
  pyIter(value).forEach((item, index) => {
    let pair: PyValue[];
    if (Array.isArray(item)) pair = item;
    else if (typeof item === "string") pair = codePoints(item);
    else if (item instanceof Map) pair = [...item.keys()] as PyValue[];
    else throw new PyCrash("TypeError", `cannot convert dictionary update sequence element #${index} to a sequence`);
    if (pair.length !== 2) throw new PyCrash("ValueError", `dictionary update sequence element #${index} has length ${pair.length}; 2 is required`);
    const [key, item2] = pair as [PyValue, PyValue];
    if (Array.isArray(key) || key instanceof Map) hashKey(key);
    out.set(key as PyKey, item2);
  });
  return out;
}

void abspath;
void expanduser;
void normcase;

