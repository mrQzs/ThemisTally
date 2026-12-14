// 写操作的演示数据（A 片）：不联网，全部由 location.hash 里的 ?write= 情景决定（独立于 ?mock=，缺省或认不出按 ok）。
// 四个函数的信封与状态码照 ts/packages/ui 的写路由语义给出（第二节那张表逐行实现）；所有 Promise 都已兑现，
// 不用计时器（drop-* 的连接中断靠流程自己的轮询计时器推进）。
import type { Envelope, HubChange, HubChangeFallback, HubChangeSide, HubPostRow, HttpReply, OperationView, PreviewData, WriteAction, WriteArgs } from '../api';
import { HUB_ROLES_POSTS } from './hub-roles';
import profilesJson from './profiles.json';
import rolesJson from './roles.json';

export type WriteScenario =
  | 'ok'
  | 'warn'
  | 'exit1'
  | 'exit2'
  | 'exit3'
  | 'stale'
  | 'expired'
  | 'busy'
  | 'closing'
  | 'spawn'
  | 'toolarge'
  | 'timeout'
  | 'drop-done'
  | 'drop-lost'
  | 'drop-hang'
  | 'preview-fail'
  | 'preview-busy'
  | 'reread-fail'
  | 'reread-fail-exit1'
  | 'in-use'
  | 'preview-warn'
  | 'preview-invalid'
  | 'preview-registered'
  | 'hub-ok'
  | 'hub-warn'
  | 'hub-running'
  | 'hub-unset'
  | 'budget-queued';

const SCENARIOS: readonly WriteScenario[] = [
  'ok', 'warn', 'exit1', 'exit2', 'exit3', 'stale', 'expired', 'busy', 'closing', 'spawn', 'toolarge', 'timeout',
  'drop-done', 'drop-lost', 'drop-hang', 'preview-fail', 'preview-busy', 'reread-fail', 'reread-fail-exit1', 'in-use',
  'preview-warn', 'preview-invalid', 'preview-registered',
  'hub-ok', 'hub-warn', 'hub-running', 'hub-unset', 'budget-queued',
];

export function writeScenario(): WriteScenario {
  const hash = typeof window !== 'undefined' ? window.location.hash || '' : '';
  const q = hash.indexOf('?');
  if (q < 0) return 'ok';
  const query = hash.slice(q + 1);
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq) !== 'write') continue;
    const value = part.slice(eq + 1) as WriteScenario;
    if (SCENARIOS.includes(value)) return value;
  }
  return 'ok';
}

// credential_env 之类的数组参数：缺省（没传这个键）算空数组；按顺序原样展开，不拼成字符串。
function asStringArray(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

// 基础写 argv（不含 --expect-state、--yes、--dry-run、--json）：照 README :83–95 的写路由与服务侧 buildWriteArgv。
function baseArgv(action: WriteAction, args: WriteArgs): string[] {
  const s = args as Record<string, string>;
  if (action === 'preset.use') return ['config', 'preset', 'use', s.name];
  if (action === 'preset.remove') return ['config', 'preset', 'remove', s.name];
  if (action === 'preset.save') {
    // 逐字照服务侧 buildWriteArgv：位置 name，有 description 加 --description=，有 roles 加 --roles=（逗号连接），force === 'true' 加 --force。
    const out = ['config', 'preset', 'save', s.name];
    if (s.description) out.push('--description=' + s.description);
    const roles = asStringArray(args.roles);
    if (roles.length > 0) out.push('--roles=' + roles.join(','));
    if (s.force === 'true') out.push('--force');
    return out;
  }
  if (action === 'profile.remove') return ['config', 'profile', 'remove', s.profile];
  if (action === 'runtime.remove') return ['config', 'runtime', 'remove', s.runtime];
  if (action === 'runtime.add') {
    // 逐字照服务侧 buildWriteArgv：位置 id、--adapter=<a>，有 command 再加 --command=JSON.stringify(command)。
    const out = ['config', 'runtime', 'add', s.runtime, '--adapter=' + s.adapter];
    const command = asStringArray(args.command);
    if (command.length > 0) out.push('--command=' + JSON.stringify(command));
    return out;
  }
  if (action === 'config.rollback') return ['config', 'rollback', s.number];
  if (action === 'role.set') {
    // 逐字照服务侧 buildWriteArgv：位置 role、位置 target，有 host 才加 --host=，有 cadence_seconds 才加 --cadence-seconds=。
    const out = ['config', 'role', 'set', s.role, s.target];
    if (s.host) out.push('--host=' + s.host);
    if (s.cadence_seconds) out.push('--cadence-seconds=' + s.cadence_seconds);
    return out;
  }
  if (action === 'role.match') {
    const out = ['config', 'role', 'match', '--answers=' + (s.answers ?? '{}'), '--scope=' + (s.scope || 'all')];
    if (s.include_all_dispatcher === 'true') out.push('--include-all-dispatcher');
    out.push('--apply');
    return out;
  }
  if (action === 'role.apply_all') {
    const out = ['config', 'role', 'apply-all', '--profile=' + s.profile];
    if (s.include_all_dispatcher === 'true') out.push('--include-all-dispatcher');
    return out;
  }
  if (action === 'config.decisions') {
    return ['config', 'decisions', s.mode];
  }
  if (action === 'hub.set') {
    const out = ['config', 'hub', 'set', s.post, s.profile];
    if (s.fallback) out.push('--fallback=' + s.fallback);
    return out;
  }
  if (action === 'hub.unset') return ['config', 'hub', 'unset', s.post];
  if (action === 'plugin.enable') return ['plugins', 'enable', s.id];
  if (action === 'plugin.disable') return ['plugins', 'disable', s.id];
  if (action === 'profile.add') {
    const out = ['config', 'profile', 'add', s.profile, '--runtime=' + s.runtime, '--model=' + s.model];
    if (s.thinking) out.push('--thinking=' + s.thinking);
    for (const name of asStringArray(args.credential_env)) out.push('--credential-env=' + name);
    if (s.account) out.push('--account=' + s.account);
    return out;
  }
  // profile.edit：runtime/model/thinking/account 传了才加对应的 --opt=值（account 允许空串用于解绑）；--credential-env 一项一个，按数组顺序。
  const out = ['config', 'profile', 'edit', s.profile];
  if (s.runtime) out.push('--runtime=' + s.runtime);
  if (s.model) out.push('--model=' + s.model);
  if (s.thinking) out.push('--thinking=' + s.thinking);
  for (const name of asStringArray(args.credential_env)) out.push('--credential-env=' + name);
  if (s.account !== undefined) out.push('--account=' + s.account);
  return out;
}

// 执行时起的命令行：基础 argv 加 --expect-state=<state>（演示里 needs_yes 恒假，不加 --yes，不带 --json）。
function writeArgv(action: WriteAction, args: WriteArgs): string[] {
  return [...baseArgv(action, args), '--expect-state=<state>'];
}

function env<T>(over: Partial<Envelope<T>>): Envelope<T> {
  return { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 0, ...over } as Envelope<T>;
}

// 每个预览签发一个不重复的确认号（43 位量级；流程把它当操作号用，drop-* 的轮询按它记次数）。
// opActions 记全部 action（A 片 getOperation 按它反推 args 用）；opArgs 只记 B 片四个新 action 的 (action, args)，
// 供 B 片写函数核对确认号与参数（第二节）。
let opSeq = 0;
const opActions = new Map<string, string>();
const opArgs = new Map<string, { action: string; args: WriteArgs }>();
const opPolls = new Map<string, number>();

// B 片四个删除/回滚加本片两个 profile 写动作与七端岗位两个：opArgs 记下它们的 (action, args)，供写函数核对确认号与参数（第二节）。
const NEW_ACTIONS = new Set<string>([
  'preset.remove',
  'profile.remove',
  'runtime.remove',
  'config.rollback',
  'profile.add',
  'profile.edit',
  'hub.set',
  'hub.unset',
  'runtime.add',
  'role.set',
  'preset.save',
  'role.match',
  'role.apply_all',
  'config.decisions',
]);

function newOpId(action: string, args: WriteArgs): string {
  opSeq += 1;
  const id = `op${opSeq}${'y'.repeat(40)}`.slice(0, 43);
  opActions.set(id, action);
  if (NEW_ACTIONS.has(action)) opArgs.set(id, { action, args });
  return id;
}

// hub-warn 的同模型警告与 hub-running 的在跑回合：照内核 _hub_warnings 与 hub_running_turns 的说法逐字。
const HUB_SAME_MODEL_WARN = '合同端与审核端用的是同一个模型（bb/step-5-preview）：审核少一层独立性；照样生效';
const HUB_RUNNING_TURN = '审核端（audit）：2 个回合在跑';

// 七端岗位的内核缺省（hub.unset 的 after 侧）：出自 scripts/kit_roles.py 的 HUB_DEFAULTS（adapter/provider/model/thinking
// 与替补；与 src/mock/hub-roles.ts 同一理由，桩里另放一份）。替补按服务形状给六个字段（profile 与 runtime 是 null）。
const HUB_DEFAULTS: Record<string, { adapter: string; provider: string | null; model: string | null; thinking: string; fallback: HubChangeFallback | null }> = {
  coordinator: {
    adapter: 'quizs', provider: 'deepseek', model: 'deepseek-flash', thinking: 'high',
    fallback: { profile: null, runtime: null, adapter: 'pi', provider: 'dsf', model: 'deepseek-flash', thinking: 'high' },
  },
  planner: { adapter: 'claude-code', provider: null, model: 'claude-opus-5-5', thinking: 'max', fallback: null },
  contract: { adapter: 'pi', provider: 'minimax', model: 'MiniMax-M3.1-Flash', thinking: 'high', fallback: null },
  gate: { adapter: 'pi', provider: 'cc-switch-zhipu-glm', model: 'glm-5.3', thinking: 'high', fallback: null },
  audit: { adapter: 'pi', provider: 'minimax', model: 'MiniMax-M3.1-Flash', thinking: 'max', fallback: null },
  exec: { adapter: 'pi', provider: 'cc-switch-step-fun', model: 'step-5-preview', thinking: 'high', fallback: null },
};

// before 侧：hub 名册里该岗位的一行（source 加六个字段与替补；缺省行的替补只有四键，取不到 profile/runtime 当 null）。
function hubBeforeSide(row: HubPostRow): HubChangeSide {
  return {
    source: row.source,
    profile: row.profile,
    runtime: row.runtime,
    adapter: row.adapter,
    provider: row.provider,
    model: row.model,
    thinking: row.thinking,
    fallback: row.fallback === null ? null : {
      profile: row.fallback.profile ?? null,
      runtime: row.fallback.runtime ?? null,
      adapter: row.fallback.adapter,
      provider: row.fallback.provider,
      model: row.fallback.model,
      thinking: row.fallback.thinking,
    },
  };
}

// after 侧（hub.set）：内核整条替换绑定，所以 source 恒 config、profile 恒取 args.profile（即使这个 id 不在
// profiles.json 里也照取）；其余字段与替补都取 profiles.json 里那一行，表里没有就全为 null。
function hubSetSide(args: WriteArgs): HubChangeSide {
  const s = args as Record<string, string>;
  const main = profilesJson.profiles.find((p) => p.id === s.profile) ?? null;
  const sub = s.fallback ? profilesJson.profiles.find((p) => p.id === s.fallback) ?? null : null;
  return {
    source: 'config',
    profile: s.profile ?? null,
    runtime: main?.runtime ?? null,
    adapter: main?.adapter ?? null,
    provider: main?.provider ?? null,
    model: main?.model ?? null,
    thinking: main?.options?.thinking ?? null,
    fallback: sub === null ? null : {
      profile: sub.id,
      runtime: sub.runtime,
      adapter: sub.adapter,
      provider: sub.provider,
      model: sub.model,
      thinking: sub.options?.thinking ?? null,
    },
  };
}

// after 侧（hub.unset）：回到内核缺省（缺省绑定不挂 profile，profile 与 runtime 恒 null）。
function hubDefaultSide(post: string): HubChangeSide {
  const d = HUB_DEFAULTS[post];
  return {
    source: 'default',
    profile: null,
    runtime: null,
    adapter: d?.adapter ?? null,
    provider: d?.provider ?? null,
    model: d?.model ?? null,
    thinking: d?.thinking ?? null,
    fallback: d?.fallback ?? null,
  };
}

function previewData(action: WriteAction, args: WriteArgs, confirmation: string): PreviewData {
  // 预览命令照 README :83–95：基础 argv 加 --dry-run --json（对话框的「将运行的命令」另去掉这两个开关）。
  const command = [...baseArgv(action, args), '--dry-run', '--json'];
  if (action === 'preset.use') {
    return {
      binding_changes: [{ role: 'execution', from: 'step-high', to: 'step-low' }],
      resources: ['roles'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'config.rollback') {
    // 夹具里最新一条（#42）时绑定不变（空）；其余编号给一条演示变化。
    return {
      binding_changes: args.number === '42' ? [] : [{ role: 'execution', from: 'step-low', to: 'step-high' }],
      resources: ['config'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'profile.add' || action === 'profile.edit') {
    // 两个 profile 写动作：binding_changes 恒空（改动靠变化区摘要说明）；WARN 由 preview-warn 情景注入。
    return {
      binding_changes: [],
      resources: ['profiles'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'runtime.add') {
    // 登记运行时：binding_changes 恒空（改动靠变化区摘要说明）；resources 有命令时带 local（本机文件）。
    return {
      binding_changes: [],
      resources: asStringArray(args.command).length > 0 ? ['config', 'local'] : ['config'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'preset.save') {
    // 保存方案（本片一个写动作）：binding_changes 恒空（改动靠变化区摘要说明），resources 只涉及方案表。
    return {
      binding_changes: [],
      resources: ['presets'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'role.set') {
    // 角色绑定（本片一个写动作）：from 取夹具里这个角色当前绑定的显示值（无头取 profile，其余取 mode，取不到给占位符），
    // to 取 target；两者相同（没有变化）就不给这一项，写确认框回落到变化区摘要。
    const s = args as Record<string, string>;
    const row = rolesJson.roles.find((r) => r.role === s.role);
    const binding = row?.binding as { mode?: string; profile?: string } | undefined;
    const from =
      binding == null ? '—'
        : binding.mode === 'headless' ? binding.profile ?? '—'
        : binding.mode ?? '—';
    return {
      binding_changes: from === s.target ? [] : [{ role: s.role, from, to: s.target }],
      resources: ['roles'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'role.match') {
    return {
      binding_changes: [{ role: 'execution', from: 'step-high', to: profilesJson.profiles[0]?.id ?? 'step-high' }],
      resources: ['roles', 'hub'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'role.apply_all') {
    const s = args as Record<string, string>;
    return {
      binding_changes: [{ role: 'execution', from: 'step-high', to: s.profile }],
      resources: ['roles', 'hub'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'config.decisions') {
    return {
      binding_changes: [],
      resources: ['config'],
      notes: [],
      warnings: [],
      running_attempts: [],
      needs_yes: false,
      command,
      confirmation,
      hub_changes: [],
      running_turns: [],
    };
  }
  if (action === 'hub.set' || action === 'hub.unset') {
    // 七端岗位两个写动作：binding_changes 恒空（岗位绑定不在角色绑定表里），前后对比按夹具算 hub_changes。
    // hub-ok 与 hub-unset 是显式别名：与缺省 ok 情景下的岗位预览行为一致（URL 能直接点名这两种情景）。
    const s = args as Record<string, string>;
    const row = HUB_ROLES_POSTS.posts.find((p) => p.post === s.post);
    const scenario = writeScenario();
    const hub_changes: HubChange[] =
      row === undefined
        ? []
        : [{
            post: row.post,
            before: hubBeforeSide(row),
            after: action === 'hub.set' ? hubSetSide(args) : hubDefaultSide(row.post),
          }];
    return {
      binding_changes: [],
      resources: ['hub'],
      notes: [],
      warnings: scenario === 'hub-warn' ? [HUB_SAME_MODEL_WARN] : [],
      running_attempts: [],
      running_turns: scenario === 'hub-running' ? [HUB_RUNNING_TURN] : [],
      needs_yes: scenario === 'hub-running',
      command,
      confirmation,
      hub_changes,
    };
  }
  // 三个删除与插件启停：binding_changes 恒空（删除靠变化区摘要说明）。
  return {
    binding_changes: [],
    resources: ['plugins'],
    notes: [],
    warnings: [],
    running_attempts: [],
    needs_yes: false,
    command,
    confirmation,
    hub_changes: [],
    running_turns: [],
  };
}

export function mockPreview(action: WriteAction, args: WriteArgs): Promise<HttpReply<PreviewData>> {
  const scenario = writeScenario();
  const command = [...baseArgv(action, args), '--dry-run', '--json'];
  if (scenario === 'preview-busy') {
    return Promise.resolve({
      status: 503,
      body: env({ ok: false, exit_code: null, messages: ['ERROR 服务繁忙，请稍后重试'], command }),
    });
  }
  if (scenario === 'preview-fail') {
    return Promise.resolve({
      status: 200,
      body: env({ ok: false, exit_code: 2, messages: ['ERROR 预览不合格：参数不符合组合规则'], command }),
    });
  }
  if (scenario === 'preview-invalid') {
    // 预览就不合法：400、ok:false、退出码 null、无 data、一行内核原文（界面在表单底部显示这行并禁用 [确认…]）。
    return Promise.resolve({
      status: 400,
      body: env<PreviewData>({ ok: false, exit_code: null, data: null, messages: ['ERROR: model 不合法'], command }),
    });
  }
  if (scenario === 'preview-registered') {
    // 内核退出 1 的预览：200、ok 假、退出码 1、无 data、一行内核原文，不签发确认号（界面据此禁用 [确认…]）。
    return Promise.resolve({
      status: 200,
      body: env<PreviewData>({ ok: false, exit_code: 1, data: null, messages: [registeredMessage(args)], command }),
    });
  }
  const id = newOpId(action, args);
  const data = previewData(action, args, id);
  if (scenario === 'preview-warn') {
    // 预览带一行 WARN：有 model 时点名叫模型，没有 model 时写「模型不在」；执行与终态照 ok（成功）。
    const model = typeof args.model === 'string' && args.model ? args.model : null;
    data.warnings = [model ? `WARN: 模型 ${model} 不在 pi --list-models 的列表里` : 'WARN: 模型不在 pi --list-models 的列表里'];
  }
  return Promise.resolve({
    status: 200,
    body: { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 },
  });
}

// in-use 的内核原文（合同第五节）：三个删除各有原文；config.rollback 与 A 片 action 照 exit1 的报错行。
function inUseMessage(action: WriteAction, args: WriteArgs): string {
  const s = args as Record<string, string>;
  if (action === 'preset.remove') {
    return `ERROR: 方案 ${s.name} 正在用：先 preset use 别的方案，或 config unset active_preset`;
  }
  if (action === 'profile.remove') {
    return `ERROR: profile ${s.profile} 被 roles.execution 引用：先改这些绑定或方案`;
  }
  if (action === 'runtime.remove') {
    return `ERROR: runtime ${s.runtime} 被 profile step-high、step-low 引用：先改或删这些 profile`;
  }
  return 'ERROR 内核拒绝：profile step-low 不存在';
}

// preview-registered 的内核原文（合同第五节）：同一个 id 已登记为别的适配器，内核退出 1 并要用户加 --force
// （界面不提供 force，也不替用户改适配器）。已登记的适配器取五值里与请求不同的第一个。
function registeredMessage(args: WriteArgs): string {
  const s = args as Record<string, string>;
  const adapters = ['pi', 'claude-code', 'codex', 'opencode', 'quizs'];
  const registered = adapters.find((a) => a !== s.adapter) ?? 'pi';
  return `ERROR: runtime ${s.runtime} 已登记为 ${registered}；改 adapter 要加 --force`;
}

// 执行响应：第二节「执行」列。drop-* 由写函数直接抛错，不在这里。
function executeEnvelope(scenario: WriteScenario, action: WriteAction, args: WriteArgs): Envelope<null> {
  const command = writeArgv(action, args);
  switch (scenario) {
    case 'in-use':
      return env({ ok: false, exit_code: 1, messages: [inUseMessage(action, args)], command });
    case 'warn':
      return env({
        output: ['WARN 执行端已固定，切换不影响正在运行的 attempt'],
        messages: ['WARN 有一个 attempt 在运行：ui-readonly-api/attempt-001'],
        command,
      });
    case 'exit1':
      return env({ ok: false, exit_code: 1, messages: ['ERROR 内核拒绝：profile step-low 不存在'], command });
    case 'exit2':
      return env({ ok: false, exit_code: 2, messages: ['ERROR 用法错误：preset use 需要一个方案名'], command });
    case 'exit3':
      return env({ ok: false, exit_code: 3, messages: ['ERROR 内核拒绝：写不进去配置文件'], command });
    case 'reread-fail-exit1':
      // 与 exit1 同一份执行响应（200 ok:false 退出 1），区别在重读：本情景让重读失败。
      return env({ ok: false, exit_code: 1, messages: ['ERROR 内核拒绝：profile step-low 不存在'], command });
    case 'stale':
      return env({ ok: false, exit_code: 4, messages: ['ERROR 在预览之后配置被改动了，请重新预览'], command });
    case 'expired':
      return env({ ok: false, exit_code: null, messages: ['ERROR 确认号无效、已过期或已用过：请重新预览'], command });
    case 'busy':
      return env({ ok: false, exit_code: null, messages: ['ERROR 服务繁忙，请稍后重试'], command });
    case 'closing':
      return env({ ok: false, exit_code: null, messages: ['ERROR 服务正在关闭'], command });
    case 'spawn':
      return env({ ok: false, exit_code: null, messages: ['ERROR 起不了内核子进程'], command });
    case 'toolarge':
      return env({ ok: false, exit_code: null, messages: ['ERROR 内核输出超过上限'], command });
    case 'timeout':
      return env({ ok: false, exit_code: null, messages: ['ERROR: 命令超时（90 秒），子进程已结束；请改用 CLI 查看'], command });
    default:
      return env({ command });
  }
}

function executeStatus(scenario: WriteScenario): number {
  switch (scenario) {
    case 'stale':
    case 'expired':
      return 409;
    case 'busy':
    case 'closing':
      return 503;
    case 'spawn':
    case 'toolarge':
      return 500;
    case 'timeout':
      return 504;
    default:
      return 200;
  }
}

function executeReply(scenario: WriteScenario, action: WriteAction, args: WriteArgs): HttpReply<null> {
  return { status: executeStatus(scenario), body: executeEnvelope(scenario, action, args) };
}

function writeCall(scenario: WriteScenario, action: WriteAction, args: WriteArgs): Promise<HttpReply<null>> {
  if (scenario === 'drop-done' || scenario === 'drop-lost' || scenario === 'drop-hang') {
    return Promise.reject(new Error('连接中断'));
  }
  return Promise.resolve(executeReply(scenario, action, args));
}

export function mockUsePreset(name: string, _confirmation: string): Promise<HttpReply<null>> {
  return writeCall(writeScenario(), 'preset.use', { name });
}

export function mockSetPluginEnabled(id: string, enabled: boolean, _confirmation: string): Promise<HttpReply<null>> {
  return writeCall(writeScenario(), enabled ? 'plugin.enable' : 'plugin.disable', { id });
}

// 确认号与参数核对（第二节）：两个对象的键数相同、逐键相等；值是数组时长度相同且按顺序逐项相等（不把数组拼成字符串再比）。
function sameValue(a: string | string[], b: string | string[]): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => v === b[i]);
  }
  return a === b;
}

function sameArgs(a: WriteArgs, b: WriteArgs): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => sameValue(a[k], b[k]));
}

function confirmWrite(action: WriteAction, args: WriteArgs, confirmation: string): Promise<HttpReply<null>> {
  const stored = opArgs.get(confirmation);
  if (!stored || stored.action !== action || !sameArgs(stored.args, args)) {
    return Promise.resolve({
      status: 409,
      body: env({
        ok: false,
        exit_code: null,
        messages: ['ERROR 确认号无效、已过期或已用过：请重新预览'],
        command: writeArgv(action, args),
      }),
    });
  }
  return writeCall(writeScenario(), action, args);
}

export function mockRemovePreset(name: string, confirmation: string): Promise<HttpReply<null>> {
  return confirmWrite('preset.remove', { name }, confirmation);
}

// 本片一个写函数：保存方案。args 含 name（与预览时收的那一份逐键相同），整理成 WriteArgs 后走同一套确认号与参数核对。
export function mockSavePreset(
  args: { name: string; roles: string[]; description?: string; force?: string },
  confirmation: string,
): Promise<HttpReply<null>> {
  const w: WriteArgs = { name: args.name, roles: args.roles };
  if (args.description !== undefined) w.description = args.description;
  if (args.force !== undefined) w.force = args.force;
  return confirmWrite('preset.save', w, confirmation);
}

export function mockRemoveProfile(profile: string, confirmation: string): Promise<HttpReply<null>> {
  return confirmWrite('profile.remove', { profile }, confirmation);
}

export function mockRemoveRuntime(runtime: string, confirmation: string): Promise<HttpReply<null>> {
  return confirmWrite('runtime.remove', { runtime }, confirmation);
}

// 本片一个写函数：把带类型的参数整理成 WriteArgs（command 为空数组时不传这个键），再走同一套确认号与参数核对。
export function mockAddRuntime(
  args: { runtime: string; adapter: string; command?: string[] },
  confirmation: string,
): Promise<HttpReply<null>> {
  const w: WriteArgs = { runtime: args.runtime, adapter: args.adapter };
  if (args.command && args.command.length > 0) w.command = args.command;
  return confirmWrite('runtime.add', w, confirmation);
}

export function mockRollback(number: number, confirmation: string): Promise<HttpReply<null>> {
  return confirmWrite('config.rollback', { number: String(number) }, confirmation);
}

// 本片两个写函数：把带类型的参数整理成 WriteArgs（credential_env 为空数组时不传这个键），再走同一套确认号与参数核对。
function profileArgs(args: {
  profile: string;
  runtime?: string;
  model?: string;
  thinking?: string;
  credential_env?: string[];
  account?: string;
}): WriteArgs {
  const w: WriteArgs = { profile: args.profile };
  if (args.runtime !== undefined) w.runtime = args.runtime;
  if (args.model !== undefined) w.model = args.model;
  if (args.thinking !== undefined) w.thinking = args.thinking;
  if (args.credential_env && args.credential_env.length > 0) w.credential_env = args.credential_env;
  if (args.account !== undefined) w.account = args.account;
  return w;
}

export function mockAddProfile(
  args: { profile: string; runtime: string; model: string; thinking?: string; credential_env?: string[]; account?: string },
  confirmation: string,
): Promise<HttpReply<null>> {
  return confirmWrite('profile.add', profileArgs(args), confirmation);
}

export function mockEditProfile(
  args: { profile: string; runtime?: string; model?: string; thinking?: string; credential_env?: string[]; account?: string },
  confirmation: string,
): Promise<HttpReply<null>> {
  return confirmWrite('profile.edit', profileArgs(args), confirmation);
}

// 七端岗位两个写函数：把带类型的参数整理成 WriteArgs（fallback 传了才带），再走同一套确认号与参数核对。
export function mockSetHubRole(
  args: { post: string; profile: string; fallback?: string },
  confirmation: string,
): Promise<HttpReply<null>> {
  const w: WriteArgs = { post: args.post, profile: args.profile };
  if (args.fallback !== undefined) w.fallback = args.fallback;
  return confirmWrite('hub.set', w, confirmation);
}

export function mockUnsetHubRole(post: string, confirmation: string): Promise<HttpReply<null>> {
  return confirmWrite('hub.unset', { post }, confirmation);
}

// 本片一个写函数：把带类型的参数整理成 WriteArgs（host 与 cadence_seconds 传了才带），再走同一套确认号与参数核对。
export function mockSetRoleBinding(
  args: { role: string; target: string; host?: string; cadence_seconds?: string },
  confirmation: string,
): Promise<HttpReply<null>> {
  const w: WriteArgs = { role: args.role, target: args.target };
  if (args.host !== undefined) w.host = args.host;
  if (args.cadence_seconds !== undefined) w.cadence_seconds = args.cadence_seconds;
  return confirmWrite('role.set', w, confirmation);
}

export function mockApplyMatch(
  args: { answers: Record<string, string> | string; scope?: string; include_all_dispatcher?: boolean | string },
  confirmation: string,
): Promise<HttpReply<null>> {
  const w: WriteArgs = {
    answers: typeof args.answers === 'string' ? args.answers : JSON.stringify(args.answers),
  };
  if (args.scope !== undefined && args.scope !== '') w.scope = args.scope;
  if (args.include_all_dispatcher === true || args.include_all_dispatcher === 'true') {
    w.include_all_dispatcher = 'true';
  }
  return confirmWrite('role.match', w, confirmation);
}

export function mockApplyAllRoles(
  args: { profile: string; include_all_dispatcher?: boolean | string },
  confirmation: string,
): Promise<HttpReply<null>> {
  const w: WriteArgs = { profile: args.profile };
  if (args.include_all_dispatcher === true || args.include_all_dispatcher === 'true') {
    w.include_all_dispatcher = 'true';
  }
  return confirmWrite('role.apply_all', w, confirmation);
}

export function mockSetDecisionsMode(mode: 'off' | 'shadow' | 'on', confirmation: string): Promise<HttpReply<null>> {
  return confirmWrite('config.decisions', { mode }, confirmation);
}

// 操作终态的信封：连接中断后由 getOperation 查到，照当时会跑完的信封给出（WARN/ERROR 照常显示）。
function terminalEnvelope(scenario: WriteScenario, action: WriteAction, args: WriteArgs): Envelope<null> | null {
  switch (scenario) {
    case 'ok':
    case 'preview-warn':
    case 'preview-invalid':
      return env({ command: writeArgv(action, args) });
    case 'warn':
      return env({
        output: ['WARN 执行端已固定，切换不影响正在运行的 attempt'],
        messages: ['WARN 有一个 attempt 在运行：ui-readonly-api/attempt-001'],
        command: writeArgv(action, args),
      });
    case 'exit1':
    case 'exit2':
    case 'exit3':
    case 'in-use':
      return executeEnvelope(scenario, action, args);
    case 'stale':
      return executeEnvelope('stale', action, args);
    case 'timeout':
      return executeEnvelope('timeout', action, args);
    case 'closing':
      return executeEnvelope('closing', action, args);
    case 'spawn':
      return executeEnvelope('spawn', action, args);
    case 'toolarge':
      return executeEnvelope('toolarge', action, args);
    default:
      return null;
  }
}

function opView(id: string, over: Partial<OperationView>): OperationView {
  return {
    id,
    action: opActions.get(id) ?? 'preset.use',
    state: 'succeeded',
    reason: null,
    created_ms: 0,
    started_ms: 0,
    finished_ms: 0,
    envelope: null,
    ...over,
  };
}

function notFound(id: string): HttpReply<OperationView> {
  return {
    status: 404,
    body: { ok: false, exit_code: null, data: null, output: [], messages: ['ERROR 没有这个操作'], command: ['operations', id], elapsed_ms: 0 },
  };
}

function ok(view: OperationView): HttpReply<OperationView> {
  return { status: 200, body: { ok: true, exit_code: 0, data: view, output: [], messages: [], command: view.envelope?.command ?? [], elapsed_ms: 0 } };
}

export function mockGetOperation(id: string): Promise<HttpReply<OperationView>> {
  const scenario = writeScenario();
  const action = (opActions.get(id) ?? 'preset.use') as WriteAction;
  // B 片四个新 action 的 args 取自 opArgs（预览时记下）；A 片照旧按 action 反推。
  const args: WriteArgs =
    opArgs.get(id)?.args ?? (action === 'preset.use' ? { name: 'economy' } : { id: 'code-change' });
  switch (scenario) {
    case 'ok':
    case 'warn':
    case 'preview-warn':
    case 'preview-invalid':
      return Promise.resolve(ok(opView(id, { state: 'succeeded', finished_ms: 5, envelope: terminalEnvelope(scenario, action, args) })));
    case 'exit1':
    case 'exit2':
    case 'exit3':
    case 'in-use':
      return Promise.resolve(ok(opView(id, { state: 'failed', reason: 'exit', finished_ms: 5, envelope: terminalEnvelope(scenario, action, args) })));
    case 'stale':
      return Promise.resolve(ok(opView(id, { state: 'stale', finished_ms: 5, envelope: terminalEnvelope('stale', action, args) })));
    case 'timeout':
      return Promise.resolve(ok(opView(id, { state: 'timed_out', finished_ms: 5, envelope: terminalEnvelope('timeout', action, args) })));
    case 'closing':
      return Promise.resolve(ok(opView(id, { state: 'failed', reason: 'closing', finished_ms: 5, envelope: terminalEnvelope('closing', action, args) })));
    case 'spawn':
      return Promise.resolve(ok(opView(id, { state: 'failed', reason: 'spawn-error', finished_ms: 5, envelope: terminalEnvelope('spawn', action, args) })));
    case 'toolarge':
      return Promise.resolve(ok(opView(id, { state: 'failed', reason: 'output-too-large', finished_ms: 5, envelope: terminalEnvelope('toolarge', action, args) })));
    case 'expired':
    case 'busy':
    case 'drop-lost':
      return Promise.resolve(notFound(id));
    case 'drop-done': {
      const n = opPolls.get(id) ?? 0;
      opPolls.set(id, n + 1);
      if (n === 0) {
        return Promise.resolve(ok(opView(id, { state: 'running', started_ms: 1, finished_ms: null, envelope: null })));
      }
      return Promise.resolve(ok(opView(id, { state: 'succeeded', started_ms: 1, finished_ms: 5, envelope: terminalEnvelope('ok', action, args) })));
    }
    case 'drop-hang':
      return Promise.resolve(ok(opView(id, { state: 'running', started_ms: 1, finished_ms: null, envelope: null })));
    default:
      return Promise.resolve(notFound(id));
  }
}
