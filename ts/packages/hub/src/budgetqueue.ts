// 站主追加预算排队（第 242 轮，候选 #130）的待办文件：kit_hub.py 的 BUDGET_QUEUE_FILE、budget_queue_path、read_budget_queue、void_budget_queue。
// 排上与取走（queueBudget、takeBudgetQueue）要用 ownerBudget，在 commands.ts；这里只放引擎结项时也要用的几样（engine.ts 不引 commands.ts）。
import { unlinkSync } from "node:fs";
import { readText } from "@themis/base/fsutil";
import { pyCaught } from "@themis/base/pyexc";
import { pyGet, pyStrValue } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { purePathStr } from "@themis/base/pypath";
import type { Hub } from "./mailbox.ts";

/** 待办在主任务目录（tasks/<主任务>/）下的文件名。 */
export const BUDGET_QUEUE_FILE = "budget-queue.json";

export function budgetQueuePath(hub: Hub, task: string): string {
  return purePathStr(hub.taskDir(task), BUDGET_QUEUE_FILE);
}

/** 主任务的待办（排队的预算追加）；没有、读不出、不是对象都是 null。 */
export function readBudgetQueue(hub: Hub, task: string): PyDict | null {
  let data: PyValue;
  try {
    data = loads(readText(budgetQueuePath(hub, task)) || "null");
  } catch (error) {
    if (!pyCaught(error, ["ValueError"])) throw error;
    return null;
  }
  return data instanceof Map ? data : null;
}

/** 主任务结项或被停止时待办作废：删掉、记 budget.queue_voided，交回写进结项信（或命令输出）的一句；没有待办是 null。 */
export async function voidBudgetQueue(hub: Hub, task: string, why: string): Promise<string | null> {
  const record = readBudgetQueue(hub, task);
  if (record === null) return null;
  unlinkSync(budgetQueuePath(hub, task));
  await hub.appendEvent("budget.queue_voided", [["task", task], ["attempts", pyGet(record, "attempts")], ["queued_at", pyGet(record, "at")], ["why", why]]);
  return `站主排队的预算追加（${pyStrValue(pyGet(record, "at"))} 排的，到 ${pyStrValue(pyGet(record, "attempts"))} 次）作废：${why}`;
}
