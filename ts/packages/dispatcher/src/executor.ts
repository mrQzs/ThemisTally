// pi_dispatch 的执行模型判定（迁移第 ③c 片，配置中心用到的部分）：executor_class、allowed_executor_check、按合同版本的
// 执行模型记录（load_binding_record）、resolve_pi_command（不带 runtime 的那一种；带 runtime 时读本机文件，第 ④ 步再接）。
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { pyTruthy } from "@themis/base/pyfmt";
import { PyUnicodeDecodeError, pyDecodeUtf8, pyReadBytes, pyOSErrorType, PyOSError } from "@themis/base/pyio";
import { type PyDict, PyJsonError, type PyValue, loads } from "@themis/base/pyjson";
import { firstLinkComponent } from "@themis/base/pypath";
import { pyLstatStrerror } from "@themis/base/pyos";
import { pyEq } from "@themis/base/pyvalue";
import { secretLikePaths } from "@themis/base/secrets";
import { DispatchError } from "./repo.ts";

export const EXIT_DRIFT = 4;
export const DEFAULT_THINKING = "high";

/** 版本记录在冻结合同之后出的错（退出码 EXIT_DRIFT）。 */
export class BindingRecordError extends DispatchError {}

const isDict = (value: PyValue | undefined): value is PyDict => value instanceof Map;

/** role：写了 role；written：provider 与 model 都为真值；legacy：其余。 */
export function executorClass(raw: PyValue | undefined): "role" | "written" | "legacy" {
  if (!isDict(raw)) return "legacy";
  if (raw.has("role")) return "role";
  return pyTruthy(raw.get("provider") ?? null) && pyTruthy(raw.get("model") ?? null) ? "written" : "legacy";
}

/**
 * allowed_executors 的判定：列表为空或通过时 null；不在列表里 ["missing", null]；第一条匹配项固定的 thinking 与之不同
 * ["thinking", 固定的级别]。调用方先整份校验过配置，allowed_executors 是对象的列表。
 */
export function allowedExecutorCheck(config: PyDict, provider: PyValue, model: PyValue, thinking: PyValue): [string, PyValue] | null {
  const allowlist = config.get("allowed_executors") ?? null;
  if (!pyTruthy(allowlist)) return null;
  const hits = (Array.isArray(allowlist) ? allowlist : []).filter(
    (item): item is PyDict => isDict(item) && pyEq(item.get("provider") ?? null, provider) && pyEq(item.get("model") ?? null, model),
  );
  if (!hits.length) return ["missing", null];
  const pinned = (hits[0] as PyDict).get("thinking") ?? null;
  return pyTruthy(pinned) && !pyEq(pinned, thinking) ? ["thinking", pinned] : null;
}

export function bindingRecordRel(taskId: string, version: bigint): string {
  return `.agent/runs/${taskId}/binding-v${version}.json`;
}

/** 版本记录的必填字段（都是字符串）；active_preset、config_sha256 必须在，可以是 null。 */
const RECORD_FIELDS = ["role", "profile", "runtime", "adapter", "provider", "model", "thinking", "contract_json_sha256", "created_at", "created_by_attempt"];
const NULLABLE_FIELDS = ["active_preset", "config_sha256"];

/** 一个合同版本的执行模型记录：不存在是 null；经过链接、看不了、读不出、字段不全或有疑似凭据都抛 BindingRecordError。 */
export function loadBindingRecord(root: string, taskId: string, version: bigint): PyDict | null {
  const rel = bindingRecordRel(taskId, version);
  const link = firstLinkComponent(root, rel);
  if (link !== null) throw new BindingRecordError(`版本记录经过链接或 junction，不读取：${link}`, EXIT_DRIFT);
  const path = join(root, rel);
  try {
    lstatSync(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw new BindingRecordError(`版本记录看不了（${rel}：${pyLstatStrerror(error)}）；不能当作没有记录`, EXIT_DRIFT);
  }
  let data: PyValue;
  try {
    data = loads(pyDecodeUtf8(pyReadBytes(path)));
  } catch (error) {
    const name = error instanceof PyOSError ? pyOSErrorType(error) : error instanceof PyUnicodeDecodeError ? error.name : error instanceof PyJsonError && error.kind !== "RecursionError" ? error.kind : null;
    if (name === null) throw error;
    throw new BindingRecordError(`版本记录无效（${rel}）：${name}；确认后删除它，或出新版本合同`, EXIT_DRIFT);
  }
  if (
    !isDict(data) ||
    RECORD_FIELDS.some((key) => typeof data.get(key) !== "string") ||
    !NULLABLE_FIELDS.every((key) => data.has(key) && (data.get(key) === null || typeof data.get(key) === "string")) ||
    (data.has("account") && data.get("account") !== null && typeof data.get("account") !== "string")
  ) {
    throw new BindingRecordError(`版本记录无效（${rel}）：字段不全或类型不对；确认后删除它，或出新版本合同`, EXIT_DRIFT);
  }
  const secret = secretLikePaths(data);
  if (secret.length) throw new BindingRecordError(`版本记录无效（${rel}）：有疑似凭据（${secret.slice(0, 5).join("、")}）；确认后删除它，或出新版本合同`, EXIT_DRIFT);
  return data;
}
