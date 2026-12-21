// 写操作流程状态机（UI 设计 8.3）：预览 → 确认 → 执行 → 重读 → 结果。成功只在重读之后才说（W3）；
// 连接中断先轮询 getOperation 再下结论（D12）；计时器在卸载与流程重置时清掉。
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addProfile,
  addRuntime,
  applyAllRoles,
  applyMatch,
  editProfile,
  getConfig,
  getHubRoles,
  getOperation,
  getPlugins,
  getPresets,
  getProfiles,
  getRoles,
  getRuntimes,
  preview,
  removePreset,
  removeProfile,
  removeRuntime,
  rollback,
  savePreset,
  setDecisionsMode,
  setRoleBinding,
  setHubRole,
  setPluginEnabled,
  unsetHubRole,
  usePreset,
  type Envelope,
  type OperationView,
  type WriteAction,
  type WriteArgs,
} from '../api';
import { dispatchCommand } from '../components';
import { liveClient } from '../live/mode';
import { writeScenario } from '../mock/writes';
import {
  decisionsSnapshot,
  hubSnapshot,
  pluginSnapshot,
  presetRemoveSnapshot,
  presetSnapshot,
  profileRemoveSnapshot,
  profileSnapshot,
  roleMatchSnapshot,
  roleSnapshot,
  rollbackSnapshot,
  runtimeRemoveSnapshot,
  sameSnapshot,
} from './snapshots';
import {
  classifyTerminal,
  classifyWrite,
  errorText,
  finalFromReread,
  type FinalState,
  type WriteClass,
} from './writeOutcome';
import type { ConfirmContent, FlowRender, FlowView } from './WriteConfirmDialog';

export interface WriteSpec {
  action: WriteAction;
  // 参数放宽成 WriteArgs（T024）：旧调用处传 Record<string,string> 仍然合法；数组按顺序原样传给服务。
  args: WriteArgs;
  /** 对话框标题：动词加对象，如「切换到方案 economy？」；缺省由 titleOf(action, args) 补上。 */
  title?: string;
  /** 无在跑任务且无告警时静默完成 preview → 执行 → 重读，直接弹轻提示而不弹二次确认框。 */
  direct?: boolean;
}

// profile.add / profile.edit 的写参数（键名与服务侧 WRITE_ACTIONS 一一对应）；spec.args 是 WriteArgs，这里按下标取出。
type AddProfileArgs = { profile: string; runtime: string; model: string; thinking?: string; credential_env?: string[]; account?: string };
type EditProfileArgs = { profile: string; runtime?: string; model?: string; thinking?: string; credential_env?: string[]; account?: string };
type AddRuntimeArgs = { runtime: string; adapter: string; command?: string[] };
type HubSetArgs = { post: string; profile: string; fallback?: string };
type RoleSetArgs = { role: string; target: string; host?: string; cadence_seconds?: string };
type PresetSaveArgs = { name: string; roles: string[]; description?: string; force?: string };

// 轮询上限：写路由时限 90 秒再加宽限（D12：119 秒不下结论，120 秒进「结果未知」）。
const POLL_LIMIT_MS = 120000;
const POLL_INTERVAL_MS = 1000;

// 删除与回滚的确认钮用危险样式（UI 设计 7.11）；A 片三个动作仍是 primary。
function dangerOf(action: WriteAction): boolean {
  return (
    action === 'preset.remove' ||
    action === 'profile.remove' ||
    action === 'runtime.remove' ||
    action === 'config.rollback'
  );
}

// 文字表（合同第四节）：确认框标题、变化区摘要与成功轻提示一律由这里按 action 与 args 拼；
// 入口文件（readonly1、readonly2）只出按钮标签，不写这 13 条动作说明（T013）。

/** 确认框标题：动词加对象；title 缺省时由 open 补上（A 片入口仍自带 title，行为不变）。 */
function titleOf(action: WriteAction, args: WriteArgs): string {
  if (action === 'preset.remove') return `删除方案 ${args.name}？`;
  if (action === 'profile.remove') return `删除 profile ${args.profile}？`;
  if (action === 'runtime.remove') return `删除运行时 ${args.runtime}？`;
  if (action === 'config.rollback') return `回滚到 #${args.number} 之后？`;
  if (action === 'profile.add') return `新建 profile ${args.profile}？`;
  if (action === 'profile.edit') return `修改 profile ${args.profile}？`;
  if (action === 'runtime.add') return `登记运行时 ${args.runtime}？`;
  if (action === 'hub.set') return `改绑定 ${args.post}？`;
  if (action === 'hub.unset') return `恢复缺省 ${args.post}？`;
  if (action === 'role.set') return `改角色绑定 ${args.role}？`;
  if (action === 'role.match') return '应用角色智能匹配？';
  if (action === 'role.apply_all') return `将所有岗位统一绑定到 ${args.profile}？`;
  if (action === 'config.decisions') return `更改决策端（JEV）模式为 ${args.mode}？`;
  if (action === 'preset.save') return `保存方案 ${args.name}？`;
  return `确认操作 ${action}？`;
}

/** 成功轻提示（重读之后才说，W3）。 */
function successTextOf(action: WriteAction, args: WriteArgs): string {
  if (action === 'preset.use') return `已切换到方案 ${args.name}`;
  if (action === 'plugin.enable') return `已启用插件 ${args.id}`;
  if (action === 'plugin.disable') return `已停用插件 ${args.id}`;
  if (action === 'preset.remove') return `已删除方案 ${args.name}`;
  if (action === 'profile.remove') return `已删除 profile ${args.profile}`;
  if (action === 'runtime.remove') return `已删除运行时 ${args.runtime}`;
  if (action === 'profile.add') return `已新建 profile ${args.profile}`;
  if (action === 'profile.edit') return `已修改 profile ${args.profile}`;
  if (action === 'runtime.add') return `已登记运行时 ${args.runtime}`;
  if (action === 'hub.set') return `已改绑定 ${args.post}`;
  if (action === 'hub.unset') return `已恢复缺省 ${args.post}`;
  if (action === 'role.set') return `已改角色绑定 ${args.role}`;
  if (action === 'role.match') return '已应用角色智能匹配结果';
  if (action === 'role.apply_all') {
    return args.include_all_dispatcher === 'true'
      ? `已将全部核心角色与多端岗位统一绑定到 ${args.profile}`
      : `已将多端岗位与执行端统一绑定到 ${args.profile}`;
  }
  if (action === 'config.decisions') return `已将决策端（JEV）模式改为 ${args.mode}`;
  if (action === 'preset.save') return `已保存方案 ${args.name}`;
  return `已回滚到 #${args.number} 之后`;
}

/** 变化区摘要：预览没有 binding_changes 时显示；没有摘要的动作（回滚与 A 片）返回 null，回落到「预览没有列出变化」。 */
function changeSummaryOf(action: WriteAction, args: WriteArgs): string | null {
  if (action === 'hub.set') {
    // 有替补时说替补 id，没有（没传或空串）时说没有替补：与内核 _hub_set 整条替换的语义一致。
    const fallback = typeof args.fallback === 'string' ? args.fallback : '';
    return `岗位 ${args.post} 的主绑定改成 ${args.profile}${fallback === '' ? '，没有替补' : `，替补 ${fallback}`}`;
  }
  if (action === 'hub.unset') return `岗位 ${args.post} 回到内核缺省`;
  if (action === 'role.set') {
    // 内核整条替换绑定：带上 host/cadence_seconds 时才追加这一句（切到别的模式时不带，也就不说）。
    const host = typeof args.host === 'string' ? args.host : '';
    const cadence = typeof args.cadence_seconds === 'string' ? args.cadence_seconds : '';
    let suffix = '';
    if (host !== '') suffix += `（宿主 ${host}）`;
    if (cadence !== '') suffix += `（间隔 ${cadence} 秒）`;
    return `角色 ${args.role} 的绑定改成 ${args.target}` + suffix;
  }
  if (action === 'preset.remove') return `方案表里去掉 ${args.name}，角色绑定不变`;
  if (action === 'preset.save') {
    // roles 照表单给的次序（args.roles 数组）；带 force（覆盖）与不带（新增）两种摘要。
    const roles = Array.isArray(args.roles) ? args.roles : [];
    const list = roles.join('、');
    return args.force === 'true' ? `覆盖方案 ${args.name}：存 ${list}` : `方案表里加上 ${args.name}：存 ${list}`;
  }
  if (action === 'profile.remove') return `profile 表里去掉 ${args.profile}`;
  if (action === 'runtime.remove') return `已登记表里去掉 ${args.runtime}；本机文件里登记的命令一并删去`;
  if (action === 'profile.add') return `profile 表里加上 ${args.profile}`;
  if (action === 'runtime.add') {
    // 命令写进本机文件（.agent/dispatch.local.json），带上时才说这一句。
    const withCommand = Array.isArray(args.command) && args.command.length > 0;
    return `已登记表里加上 ${args.runtime}（适配器 ${args.adapter}）${withCommand ? '；命令写进本机文件' : ''}`;
  }
  if (action === 'role.match') {
    const scope = typeof args.scope === 'string' && args.scope !== '' ? args.scope : 'all';
    return `按推荐方案更新角色绑定（范围：${scope}）`;
  }
  if (action === 'role.apply_all') {
    return `将 Hub 六端与执行角色统一绑定到 profile ${args.profile}`;
  }
  if (action === 'config.decisions') {
    return `决策端（JEV）模式设为 ${args.mode}`;
  }
  if (action === 'profile.edit') {
    // 只列改动过的字段（args 里只放改动过的键），按 runtime、model、thinking、credential_env、account 的次序用「、」连接。
    const order = ['runtime', 'model', 'thinking', 'credential_env', 'account'];
    const changed = order.filter((k) => args[k] !== undefined);
    return `profile ${args.profile} 改动：${changed.length > 0 ? changed.join('、') : '没有改动'}`;
  }
  return null;
}

function isTerminalState(state: string): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'stale' || state === 'timed_out';
}

type SnapResult = { ok: true; snapshot: unknown } | { ok: false };

// 预览阶段与重读阶段各读一次快照；reread-fail / reread-fail-exit1 让重读按读失败处理（不靠 ?mock=）。
// 判据用 liveClient() 而不是 liveModeIsReal()：后者只看构建期常量、不认测试注入的假客户端，
// 而真实模式的门必须跟着 api.ts 的取数分支走（那边也是以 liveClient() 非空为准）。
// 演示情景只在夹具模式（liveClient() === null）认：真实模式的重读失败只由真的读失败造成，
// 不能让 URL 里的演示参数在真服务上造出一次假的「重新读取失败」。
async function readSnapshot(action: WriteAction, isReread: boolean): Promise<SnapResult> {
  if (isReread && liveClient() === null && (writeScenario() === 'reread-fail' || writeScenario() === 'reread-fail-exit1')) {
    return { ok: false };
  }
  try {
    if (action === 'preset.use') {
      const [presets, roles] = await Promise.all([getPresets(), getRoles()]);
      if (!presets.ok || !roles.ok || !presets.data || !roles.data) return { ok: false };
      return { ok: true, snapshot: presetSnapshot(presets.data, roles.data) };
    }
    if (action === 'preset.remove') {
      const presets = await getPresets();
      if (!presets.ok || !presets.data) return { ok: false };
      return { ok: true, snapshot: presetRemoveSnapshot(presets.data) };
    }
    if (action === 'preset.save') {
      // 保存方案：方案表里多出一个名字，用同一份投影（active_preset + presets[].{name,active}）比对。
      const presets = await getPresets();
      if (!presets.ok || !presets.data) return { ok: false };
      return { ok: true, snapshot: presetRemoveSnapshot(presets.data) };
    }
    if (action === 'profile.remove') {
      const profiles = await getProfiles();
      if (!profiles.ok || !profiles.data) return { ok: false };
      return { ok: true, snapshot: profileRemoveSnapshot(profiles.data) };
    }
    if (action === 'runtime.remove') {
      const runtimes = await getRuntimes();
      if (!runtimes.ok || !runtimes.data) return { ok: false };
      return { ok: true, snapshot: runtimeRemoveSnapshot(runtimes.data) };
    }
    if (action === 'runtime.add') {
      // 与 runtime.remove 同一份投影：新 id 出现即判「已部分写入」。
      const runtimes = await getRuntimes();
      if (!runtimes.ok || !runtimes.data) return { ok: false };
      return { ok: true, snapshot: runtimeRemoveSnapshot(runtimes.data) };
    }
    if (action === 'hub.set' || action === 'hub.unset') {
      // 岗位绑定只由 hub 名册说明：预览与重读各读一次，比对 post/source/profile/fallback_profile。
      const hub = await getHubRoles();
      if (!hub.ok || !hub.data) return { ok: false };
      return { ok: true, snapshot: hubSnapshot(hub.data) };
    }
    if (action === 'role.set') {
      // 角色绑定只由 roles 说明：预览与重读各读一次，比对 role/explicit/binding。
      const roles = await getRoles();
      if (!roles.ok || !roles.data) return { ok: false };
      return { ok: true, snapshot: roleSnapshot(roles.data) };
    }
    if (action === 'role.match' || action === 'role.apply_all') {
      const [roles, hub] = await Promise.all([getRoles(), getHubRoles()]);
      if (!roles.ok || !hub.ok || !roles.data || !hub.data) return { ok: false };
      return { ok: true, snapshot: roleMatchSnapshot(roles.data, hub.data) };
    }
    if (action === 'config.decisions') {
      const config = await getConfig();
      if (!config.ok || !config.data) return { ok: false };
      return { ok: true, snapshot: decisionsSnapshot(config.data) };
    }
    if (action === 'config.rollback') {
      const [roles, presets, profiles, runtimes, plugins] = await Promise.all([
        getRoles(),
        getPresets(),
        getProfiles(),
        getRuntimes(),
        getPlugins(),
      ]);
      if (
        !roles.ok || !presets.ok || !profiles.ok || !runtimes.ok || !plugins.ok ||
        !roles.data || !presets.data || !profiles.data || !runtimes.data || !plugins.data
      ) {
        return { ok: false };
      }
      return {
        ok: true,
        snapshot: rollbackSnapshot(roles.data, presets.data, profiles.data, runtimes.data, plugins.data),
      };
    }
    if (action === 'profile.add' || action === 'profile.edit') {
      const profiles = await getProfiles();
      if (!profiles.ok || !profiles.data) return { ok: false };
      return { ok: true, snapshot: profileSnapshot(profiles.data) };
    }
    const plugins = await getPlugins();
    if (!plugins.ok || !plugins.data) return { ok: false };
    return { ok: true, snapshot: pluginSnapshot(plugins.data) };
  } catch {
    return { ok: false };
  }
}

export function useWriteFlow(reload?: () => Promise<void>): { start: (spec: WriteSpec) => void; flow: FlowRender; busy: boolean } {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [silentBusy, setSilentBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [danger, setDanger] = useState(false);
  const [view, setView] = useState<FlowView>({ phase: 'previewing' });
  const [toast, setToast] = useState<string | null>(null);

  const specRef = useRef<WriteSpec | null>(null);
  const contentRef = useRef<ConfirmContent | null>(null);
  const snapRef = useRef<unknown>(null);
  const confirmRef = useRef('');
  const clsRef = useRef<{ cls: WriteClass; envelope: Envelope<null> | null } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flowRef = useRef(0);
  const mountedRef = useRef(true);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollRef.current !== null) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, []);

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const isCurrent = useCallback((id: number) => mountedRef.current && id === flowRef.current, []);

  const resetFlow = useCallback(() => {
    flowRef.current += 1;
    stopPolling();
    setDialogOpen(false);
    setSilentBusy(false);
    setView({ phase: 'previewing' });
    specRef.current = null;
    contentRef.current = null;
    snapRef.current = null;
    confirmRef.current = '';
    clsRef.current = null;
  }, [stopPolling]);

  const revealDialog = useCallback(() => {
    setSilentBusy(false);
    setDialogOpen(true);
  }, []);

  const contentOf = useCallback((): ConfirmContent => {
    return contentRef.current ?? { command: '', changes: [], warnings: [], running: [], notes: [], hubChanges: [], runningTurns: [] };
  }, []);

  const applyFinal = useCallback(
    (final: FinalState) => {
      switch (final.phase) {
        case 'done': {
          const spec = specRef.current;
          setToast(spec ? successTextOf(spec.action, spec.args) : '');
          resetFlow();
          void reloadRef.current?.().catch(() => {});
          return;
        }
        case 'doneWithWarning':
          revealDialog();
          setView({ phase: 'doneWithWarning', warnings: final.warnings });
          return;
        case 'failed':
          revealDialog();
          setView({ phase: 'failed', error: final.error, reason: final.reason });
          return;
        case 'partiallyWritten':
          revealDialog();
          setView({ phase: 'partiallyWritten', error: final.error, reason: final.reason });
          return;
        case 'unknown':
          revealDialog();
          setView({ phase: 'unknown' });
          return;
        case 'rereadFailed':
          revealDialog();
          setView({ phase: 'rereadFailed', warnings: final.warnings });
          return;
      }
    },
    [resetFlow, revealDialog],
  );

  const doReread = useCallback(
    async (my: number) => {
      const spec = specRef.current;
      const stored = clsRef.current;
      if (!spec || !stored) return;
      const snap = await readSnapshot(spec.action, true);
      if (!isCurrent(my)) return;
      if (!snap.ok) {
        applyFinal(finalFromReread(stored.cls, false, false, stored.envelope));
        return;
      }
      const changed = !sameSnapshot(snapRef.current, snap.snapshot);
      applyFinal(finalFromReread(stored.cls, true, changed, stored.envelope));
    },
    [applyFinal, isCurrent],
  );

  const startPolling = useCallback(
    (my: number) => {
      stopPolling();
      revealDialog();
      setView({ phase: 'confirming', content: contentOf() });
      let elapsed = 0;
      pollRef.current = setInterval(() => {
        elapsed += POLL_INTERVAL_MS;
        void getOperation(confirmRef.current).then(
          (reply) => {
            if (!isCurrent(my)) {
              stopPolling();
              return;
            }
            if (reply.status === 404) {
              stopPolling();
              setView({ phase: 'unknown' });
              return;
            }
            const op: OperationView | null = reply.body.data;
            if (op && isTerminalState(op.state)) {
              stopPolling();
              proceed(classifyTerminal(op), op.envelope, my);
              return;
            }
            if (elapsed >= POLL_LIMIT_MS) {
              stopPolling();
              setView({ phase: 'unknown' });
            }
          },
          () => {
            if (!isCurrent(my)) {
              stopPolling();
              return;
            }
            if (elapsed >= POLL_LIMIT_MS) {
              stopPolling();
              setView({ phase: 'unknown' });
            }
          },
        );
      }, POLL_INTERVAL_MS);
    },
    [contentOf, isCurrent, revealDialog, stopPolling],
  );

  const proceed = useCallback(
    (cls: WriteClass, envelope: Envelope<null> | null, my: number) => {
      switch (cls.kind) {
        case 'success':
        case 'successWarn':
        case 'failedExit':
        case 'timeout':
        case 'serverError':
          clsRef.current = { cls, envelope };
          setView({ phase: 'rereading', content: contentOf() });
          void doReread(my);
          return;
        case 'stale':
          revealDialog();
          setView({ phase: 'stale' });
          return;
        case 'expired':
          revealDialog();
          setView({ phase: 'expired' });
          return;
        case 'rejected':
          revealDialog();
          setView({ phase: 'rejected', error: errorText(envelope) });
          return;
        case 'busy':
        case 'checkOperation':
          void queryOp(my, cls.kind);
          return;
        default:
          startPolling(my);
          return;
      }
    },
    [contentOf, doReread, revealDialog, startPolling],
  );

  const queryOp = useCallback(
    async (my: number, branch: 'busy' | 'checkOperation') => {
      const reply = await getOperation(confirmRef.current).then(
        (r) => ({ ok: true as const, r }),
        () => ({ ok: false as const }),
      );
      if (!isCurrent(my)) return;
      if (!reply.ok || reply.r.status === 404) {
        revealDialog();
        if (branch === 'busy') {
          setView({
            phase: 'confirmable',
            content: contentOf(),
            notice: '服务繁忙，请稍后再确认',
            confirmation: confirmRef.current,
          });
        } else {
          setView({ phase: 'unknown' });
        }
        return;
      }
      const op: OperationView | null = reply.r.body.data;
      if (op && isTerminalState(op.state)) {
        proceed(classifyTerminal(op), op.envelope, my);
        return;
      }
      startPolling(my);
    },
    [contentOf, isCurrent, proceed, revealDialog, startPolling],
  );

  const executeWrite = useCallback(
    (my: number) => {
      const spec = specRef.current;
      if (!spec) return;
      setView({ phase: 'executing', content: contentOf() });
      const sargs = spec.args as Record<string, string>;
      const call =
        spec.action === 'preset.use'
          ? usePreset(sargs.name, confirmRef.current)
          : spec.action === 'preset.remove'
            ? removePreset(sargs.name, confirmRef.current)
            : spec.action === 'profile.remove'
              ? removeProfile(sargs.profile, confirmRef.current)
              : spec.action === 'runtime.remove'
                ? removeRuntime(sargs.runtime, confirmRef.current)
                : spec.action === 'config.rollback'
                  ? rollback(Number(sargs.number), confirmRef.current)
                  : spec.action === 'profile.add'
                    ? addProfile(spec.args as unknown as AddProfileArgs, confirmRef.current)
                    : spec.action === 'profile.edit'
                      ? editProfile(spec.args as unknown as EditProfileArgs, confirmRef.current)
                      : spec.action === 'runtime.add'
                        ? addRuntime(spec.args as unknown as AddRuntimeArgs, confirmRef.current)
                        : spec.action === 'hub.set'
                          ? setHubRole(spec.args as unknown as HubSetArgs, confirmRef.current)
                          : spec.action === 'hub.unset'
                            ? unsetHubRole(sargs.post, confirmRef.current)
                            : spec.action === 'role.set'
                              ? setRoleBinding(spec.args as unknown as RoleSetArgs, confirmRef.current)
                              : spec.action === 'role.match'
                                ? applyMatch(
                                    {
                                      answers: sargs.answers,
                                      ...(sargs.scope ? { scope: sargs.scope as 'all' | 'hub' | 'dispatcher' } : {}),
                                      ...(sargs.include_all_dispatcher === 'true' ? { include_all_dispatcher: true } : {}),
                                    },
                                    confirmRef.current,
                                  )
                                : spec.action === 'role.apply_all'
                                  ? applyAllRoles(
                                      {
                                        profile: sargs.profile,
                                        ...(sargs.include_all_dispatcher === 'true' ? { include_all_dispatcher: true } : {}),
                                      },
                                      confirmRef.current,
                                    )
                                  : spec.action === 'config.decisions'
                                    ? setDecisionsMode(sargs.mode as 'off' | 'shadow' | 'on', confirmRef.current)
                                    : spec.action === 'preset.save'
                                      ? savePreset(spec.args as unknown as PresetSaveArgs, confirmRef.current)
                                      : setPluginEnabled(sargs.id, spec.action === 'plugin.enable', confirmRef.current);
      call.then(
        (reply) => {
          if (isCurrent(my)) proceed(classifyWrite(reply.status, reply.body), reply.body, my);
        },
        () => {
          if (isCurrent(my)) startPolling(my);
        },
      );
    },
    [contentOf, isCurrent, proceed, startPolling],
  );

  const runPreview = useCallback(
    async (spec: WriteSpec, my: number) => {
      const [prevRes, snapRes] = await Promise.all([
        preview(spec.action, spec.args).then(
          (r) => ({ ok: true as const, r }),
          () => ({ ok: false as const }),
        ),
        readSnapshot(spec.action, false).then(
          (s) => ({ ok: true as const, s }),
          () => ({ ok: false as const }),
        ),
      ]);
      if (!isCurrent(my)) return;
      if (!prevRes.ok) {
        revealDialog();
        setView({ phase: 'previewFailed', message: '预览失败：服务没有回应' });
        return;
      }
      const r = prevRes.r;
      if (r.status === 503) {
        revealDialog();
        setView({ phase: 'previewFailed', message: '服务繁忙，请稍后重试' });
        return;
      }
      if (r.status !== 200 || !r.body.ok || !r.body.data) {
        revealDialog();
        setView({ phase: 'previewFailed', message: errorText(r.body) });
        return;
      }
      if (!snapRes.ok || !snapRes.s.ok) {
        revealDialog();
        setView({ phase: 'previewFailed', message: '读取当前状态失败' });
        return;
      }
      const data = r.body.data;
      snapRef.current = snapRes.s.snapshot;
      confirmRef.current = data.confirmation;
      // needs_yes 为真且没有正在运行的 attempt、也没有在跑的回合：内核的意思是「状态读不出来，不能当作没有在运行的」，
      // 但预览正文里只有一串原样的路径，用户看不出这次为什么要他确认；这句加在 notes 最前面（wf-note）。
      // 有 attempt 或有回合在跑时不出这句（那两种情形由确认框的「影响与风险」逐行说明，T044）。
      const notes = data.needs_yes === true && data.running_attempts.length === 0 && data.running_turns.length === 0 ? ['有状态读不出来，不能确定没有正在运行的 attempt；这次改动需要你确认。', ...data.notes] : data.notes;
      const content = {
        // 预览命令带 --dry-run --json（第二节）；「将运行的命令」要的是真正会跑的写命令，去掉这两个开关。
        command: dispatchCommand(data.command.filter((a) => a !== '--dry-run' && a !== '--json')),
        changes: data.binding_changes,
        summary: changeSummaryOf(spec.action, spec.args) ?? undefined,
        warnings: data.warnings,
        running: data.running_attempts,
        hubChanges: data.hub_changes,
        runningTurns: data.running_turns,
        notes,
      };
      contentRef.current = content;
      const needsExplicitConfirm =
        data.needs_yes === true ||
        data.running_attempts.length > 0 ||
        data.running_turns.length > 0 ||
        data.warnings.length > 0;
      if (spec.direct === true && !needsExplicitConfirm) {
        executeWrite(my);
        return;
      }
      if (spec.direct === true) {
        revealDialog();
      }
      // 确认号进视图模型（底栏要显示它与有效期）：它只是给站主看的状态，不写日志、不外发、不进 URL。
      setView({ phase: 'confirmable', content, confirmation: data.confirmation });
    },
    [executeWrite, isCurrent, revealDialog],
  );

  const open = useCallback(
    (spec: WriteSpec) => {
      const my = (flowRef.current += 1);
      stopPolling();
      specRef.current = spec;
      contentRef.current = null;
      snapRef.current = null;
      confirmRef.current = '';
      clsRef.current = null;
      setTitle(spec.title ?? titleOf(spec.action, spec.args));
      setDanger(dangerOf(spec.action));
      if (spec.direct === true) {
        setDialogOpen(false);
        setSilentBusy(true);
      } else {
        setSilentBusy(false);
        setDialogOpen(true);
      }
      setView({ phase: 'previewing' });
      void runPreview(spec, my);
    },
    [runPreview, stopPolling],
  );

  const confirm = useCallback(() => {
    executeWrite(flowRef.current);
  }, [executeWrite]);

  const repreview = useCallback(() => {
    const spec = specRef.current;
    if (!spec) return;
    const my = (flowRef.current += 1);
    stopPolling();
    setView({ phase: 'previewing' });
    void runPreview(spec, my);
  }, [runPreview, stopPolling]);

  const onAck = useCallback(() => {
    void reloadRef.current?.().catch(() => {});
    resetFlow();
  }, [resetFlow]);

  const onHistory = useCallback(() => {
    if (typeof window !== 'undefined') window.location.hash = '#/history';
    resetFlow();
  }, [resetFlow]);

  const flow: FlowRender = {
    open: dialogOpen,
    title,
    danger,
    view,
    toast,
    onCancel: resetFlow,
    onConfirm: confirm,
    onRepreview: repreview,
    onAck,
    onHistory,
    onToastClose: () => setToast(null),
  };

  return { start: open, flow, busy: silentBusy };
}
