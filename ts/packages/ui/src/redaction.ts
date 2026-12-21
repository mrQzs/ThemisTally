// 二道脱敏的白名单（桌面端设计第 7 版 §5.3、D07）：响应先过 redactJson，再按路由登记的白名单做约束校验——
// 白名单只放名字与来源这类可枚举的形状，绝不放凭据值。约束不成立的值换成 <redacted>（base 的 redactJson 语义：
// 路径最后一段上的校验函数作用在该路径的值上，命中白名单的值不再按敏感键遮）。file 路由（证据）不登记任何白名单。
import { type PyValue } from "@themis/base/pyjson";
import { type AllowList, allowEnum, allowEnvName, allowId, redactSecrets, tokenShaped } from "@themis/base/secrets";

/** 内核的 SOURCES（codekit/secrets.py）：凭据的来源。 */
export const SOURCE_ENUM = allowEnum("env", "credential_store", "file", "none");
/** 内核的 STORE_MODES（codekit/secrets.py）：凭据的存放方式。 */
export const STORE_MODE_ENUM = allowEnum("system", "file", "off");
/** 系统后端的名字（codekit/secrets.py）：windows-credential-manager 与 file；没有系统后端时是 null。 */
export const SYSTEM_BACKEND_ENUM = allowEnum("windows-credential-manager", "file", null);
/** 岗位绑定用的适配器名（TS 在 ts/packages/config/src/roles-check.ts）：
 * 四个现役载体，runtime.add 的 ADAPTERS 也是这四个（ts/packages/ui/src/writeroutes.ts）；runtime 没登记时内核给 null，枚举带上 null 才放行。 */
const HUB_ADAPTER_ENUM = allowEnum("claude-code", "codex", "opencode", "quizs", null);
/** 岗位绑定用的思考档位（scripts/pi_dispatch.py 的 FALLBACK_THINKING_LEVELS）：七个取值；可空，枚举带上 null。 */
const HUB_THINKING_ENUM = allowEnum("off", "minimal", "low", "medium", "high", "xhigh", "max", null);

/** 允许 null 的 id：内核没配的岗位，profile 与 runtime 就是 null（base 的 allowId 不放行 null）。 */
export function allowNullableId(value: PyValue): boolean {
  return value === null || allowId(value);
}

/** 订阅账号 id：^[a-z0-9][a-z0-9_.-]{0,95}$ 且不像凭据。 */
export function allowAccountId(value: PyValue): boolean {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_.-]{0,95}$/u.test(value) && !tokenShaped(value);
}

/** 可空的订阅账号 id。 */
export function allowNullableAccountId(value: PyValue): boolean {
  return value === null || allowAccountId(value);
}

/** 岗位绑定的 provider/model 名：null 放行；否则是字符串，过这个正则且不像凭据（比 allowPreviewName 宽，带 @ 与 +）。 */
export function allowBindingName(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  return /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/u.test(value) && !tokenShaped(value);
}

/** used_by 的形状：键恰好是 {kind} 或 {kind, id}；kind 只认 profile 与 decisions，有 id 时过 allowId。 */
export function usedByShape(value: PyValue): boolean {
  if (!(value instanceof Map)) return false;
  const keys = [...value.keys()];
  const kind = value.get("kind");
  if (kind !== "profile" && kind !== "decisions") return false;
  if (keys.length === 1) return keys[0] === "kind";
  if (keys.length === 2) return keys.includes("kind") && keys.includes("id") && allowId(value.get("id") ?? null);
  return false;
}

/** 决策模型名（scripts/codekit/decisions.py:497）：内核的 model 正则，且不像凭据。 */
export function allowDecisionModel(value: PyValue): boolean {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/~-]{0,99}$/u.test(value) && !tokenShaped(value);
}

/** 决策端点（scripts/codekit/decisions.py:445–456）：https 主机或回环地址的 http，不带路径、查询串与用户名。 */
export function allowDecisionBaseUrl(value: PyValue): boolean {
  if (typeof value !== "string" || tokenShaped(value)) return false;
  try {
    const parsed = new URL(value);
    const loopback = ["127.0.0.1", "::1", "[::1]", "localhost"].includes(parsed.hostname);
    return (parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback))
      && parsed.username === "" && parsed.password === "" && parsed.search === "" && parsed.hash === ""
      && (parsed.pathname === "" || parsed.pathname === "/") && parsed.port !== "0";
  } catch {
    return false;
  }
}

/**
 * /config 的白名单（config show --json）：环境变量名与枚举照旧；末尾九条放行 decisions 摘要。
 * 取值出处依次是 scripts/codekit/decisions.py 的 MODES、MODES、settings_from_config 的 reason、
 * marker_present、model 正则、_check_base_url、POINTS、describe_decisions 的 battery_lock，以及
 * scripts/kit_config.py 的 _decisions_summary 返回的 error 原文。decisions.secret.file_dir 故意不登记。
 */
export const CONFIG_ALLOW: AllowList = [
  [["decisions", "env_var_name"], allowEnvName],
  [["decisions", "secret", "name"], allowEnvName],
  [["decisions", "secret", "source"], SOURCE_ENUM],
  [["decisions", "secret", "store_mode"], STORE_MODE_ENUM],
  [["decisions", "secret", "system_backend"], SYSTEM_BACKEND_ENUM],
  [["keys", "[key=env_remove]", "value", "*"], allowEnvName],
  [["keys", "[key=env_keep]", "value", "*"], allowEnvName],
  [["keys", "[key=decisions]", "value", "api_key_env"], allowEnvName],
  [["decisions", "mode"], allowEnum("off", "shadow", "on")],
  [["decisions", "configured_mode"], allowEnum("off", "shadow", "on")],
  [["decisions", "reason"], allowEnum("not_configured", "configured_off", "configured", "marker", "plugin_disabled", "permission_missing", "plugin_missing")],
  [["decisions", "marker_present"], allowEnum(true, false)],
  [["decisions", "model"], allowDecisionModel],
  [["decisions", "base_url"], allowDecisionBaseUrl],
  [["decisions", "points", "*"], allowEnum("report-screen", "mutation-equivalence", "run-health")],
  [["decisions", "battery_lock"], allowEnum("ok", "drift", "link", null)],
  [["decisions", "error"], allowPreviewText],
];

/** /profiles 的白名单：每个 profile 的 credential_env 里的环境变量名与可选的订阅账号 id。 */
export const PROFILES_ALLOW: AllowList = [
  [["profiles", "*", "credential_env", "*"], allowEnvName],
  [["profiles", "*", "account"], allowNullableAccountId],
];

/** 合成的 /secrets 的白名单：名字、来源与 used_by（kind/id）。 */
export const SECRETS_ALLOW: AllowList = [
  [["secrets", "*", "name"], allowEnvName],
  [["secrets", "*", "source"], SOURCE_ENUM],
  [["secrets", "*", "store_mode"], STORE_MODE_ENUM],
  [["secrets", "*", "system_backend"], SYSTEM_BACKEND_ENUM],
  [["secrets", "*", "used_by", "*"], usedByShape],
];

/** /secrets/<name> 的白名单（config secret check 的一行 JSON；file_dir 不登记，服务也不把它放进 data）。 */
export const SECRET_SHOW_ALLOW: AllowList = [
  [["name"], allowEnvName],
  [["source"], SOURCE_ENUM],
  [["store_mode"], STORE_MODE_ENUM],
  [["system_backend"], SYSTEM_BACKEND_ENUM],
];

/** 证据（file 路由）不登记任何白名单：data 原样过 redactJson。 */
export const EVIDENCE_ALLOW: AllowList | undefined = undefined;

/** 预览里绑定字段的名字形状：null 或 1 到 200 个码点、只含 A-Za-z0-9._:/@+-、且不像凭据（tokenShaped 为假）。 */
const PREVIEW_NAME_RE = /^[A-Za-z0-9._:/@+-]{1,200}$/u;
export function allowPreviewName(value: PyValue): boolean {
  if (value === null) return true; // 绑定原来就没有（before 里的 null）
  if (typeof value !== "string") return false;
  return PREVIEW_NAME_RE.test(value) && !tokenShaped(value);
}

/** 预览里的自由文字：字符串，且本来就不像凭据（过 redactSecrets 原样不变才放行）。 */
export function allowPreviewText(value: PyValue): boolean {
  return typeof value === "string" && redactSecrets(value) === value;
}

/** 正文 sha256 的前 12 位（scripts/kit_roles.py 的 _hub_reply_preview 给出 sha256_12）：只收 12 位小写十六进制的字符串，不放行 null。 */
export function allowSha256_12(value: PyValue): boolean {
  return typeof value === "string" && /^[0-9a-f]{12}$/u.test(value);
}

/**
 * 七端岗位每一回合拿到了什么（scripts/kit_roles.py 的 _hub_turn 与 _hub_last_turn，r3 T047 片一）：内核在每行加
 * turn 与 last_turn 两个对象——turn 是 {timeout_seconds, tools, budgets}（budgets 只在载体是 quizs 的岗位有，
 * 抄 QUIZS_TURN_BUDGETS/QUIZS_VIEW_BUDGETS；不在 HUB_TURN_LIMITS 的岗位整项是 null）；last_turn 从信箱
 * .agent/mailbox/turns/<工人>/<回合>/result.json 读最近一回合（scripts/kit_hub.py:2724-2731 的字段），没有信箱、
 * 没跑完过或读不出时整项是 null。下面四个校验器与 HUB_ROLES_ALLOW 末尾的 15 条路径放行这些值；turn、
 * last_turn、turn.budgets、last_turn.thinking 四层对象本身不登记（T031 只认其下的叶子路径）。
 */

/** 非负整数：null 放行；bigint 与 number 都接（pyjson 把大整数解析成 bigint），number 要是整数且不小于 0。
 * 用于 turn 的 timeout_seconds 与 budgets 的五项字节/次数（scripts/kit_roles.py 的 _hub_turn）。 */
export function allowNonNegativeInt(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value === "bigint") return value >= 0n;
  if (typeof value !== "number") return false;
  return Number.isInteger(value) && value >= 0;
}

/** 工具名：字母开头、字母数字与 -_ 至多 64 个，可带一段括号参数（如 Bash(npm view:*)）；且不像凭据（tokenShaped 为假）。
 * 照 scripts/kit_roles.py 的 HUB_TURN_LIMITS 里各岗位的工具名单（read/grep/find/ls/edit/write/bash 与 Claude 的
 * Read/Grep/Glob、Bash(npm view:*)）。 */
export function allowToolName(value: PyValue): boolean {
  if (typeof value !== "string") return false;
  return /^[A-Za-z][A-Za-z0-9_-]{0,63}(\([^()\r\n]{1,128}\))?$/u.test(value) && !tokenShaped(value);
}

/** 秒级 ISO 8601 UTC 时刻：null 放行；形如 2026-11-15T08:00:00Z，Z 与 +00:00 两种结尾、不带毫秒
 * （scripts/kit_hub.py 的 utc_now() 是秒级）。 */
export function allowIsoSecondUtc(value: PyValue): boolean {
  return value === null || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|\+00:00)$/u.test(value));
}

/** 生效档位：null 放行；否则按逗号拆开，每段 trim 后非空且都在七个档位里。审核端的生效档位可能是逗号连起来的
 * 多个（scripts/kit_hub.py:2683 把 effective_levels 用 , 连起来），逐段校验。 */
const EFFORT_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
export function allowEffortLevels(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  return value.split(",").every((part) => {
    const level = part.trim();
    return level !== "" && EFFORT_LEVELS.has(level);
  });
}

/**
 * /hub/roles 的白名单（config hub show --json 的 {"posts":[…]}）：逐字段登记六个岗位的一行行字段。岗位六个名字抄
 * scripts/kit_roles.py 的 HUB_POST_ADAPTERS（TS 一份在 ts/packages/config/src/roles-check.ts）；适配器名抄同一处的
 * HUB_POST_ADAPTERS 与 ADAPTERS。内核会给 null 的字段（adapter/provider/model/thinking/profile/runtime 及其 fallback 下
 * 同名）校验函数一律接受 null——base 的 allowId 不接受 null、allowEnum 只有把 null 列进 choices 才放行 null，而
 * redactJsonAllowing 命中路径照样拿值调校验函数、不合格就换成 <redacted>。fallback 本身（对象或 null）不登记；内核没给的键
 * （缺省行 coordinator 的 fallback 只有四个键）路径不命中，值照 redactJson 的默认口径走。
 *
 * T047 片一在末尾追加 15 条：turn 的 timeout_seconds、tools 逐个元素、budgets 五项，last_turn 的 at、adapter、
 * models 逐个元素、profile、thinking 三项与 fallback。last_turn.fallback 是退回替补的原因文字，可能带本机路径
 * （scripts/kit_hub.py:2145 的「读不出资格证书 %s」），照 allowNullablePreviewText 放行——界面截断显示、title 给全文。
 */
export const HUB_ROLES_ALLOW: AllowList = [
  [["posts", "*", "post"], allowEnum("coordinator", "planner", "contract", "gate", "audit", "exec")],
  [["posts", "*", "source"], allowEnum("default", "config")],
  [["posts", "*", "allowed_adapters", "*"], HUB_ADAPTER_ENUM],
  [["posts", "*", "adapter"], HUB_ADAPTER_ENUM],
  [["posts", "*", "provider"], allowBindingName],
  [["posts", "*", "model"], allowBindingName],
  [["posts", "*", "thinking"], HUB_THINKING_ENUM],
  [["posts", "*", "profile"], allowNullableId],
  [["posts", "*", "runtime"], allowNullableId],
  [["posts", "*", "fallback", "adapter"], HUB_ADAPTER_ENUM],
  [["posts", "*", "fallback", "provider"], allowBindingName],
  [["posts", "*", "fallback", "model"], allowBindingName],
  [["posts", "*", "fallback", "thinking"], HUB_THINKING_ENUM],
  [["posts", "*", "fallback", "profile"], allowNullableId],
  [["posts", "*", "fallback", "runtime"], allowNullableId],
  [["posts", "*", "turn", "timeout_seconds"], allowNonNegativeInt],
  [["posts", "*", "turn", "tools", "*"], allowToolName],
  [["posts", "*", "turn", "budgets", "max_requests"], allowNonNegativeInt],
  [["posts", "*", "turn", "budgets", "max_tool_calls"], allowNonNegativeInt],
  [["posts", "*", "turn", "budgets", "max_input_bytes"], allowNonNegativeInt],
  [["posts", "*", "turn", "budgets", "max_response_bytes"], allowNonNegativeInt],
  [["posts", "*", "turn", "budgets", "max_object_bytes"], allowNonNegativeInt],
  [["posts", "*", "last_turn", "at"], allowIsoSecondUtc],
  [["posts", "*", "last_turn", "adapter"], HUB_ADAPTER_ENUM],
  [["posts", "*", "last_turn", "models", "*"], allowBindingName],
  [["posts", "*", "last_turn", "profile"], allowNullableId],
  [["posts", "*", "last_turn", "thinking", "requested"], HUB_THINKING_ENUM],
  [["posts", "*", "last_turn", "thinking", "mapped"], HUB_THINKING_ENUM],
  [["posts", "*", "last_turn", "thinking", "effective"], allowEffortLevels],
  [["posts", "*", "last_turn", "fallback"], allowNullablePreviewText],
];

/**
 * /hub/status 的白名单（config hub status --json 的 {"schema_version", "tasks":[…], "unread":{…}}）：内核只给这几个短字段
 * （scripts/kit_roles.py 的 HUB_TASK_FIELDS 与 HUB_STAGE_FIELDS：主任务的 task/slug/title/status/created_at，九个阶段的
 * status/last_letter/assigned_at/delivered_at/paused_at），阶段的 note、fields、owner_text 与主任务里的自由文本、路径都不给，
 * 所以白名单能逐字段钉死。取值出处：schema_version 是 scripts/kit_roles.py 的 HUB_STATUS_SCHEMA；九个阶段与六个工人是同一处的
 * HUB_STAGES；主任务与阶段的 status 是 scripts/kit_hub.py 的阶段状态；last_letter 是 kit_hub.py:78 的 WORKER_TYPES（工人信的
 * 六种话）；八个未读收件人是 kit_roles.py 的 HUB_RECIPIENTS。阶段与工人都是常量，stage 与 worker 的枚举不带 null。
 */
export const HUB_STATUS_ALLOW: AllowList = [
  [["schema_version"], allowEnum("hub-status.v1")],
  [["tasks", "*", "task"], allowHubTaskId],
  [["tasks", "*", "slug"], allowHubSlug],
  [["tasks", "*", "title"], allowNullablePreviewText],
  [["tasks", "*", "status"], allowEnum("active", "blocked", "done", "stopped", null)],
  [["tasks", "*", "created_at"], allowIsoSecondUtc],
  [["tasks", "*", "stages", "*", "stage"], allowEnum("1-plan", "2-contract", "3-gate-pre", "3j-jev", "4-audit-pre", "5-exec", "6-gate-post", "6j-jev", "7-audit-post")],
  [["tasks", "*", "stages", "*", "worker"], allowEnum("planner-opus", "contract-glm", "gate-sonnet", "jev-judge", "audit-sonnet", "exec-step")],
  [["tasks", "*", "stages", "*", "status"], allowEnum("idle", "assigned", "delivered", "failed", "paused", null)],
  [["tasks", "*", "stages", "*", "last_letter"], allowEnum("交付", "返工完成", "提问", "阻塞", "交接", "进度", null)],
  [["tasks", "*", "stages", "*", "assigned_at"], allowIsoSecondUtc],
  [["tasks", "*", "stages", "*", "delivered_at"], allowIsoSecondUtc],
  [["tasks", "*", "stages", "*", "paused_at"], allowIsoSecondUtc],
  [["unread", "womovie-c8"], allowNonNegativeInt],
  [["unread", "planner-opus"], allowNonNegativeInt],
  [["unread", "contract-glm"], allowNonNegativeInt],
  [["unread", "gate-sonnet"], allowNonNegativeInt],
  [["unread", "audit-sonnet"], allowNonNegativeInt],
  [["unread", "exec-step"], allowNonNegativeInt],
  [["unread", "jev-judge"], allowNonNegativeInt],
  [["unread", "站主"], allowNonNegativeInt],
];

/** 主任务号：null 放行；否则 T 加 3 到 6 位 ASCII 数字（scripts/kit_roles.py 的 HUB_TASK_RE：^T[0-9]{3,6}$）。 */
export function allowHubTaskId(value: PyValue): boolean {
  if (value === null) return true;
  return typeof value === "string" && /^T[0-9]{3,6}$/u.test(value);
}

/** 主任务的 slug：null 放行；否则小写字母数字与 - 开头、至多 41 个字符，且不像凭据（照 allowBindingName 的 tokenShaped 用法）。 */
export function allowHubSlug(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  return /^[a-z0-9][a-z0-9-]{0,40}$/u.test(value) && !tokenShaped(value);
}

/**
 * Quizs 的思考档位（scripts/kit_roles.py 的 Quizs 段与站主核实的 Quizs providers 输出形状）：六个取值。 */
export const QUIZS_THINKING_ENUM = allowEnum("off", "low", "medium", "high", "xhigh", "max");
/** Quizs 的计费方式（站主核实的 Quizs providers 输出形状）：三个取值。 */
export const QUIZS_BILLING_ENUM = allowEnum("none_test_only", "step_plan_credits", "deepseek_prepaid_balance");
/** live 一套的来源（scripts/kit_roles.py 的 _quizs_live_sets）：信箱目录下的与三个环境变量给的那一套。 */
export const QUIZS_LIVE_SOURCE_ENUM = allowEnum("mailbox", "env");
/** live status 的 state（scripts/kit_roles.py 的 QUIZS_LIVE_STATES）：五个取值。 */
export const QUIZS_LIVE_STATE_ENUM = allowEnum("ready", "expired", "build_mismatch", "invalid", "missing");
/** live status 的 missing 里的文件名（scripts/kit_roles.py 的 QUIZS_LIVE_NAMES）：三个名字。 */
export const QUIZS_LIVE_FILE_ENUM = allowEnum("plan.json", "profile.json", "qualification.json");

/** live 的逐套 problem：null 放行（那一套没有问题）；否则沿用 allowPreviewText 的口径（本来就不像凭据的自由文字）。 */
export function allowNullablePreviewText(value: PyValue): boolean {
  return value === null || allowPreviewText(value);
}

/** live 的证书到期毫秒：null 放行；bigint 与 number 都接（pyjson 把大整数解析成 bigint），number 要是整数且不小于 0。 */
export function allowNonNegativeMs(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value === "bigint") return value >= 0n;
  if (typeof value !== "number") return false;
  return Number.isInteger(value) && value >= 0;
}

/** 带毫秒的 ISO 8601 UTC 字符串：null 放行；形如 2026-11-14T08:00:00.000Z，Z 与 +00:00 两种结尾、三位毫秒。 */
const ISO_MS_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|\+00:00)$/u;
export function allowIsoMsUtc(value: PyValue): boolean {
  return value === null || (typeof value === "string" && ISO_MS_UTC_RE.test(value));
}

/**
 * /quizs/providers 的白名单（config quizs providers --json 的 {"build_id": …, "providers": […]}）：逐字段只放四个能显示的
 * 字段——提供方与模型（名字形状，内核会给 null）用 allowBindingName，思考档位与计费方式过枚举；取值抄自
 * scripts/kit_roles.py 的 Quizs 段与站主核实的 Quizs 输出形状。build_id、id、credential_*、*_tokens 一类键不登记，照
 * redactJson 的默认口径走（键名像凭据的一律 <redacted>）。
 */
export const QUIZS_PROVIDERS_ALLOW: AllowList = [
  [["providers", "*", "provider"], allowBindingName],
  [["providers", "*", "model"], allowBindingName],
  [["providers", "*", "thinking", "*"], QUIZS_THINKING_ENUM],
  [["providers", "*", "billing"], QUIZS_BILLING_ENUM],
];

/**
 * /quizs/live 的白名单（config quizs live --json 的 {"live": […]}）：每一套的来源、提供方、逐套 problem，以及 status 的
 * problem、state、missing、证书到期毫秒与 profile 的 valid_until；取值抄自 scripts/kit_roles.py 的 QUIZS_LIVE_* 与站主
 * 核实的 live 输出形状。live_dir、plan.*、implementation_digest、capabilities 不登记，照默认口径走。
 */
export const QUIZS_LIVE_ALLOW: AllowList = [
  [["live", "*", "source"], QUIZS_LIVE_SOURCE_ENUM],
  [["live", "*", "provider"], allowBindingName],
  [["live", "*", "problem"], allowNullablePreviewText],
  [["live", "*", "status", "problem"], allowNullablePreviewText],
  [["live", "*", "status", "state"], QUIZS_LIVE_STATE_ENUM],
  [["live", "*", "status", "missing", "*"], QUIZS_LIVE_FILE_ENUM],
  [["live", "*", "status", "certificate", "expires_at_ms"], allowNonNegativeMs],
  [["live", "*", "status", "profile", "valid_until"], allowIsoMsUtc],
];

/** 判断读数与置信度：有限数，number 与 bigint 都接；置信度另接 null。 */
function allowFiniteNumber(value: PyValue): boolean {
  return typeof value === "bigint" || (typeof value === "number" && Number.isFinite(value));
}
function allowNullableFiniteNumber(value: PyValue): boolean {
  return value === null || allowFiniteNumber(value);
}

const STATUS_ASSESS_KEYS = ["mode", "seconds_since_new_event", "output_is_repeating", "status", "reason", "readings", "action", "confidence", "overridden", "alert"] as const;
const STATUS_ASSESS_READING_KEYS = ["progressing", "blocked", "looping", "done"] as const;

/** 13 条叶子路径：assessment 与 readings 容器本身不登记，否则不会走到叶子。 */
export const STATUS_ASSESS_ALLOW: AllowList = [
  [["*", "assessment", "mode"], allowEnum("off", "shadow", "on")],
  [["*", "assessment", "seconds_since_new_event"], allowNonNegativeInt],
  [["*", "assessment", "output_is_repeating"], allowHubTurnsBool],
  [["*", "assessment", "status"], allowEnum("answered", "no_opinion")],
  [["*", "assessment", "reason"], allowNullablePreviewText],
  [["*", "assessment", "readings", "progressing"], allowFiniteNumber],
  [["*", "assessment", "readings", "blocked"], allowFiniteNumber],
  [["*", "assessment", "readings", "looping"], allowFiniteNumber],
  [["*", "assessment", "readings", "done"], allowFiniteNumber],
  [["*", "assessment", "action"], allowEnum("keep_waiting", "prepare_next_contract", "collect")],
  [["*", "assessment", "confidence"], allowNullableFiniteNumber],
  [["*", "assessment", "overridden"], allowHubTurnsBool],
  [["*", "assessment", "alert"], allowHubTurnsBool],
];

/** status --assess 的逐行投影：缺键不补 null，多余键与不是对象的行丢弃。 */
export function statusAssessData(parsed: PyValue): PyValue {
  if (!Array.isArray(parsed)) return parsed;
  return parsed.flatMap((row) => {
    const projected = projectKeys(row, ["attempt", "state", "assessment"]);
    if (projected === null) return [];
    const assessment = projected.get("assessment");
    if (assessment instanceof Map) {
      const assessmentKeys = projectKeys(assessment, STATUS_ASSESS_KEYS);
      if (assessmentKeys !== null) {
        const readings = assessmentKeys.get("readings");
        if (readings instanceof Map) {
          assessmentKeys.set("readings", projectKeys(readings, STATUS_ASSESS_READING_KEYS)!);
        }
        projected.set("assessment", assessmentKeys);
      }
    }
    return [projected];
  });
}

/**
 * /preview 的白名单（内核预览 JSON，state 令牌在进白名单之前就被拿掉）：只放 binding_changes.*.before|after 的六个绑定
 * 字段（profile/runtime/adapter/provider/model/thinking；mode 是枚举，不进白名单，照 redactSecrets 处理）、
 * hub_changes.*（岗位名，两侧的 source、六个绑定字段与替补的六个字段；r3 第 162 轮）、
 * resources.*.changed_keys.*、notes.*、warnings.*、running_attempts.*、running_turns.*（改到的岗位此刻在跑的回合，r3 第 163 轮）。
 * T083 片一在末尾追加 8 条 preview.*（站主回信的预览对象，config hub reply：from/to/type 三个枚举、task_id、
 * in_reply_to、rework、carry 与 sha256_12；decision/facts_checked/chars 不登记，布尔与整数照 redactJson 的默认口径放行）。
 * T086 片一（r3 第 234 轮，D2b）把 type 的枚举补上「停止」（config hub stop 的信型，同一路径命中的规则要全部通过，
 * 所以只加取值、不加第二条 preview.type），并在末尾再追加 4 条 config hub budget 的数值叶子：version 与两个上限
 * （max_attempts_total、max_wall_seconds_total）都是「现在，追加之后」两元数组，路径末段写 * 逐元素校验
 * （base 的 redactJsonAllowing：数组节点本身不校验，每个元素单独过 allowNonNegativeInt，不合格那一个换成 <redacted>）；
 * attempts_used 是单项。preview.chars / decision / facts_checked 仍不登记。
 * 白名单不为任何凭据值开口子；unreadable 不进
 * 白名单（内核的报错文字，照 messages 逐项过 redactSecrets）。放行的值原样保留，该遮的位置（凭据形状、敏感键下的值）
 * 一律变成 <redacted>。
 */
/** attempt 编号（scripts/kit_roles.py:2040 的 HUB_ATTEMPT_RE）。 */
export function allowAttemptName(value: PyValue): boolean {
  return typeof value === "string" && /^attempt-[0-9]{3}$/u.test(value);
}

/** 40 位小写十六进制的提交号。 */
export function allowSha1_40(value: PyValue): boolean {
  return typeof value === "string" && /^[0-9a-f]{40}$/u.test(value);
}

/** 审计编号：自由文字口径或非负整数（pyjson 的整数是 bigint）。 */
export function allowAuditId(value: PyValue): boolean {
  if (typeof value === "bigint") return value >= 0n;
  if (typeof value === "number") return Number.isInteger(value) && value >= 0;
  return allowPreviewText(value);
}

/** hub reports 的叶子校验器与投影；报告正文不登记，由 redactSecrets 缺省处理。 */
const HUB_REPORTS_CONTROL_RE = /[\u0000-\u001f\u007f]/u;
const HUB_REPORTS_STAGE_RE = /^T[0-9]{3,6}-(1-plan|2-contract|3-gate-pre|3j-jev|4-audit-pre|5-exec|6-gate-post|6j-jev|7-audit-post)$/u;
function allowHubRelativePath(value: PyValue): boolean {
  return typeof value === "string" && value.length >= 1 && value.length <= 1024
    && !value.startsWith("/") && !value.includes("\\") && !HUB_REPORTS_CONTROL_RE.test(value)
    && !value.split("/").includes("..");
}
export function allowHubOracleRef(value: PyValue): boolean {
  return typeof value === "string" && /^refs\/themis\/oracle\/[^/]+\/v[0-9]+$/u.test(value);
}
export function allowHubCommit(value: PyValue): boolean {
  return typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value);
}
export function allowHubRepoPath(value: PyValue): boolean { return allowHubRelativePath(value); }
export function allowHubStageName(value: PyValue): boolean {
  return typeof value === "string" && HUB_REPORTS_STAGE_RE.test(value);
}
export function allowHubReportsBool(value: PyValue): boolean { return typeof value === "boolean"; }
export function allowNullableCount(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value === "bigint") return true;
  return typeof value === "number" && Number.isInteger(value);
}
export function allowNullableLabel(value: PyValue): boolean {
  return value === null || (typeof value === "string" && value.length >= 1 && value.length <= 512);
}
export function allowHubFileName(value: PyValue): boolean {
  return typeof value === "string" && value.length >= 1 && value.length <= 255
    && !value.includes("/") && !HUB_REPORTS_CONTROL_RE.test(value) && !value.startsWith(".");
}
export function allowHubEvidencePath(value: PyValue): boolean { return allowHubRelativePath(value); }
export function allowHubMutationRecord(value: PyValue): boolean {
  return allowHubRelativePath(value) && typeof value === "string" && /^evidence\/[^/]+\/mutations\.json$/u.test(value);
}

const HUB_REPORTS_TOP_KEYS = ["schema_version", "task", "slug", "oracles", "coordinator", "stages"] as const;
const HUB_REPORTS_ORACLE_KEYS = ["ref", "version", "commit", "committed_at", "gate_file"] as const;
const HUB_REPORTS_STAGE_KEYS = ["stage", "worker", "exists", "report", "report_history", "state", "files", "evidence", "mutation"] as const;
const HUB_REPORTS_TEXT_KEYS = ["text", "bytes", "truncated"] as const;
const HUB_REPORTS_FILE_KEYS = ["name", "bytes", "modified_at"] as const;
const HUB_REPORTS_EVIDENCE_KEYS = ["path", "bytes", "modified_at"] as const;
const HUB_REPORTS_MUTATION_KEYS = ["record", "caught", "missed", "skipped", "error", "results"] as const;
const HUB_REPORTS_RESULT_KEYS = ["id", "name", "status"] as const;

function projectHubReportsStage(value: PyValue): Map<string, PyValue> | null {
  const stage = projectKeys(value, HUB_REPORTS_STAGE_KEYS);
  if (stage === null) return null;
  for (const key of ["report", "state"]) {
    const text = projectKeys(stage.get(key) ?? null, HUB_REPORTS_TEXT_KEYS);
    if (text !== null) stage.set(key, text);
  }
  for (const [key, keys] of [["files", HUB_REPORTS_FILE_KEYS], ["evidence", HUB_REPORTS_EVIDENCE_KEYS]] as const) {
    const rows = stage.get(key);
    if (Array.isArray(rows)) stage.set(key, rows.flatMap((row) => {
      const projected = projectKeys(row, keys);
      return projected === null ? [] : [projected];
    }));
  }
  const mutation = projectKeys(stage.get("mutation") ?? null, HUB_REPORTS_MUTATION_KEYS);
  if (mutation !== null) {
    const results = mutation.get("results");
    if (Array.isArray(results)) mutation.set("results", results.flatMap((row) => {
      const projected = projectKeys(row, HUB_REPORTS_RESULT_KEYS);
      return projected === null ? [] : [projected];
    }));
    stage.set("mutation", mutation);
  }
  return stage;
}

/** 先投影再白名单；缺键不补 null，非对象项略去。 */
export function hubReportsData(parsed: PyValue): PyValue {
  const top = projectKeys(parsed, HUB_REPORTS_TOP_KEYS);
  if (top === null) return parsed;
  const oracles = top.get("oracles");
  if (Array.isArray(oracles)) top.set("oracles", oracles.flatMap((row) => {
    const projected = projectKeys(row, HUB_REPORTS_ORACLE_KEYS);
    return projected === null ? [] : [projected];
  }));
  const coordinator = projectHubReportsStage(top.get("coordinator") ?? null);
  if (coordinator !== null) top.set("coordinator", coordinator);
  const stages = top.get("stages");
  if (Array.isArray(stages)) top.set("stages", stages.flatMap((row) => {
    const projected = projectHubReportsStage(row);
    return projected === null ? [] : [projected];
  }));
  return top;
}

export const HUB_REPORTS_ALLOW: AllowList = [
  [["schema_version"], allowEnum("hub-reports.v1")],
  [["task"], allowHubTaskId],
  [["slug"], allowHubSlug],
  [["oracles", "*", "ref"], allowHubOracleRef],
  [["oracles", "*", "version"], allowNonNegativeInt],
  [["oracles", "*", "commit"], allowHubCommit],
  [["oracles", "*", "committed_at"], allowIsoSecondUtc],
  [["oracles", "*", "gate_file"], allowHubRepoPath],
  [["coordinator", "stage"], allowHubTaskId],
  [["coordinator", "worker"], allowHubMetricsAgent],
  [["coordinator", "exists"], allowHubReportsBool],
  [["coordinator", "report", "bytes"], allowNonNegativeInt],
  [["coordinator", "report", "truncated"], allowHubReportsBool],
  [["coordinator", "report_history"], allowNonNegativeInt],
  [["coordinator", "state", "bytes"], allowNonNegativeInt],
  [["coordinator", "state", "truncated"], allowHubReportsBool],
  [["coordinator", "files", "*", "name"], allowHubFileName],
  [["coordinator", "files", "*", "bytes"], allowNonNegativeInt],
  [["coordinator", "files", "*", "modified_at"], allowIsoSecondUtc],
  [["coordinator", "evidence", "*", "path"], allowHubEvidencePath],
  [["coordinator", "evidence", "*", "bytes"], allowNonNegativeInt],
  [["coordinator", "evidence", "*", "modified_at"], allowIsoSecondUtc],
  [["coordinator", "mutation", "record"], allowHubMutationRecord],
  [["coordinator", "mutation", "caught"], allowNullableCount],
  [["coordinator", "mutation", "missed"], allowNullableCount],
  [["coordinator", "mutation", "skipped"], allowNullableCount],
  [["coordinator", "mutation", "error"], allowNullableCount],
  [["coordinator", "mutation", "results", "*", "id"], allowNullableLabel],
  [["coordinator", "mutation", "results", "*", "name"], allowNullableLabel],
  [["coordinator", "mutation", "results", "*", "status"], allowNullableLabel],
  [["stages", "*", "stage"], allowHubStageName],
  [["stages", "*", "worker"], allowHubMetricsAgent],
  [["stages", "*", "exists"], allowHubReportsBool],
  [["stages", "*", "report", "bytes"], allowNonNegativeInt],
  [["stages", "*", "report", "truncated"], allowHubReportsBool],
  [["stages", "*", "report_history"], allowNonNegativeInt],
  [["stages", "*", "state", "bytes"], allowNonNegativeInt],
  [["stages", "*", "state", "truncated"], allowHubReportsBool],
  [["stages", "*", "files", "*", "name"], allowHubFileName],
  [["stages", "*", "files", "*", "bytes"], allowNonNegativeInt],
  [["stages", "*", "files", "*", "modified_at"], allowIsoSecondUtc],
  [["stages", "*", "evidence", "*", "path"], allowHubEvidencePath],
  [["stages", "*", "evidence", "*", "bytes"], allowNonNegativeInt],
  [["stages", "*", "evidence", "*", "modified_at"], allowIsoSecondUtc],
  [["stages", "*", "mutation", "record"], allowHubMutationRecord],
  [["stages", "*", "mutation", "caught"], allowNullableCount],
  [["stages", "*", "mutation", "missed"], allowNullableCount],
  [["stages", "*", "mutation", "skipped"], allowNullableCount],
  [["stages", "*", "mutation", "error"], allowNullableCount],
  [["stages", "*", "mutation", "results", "*", "id"], allowNullableLabel],
  [["stages", "*", "mutation", "results", "*", "name"], allowNullableLabel],
  [["stages", "*", "mutation", "results", "*", "status"], allowNullableLabel],
];
export const PREVIEW_ALLOW: AllowList = [
  [["binding_changes", "*", "before", "profile"], allowPreviewName],
  [["binding_changes", "*", "before", "runtime"], allowPreviewName],
  [["binding_changes", "*", "before", "adapter"], allowPreviewName],
  [["binding_changes", "*", "before", "provider"], allowPreviewName],
  [["binding_changes", "*", "before", "model"], allowPreviewName],
  [["binding_changes", "*", "before", "thinking"], allowPreviewName],
  [["binding_changes", "*", "before", "account"], allowNullableAccountId],
  [["binding_changes", "*", "after", "profile"], allowPreviewName],
  [["binding_changes", "*", "after", "runtime"], allowPreviewName],
  [["binding_changes", "*", "after", "adapter"], allowPreviewName],
  [["binding_changes", "*", "after", "provider"], allowPreviewName],
  [["binding_changes", "*", "after", "model"], allowPreviewName],
  [["binding_changes", "*", "after", "thinking"], allowPreviewName],
  [["binding_changes", "*", "after", "account"], allowNullableAccountId],
  [["hub_changes", "*", "post"], allowPreviewName],
  [["hub_changes", "*", "before", "source"], allowPreviewName],
  [["hub_changes", "*", "after", "source"], allowPreviewName],
  [["hub_changes", "*", "before", "profile"], allowPreviewName],
  [["hub_changes", "*", "before", "runtime"], allowPreviewName],
  [["hub_changes", "*", "before", "adapter"], allowPreviewName],
  [["hub_changes", "*", "before", "provider"], allowPreviewName],
  [["hub_changes", "*", "before", "model"], allowPreviewName],
  [["hub_changes", "*", "before", "thinking"], allowPreviewName],
  [["hub_changes", "*", "before", "account"], allowNullableAccountId],
  [["hub_changes", "*", "after", "profile"], allowPreviewName],
  [["hub_changes", "*", "after", "runtime"], allowPreviewName],
  [["hub_changes", "*", "after", "adapter"], allowPreviewName],
  [["hub_changes", "*", "after", "provider"], allowPreviewName],
  [["hub_changes", "*", "after", "model"], allowPreviewName],
  [["hub_changes", "*", "after", "thinking"], allowPreviewName],
  [["hub_changes", "*", "after", "account"], allowNullableAccountId],
  [["hub_changes", "*", "before", "fallback", "profile"], allowPreviewName],
  [["hub_changes", "*", "before", "fallback", "runtime"], allowPreviewName],
  [["hub_changes", "*", "before", "fallback", "adapter"], allowPreviewName],
  [["hub_changes", "*", "before", "fallback", "provider"], allowPreviewName],
  [["hub_changes", "*", "before", "fallback", "model"], allowPreviewName],
  [["hub_changes", "*", "before", "fallback", "thinking"], allowPreviewName],
  [["hub_changes", "*", "before", "fallback", "account"], allowNullableAccountId],
  [["hub_changes", "*", "after", "fallback", "profile"], allowPreviewName],
  [["hub_changes", "*", "after", "fallback", "runtime"], allowPreviewName],
  [["hub_changes", "*", "after", "fallback", "adapter"], allowPreviewName],
  [["hub_changes", "*", "after", "fallback", "provider"], allowPreviewName],
  [["hub_changes", "*", "after", "fallback", "model"], allowPreviewName],
  [["hub_changes", "*", "after", "fallback", "thinking"], allowPreviewName],
  [["hub_changes", "*", "after", "fallback", "account"], allowNullableAccountId],
  [["resources", "*", "changed_keys", "*"], allowPreviewName],
  [["notes", "*"], allowPreviewText],
  [["warnings", "*"], allowPreviewText],
  [["running_attempts", "*"], allowPreviewText],
  [["running_turns", "*"], allowPreviewText],
  [["preview", "from"], allowEnum("站主")],
  [["preview", "to"], allowEnum("womovie-c8")],
  [["preview", "type"], allowEnum("回复", "停止")],
  [["preview", "task_id"], allowHubLetterTaskId],
  [["preview", "in_reply_to"], allowHubLetterMsgId],
  [["preview", "rework"], allowEnum(null, "1-plan", "2-contract", "3-gate-pre", "4-audit-pre", "5-exec", "6-gate-post", "7-audit-post")],
  [["preview", "carry"], allowEnum(null)],
  [["preview", "sha256_12"], allowSha256_12],
  [["preview", "version", "*"], allowNonNegativeInt],
  [["preview", "attempts_used"], allowNonNegativeInt],
  [["preview", "max_attempts_total", "*"], allowNonNegativeInt],
  [["preview", "max_wall_seconds_total", "*"], allowNonNegativeInt],
  [["preview", "attempt"], allowAttemptName],
  [["preview", "stage"], allowPreviewText],
  [["preview", "interrupted"], allowEnum(true, false)],
  [["preview", "attempt_state"], allowPreviewText],
  [["preview", "run_exit"], allowNonNegativeInt],
  [["preview", "last_check", "check_ok"], allowEnum(true, false)],
  [["preview", "last_check", "check_exit"], allowNonNegativeInt],
  [["preview", "last_check", "status"], allowPreviewText],
  [["preview", "last_check", "scope_violations"], allowNonNegativeInt],
  [["preview", "heavy_lane"], allowEnum(true)],
  [["preview", "lane_holder"], allowNullablePreviewText],
  [["preview", "head"], allowSha1_40],
  [["preview", "last", "head"], allowSha1_40],
  [["preview", "last", "at"], allowIsoSecondUtc],
  [["preview", "last", "exit"], allowNonNegativeInt],
  [["preview", "last", "passed"], allowEnum(true, false)],
  [["preview", "last", "flaky", "*"], allowPreviewText],
  [["preview", "last", "gates"], allowNonNegativeInt],
  [["preview", "running"], allowEnum(true, false)],
  [["preview", "pending"], allowEnum(true, false)],
];

/** config hub recheck --json 的结果：八个键，多余键先由投影拦下。 */
export const HUB_RECHECK_RESULT_ALLOW: AllowList = [
  [["task_id"], allowHubTaskId],
  [["attempt"], allowAttemptName],
  [["check_ok"], allowEnum(true, false)],
  [["status"], allowPreviewText],
  [["check_exit"], allowNonNegativeInt],
  [["scope_violations"], allowNonNegativeInt],
  [["audit"], allowAuditId],
  [["notes", "*"], allowPreviewText],
];

/** recheck 结果只保留契约登记的八个键。 */
export function hubRecheckResultData(parsed: PyValue): PyValue {
  return projectKeys(parsed, ["task_id", "attempt", "check_ok", "status", "check_exit", "scope_violations", "audit", "notes"]) ?? parsed;
}

/**
 * 信件编号（msg_id，一封信的键）：null 放行（头部缺这个键时内核给 null）；否则是 kit_hub.py:896–898 的 new_msg_id——
 * utc_compact（%Y%m%dT%H%M%S%fZ，即 8 位数字、T、12 位数字、Z）加 - 加发信人别名（SENDER_ALIAS：站主 owner、
 * 内核 kernel，其余照名字）加 - 加 6 位十六进制（os.urandom(3).hex()）。
 */
const LETTER_MSG_ID_RE = /^[0-9]{8}T[0-9]{12}Z-(?:owner|kernel|womovie-c8|planner-opus|contract-glm|gate-sonnet|jev-judge|audit-sonnet|exec-step)-[0-9a-f]{6}$/u;
export function allowHubLetterMsgId(value: PyValue): boolean {
  return value === null || (typeof value === "string" && LETTER_MSG_ID_RE.test(value));
}

/**
 * 信的事由（task_id）：null 放行；否则是主任务号（scripts/kit_roles.py 的 HUB_TASK_RE：^T[0-9]{3,6}$），或以 - 接
 * kit_hub.py:96–106 的九个阶段之一（T072-5-exec 这种）。
 */
const LETTER_TASK_ID_RE = /^T[0-9]{3,6}(?:-(?:1-plan|2-contract|3-gate-pre|3j-jev|4-audit-pre|5-exec|6-gate-post|6j-jev|7-audit-post))?$/u;
export function allowHubLetterTaskId(value: PyValue): boolean {
  return value === null || (typeof value === "string" && LETTER_TASK_ID_RE.test(value));
}

/** 复信（in_reply_to）：null 放行；否则是字面的 none（没有复对象）或另一封信的信件编号（复用 msg_id 的校验）。 */
export function allowHubLetterReplyTo(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  return value === "none" || allowHubLetterMsgId(value);
}

/**
 * /hub/letters 的白名单（config hub letters --task <T> --json 的 {"schema_version", "task", "letters":[…]}）：逐字段登记
 * 一封信十个键里的九个。取值出处：schema_version 是 scripts/kit_roles.py 的 HUB_LETTERS_SCHEMA；task 是同一处的
 * HUB_TASK_RE；msg_id 是 kit_hub.py:896–898 的 new_msg_id；at 是同一处的 _hub_letter_at（秒级 ISO 8601 UTC，开头不合
 * 形状给 null）；from 与 to 是 kit_hub.py:77–81 的 OWNER/KERNEL/COORDINATOR 加六个工人（收件人名单是 kit_roles.py 的
 * HUB_RECIPIENTS）；task_id 是主任务号或以 - 接 kit_hub.py:96–106 的九个阶段之一；in_reply_to 是字面的 none 或另一封的
 * msg_id；type 是 kit_hub.py:78–81 四组信件类型的并集（15 个）；unread 只数 new/ 里的信（HUB_LETTER_BOXES：收信把信从
 * new/ 移到 cur/）。
 *
 * body 不登记：正文是自由文字，照 redactJson 的默认口径过 redactSecrets（没登记的字符串只遮像凭据的片段，其余原样）。
 * 任务书实测：2848 封信过一遍 redactSecrets 只改动 54 封（1.9%），且没有一封丢掉一半以上的字；若把正文登记成
 * allowPreviewText，这 54 封会整封变成 <redacted>，站主反而读不到那封信。
 */
export const HUB_LETTERS_ALLOW: AllowList = [
  [["schema_version"], allowEnum("hub-letters.v1")],
  [["task"], allowHubTaskId],
  [["letters", "*", "msg_id"], allowHubLetterMsgId],
  [["letters", "*", "at"], allowIsoSecondUtc],
  [["letters", "*", "from"], allowEnum("womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主", "内核", null)],
  [["letters", "*", "to"], allowEnum("womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主", "内核", null)],
  [["letters", "*", "task_id"], allowHubLetterTaskId],
  [["letters", "*", "in_reply_to"], allowHubLetterReplyTo],
  [["letters", "*", "type"], allowEnum("交付", "返工完成", "提问", "阻塞", "交接", "进度", "开工", "返工", "通过", "等待", "停止", "汇报", "任务", "回复", "核验", null)],
  [["letters", "*", "unread"], allowEnum(true, false)],
  [["letters", "*", "body_truncated"], allowEnum(true, false)],
];

/**
 * /hub/inbox 的白名单（config hub letters --to=站主 --last=200 [--unread] --json 的
 * {"schema_version", "to", "task", "unread_only", "last", "total", "unread", "letters":[…]}，scripts/kit_roles.py 的
 * _hub_inbox）：七个顶层键逐条登记，信件九条复用 HUB_LETTERS_ALLOW 里 letters.* 的那几条（同一份内核输出、同一个
 * _hub_letter，不另抄一份）。取值出处：schema_version 是 scripts/kit_roles.py:1514 的 HUB_INBOX_SCHEMA；to 是
 * --to 收的收件人（本路由只给站主）；task 是 --task，本路由不给，内核给 None；unread_only 与 last 回显同一组选项
 * （kit_roles.py:1555）；total 与 unread 是 new/ 与 cur/ 里数出来的封数（同 :1550、:1556），照 allowNonNegativeInt 放行。
 * last 必须写 allowEnum(200n)：内核的 200 经 pyjson 解析成 bigint（ts/packages/base/src/pyjson.ts 的 Python int ↔
 * bigint），写成 allowEnum(200) 会把 last 遮成 <redacted>，界面就读不到上限。正文 body 与 HUB_LETTERS_ALLOW 一样不
 * 登记：照 redactJson 的默认口径过 redactSecrets（没登记的字符串只遮像凭据的片段，其余原样）。
 */
export const HUB_INBOX_ALLOW: AllowList = [
  [["schema_version"], allowEnum("hub-inbox.v1")],
  [["to"], allowEnum("站主")],
  [["task"], allowEnum(null)],
  [["unread_only"], allowEnum(true, false)],
  [["last"], allowEnum(200n)],
  [["total"], allowNonNegativeInt],
  [["unread"], allowNonNegativeInt],
  ...HUB_LETTERS_ALLOW.filter(([path]) => path[0] === "letters"),
];

/**
 * 插件 id（内核 scripts/kit_plugins.py 的 _validate_id，形状与 readroutes.ts 的 PLUGIN_ID_RE 一致）：
 * 小写字母开头，后接小写字母、数字与连字符，最长 64 个字符。
 */
const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{0,63}$/u;
export function allowPluginId(value: PyValue): boolean {
  if (typeof value !== "string") return false;
  return PLUGIN_ID_RE.test(value) && !tokenShaped(value);
}

/**
 * plugins verify --json 的白名单（scripts/kit_plugins.py 的 cmd_verify）：{"ok", "plugins_root_link", "plugins":
 * [{"id", "lock", "resource", "problems"}], "not_installed", "problems"}。取值出处：lock 是 _check_plugin 的
 * lock_status（_OK「一致」、_DRIFT「漂移」、_INVALID「无效」、_UNSUPPORTED「本轮不支持」）；resource 是同一处的
 * resource_status（_OK「一致」、_MISMATCH「不一致」，链接类失败时是 None）；problems 与 not_installed 是自由文字
 * 与插件 id 名单，照 allowPreviewText 过（本来不像凭据才放行）。
 */
export const PLUGINS_VERIFY_ALLOW: AllowList = [
  [["ok"], allowEnum(true, false)],
  [["plugins_root_link"], allowEnum(true, false)],
  [["plugins", "*", "id"], allowPluginId],
  [["plugins", "*", "lock"], allowEnum("一致", "漂移", "无效", "本轮不支持")],
  [["plugins", "*", "resource"], allowEnum("一致", "不一致", null)],
  [["plugins", "*", "problems", "*"], allowPreviewText],
  [["not_installed", "*"], allowPreviewText],
  [["problems", "*"], allowPreviewText],
];

/**
 * /hub/metrics 的四个校验器（scripts/kit_hub.py 的 hub_metrics 汇总，r3 第 228 轮；口径见 turn_usage 与
 * reported_total）。pyjson 把 Python 的 int 解析成 bigint、float 解析成 number（可能是 NaN 与 ±Infinity），所以
 * 数值校验 bigint 与 number 都接，并拒掉 NaN 与 ±Infinity。
 */

/** 工人名：只放行字符串、不放行 null（实跑没有 null 工人）。放行集合是七端名册七个名字（kit_hub.ROSTER 的键，同
 * HUB_LETTERS_ALLOW 里 from/to 的七个）加站主；名册外的短名过 /^[a-z0-9-]{1,32}$/u 且不像凭据（tokenShaped 为假）。 */
const HUB_METRICS_ROSTER = new Set(["womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主"]);
const HUB_METRICS_AGENT_RE = /^[a-z0-9-]{1,32}$/u;
export function allowHubMetricsAgent(value: PyValue): boolean {
  if (typeof value !== "string") return false;
  return HUB_METRICS_ROSTER.has(value) || (HUB_METRICS_AGENT_RE.test(value) && !tokenShaped(value));
}

/** 非负整数，不接 null：turns、cost_turns、exec_attempts 在内核里一定是整数（len 或计数）。bigint 与整数的 number
 * 都接；负数与带小数的 number 不放行。 */
export function allowHubMetricsCount(value: PyValue): boolean {
  if (typeof value === "bigint") return value >= 0n;
  if (typeof value !== "number") return false;
  return Number.isInteger(value) && value >= 0;
}

/** 非负有限数，不接 null：seconds 与 exec_seconds 在内核里一定是数（浮点）。bigint 与 number 都接；拒 NaN、拒
 * ±Infinity、拒负数。 */
export function allowHubMetricsSeconds(value: PyValue): boolean {
  if (typeof value === "bigint") return value >= 0n;
  if (typeof value !== "number") return false;
  return Number.isFinite(value) && value >= 0;
}

/** 非负有限数，接 null：cost_usd 在内核里是 reported_total（没人回报花费时是 None），所以接 null；其余照
 * allowHubMetricsSeconds。 */
export function allowHubMetricsCost(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value === "bigint") return value >= 0n;
  if (typeof value !== "number") return false;
  return Number.isFinite(value) && value >= 0;
}

/**
 * /hub/metrics 的白名单（config hub metrics --json 的 {"schema_version", "agents":[…], "tasks":[…], "totals":{…}}，
 * scripts/kit_hub.py 的 hub_metrics）：25 条路径。schema_version 是 HUB_METRICS_SCHEMA；agents 每项九项、tasks 每项
 * 七项、totals 八项（没有 deliver_refusals 与 cache_read_tokens）。三项 token 与 deliver_refusals 在内核里是
 * reported_total（没人回报时是 None），照 allowNonNegativeInt 接 null；cost_usd 接 null 见 allowHubMetricsCost。
 * task 复用 allowHubLetterTaskId：它放行 null 与带阶段后缀的写法、不放行「?」——「?」只在 session_key 不合
 * ^(T\d{3,6})-阶段$ 时出现（坏记录或旧记录），出现时白名单把那个叶子换成 <redacted>，那一行的数字照常显示。
 */
/** 回合号是 utc_compact 加 4 位十六进制；站主核实的 1910 个回合全是这个形状，null 不放行。 */
export function allowHubTurnsId(value: PyValue): boolean {
  return typeof value === "string" && /^[0-9]{8}T[0-9]{12}Z-[0-9a-f]{4}$/u.test(value);
}

/** 会话键：旧记录可能缺，给 null；主任务号与阶段写法都放行，且不能像凭据。 */
export function allowHubTurnsSessionKey(value: PyValue): boolean {
  if (value === null) return true;
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(value) && !tokenShaped(value);
}

/** POSIX 退出码可能是负数；pyjson 把 Python 的 int 解析成 bigint，所以两种整数都接。 */
export function allowHubTurnsExitCode(value: PyValue): boolean {
  if (value === null) return true;
  if (typeof value === "bigint") return true;
  return typeof value === "number" && Number.isInteger(value);
}

/** output_ok 与 timed_out 在旧记录里可能缺，那时内核给 null。 */
export function allowNullableBool(value: PyValue): boolean {
  return value === null || typeof value === "boolean";
}

/** truncated 在内核里恒为布尔，不接受 null。 */
export function allowHubTurnsBool(value: PyValue): boolean {
  return typeof value === "boolean";
}

/** adapter 是执行载体名，不是岗位绑定名，不能复用含 claude-code 的 HUB_ADAPTER_ENUM。 */
export const HUB_TURNS_ADAPTER_ENUM = allowEnum("claude", "pi", "quizs", "dispatcher", "jev", null);

const HUB_TURNS_TOP_KEYS = ["schema_version", "task", "turns", "totals", "truncated"] as const;
const HUB_TURNS_ROW_KEYS = ["turn_id", "session_key", "agent", "started_at", "finished_at", "seconds", "exit_code", "output_ok", "timed_out", "violations", "deliver_refusals", "cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens", "adapter", "model_requested", "models", "binding_profile", "effort_requested", "effort_mapped", "effort_effective", "quizs_fallback"] as const;
const HUB_TURNS_TOTALS_KEYS = ["turns", "seconds", "cost_usd", "cost_turns", "exec_attempts", "exec_seconds"] as const;

/** 32 条叶子路径：顶层三项、每行 23 项、totals 六项；容器本身不登记，否则不会走到叶子。 */
export const HUB_TURNS_ALLOW: AllowList = [
  [["schema_version"], allowEnum("hub-turns.v1")],
  [["task"], allowHubTaskId],
  [["truncated"], allowHubTurnsBool],
  [["turns", "*", "turn_id"], allowHubTurnsId],
  [["turns", "*", "session_key"], allowHubTurnsSessionKey],
  [["turns", "*", "agent"], allowHubMetricsAgent],
  [["turns", "*", "started_at"], allowIsoSecondUtc],
  [["turns", "*", "finished_at"], allowIsoSecondUtc],
  [["turns", "*", "seconds"], allowHubMetricsSeconds],
  [["turns", "*", "exit_code"], allowHubTurnsExitCode],
  [["turns", "*", "output_ok"], allowNullableBool],
  [["turns", "*", "timed_out"], allowNullableBool],
  [["turns", "*", "violations"], allowNonNegativeInt],
  [["turns", "*", "deliver_refusals"], allowNonNegativeInt],
  [["turns", "*", "cost_usd"], allowHubMetricsCost],
  [["turns", "*", "prompt_tokens"], allowNonNegativeInt],
  [["turns", "*", "cache_read_tokens"], allowNonNegativeInt],
  [["turns", "*", "output_tokens"], allowNonNegativeInt],
  [["turns", "*", "adapter"], HUB_TURNS_ADAPTER_ENUM],
  [["turns", "*", "model_requested"], allowBindingName],
  [["turns", "*", "models", "*"], allowBindingName],
  [["turns", "*", "binding_profile"], allowNullableId],
  [["turns", "*", "effort_requested"], allowEffortLevels],
  [["turns", "*", "effort_mapped"], allowEffortLevels],
  [["turns", "*", "effort_effective"], allowEffortLevels],
  [["turns", "*", "quizs_fallback"], allowNullablePreviewText],
  [["totals", "turns"], allowHubMetricsCount],
  [["totals", "seconds"], allowHubMetricsSeconds],
  [["totals", "cost_usd"], allowHubMetricsCost],
  [["totals", "cost_turns"], allowHubMetricsCount],
  [["totals", "exec_attempts"], allowHubMetricsCount],
  [["totals", "exec_seconds"], allowHubMetricsSeconds],
];

function projectKeys(value: PyValue, keys: readonly string[]): Map<string, PyValue> | null {
  if (!(value instanceof Map)) return null;
  const out = new Map<string, PyValue>();
  for (const key of keys) if (value.has(key)) out.set(key, value.get(key) as PyValue);
  return out;
}

const CONFIG_DECISIONS_KEYS = ["mode", "configured_mode", "reason", "marker_present", "model", "base_url", "points", "env_var_name", "battery_lock", "secret", "error"] as const;
const CONFIG_SECRET_KEYS = ["name", "source", "store_mode", "system_backend"] as const;

/** 先投影拦下内核多给的键，再交给 completedResponse 的 synthetic + 白名单；顶层与 secret 都不就地删键。 */
export function configDecisionsData(parsed: PyValue): PyValue {
  if (!(parsed instanceof Map) || !(parsed.get("decisions") instanceof Map)) return parsed;
  const decisions = projectKeys(parsed.get("decisions") as PyValue, CONFIG_DECISIONS_KEYS);
  if (decisions === null) return parsed;
  if (decisions.get("secret") instanceof Map) {
    const secret = projectKeys(decisions.get("secret") as PyValue, CONFIG_SECRET_KEYS);
    if (secret !== null) decisions.set("secret", secret);
  }
  const out = new Map(parsed);
  out.set("decisions", decisions);
  return out;
}

/** 先投影拦下内核多给的键，再交给 completedResponse 的 synthetic + 白名单；缺键不补 null。 */
export function hubTurnsData(parsed: PyValue): PyValue {
  const top = projectKeys(parsed, HUB_TURNS_TOP_KEYS);
  if (top === null) return parsed;
  const turns = top.get("turns");
  if (Array.isArray(turns)) {
    top.set("turns", turns.flatMap((row) => {
      const projected = projectKeys(row, HUB_TURNS_ROW_KEYS);
      return projected === null ? [] : [projected];
    }));
  }
  const totals = projectKeys(top.get("totals") ?? null, HUB_TURNS_TOTALS_KEYS);
  if (totals !== null) top.set("totals", totals);
  return top;
}

export const HUB_METRICS_ALLOW: AllowList = [
  [["schema_version"], allowEnum("hub-metrics.v1")],
  [["agents", "*", "agent"], allowHubMetricsAgent],
  [["agents", "*", "turns"], allowHubMetricsCount],
  [["agents", "*", "seconds"], allowHubMetricsSeconds],
  [["agents", "*", "cost_usd"], allowHubMetricsCost],
  [["agents", "*", "cost_turns"], allowHubMetricsCount],
  [["agents", "*", "deliver_refusals"], allowNonNegativeInt],
  [["agents", "*", "prompt_tokens"], allowNonNegativeInt],
  [["agents", "*", "cache_read_tokens"], allowNonNegativeInt],
  [["agents", "*", "output_tokens"], allowNonNegativeInt],
  [["tasks", "*", "task"], allowHubLetterTaskId],
  [["tasks", "*", "turns"], allowHubMetricsCount],
  [["tasks", "*", "seconds"], allowHubMetricsSeconds],
  [["tasks", "*", "cost_usd"], allowHubMetricsCost],
  [["tasks", "*", "cost_turns"], allowHubMetricsCount],
  [["tasks", "*", "exec_attempts"], allowHubMetricsCount],
  [["tasks", "*", "exec_seconds"], allowHubMetricsSeconds],
  [["totals", "turns"], allowHubMetricsCount],
  [["totals", "seconds"], allowHubMetricsSeconds],
  [["totals", "cost_usd"], allowHubMetricsCost],
  [["totals", "cost_turns"], allowHubMetricsCount],
  [["totals", "prompt_tokens"], allowNonNegativeInt],
  [["totals", "output_tokens"], allowNonNegativeInt],
  [["totals", "exec_attempts"], allowHubMetricsCount],
  [["totals", "exec_seconds"], allowHubMetricsSeconds],
];

/** smoke 的两类白名单共用校验器。 */
const SMOKE_THINKING = allowEnum("off", "minimal", "low", "medium", "high", "xhigh", "max");
const SMOKE_NAME = allowEnum("no_tools", "tools");
function allowSmokeInt(value: PyValue): boolean {
  if (typeof value === "bigint") return value >= 0n;
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
function allowSmokeSeconds(value: PyValue): boolean {
  if (typeof value === "bigint") return value >= 0n;
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function allowSmokeNullableSeconds(value: PyValue): boolean {
  return value === null || allowSmokeSeconds(value);
}
function allowSmokeExit(value: PyValue): boolean {
  return value === null || (typeof value === "bigint" ? value >= 0n : typeof value === "number" && Number.isInteger(value));
}
const SMOKE_INT_NULLABLE = (value: PyValue): boolean => value === null || allowSmokeInt(value);

export const SMOKE_PREVIEW_ALLOW: AllowList = [
  [["schema_version"], allowEnum("smoke.v1")],
  [["dry_run"], allowEnum(true)],
  [["provider"], allowBindingName],
  [["model"], allowBindingName],
  [["thinking"], SMOKE_THINKING],
  [["timeout"], allowSmokeInt],
  [["steps", "*"], SMOKE_NAME],
  [["credential_env", "*"], allowEnvName],
  [["max_seconds"], (value: PyValue) => value === null || allowSmokeInt(value)],
  [["notice"], allowPreviewText],
];

export const SMOKE_RESULT_ALLOW: AllowList = [
  [["schema_version"], allowEnum("smoke.v1")],
  [["dry_run"], allowEnum(false)],
  [["provider"], allowBindingName],
  [["model"], allowBindingName],
  [["thinking"], SMOKE_THINKING],
  [["timeout"], allowSmokeInt],
  [["pi_version"], allowPreviewText],
  [["ok"], allowEnum(true, false)],
  [["exit_code"], allowEnum(0n, 1n, 0, 1)],
  [["wall_seconds"], allowSmokeSeconds],
  [["cost_usd"], allowSmokeNullableSeconds],
  [["prompt_tokens"], SMOKE_INT_NULLABLE],
  [["cache_read_tokens"], SMOKE_INT_NULLABLE],
  [["output_tokens"], SMOKE_INT_NULLABLE],
  [["steps", "*", "name"], SMOKE_NAME],
  [["steps", "*", "ok"], allowEnum(true, false)],
  [["steps", "*", "wall_seconds"], allowSmokeSeconds],
  [["steps", "*", "exit_code"], allowSmokeExit],
  [["steps", "*", "timed_out"], allowEnum(true, false)],
  [["steps", "*", "cost_usd"], allowSmokeNullableSeconds],
  [["steps", "*", "prompt_tokens"], SMOKE_INT_NULLABLE],
  [["steps", "*", "cache_read_tokens"], SMOKE_INT_NULLABLE],
  [["steps", "*", "output_tokens"], SMOKE_INT_NULLABLE],
  [["workspace"], allowEnum(null)],
];

const SMOKE_PREVIEW_KEYS = ["schema_version", "dry_run", "provider", "model", "thinking", "timeout", "steps", "credential_env", "max_seconds", "notice"];
const SMOKE_RESULT_KEYS = ["schema_version", "dry_run", "provider", "model", "thinking", "timeout", "pi_version", "ok", "exit_code", "wall_seconds", "cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens", "steps", "workspace"];

/** 多出的顶层键先被投影拦下；reasons 不投影，保留失败原因原文。 */
export function smokePreviewData(parsed: PyValue): PyValue {
  return projectKeys(parsed, SMOKE_PREVIEW_KEYS) ?? parsed;
}
export function smokeResultData(parsed: PyValue): PyValue {
  return projectKeys(parsed, SMOKE_RESULT_KEYS) ?? parsed;
}

function allowIntegrateSha(value: PyValue): boolean {
  return typeof value === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(value);
}
function allowIntegrateNullableSha(value: PyValue): boolean {
  return value === null || allowIntegrateSha(value);
}
function allowIntegrateNullableText(value: PyValue): boolean {
  return value === null || allowPreviewText(value);
}
function allowIntegrateNullableSeconds(value: PyValue): boolean {
  if (value === null) return true;
  return typeof value === "bigint" ? value >= 0n : typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function integratePreviewSeconds(value: PyValue): PyValue {
  return typeof value === "bigint" ? Number(value) : value;
}

/** 集成预演的十九个顶层键；日志只登记路径字符串，不登记内容。 */
export const INTEGRATE_PREVIEW_ALLOW: AllowList = [
  [["schema_version"], allowEnum("integration-preview.v1")],
  [["attempt"], allowPreviewText],
  [["run_dir"], allowPreviewText],
  [["contract"], allowPreviewText],
  [["target"], allowPreviewText],
  [["base"], allowIntegrateSha],
  [["head"], allowIntegrateSha],
  [["merge_base"], allowIntegrateSha],
  [["landing"], allowEnum("ff", "merge", "cherry-pick")],
  [["candidate_tree"], allowIntegrateSha],
  [["merged_tree"], allowIntegrateNullableSha],
  [["conflicts", "*"], allowPreviewText],
  [["checks_reused", "record"], allowPreviewText],
  [["checks_reused", "ended_at"], allowIntegrateNullableText],
  [["checks", "*", "id"], allowPreviewText],
  [["checks", "*", "required"], allowEnum(true, false)],
  [["checks", "*", "status"], allowPreviewText],
  [["checks", "*", "passed"], allowEnum(true, false, null)],
  [["checks", "*", "seconds"], allowIntegrateNullableSeconds],
  [["checks", "*", "log"], allowIntegrateNullableText],
  [["checks", "*", "reused_from"], allowIntegrateNullableText],
  [["modified_by_checks", "*"], allowPreviewText],
  [["unexpected_files_by_checks", "*"], allowPreviewText],
  [["ok"], allowEnum(true, false)],
  [["reasons", "*"], allowPreviewText],
  [["record"], allowPreviewText],
];

/** 只留 schema 登记的键，检查与沿用记录也只留各自登记的叶子。 */
export function integratePreviewData(parsed: PyValue): PyValue {
  if (!(parsed instanceof Map)) return parsed;
  const checks = parsed.get("checks");
  const reused = parsed.get("checks_reused");
  return new Map<string, PyValue>([
    ["schema_version", parsed.get("schema_version") as PyValue],
    ["attempt", parsed.get("attempt") as PyValue],
    ["run_dir", parsed.get("run_dir") as PyValue],
    ["contract", parsed.get("contract") as PyValue],
    ["target", parsed.get("target") as PyValue],
    ["base", parsed.get("base") as PyValue],
    ["head", parsed.get("head") as PyValue],
    ["merge_base", parsed.get("merge_base") as PyValue],
    ["landing", parsed.get("landing") as PyValue],
    ["candidate_tree", parsed.get("candidate_tree") as PyValue],
    ["merged_tree", parsed.get("merged_tree") as PyValue],
    ["conflicts", parsed.get("conflicts") as PyValue],
    ["checks_reused", reused instanceof Map ? new Map<string, PyValue>([
      ["record", reused.get("record") as PyValue],
      ["ended_at", reused.get("ended_at") as PyValue],
    ]) : reused as PyValue],
    ["checks", Array.isArray(checks) ? checks.map((check) => check instanceof Map ? new Map<string, PyValue>([
      ["id", check.get("id") as PyValue],
      ["required", check.get("required") as PyValue],
      ["status", check.get("status") as PyValue],
      ["passed", check.get("passed") as PyValue],
      ["seconds", integratePreviewSeconds(check.get("seconds") as PyValue)],
      ["log", check.get("log") as PyValue],
      ["reused_from", check.get("reused_from") as PyValue],
    ]) : check) as PyValue : checks as PyValue],
    ["modified_by_checks", parsed.get("modified_by_checks") as PyValue],
    ["unexpected_files_by_checks", parsed.get("unexpected_files_by_checks") as PyValue],
    ["ok", parsed.get("ok") as PyValue],
    ["reasons", parsed.get("reasons") as PyValue],
    ["record", parsed.get("record") as PyValue],
  ]);
}

const ALLOW_BOOL = allowEnum(true, false);

function allowNullablePath(value: PyValue): boolean {
  return value === null || (typeof value === "string" && value.length > 0 && value.length <= 1024 && !tokenShaped(value));
}

function allowNullableText(value: PyValue): boolean {
  return value === null || (typeof value === "string" && value.length <= 256 && !tokenShaped(value));
}

const API_WIRE_FORMAT_ENUM = allowEnum(
  "openai.chat.v1",
  "anthropic.messages.v1",
  "codex.responses.v1",
  "gemini.codeassist.v1",
  null,
);

const PRESET_GROUP_ENUM = allowEnum(
  "official_api",
  "cn_coding_plan",
  "subscription_oauth",
  "custom_relay",
  null,
);

export function allowNullableProviderUrl(value: PyValue): boolean {
  if (value === null || value === "") return true;
  if (typeof value !== "string" || value.length > 512 || tokenShaped(value)) return false;
  try {
    const parsed = new URL(value);
    const loopback = ["127.0.0.1", "::1", "[::1]", "localhost"].includes(parsed.hostname.toLowerCase());
    return (parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback))
      && parsed.username === "" && parsed.password === "" && parsed.search === "" && parsed.hash === ""
      && parsed.port !== "0";
  } catch {
    return false;
  }
}

function accountSummaryRules(prefix: string[]): AllowList {
  return [
    [[...prefix, "account_id"], allowAccountId],
    [[...prefix, "provider"], allowAccountId],
    [[...prefix, "tier"], allowEnum(1, 2, 1n, 2n)],
    [[...prefix, "auth_mode"], allowEnum("oauth", "oauth_pkce", "device_code", "setup_token", "api_key", "local")],
    [[...prefix, "status"], allowEnum("active", "expiring", "expiring_soon", "expired", "missing_secret", "refresh_required", "disabled", "unknown")],
    [[...prefix, "label"], allowNullableText],
    [[...prefix, "email"], allowNullableText],
    [[...prefix, "plan_tier"], allowNullableText],
    [[...prefix, "base_url"], allowNullableProviderUrl],
    [[...prefix, "api_format"], API_WIRE_FORMAT_ENUM],
    [[...prefix, "default_model"], allowBindingName],
    [[...prefix, "models", "*"], allowBindingName],
    [[...prefix, "notes"], allowNullablePreviewText],
    [[...prefix, "website_url"], allowNullableProviderUrl],
    [[...prefix, "has_secret"], ALLOW_BOOL],
    [[...prefix, "has_refresh_token"], ALLOW_BOOL],
    [[...prefix, "expires_at"], allowNullableText],
    [[...prefix, "created_at"], allowNullableText],
    [[...prefix, "updated_at"], allowNullableText],
    [[...prefix, "scopes", "*"], allowNullableText],
  ];
}

export const ACCOUNTS_ALLOW: AllowList = [
  ...accountSummaryRules(["accounts", "*"]),
  ...accountSummaryRules(["account"]),
  [["account_id"], allowAccountId],
  [["removed_record"], ALLOW_BOOL],
  [["removed_secret"], ALLOW_BOOL],
];

export function allowPkceSessionId(value: PyValue): boolean {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value) && !tokenShaped(value);
}

export function allowPkceAuthorizeUrl(value: PyValue): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 4096 || tokenShaped(value)) return false;
  try {
    const parsed = new URL(value);
    const loopback = ["127.0.0.1", "::1", "[::1]", "localhost"].includes(parsed.hostname);
    return (parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback))
      && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
}

export function allowNullablePkceUrl(value: PyValue): boolean {
  return value === null || allowPkceAuthorizeUrl(value);
}

export function allowPositiveInt(value: PyValue): boolean {
  if (typeof value === "bigint") return value >= 0n;
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function allowPkceRedirectUri(value: PyValue): boolean {
  if (value === null || value === "") return true;
  if (typeof value !== "string" || value.length > 512 || tokenShaped(value)) return false;
  try {
    const parsed = new URL(value);
    const loopback = ["127.0.0.1", "::1", "[::1]", "localhost"].includes(parsed.hostname);
    return parsed.protocol === "http:" && loopback && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
}

export function allowRiskTier(value: PyValue): boolean {
  return value === null || (typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/u.test(value) && !tokenShaped(value));
}

export const PKCE_LOGIN_ALLOW: AllowList = [
  [["session_id"], allowPkceSessionId],
  [["flow"], allowEnum("pkce", "device_code")],
  [["state"], allowEnum("pending", "completed", "failed", "cancelled", "expired")],
  [["authorize_url"], allowPkceAuthorizeUrl],
  [["redirect_uri"], allowPkceRedirectUri],
  [["user_code"], allowNullableText],
  [["verification_uri"], allowPkceAuthorizeUrl],
  [["verification_uri_complete"], allowNullablePkceUrl],
  [["interval"], allowPositiveInt],
  [["expires_in"], allowPositiveInt],
  [["provider"], allowAccountId],
  [["account_id"], allowAccountId],
  [["error"], allowNullablePreviewText],
  ...accountSummaryRules(["account"]),
];

export const ACCOUNT_PROVIDERS_ALLOW: AllowList = [
  [["providers", "*", "id"], allowAccountId],
  [["providers", "*", "displayName"], allowPreviewText],
  [["providers", "*", "category"], allowEnum("subscription", "api_key", "local")],
  [["providers", "*", "tier"], allowEnum(1, 2, 1n, 2n)],
  [["providers", "*", "authModes", "*"], allowEnum("oauth_pkce", "setup_token", "device_code", "api_key", "local")],
  [["providers", "*", "defaultModels", "*"], allowBindingName],
  [["providers", "*", "supportsUsage"], ALLOW_BOOL],
  [["providers", "*", "tier1Implemented"], ALLOW_BOOL],
  [["providers", "*", "envVar"], allowEnvName],
  [["providers", "*", "riskTier"], allowRiskTier],
  [["providers", "*", "oauthRiskWarning"], allowNullablePreviewText],
  [["providers", "*", "defaultBaseUrl"], allowNullableProviderUrl],
  [["providers", "*", "defaultApiFormat"], API_WIRE_FORMAT_ENUM],
  [["providers", "*", "websiteUrl"], allowNullableProviderUrl],
  [["providers", "*", "apiKeyUrl"], allowNullableProviderUrl],
  [["providers", "*", "presetGroup"], PRESET_GROUP_ENUM],
  [["presets", "*", "id"], allowAccountId],
  [["presets", "*", "provider"], allowAccountId],
  [["presets", "*", "name"], allowPreviewText],
  [["presets", "*", "group"], PRESET_GROUP_ENUM],
  [["presets", "*", "authMode"], allowEnum("oauth_pkce", "setup_token", "device_code", "api_key", "local")],
  [["presets", "*", "baseUrl"], allowNullableProviderUrl],
  [["presets", "*", "apiFormat"], API_WIRE_FORMAT_ENUM],
  [["presets", "*", "defaultModel"], allowBindingName],
  [["presets", "*", "models", "*"], allowBindingName],
  [["presets", "*", "websiteUrl"], allowNullableProviderUrl],
  [["presets", "*", "apiKeyUrl"], allowNullableProviderUrl],
  [["presets", "*", "description"], allowPreviewText],
  [["stub_enabled"], ALLOW_BOOL],
];

export const ACCOUNT_TEST_ALLOW: AllowList = [
  [["reachable"], ALLOW_BOOL],
  [["auth_ok"], allowEnum(true, false, null)],
  [["http_status"], allowNullableCount],
  [["latency_ms"], allowNonNegativeInt],
  [["endpoint"], allowNullableProviderUrl],
  [["models_endpoint"], allowNullableProviderUrl],
  [["models", "*"], allowBindingName],
  [["error"], allowNullablePreviewText],
  [["note"], allowNullablePreviewText],
  [["checked_at"], allowNullableText],
];

function allowQuestionCode(value: PyValue): boolean {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(value) && !tokenShaped(value);
}

export const MATCH_QUESTIONNAIRE_ALLOW: AllowList = [
  [["questions", "*", "id"], allowAccountId],
  [["questions", "*", "code"], allowQuestionCode],
  [["questions", "*", "options", "*", "value"], allowAccountId],
  [["dimensions", "*"], allowAccountId],
];

export const MATCH_RECOMMEND_ALLOW: AllowList = [
  [["recommendations", "*", "target"], allowBindingName],
  [["recommendations", "*", "recommendedProfile"], allowNullableId],
  [["recommendations", "*", "recommendedThinking"], HUB_THINKING_ENUM],
  [["recommendations", "*", "candidates", "*", "profileId"], allowId],
  [["recommendations", "*", "candidates", "*", "provider"], allowAccountId],
  [["recommendations", "*", "candidates", "*", "model"], allowBindingName],
  [["recommendations", "*", "candidates", "*", "account"], allowNullableAccountId],
];

export const CONTEXT_ALLOW: AllowList = [
  [["mode"], allowEnum("global", "repo")],
  [["repo_root"], allowNullablePath],
  [["config_home"], allowNullablePath],
  [["bound"], ALLOW_BOOL],
  [["global_has_customizations"], ALLOW_BOOL],
];
