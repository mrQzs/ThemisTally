// 二道脱敏的白名单（桌面端 §5.3、D07、U22）：响应先过 redactJson，再按路由登记的白名单做约束校验——白名单只放
// 名字与来源这类可枚举的形状。换成令牌形状、枚举之外的值、多出来的键或任意文本都被遮成 <redacted>；不合约束的
// 白名单值照样遮掉；decisions.secret.file_dir 不登记（落在 secret 键下，照样被遮掉）。
import { describe, expect, it } from "vitest";
import { dumps, loads, type PyValue } from "@themis/base/pyjson";
import { redactJson } from "@themis/base/secrets";
import {
  ACCOUNT_PROVIDERS_ALLOW, ACCOUNT_TEST_ALLOW, ACCOUNTS_ALLOW, CONFIG_ALLOW, HUB_RECHECK_RESULT_ALLOW, HUB_ROLES_ALLOW, HUB_TURNS_ALLOW, PKCE_LOGIN_ALLOW, PREVIEW_ALLOW, PROFILES_ALLOW, SECRETS_ALLOW, SECRET_SHOW_ALLOW, hubRecheckResultData, usedByShape,
} from "../src/redaction.ts";

const TOKEN = "sk-abcdefghijklmnopqrstuvwxyz0123456789";

/** 脱敏之后按 pyjson 写出（Map 会正常展开，便于断言里查子串）。 */
const text = (value: PyValue): string => dumps(redactJson(value, CONFIG_ALLOW), { ensureAscii: false });

/** Map/数组递归换成普通对象，便于 toEqual。 */
function plain(value: PyValue): unknown {
  if (value instanceof Map) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of value) out[String(key)] = plain(item);
    return out;
  }
  if (Array.isArray(value)) return value.map(plain);
  return value;
}

describe("usedByShape", () => {
  it("键恰好是 {kind} 或 {kind, id}；kind 只认 profile 与 decisions，id 过 allowId", () => {
    expect(usedByShape(loads('{"kind":"decisions"}'))).toBe(true);
    expect(usedByShape(loads('{"kind":"profile","id":"execution"}'))).toBe(true);
    expect(usedByShape(loads('{"kind":"other"}'))).toBe(false);
    expect(usedByShape(loads('{"kind":"profile","id":"Bad_ID"}'))).toBe(false);
    expect(usedByShape(loads('{"kind":"profile","id":"execution","extra":1}'))).toBe(false);
    expect(usedByShape(loads('{"id":"execution"}'))).toBe(false);
    expect(usedByShape(loads('["profile"]'))).toBe(false);
    expect(usedByShape(loads('"decisions"'))).toBe(false);
  });
});

describe("/config 的白名单", () => {
  it("环境变量名与枚举原样返回", () => {
    const shown = text(
      loads(`{"decisions":{"env_var_name":"TYPESAFE_API_KEY","secret":{"name":"TYPESAFE_API_KEY","source":"env",`
        + `"store_mode":"system","system_backend":"windows-credential-manager","file_dir":"C:/secret/dir"}}}`),
    );
    expect(shown).toContain("TYPESAFE_API_KEY");
    expect(shown).toContain('"source": "env"');
    expect(shown).toContain('"store_mode": "system"');
    expect(shown).toContain("windows-credential-manager");
    expect(shown).not.toContain("C:/secret/dir"); // file_dir 不登记：照样被遮掉
    expect(shown).toContain("<redacted>");
  });

  it("keys 里的 env_remove、env_keep 与 decisions.api_key_env 原样；令牌形状被遮", () => {
    const shown = redactJson(
      loads(`{"keys":[{"key":"env_remove","value":["KEEP_ONE","${TOKEN}"]},`
        + `{"key":"env_keep","value":["ALSO_KEEP"]},{"key":"decisions","value":{"api_key_env":"TYPESAFE_API_KEY"}}]}`),
      CONFIG_ALLOW,
    ) as Map<string, unknown>;
    const rows = [...(shown.get("keys") as unknown[])] as Map<string, unknown>[];
    expect(rows[0]?.get("value")).toEqual(["KEEP_ONE", "<redacted>"]);
    expect(rows[1]?.get("value")).toEqual(["ALSO_KEEP"]);
    expect((rows[2]?.get("value") as Map<string, unknown>).get("api_key_env")).toBe("TYPESAFE_API_KEY");
  });

  it("枚举之外的值换成 <redacted>", () => {
    const shown = text(loads('{"decisions":{"secret":{"source":"magic","store_mode":"cloud","system_backend":"keychain"}}}'));
    expect(shown).toContain("<redacted>");
    expect(shown).not.toContain("magic");
    expect(shown).not.toContain("keychain");
  });

  it("system_backend 为 null 时原样（内核的取值里有 null）", () => {
    const shown = text(loads('{"decisions":{"secret":{"system_backend":null}}}'));
    expect(shown).toContain('"system_backend": null');
  });
});

describe("/profiles 的白名单", () => {
  it("credential_env 里的环境变量名原样；令牌形状遮掉", () => {
    const shown = redactJson(loads(`{"profiles":[{"id":"execution","credential_env":["TYPESAFE_API_KEY","${TOKEN}"]}]}`), PROFILES_ALLOW) as Map<string, unknown>;
    const rows = [...(shown.get("profiles") as unknown[])] as Map<string, unknown>[];
    expect(rows[0]?.get("credential_env")).toEqual(["TYPESAFE_API_KEY", "<redacted>"]);
  });
});

describe("/secrets 的白名单", () => {
  it("name、source、store_mode、system_backend、used_by 原样；不含 file_dir", () => {
    const shown = redactJson(
      loads('{"secrets":[{"name":"TYPESAFE_API_KEY","source":"env","store_mode":"system",'
        + '"system_backend":"windows-credential-manager","used_by":[{"kind":"decisions"},{"kind":"profile","id":"execution"}]}]}'),
      SECRETS_ALLOW,
    ) as Map<string, unknown>;
    const rows = [...(shown.get("secrets") as unknown[])] as Map<string, unknown>[];
    expect(rows[0]?.get("name")).toBe("TYPESAFE_API_KEY");
    expect(rows[0]?.get("source")).toBe("env");
    expect(plain(rows[0]?.get("used_by") as PyValue)).toEqual([{ kind: "decisions" }, { kind: "profile", id: "execution" }]);
    expect(rows[0]?.has("file_dir")).toBe(false);
  });

  it("used_by 多一个键或任意文本：换成 <redacted>", () => {
    const shown = redactJson(
      loads('{"secrets":[{"name":"A_KEY","used_by":[{"kind":"profile","id":"execution","note":"x"}]},'
        + '{"name":"B_KEY","used_by":["decisions"]}]}'),
      SECRETS_ALLOW,
    ) as Map<string, unknown>;
    const rows = [...(shown.get("secrets") as unknown[])] as Map<string, unknown>[];
    expect(plain(rows[0]?.get("used_by") as PyValue)).toEqual(["<redacted>"]);
    expect(plain(rows[1]?.get("used_by") as PyValue)).toEqual(["<redacted>"]);
  });

  it("名字换成令牌形状：遮掉", () => {
    const shown = redactJson(loads(`{"secrets":[{"name":"${TOKEN}"}]}`), SECRETS_ALLOW) as Map<string, unknown>;
    const rows = [...(shown.get("secrets") as unknown[])] as Map<string, unknown>[];
    expect(rows[0]?.get("name")).toBe("<redacted>");
  });
});

describe("/secrets/<name> 的白名单", () => {
  it("name、source、store_mode、system_backend 原样；file_dir 不在数据里", () => {
    const shown = redactJson(
      loads('{"name":"TYPESAFE_API_KEY","source":"none","store_mode":"off","system_backend":null,"file_dir":"C:/secret/dir"}'),
      SECRET_SHOW_ALLOW,
    ) as Map<string, unknown>;
    expect(shown.get("name")).toBe("TYPESAFE_API_KEY");
    expect(shown.get("store_mode")).toBe("off");
    expect(shown.get("system_backend")).toBe(null);
    expect(shown.get("file_dir")).toBe("C:/secret/dir"); // 顶层且不在白名单：服务不把它放进 data（见 readroutes）
  });
});

describe("/preview 的白名单：七端岗位的前后（r3 第 162 轮）", () => {
  it("岗位名、两侧的 source、六个绑定字段与替补的字段放行；不像名字的值与令牌形状遮掉", () => {
    const before = `{"source":"default","profile":null,"runtime":null,"adapter":"pi","provider":"minimax","model":"MiniMax-M3.1-Flash",`
      + `"thinking":"high","fallback":null}`;
    const after = `{"source":"config","profile":"qz-mm","runtime":"qz","adapter":"quizs","provider":"minimax","model":"two words",`
      + `"thinking":"high","fallback":{"profile":"pi-mm","runtime":"pi","adapter":"pi","provider":"${TOKEN}","model":"MiniMax-M3.1-Flash",`
      + `"thinking":"max"}}`;
    const shown = plain(redactJson(loads(`{"hub_changes":[{"post":"contract","before":${before},"after":${after}}]}`), PREVIEW_ALLOW));
    expect(shown).toEqual({
      hub_changes: [{
        post: "contract",
        before: { source: "default", profile: null, runtime: null, adapter: "pi", provider: "minimax", model: "MiniMax-M3.1-Flash", thinking: "high", fallback: null },
        // 有空格的值不是名字的形状：过 allowPreviewName 才会被遮（不登记时只过 redactSecrets，会原样留下）
        after: {
          source: "config", profile: "qz-mm", runtime: "qz", adapter: "quizs", provider: "minimax", model: "<redacted>", thinking: "high",
          fallback: { profile: "pi-mm", runtime: "pi", adapter: "pi", provider: "<redacted>", model: "MiniMax-M3.1-Flash", thinking: "max" },
        },
      }],
    });
  });
});

describe("/preview 的白名单：改到的岗位此刻在跑的回合（r3 第 163 轮）", () => {
  it("running_turns 的每一句照预览的自由文字放行，带凭据形状的那一句整句遮掉", () => {
    // 不登记时只过 redactSecrets，只遮句子里的那一段（「前缀 <redacted> 后缀」）
    const shown = plain(redactJson(loads(`{"running_turns":["审核端（audit）：2 个回合在跑","前缀 ${TOKEN} 后缀"]}`), PREVIEW_ALLOW));
    expect(shown).toEqual({ running_turns: ["审核端（audit）：2 个回合在跑", "<redacted>"] });
  });
});

describe("/hub/roles 的白名单：每行的 turn 与 last_turn（T047 片一）", () => {
  // 退回替补的原因文字带本机路径（scripts/kit_hub.py:2145 的「读不出资格证书 %s」）：JSON 里经 stringify 转义
  const FALLBACK = "读不出资格证书 C:\\Users\\example\\.agent\\mailbox\\quizs\\live\\minimax\\qualification.json";
  const row = (extra: string): Map<string, unknown> =>
    redactJson(loads(`{"posts":[${extra}]}`), HUB_ROLES_ALLOW) as Map<string, unknown>;
  const first = (extra: string): Map<string, unknown> =>
    ((row(extra).get("posts") as unknown[])[0] as Map<string, unknown>);

  it("合格值原样放行：时限、工具（含 Bash(npm view:*)）、预算五项、秒级时刻、多档位生效、带本机路径的 fallback", () => {
    const one = first(
      `{"post":"coordinator","source":"default","allowed_adapters":["quizs","codex"],"adapter":"quizs",`
      + `"provider":"deepseek","model":"deepseek-flash","thinking":"high","profile":null,"runtime":null,"fallback":null,`
      + `"turn":{"timeout_seconds":600,"tools":["read","grep","find","ls","edit","write","bash","Read","Grep",`
      + `"Glob","Bash(npm view:*)"],"budgets":{"max_requests":32,"max_tool_calls":48,"max_input_bytes":2097152,`
      + `"max_response_bytes":8388608,"max_object_bytes":8388608}},`
      + `"last_turn":{"at":"2026-11-15T08:00:00Z","adapter":"quizs","models":["deepseek-flash"],"profile":null,`
      + `"thinking":{"requested":"high","mapped":"high","effective":"high,medium"},`
      + `"fallback":${JSON.stringify(FALLBACK)}}}`,
    );
    const turn = one.get("turn") as Map<string, unknown>;
    expect(Number(turn.get("timeout_seconds"))).toBe(600);
    expect(turn.get("tools")).toEqual(["read", "grep", "find", "ls", "edit", "write", "bash", "Read", "Grep", "Glob", "Bash(npm view:*)"]);
    const budgets = turn.get("budgets") as Map<string, unknown>;
    expect(Number(budgets.get("max_requests"))).toBe(32);
    expect(Number(budgets.get("max_tool_calls"))).toBe(48);
    expect(Number(budgets.get("max_input_bytes"))).toBe(2097152);
    expect(Number(budgets.get("max_response_bytes"))).toBe(8388608);
    expect(Number(budgets.get("max_object_bytes"))).toBe(8388608);
    const lastTurn = one.get("last_turn") as Map<string, unknown>;
    expect(lastTurn.get("at")).toBe("2026-11-15T08:00:00Z");
    expect(lastTurn.get("adapter")).toBe("quizs");
    expect(lastTurn.get("models")).toEqual(["deepseek-flash"]);
    expect(lastTurn.get("profile")).toBe(null);
    const thinking = lastTurn.get("thinking") as Map<string, unknown>;
    expect(thinking.get("requested")).toBe("high");
    expect(thinking.get("mapped")).toBe("high");
    expect(thinking.get("effective"), "逗号连起来的多个档位逐段放行").toBe("high,medium");
    expect(lastTurn.get("fallback"), "带本机路径的原因文字照 allowNullablePreviewText 放行")
      .toBe("读不出资格证书 C:\\Users\\example\\.agent\\mailbox\\quizs\\live\\minimax\\qualification.json");
    expect(dumps(one as unknown as PyValue, { ensureAscii: false })).not.toContain("<redacted>");
  });

  it("+00:00 结尾的秒级时刻同样放行", () => {
    const one = first(
      `{"post":"planner","source":"default","allowed_adapters":["claude-code"],"adapter":"claude-code",`
      + `"provider":null,"model":"claude-opus-5-5","thinking":"max","profile":null,"runtime":null,"fallback":null,`
      + `"turn":null,"last_turn":{"at":"2026-11-15T08:00:00+00:00","adapter":"claude-code",`
      + `"models":["claude-opus-5-5"],"profile":null,"thinking":{"requested":"max","mapped":null,`
      + `"effective":"max"},"fallback":null}}`,
    );
    expect((one.get("last_turn") as Map<string, unknown>).get("at")).toBe("2026-11-15T08:00:00+00:00");
  });

  it("不合格值换成 <redacted>：负数与小数时限、带毫秒的时刻、非法档位、像凭据的工具名", () => {
    const one = first(
      `{"post":"gate","source":"default","allowed_adapters":["pi"],"adapter":"pi","provider":null,"model":null,`
      + `"thinking":"high","profile":null,"runtime":null,"fallback":null,`
      + `"turn":{"timeout_seconds":-1,"tools":["read","${TOKEN}"],"budgets":{"max_requests":1.5,`
      + `"max_tool_calls":48,"max_input_bytes":2097152,"max_response_bytes":8388608,"max_object_bytes":8388608}},`
      + `"last_turn":{"at":"2026-11-15T08:00:00.000Z","adapter":"pi","models":["glm-5.3"],"profile":null,`
      + `"thinking":{"requested":"high","mapped":null,"effective":"high,bogus"},"fallback":null}}`,
    );
    const turn = one.get("turn") as Map<string, unknown>;
    expect(turn.get("timeout_seconds")).toBe("<redacted>");
    expect(turn.get("tools")).toEqual(["read", "<redacted>"]);
    expect((turn.get("budgets") as Map<string, unknown>).get("max_requests")).toBe("<redacted>");
    const lastTurn = one.get("last_turn") as Map<string, unknown>;
    expect(lastTurn.get("at")).toBe("<redacted>");
    expect((lastTurn.get("thinking") as Map<string, unknown>).get("effective")).toBe("<redacted>");
    expect((lastTurn.get("thinking") as Map<string, unknown>).get("requested")).toBe("high");
  });

  it("HUB_ROLES_ALLOW 原有 15 条路径一条不少（逐条比对路径元组），四层对象本身不登记", () => {
    const paths = HUB_ROLES_ALLOW.map(([path]) => path);
    const has = (...segments: string[]): boolean => paths.some((path) => path.length === segments.length && path.every((seg, i) => seg === segments[i]));
    for (const path of [
      ["posts", "*", "post"], ["posts", "*", "source"], ["posts", "*", "allowed_adapters", "*"],
      ["posts", "*", "adapter"], ["posts", "*", "provider"], ["posts", "*", "model"],
      ["posts", "*", "thinking"], ["posts", "*", "profile"], ["posts", "*", "runtime"],
      ["posts", "*", "fallback", "adapter"], ["posts", "*", "fallback", "provider"],
      ["posts", "*", "fallback", "model"], ["posts", "*", "fallback", "thinking"],
      ["posts", "*", "fallback", "profile"], ["posts", "*", "fallback", "runtime"],
    ]) {
      expect(has(...path), `既有路径 ${path.join(".")} 应仍在白名单里`).toBe(true);
    }
    // T031 只认 turn/last_turn 之下的叶子路径：这四层对象登记了会被判成「别的路径」
    for (const layer of [
      ["posts", "*", "turn"], ["posts", "*", "last_turn"], ["posts", "*", "turn", "budgets"], ["posts", "*", "last_turn", "thinking"],
    ]) {
      expect(has(...layer), `对象层 ${layer.join(".")} 不许登记`).toBe(false);
    }
    expect(paths).toHaveLength(30);
  });
});

describe("/preview 的白名单：站主回信的 preview.* 八条（T083 片一）", () => {
  const replyTo = "20261127T120000000000Z-planner-opus-abcdef";
  /** 把内核预览 JSON 过 PREVIEW_ALLOW，取出 preview 对象转成普通对象（state 已在别处 dropState，这里测白名单本身）。 */
  const previewOf = (fields: string): Record<string, unknown> => {
    const shown = redactJson(loads(`{"dry_run":true,"action":"hub.reply","needs_yes":false,"notes":[],"preview":${fields}}`), PREVIEW_ALLOW) as Map<string, unknown>;
    return plain(shown.get("preview") as PyValue) as Record<string, unknown>;
  };

  it("合格值原样放行：from/to/type 三个枚举、task_id、in_reply_to、rework/carry 为 null、sha256_12", () => {
    const shown = previewOf(
      `{"from":"站主","to":"womovie-c8","type":"回复","task_id":"T083","in_reply_to":"${replyTo}",`
      + `"decision":false,"rework":null,"carry":null,"facts_checked":false,"chars":16,"sha256_12":"abcdef012345"}`,
    );
    expect(shown).toEqual({
      from: "站主", to: "womovie-c8", type: "回复", task_id: "T083", in_reply_to: replyTo,
      decision: false, rework: null, carry: null, facts_checked: false, chars: 16n, sha256_12: "abcdef012345",
    });
  });

  it("带阶段后缀的 task_id 与七个 rework 放行；JEV 的 3j-jev/6j-jev 遮掉", () => {
    expect(previewOf('{"task_id":"T083-5-exec"}').task_id).toBe("T083-5-exec");
    expect(previewOf('{"rework":"3-gate-pre"}').rework).toBe("3-gate-pre");
    expect(previewOf('{"rework":"3j-jev"}').rework).toBe("<redacted>");
    expect(previewOf('{"rework":"6j-jev"}').rework).toBe("<redacted>");
  });

  it("越界值遮成 <redacted>：枚举之外、坏形状的 sha256_12 与 null/大写的 sha256_12", () => {
    expect(previewOf('{"from":"someone-else"}').from).toBe("<redacted>");
    expect(previewOf('{"to":"内核"}').to).toBe("<redacted>");
    expect(previewOf('{"type":"提问"}').type).toBe("<redacted>");
    expect(previewOf('{"task_id":"t083"}').task_id).toBe("<redacted>");
    expect(previewOf('{"in_reply_to":"not-a-msg-id"}').in_reply_to).toBe("<redacted>");
    expect(previewOf('{"carry":"attempt-001"}').carry).toBe("<redacted>"); // carry 本片恒 null，非 null 遮掉
    expect(previewOf('{"sha256_12":"xyz"}').sha256_12).toBe("<redacted>");
    expect(previewOf('{"sha256_12":null}').sha256_12).toBe("<redacted>"); // allowSha256_12 不放行 null
    expect(previewOf('{"sha256_12":"ABCDEF012345"}').sha256_12).toBe("<redacted>"); // 只收小写十六进制
  });
});

describe("/preview 的白名单：停止信的 type 与追加预算的四个数值叶子（T086 片一）", () => {
  /** 把内核预览 JSON 过 PREVIEW_ALLOW，取出 preview 对象转成普通对象（state 已在别处 dropState，这里测白名单本身）。 */
  const previewOf = (fields: string): Record<string, unknown> => {
    const shown = redactJson(loads(`{"dry_run":true,"action":"hub.stop","needs_yes":false,"notes":[],"preview":${fields}}`), PREVIEW_ALLOW) as Map<string, unknown>;
    return plain(shown.get("preview") as PyValue) as Record<string, unknown>;
  };

  it("type 放行「停止」与「回复」，枚举之外的遮掉；from/to/task_id/sha256_12 复用既有那几条", () => {
    expect(previewOf('{"from":"站主","to":"womovie-c8","type":"停止","task_id":"T086","chars":14,"sha256_12":"abcdef012345"}')).toEqual({
      from: "站主", to: "womovie-c8", type: "停止", task_id: "T086", chars: 14n, sha256_12: "abcdef012345",
    });
    expect(previewOf('{"type":"回复"}').type).toBe("回复");
    expect(previewOf('{"type":"提问"}').type).toBe("<redacted>");
  });

  it("budget 的四个叶子合格值原样放行；带 * 的三条逐元素遮（坏的是那一个元素，好的那一个原样留着）", () => {
    expect(previewOf('{"task_id":"T086","version":[2,3],"attempts_used":1,"max_attempts_total":[6,9],"max_wall_seconds_total":[0,60],"chars":5,"sha256_12":"abcdef012345"}')).toEqual({
      task_id: "T086", version: [2n, 3n], attempts_used: 1n, max_attempts_total: [6n, 9n], max_wall_seconds_total: [0n, 60n], chars: 5n, sha256_12: "abcdef012345",
    });
    expect(previewOf('{"version":[null,3]}').version).toEqual([null, 3n]); // 「现在」那一项可能是 null
    expect(previewOf('{"version":[-1,4]}').version).toEqual(["<redacted>", 4n]);
    expect(previewOf('{"version":[1.5,2]}').version).toEqual(["<redacted>", 2n]);
    expect(previewOf('{"version":["3",2]}').version).toEqual(["<redacted>", 2n]);
    expect(previewOf('{"max_attempts_total":[6,"9"]}').max_attempts_total).toEqual([6n, "<redacted>"]);
    expect(previewOf('{"max_attempts_total":[-1,3]}').max_attempts_total).toEqual(["<redacted>", 3n]);
    expect(previewOf('{"max_wall_seconds_total":[0,60]}').max_wall_seconds_total).toEqual([0n, 60n]);
    expect(previewOf('{"max_wall_seconds_total":[-1,3]}').max_wall_seconds_total).toEqual(["<redacted>", 3n]);
    expect(previewOf('{"max_wall_seconds_total":[1.5,3]}').max_wall_seconds_total).toEqual(["<redacted>", 3n]);
    expect(previewOf('{"attempts_used":2}').attempts_used).toBe(2n);
    expect(previewOf('{"attempts_used":null}').attempts_used).toBeNull();
    expect(previewOf('{"attempts_used":"2"}').attempts_used).toBe("<redacted>");
    expect(previewOf('{"attempts_used":-1}').attempts_used).toBe("<redacted>");
    // decision / facts_checked / chars 不登记：布尔与整数照 redactJson 的默认口径放行
    expect(previewOf('{"decision":false,"facts_checked":false,"chars":14}')).toEqual({ decision: false, facts_checked: false, chars: 14n });
  });
});

describe("hub recheck/sweep 的提交号、结果与逐元素白名单", () => {
  const previewOf = (json: string): Record<string, unknown> => (plain(redactJson(loads(`{"preview":${json}}`), PREVIEW_ALLOW)) as { preview: Record<string, unknown> })["preview"];

  it("preview.head 不是 40 位十六进制被遮成 <redacted>，40 位十六进制原样放行", () => {
    expect(previewOf('{"head":"not-a-commit","last":{"head":"' + "a".repeat(40) + '"}}')).toEqual({ head: "<redacted>", last: { head: "a".repeat(40) } });
  });

  it("last.flaky 逐元素两例：一个元素不合格被遮成 <redacted>、另一个合格元素原样留着", () => {
    expect(previewOf('{"last":{"flaky":["' + "b".repeat(40) + '","' + TOKEN + '"]}}')).toEqual({ last: { flaky: ["b".repeat(40), "<redacted>"] } });
  });

  it("recheck 的 last_check、lane_holder、scope_violations 合格值放行，越界值遮蔽", () => {
    expect(previewOf('{"last_check":{"check_ok":true,"check_exit":0,"status":"passed","scope_violations":0},"lane_holder":"exec-step"}')).toEqual({
      last_check: { check_ok: true, check_exit: 0n, status: "passed", scope_violations: 0n }, lane_holder: "exec-step",
    });
    expect(previewOf('{"last_check":{"check_exit":"0"},"lane_holder":"' + TOKEN + '"}')).toEqual({ last_check: { check_exit: "<redacted>" }, lane_holder: "<redacted>" });
  });

  it("hubRecheckResultData 先投影八个键，合格值放行、越界 scope_violations 遮蔽", () => {
    const projected = hubRecheckResultData(loads('{"task_id":"T097","attempt":"attempt-001","check_ok":false,"status":"failed","check_exit":1,"scope_violations":-1,"audit":"demo-audit","notes":["demo"],"extra":"drop"}'));
    expect(plain(redactJson(projected, HUB_RECHECK_RESULT_ALLOW))).toEqual({
      task_id: "T097", attempt: "attempt-001", check_ok: false, status: "failed", check_exit: 1n,
      scope_violations: "<redacted>", audit: "demo-audit", notes: ["demo"],
    });
  });
});

describe("IT-02 红线脱敏与白名单：HUB_ADAPTER_ENUM 去 pi / HUB_TURNS 保留 / PKCE / riskTier / PREVIEW account", () => {
  it("HUB_ROLES_ALLOW 遮蔽已移除的 pi 适配器，HUB_TURNS_ALLOW 仍保留历史回合里的 pi", () => {
    const roleOut = plain(
      redactJson(
        loads('{"posts":[{"post":"exec","source":"config","allowed_adapters":["quizs","pi"],"adapter":"pi"}]}'),
        HUB_ROLES_ALLOW,
      ),
    ) as { posts: Array<{ adapter: unknown; allowed_adapters: unknown[] }> };
    expect(roleOut.posts[0]?.adapter).toBe("<redacted>");
    expect(roleOut.posts[0]?.allowed_adapters).toEqual(["quizs", "<redacted>"]);

    const turnOut = plain(
      redactJson(
        loads('{"schema_version":"hub-turns.v1","task":"T081","turns":[{"turn_id":"t1","agent":"exec","adapter":"pi"}]}'),
        HUB_TURNS_ALLOW,
      ),
    ) as { turns: Array<{ adapter: unknown }> };
    expect(turnOut.turns[0]?.adapter).toBe("pi");
  });

  it("PKCE_LOGIN_ALLOW 放行合法会话字段并遮蔽非法或令牌形状值", () => {
    const sid = "A".repeat(43);
    const ok = plain(
      redactJson(
        loads(JSON.stringify({
          session_id: sid,
          state: "pending",
          authorize_url: "https://claude.ai/oauth/authorize?state=abc",
          redirect_uri: "http://127.0.0.1:54545/callback",
          provider: "claude-sub",
          account_id: "work.prod_1",
          error: null,
        })),
        PKCE_LOGIN_ALLOW,
      ),
    );
    expect(ok).toEqual({
      session_id: sid,
      state: "pending",
      authorize_url: "https://claude.ai/oauth/authorize?state=abc",
      redirect_uri: "http://127.0.0.1:54545/callback",
      provider: "claude-sub",
      account_id: "work.prod_1",
      error: null,
    });

    const bad = plain(
      redactJson(
        loads(JSON.stringify({
          session_id: "short",
          state: "bogus",
          authorize_url: "http://evil.example.com/auth",
          redirect_uri: "https://remote.example.com/cb",
          provider: TOKEN,
          account_id: "Bad Account",
          error: `boom ${TOKEN}`,
        })),
        PKCE_LOGIN_ALLOW,
      ),
    );
    expect(bad).toEqual({
      session_id: "<redacted>",
      state: "<redacted>",
      authorize_url: "<redacted>",
      redirect_uri: "<redacted>",
      provider: "<redacted>",
      account_id: "<redacted>",
      error: "<redacted>",
    });
  });

  it("PKCE_LOGIN_ALLOW 放行 Device Code 会话字段并遮蔽非法或令牌形状值；ACCOUNTS_ALLOW 放行 device_code 与 api_key", () => {
    const sid = "B".repeat(43);
    const deviceOk = plain(
      redactJson(
        loads(JSON.stringify({
          session_id: sid,
          flow: "device_code",
          state: "pending",
          authorize_url: "https://github.com/login/device?user_code=MOCK-4821",
          redirect_uri: null,
          user_code: "MOCK-4821",
          verification_uri: "https://github.com/login/device",
          verification_uri_complete: "https://github.com/login/device?user_code=MOCK-4821",
          interval: 5,
          expires_in: 900,
          provider: "copilot-oauth",
          account_id: "copilot.work_1",
          error: null,
          account: {
            account_id: "copilot.work_1",
            provider: "copilot-oauth",
            auth_mode: "device_code",
            status: "active",
            has_secret: true,
            has_refresh_token: true,
          },
        })),
        PKCE_LOGIN_ALLOW,
      ),
    );
    expect(deviceOk).toEqual({
      session_id: sid,
      flow: "device_code",
      state: "pending",
      authorize_url: "https://github.com/login/device?user_code=MOCK-4821",
      redirect_uri: null,
      user_code: "MOCK-4821",
      verification_uri: "https://github.com/login/device",
      verification_uri_complete: "https://github.com/login/device?user_code=MOCK-4821",
      interval: 5n,
      expires_in: 900n,
      provider: "copilot-oauth",
      account_id: "copilot.work_1",
      error: null,
      account: {
        account_id: "copilot.work_1",
        provider: "copilot-oauth",
        auth_mode: "device_code",
        status: "active",
        has_secret: true,
        has_refresh_token: true,
      },
    });

    const nullableOk = plain(
      redactJson(
        loads(JSON.stringify({
          session_id: sid,
          flow: "device_code",
          redirect_uri: "",
          user_code: null,
          verification_uri_complete: null,
        })),
        PKCE_LOGIN_ALLOW,
      ),
    );
    expect(nullableOk).toEqual({
      session_id: sid,
      flow: "device_code",
      redirect_uri: "",
      user_code: null,
      verification_uri_complete: null,
    });

    const deviceBad = plain(
      redactJson(
        loads(JSON.stringify({
          session_id: sid,
          flow: "implicit",
          user_code: TOKEN,
          verification_uri: "http://evil.example.com/device",
          verification_uri_complete: `https://github.com/login/device?tok=${TOKEN}`,
          interval: -1,
          expires_in: "900",
        })),
        PKCE_LOGIN_ALLOW,
      ),
    );
    expect(deviceBad).toEqual({
      session_id: sid,
      flow: "<redacted>",
      user_code: "<redacted>",
      verification_uri: "<redacted>",
      verification_uri_complete: "<redacted>",
      interval: "<redacted>",
      expires_in: "<redacted>",
    });

    const floatInterval = plain(
      redactJson(loads(JSON.stringify({ interval: 1.5, expires_in: -10 })), PKCE_LOGIN_ALLOW),
    );
    expect(floatInterval).toEqual({ interval: "<redacted>", expires_in: "<redacted>" });

    const acctModes = plain(
      redactJson(
        loads(JSON.stringify({
          accounts: [
            { account_id: "dev-1", provider: "copilot-oauth", auth_mode: "device_code", status: "active", has_secret: true, has_refresh_token: true },
            { account_id: "api-1", provider: "openai-api", auth_mode: "api_key", status: "active", has_secret: true, has_refresh_token: false },
            { account_id: "bad-1", provider: "openai-api", auth_mode: TOKEN, status: "active", has_secret: true, has_refresh_token: false },
          ],
        })),
        ACCOUNTS_ALLOW,
      ),
    ) as { accounts: Array<{ auth_mode: unknown }> };
    expect(acctModes.accounts.map((a) => a.auth_mode)).toEqual(["device_code", "api_key", "<redacted>"]);
  });

  it("ACCOUNT_PROVIDERS_ALLOW 放行 riskTier 与 oauthRiskWarning；PREVIEW_ALLOW 放行 binding/hub account", () => {
    const prov = plain(
      redactJson(
        loads(JSON.stringify({
          stub_enabled: true,
          providers: [
            {
              id: "claude-sub",
              tier: 1,
              authModes: ["oauth_pkce", "setup_token"],
              supportsUsage: true,
              tier1Implemented: true,
              riskTier: "subscription_oauth",
              oauthRiskWarning: "订阅 OAuth 风险提示",
            },
          ],
        })),
        ACCOUNT_PROVIDERS_ALLOW,
      ),
    ) as { providers: Array<{ riskTier: unknown; oauthRiskWarning: unknown }> };
    expect(prov.providers[0]?.riskTier).toBe("subscription_oauth");
    expect(prov.providers[0]?.oauthRiskWarning).toBe("订阅 OAuth 风险提示");

    const pv = plain(
      redactJson(
        loads(JSON.stringify({
          binding_changes: [{ role: "execution", before: { account: null }, after: { account: "work.prod_1" } }],
          hub_changes: [
            {
              post: "exec",
              before: { source: "default", account: null, fallback: { account: null } },
              after: { source: "config", account: "work.prod_1", fallback: { account: TOKEN } },
            },
          ],
        })),
        PREVIEW_ALLOW,
      ),
    );
    expect(pv).toEqual({
      binding_changes: [{ role: "execution", before: { account: null }, after: { account: "work.prod_1" } }],
      hub_changes: [
        {
          post: "exec",
          before: { source: "default", account: null, fallback: { account: null } },
          after: { source: "config", account: "work.prod_1", fallback: { account: "<redacted>" } },
        },
      ],
    });
  });

  it("CC Switch 凭据白名单：ACCOUNTS_ALLOW 与 ACCOUNT_TEST_ALLOW 放行自定义地址/协议/模型并遮蔽凭据形状", () => {
    const acct = plain(
      redactJson(
        loads(JSON.stringify({
          account: {
            account_id: "relay-1",
            provider: "custom-api",
            auth_mode: "api_key",
            status: "active",
            base_url: "https://openrouter.ai/api/v1",
            api_format: "openai.chat.v1",
            default_model: "anthropic/claude-sonnet-4",
            notes: "团队中转",
            website_url: "https://openrouter.ai",
            has_secret: true,
            has_refresh_token: false,
          },
        })),
        ACCOUNTS_ALLOW,
      ),
    ) as { account: Record<string, unknown> };
    expect(acct.account["base_url"]).toBe("https://openrouter.ai/api/v1");
    expect(acct.account["api_format"]).toBe("openai.chat.v1");
    expect(acct.account["default_model"]).toBe("anthropic/claude-sonnet-4");
    expect(acct.account["notes"]).toBe("团队中转");

    const probed = plain(
      redactJson(
        loads(JSON.stringify({
          reachable: true,
          auth_ok: true,
          http_status: 200,
          latency_ms: 88,
          endpoint: "https://openrouter.ai/api/v1/chat/completions",
          models_endpoint: "https://openrouter.ai/api/v1/models",
          models: ["gpt-5", TOKEN],
          error: null,
          note: "连接正常",
          checked_at: "2026-12-16T10:00:00Z",
        })),
        ACCOUNT_TEST_ALLOW,
      ),
    ) as { models: unknown[]; latency_ms: unknown; endpoint: unknown };
    expect(probed.endpoint).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(probed.latency_ms).toBe(88n);
    expect(probed.models).toEqual(["gpt-5", "<redacted>"]);

    // PREVIEW_ALLOW permits valid model IDs containing @ and + (matching MODEL_TOKEN_RE) while still redacting secrets
    const previewData = plain(
      redactJson(
        loads(JSON.stringify({
          binding_changes: [
            {
              role: "execution",
              before: { profile: null, runtime: null, adapter: null, provider: null, model: null, thinking: null, account: null },
              after: {
                profile: "relay-vertex",
                runtime: "quizs",
                adapter: "quizs",
                provider: "custom-api",
                model: "claude-3-5-sonnet@20241022+vision",
                thinking: "high",
                account: "relay-1",
              },
            },
          ],
          hub_changes: [
            {
              post: "exec",
              before: { source: "default", profile: null, runtime: null, adapter: null, provider: null, model: null, thinking: null, account: null },
              after: {
                source: "config",
                profile: "relay-vertex",
                runtime: "quizs",
                adapter: "quizs",
                provider: "custom-api",
                model: TOKEN,
                thinking: "high",
                account: "relay-1",
              },
            },
          ],
        })),
        PREVIEW_ALLOW,
      ),
    ) as {
      binding_changes: Array<{ after: { model: string } }>;
      hub_changes: Array<{ after: { model: string } }>;
    };
    expect(previewData.binding_changes[0]!.after.model).toBe("claude-3-5-sonnet@20241022+vision");
    expect(previewData.hub_changes[0]!.after.model).toBe("<redacted>");
  });
});
