// 服务起的每一个内核子进程的环境（Step ⑥）：去掉 TYPESAFE_API_KEY 与 Python 注入环境变量，
// 设 CODEKIT_ACTOR=user-ui，Windows 上补 NoDefaultCurrentDirectoryInExePath=1。
/** 决策 API 的 key：名字大写后等于这两项之一的一律去掉（与路由无关）。 */
export const DECISION_API_KEY = "TYPESAFE_API_KEY";
export const THEMIS_DECISIONS_API_KEY = "THEMIS_DECISIONS_API_KEY";
const DECISION_API_KEYS = new Set([DECISION_API_KEY, THEMIS_DECISIONS_API_KEY]);
/** 服务起的子进程自报的身份（内核的 actor）。 */
export const KERNEL_ACTOR = "user-ui";
/** Windows 上 PATH 查找不碰当前目录（内核的 kernel_env 也保留它）。 */
export const NO_CWD_IN_PATH = "NoDefaultCurrentDirectoryInExePath";

const PYTHON_ENV_PREFIXES = ["PYTHON", "PYTEST_"] as const;
const PYTHON_ENV_EXACT = new Set(["VIRTUAL_ENV", "CONDA_PREFIX"]);

function isStrippedEnv(name: string): boolean {
  const upper = name.toUpperCase();
  if (DECISION_API_KEYS.has(upper)) return true;
  if (PYTHON_ENV_EXACT.has(upper)) return true;
  return PYTHON_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix));
}

/** 一份环境（按插入次序的条目表）：排序、去 key、补三项之后的成品。 */
export type EnvEntries = readonly (readonly [string, string])[];

/** 按名字排序（码点次序，稳定）：环境块的次序由它定，同名不同大小写的变量谁留由 base 的 environmentBlock 收拢。 */
export function sortEnv(entries: EnvEntries): EnvEntries {
  return [...entries].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
}

/** 设置或替换一个变量（保持其余条目的相对次序）。 */
function withVar(entries: EnvEntries, name: string, value: string): EnvEntries {
  const out = entries.filter(([key]) => key !== name);
  out.push([name, value]);
  return sortEnv(out);
}

/** 有没有这个变量（按名字完全相等）。 */
function hasVar(entries: EnvEntries, name: string): boolean {
  return entries.some(([key]) => key === name);
}

/**
 * 内核子进程的环境：从 source（缺省 process.env）复制全部变量，去掉决策 API 的 key 与 Python 环境变量，
 * 再设 CODEKIT_ACTOR 与 NoDefaultCurrentDirectoryInExePath。
 */
export function kernelEnv(source: NodeJS.ProcessEnv = process.env): EnvEntries {
  const kept: (readonly [string, string])[] = [];
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (isStrippedEnv(name)) continue;
    kept.push([name, value]);
  }
  let entries = sortEnv(kept);
  entries = withVar(entries, "CODEKIT_ACTOR", KERNEL_ACTOR);
  if (!hasVar(entries, NO_CWD_IN_PATH)) entries = withVar(entries, NO_CWD_IN_PATH, "1");
  return entries;
}
