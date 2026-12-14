// 交差核对与工人环境（迁移第 ⑤d 片）：kit_hub.py 的 delivery_files、_file_sha256、DELIVERY_SHA256、role_schema、delivered_output、
// interface_problem、delivery_problem、worker_file_problem 与 worker_env。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { pyGet, pyItem, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyReadText } from "@themis/base/pyio";
import { type PyDict, type PyKey, type PyValue, loads } from "@themis/base/pyjson";
import { purePathStr } from "@themis/base/pypath";
import { globPaths } from "@themis/dispatcher/instruction";
import { childEnv } from "@themis/dispatcher/process-env";
import { comparePaths } from "./audit.ts";
import { LETTER_KEYS, WORKER_ENV_DROP } from "./constants.ts";
import { SCHEMA_DIR } from "./kernel.ts";
import { schemaErrors, schemaProblems } from "./schema.ts";

/** 交差 schema 文件清单。 */
export function deliveryFiles(): string[] {
  return [...globPaths(SCHEMA_DIR, ["*.json"]).sort(comparePaths)];
}

/** 文件内容的 sha256；读不到（OSError）是 null。 */
export function fileSha256(path: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

/** 本进程载入时交差工具各文件的哈希（第 90 轮）：起 pi 之前核对，被改过就不起。supervisor 换代重启时跟着换。 */
export const DELIVERY_SHA256: ReadonlyMap<string, string | null> = new Map(deliveryFiles().map((path) => [basename(path), fileSha256(path)]));

/** 一个岗位的交差 schema（schemas/<岗位>.json）。 */
export function roleSchema(role: string): PyDict {
  const path = purePathStr(SCHEMA_DIR, `${role}.json`);
  return loads(pyReadText(path)) as PyDict;
}

/** 给模型看的交差 schema（第 169 轮）：letter 的中文键换成 LETTER_KEYS 的英文名，描述前面加上中文栏目名。协调人的 letters 不换。 */
export function toolSchema(role: string): PyDict {
  const schema = roleSchema(role);
  const letter = pyGet(pyTruthy(pyGet(schema, "properties")) ? pyGet(schema, "properties") : new Map(), "letter");
  if (!(letter instanceof Map)) return schema;
  const english = new Map<PyKey, string>(LETTER_KEYS.map(([name, chinese]) => [chinese, name]));
  const properties: PyDict = new Map();
  const listed = pyGet(letter, "properties");
  for (const [key, sub] of (pyTruthy(listed) ? listed as PyDict : new Map<string, PyValue>()).entries()) {
    let value = sub;
    if (english.has(key)) {
      const description = pyGet(sub, "description");
      value = new Map(sub as PyDict);
      value.set("description", pyTruthy(description) ? `${key}：${pyStrValue(pyItem(sub, "description"))}` : key);
    }
    properties.set(english.get(key) ?? key, value);
  }
  letter.set("properties", properties);
  const required = pyGet(letter, "required");
  letter.set("required", (pyTruthy(required) ? required as PyValue[] : []).map((key) => english.get(key as string) ?? key));
  return schema;
}

/** 交上来的 letter 里认得的英文键换回中文栏目（第 169 轮）。同名的中文键已经在时不换，留给复核报“多了”；中文键照收。 */
export function chineseLetter(delivered: PyDict): PyDict {
  const letter = pyGet(delivered, "letter");
  if (!(letter instanceof Map)) return delivered;
  const chinese = new Map<PyKey, string>(LETTER_KEYS);
  const renamed: PyDict = new Map();
  for (const [key, value] of letter.entries()) {
    const target = chinese.get(key);
    renamed.set(target !== undefined && !letter.has(target) ? target : key, value);
  }
  const out: PyDict = new Map(delivered);
  out.set("letter", renamed);
  return out;
}

/** 没交上：退回过就写明几次与最后一次的原因，没退回过提示未通过 mail_send 交差。 */
export function noDeliveryProblem(_adapter: string, audit: PyValue): string {
  const listed = pyGet(audit, "deliver_refusals");
  const refusals = pyTruthy(listed) ? (listed as PyValue[]).length : 0;
  if (refusals) {
    const last = pyGet(audit, "deliver_last_refusal");
    return `这一回合交差被退回 ${refusals} 次，没有交上；最后一次退回的原因：${pyTruthy(last) ? pyStrValue(last) : "（没读到）"}`;
  }
  return "这一回合没有调用 mail_send 交差";
}

/**
 * 交差的回合输出内核按同一份 schema 复核一遍。交回（输出，问题）。
 */
export function deliveredOutput(role: string, delivered: PyValue, adapter = "quizs", audit: PyValue = null): [PyValue, string | null] {
  if (delivered === null) return [null, noDeliveryProblem(adapter, audit ?? new Map())];
  if (delivered instanceof Map) delivered = chineseLetter(delivered);
  const errors = schemaErrors(roleSchema(role), delivered);
  if (errors.length) return [null, `交付内容内核复核不过：${errors.slice(0, 8).join("；")}`];
  return [delivered, null];
}

export function interfaceProblem(_spec: PyValue, audit: PyValue, _result: PyValue): string | null {
  if (pyGet(audit, "delivered") === null && pyTruthy(pyGet(audit, "delivered_unreadable"))) {
    return `交差工具报了成功，内核读不到参数（${pyStrValue(pyItem(audit, "delivered_unreadable"))}）`;
  }
  return null;
}

/** 启动工人之前核对岗位 schema 存在、哈希与载入时一致、只用子集。 */
export function deliveryProblem(role: string): string | null {
  const problem = workerFileProblem(purePathStr(SCHEMA_DIR, `${role}.json`));
  if (problem) return problem;
  const problems = schemaProblems(roleSchema(role));
  return problems.length ? `交差 schema 用了内核复核不了的写法：${problems.join("；")}` : null;
}

/** 在工人进程里使用的内核文件（deliveryFiles）不在，或与本进程载入时的哈希不一致。 */
export function workerFileProblem(path: string): string | null {
  const now = fileSha256(path);
  if (now === null) return `交差 schema 文件不在：${path}，没有起这一回合`;
  const loaded = DELIVERY_SHA256.get(basename(path)) ?? null;
  if (now !== loaded) {
    return `交差 schema 文件被改过：${path}（载入时 ${pyStrValue(loaded).slice(0, 12)}，现在 ${now.slice(0, 12)}），没有起这一回合`;
  }
  return null;
}

/** 工人进程的环境：调度器的过滤之外，再去掉 TYPESAFE_API_KEY、THEMIS_DECISIONS_API_KEY 与宿主会话变量。 */
export function workerEnv(config: PyDict | null = null): Map<string, string> {
  const [env] = childEnv(config ?? new Map());
  for (const name of [...env.keys()]) {
    const upper = name.toUpperCase();
    if (upper === "TYPESAFE_API_KEY" || upper === "THEMIS_DECISIONS_API_KEY" || WORKER_ENV_DROP.includes(upper)) env.delete(name);
  }
  return env;
}
