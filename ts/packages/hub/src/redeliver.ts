// 第 241 轮（候选 #127）：当场重交的时间感。kit_hub.py 的 REDELIVER_LIMIT_SECONDS、REDELIVER_CLOCK、REDELIVER_TIMEOUT_LETTER、LAST_PLAN_CHARS、
// redelivery_limit、last_plan：重交那一回合的时限与提示里的剩余时间，重交又超时时写给站主的阻塞信里附的“最后的计划”。
import { nowMicros } from "@themis/base/clock";
import { readText } from "@themis/base/fsutil";
import { pyGet, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import type { PyValue } from "@themis/base/pyjson";
import { purePathStr } from "@themis/base/pypath";
import { codePoints, pyStrip } from "@themis/base/pyre";
import { readJsonOr } from "@themis/dispatcher/repo";
import { hubBindings } from "./bindings.ts";
import { QUIZS_TURN_PLAN } from "./constants.ts";
import type { Hub } from "./mailbox.ts";
import { snapshotPath } from "./prompt.ts";
import { effectiveSpec } from "./quizs.ts";

const LF = String.fromCharCode(10);

/** 当场重交那一回合的时限上限（秒）。12-04 00:28Z T098-2-contract 被当场退回之后来回想，用完 40 分钟回合时限，没交出也没交阻塞。 */
export const REDELIVER_LIMIT_SECONDS = 1200;
/** 提示里接在 REDELIVER_TEXT 后面的一段（分钟数、到点的 UTC 时刻）。 */
export const REDELIVER_CLOCK = `${LF}${LF}- 本回合剩余时间：%d 分钟（到 %s 为止）。要缩范围、改旧门禁、或者别的自己定不了的，先交阻塞，不要想到超时。`;
/** 当场重交的回合超时时写给站主的阻塞信：工人、回合号、停下的原因、第一次核验的原话、它最后的计划（state.md 的路径与末尾）。 */
export const REDELIVER_TIMEOUT_LETTER = "%s 在核验没过之后的当场重交里超时，阶段已标为 failed（回合 %s：%s）。内核没有再开回合：缩范围、改旧门禁这类"
  + `工人自己定不了的事，请站主在回复里写明怎么办。${LF}退回理由：%s${LF}它最后的计划（%s 的末尾）：${LF}%s`;
export const LAST_PLAN_CHARS = 800;

/**
 * kit_hub.redelivery_limit：当场重交那一回合的时限（秒）：名册时限、REDELIVER_LIMIT_SECONDS 与被退回那一回合的 live plan（回合目录里的
 * live-plan.json）的 turn_timeout_ms 三者最小的；读不出 live plan（pi 上的回合、文件不在、值不是正整数）时不算它。
 */
export function redeliveryLimit(hub: Hub, agent: string, turn: PyValue): number {
  const [spec] = effectiveSpec(agent, Math.floor(nowMicros() / 1_000_000), hub.root, hubBindings(hub.repo));
  const limit = Math.min(spec.timeout ?? 1800, REDELIVER_LIMIT_SECONDS);
  const dir = pyGet(turn, "turn_dir");
  const plan = pyTruthy(dir) ? readJsonOr(purePathStr(pyStrValue(dir), QUIZS_TURN_PLAN), null) : null;
  const planned = plan instanceof Map ? (plan.get("turn_timeout_ms") ?? null) : null;
  return typeof planned === "bigint" && planned > 0n ? Math.min(limit, Number(planned / 1000n)) : limit;
}

/** kit_hub.last_plan：这一阶段 state.md 相对仓库的路径与末尾 LAST_PLAN_CHARS 个字符（截断时从整行起）；没有 state.md 时写明。 */
export function lastPlan(hub: Hub, taskId: string): [string, string] {
  const path = purePathStr(hub.taskDir(taskId), "state.md");
  const points = codePoints(pyStrip(readText(path)));
  let tail = points.slice(-LAST_PLAN_CHARS).join("");
  if (points.length > LAST_PLAN_CHARS && tail.includes(LF)) tail = tail.slice(tail.indexOf(LF) + 1);
  return [snapshotPath(hub, path), tail || "（没有 state.md）"];
}
