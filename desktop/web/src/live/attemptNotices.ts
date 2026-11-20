// attempt 状态变化经宿主弹系统通知（合同 t066）。只在真实模式且宿主有 notify 能力时才订阅事件流：
// 状态变成 NEEDS_REVIEW 弹 awaiting-review；从四个进行中状态（PREPARING/PREPARED/RUNNING/COLLECTING）
// 离开到集合外终态弹 attempt-finished。第一份 status 只记不发；按「最近一次见到的状态」去重；有焦点不发
// 但记录照更；宿主失败一律吞掉、不留未处理的 rejection；停止函数彻底复位。不起计时器、不读写存储。
import { liveEvents } from './events';
import { liveModeIsReal } from './mode';
import { hostHasNotify, hostNotify, type NoticeKind } from './hostSettings';

// 四个进行中状态：离开它们到集合外终态才算 attempt 结束。
const IN_PROGRESS = new Set<string>(['PREPARING', 'PREPARED', 'RUNNING', 'COLLECTING']);

// 从已记录状态 prev 到 next 判出要弹的 kind；不发时回 null。
function classify(prev: string, next: string): NoticeKind | null {
  if (prev === next) return null;
  if (next === 'NEEDS_REVIEW') return 'awaiting-review';
  if (IN_PROGRESS.has(prev) && !IN_PROGRESS.has(next)) return 'attempt-finished';
  return null;
}

export function startAttemptNotices(): () => void {
  // 启动门槛：真实模式且有 notify 能力才订阅；否则一个订阅都不建（不读 getStatus、不建流、不调宿主）。
  if (!liveModeIsReal() || !hostHasNotify()) return () => {};

  const seen = new Map<string, string>();
  let haveFirst = false;

  // 逐行：attempt 或 state 不是字符串就跳过；记下最新状态；第一份与中途出现的 attempt 只记不发；
  // 判出 kind 时有焦点不发（记录照更）；宿主调用一律吞掉（同步抛错已由 hostNotify 回 null，拒绝不冒泡）。
  function consider(attempt: unknown, state: unknown): void {
    if (typeof attempt !== 'string' || typeof state !== 'string') return;
    const prev = seen.get(attempt);
    seen.set(attempt, state);
    if (!haveFirst || prev === undefined) return;
    const kind = classify(prev, state);
    if (kind === null || document.hasFocus()) return;
    const result = hostNotify(kind);
    if (result !== null) result.catch(() => {});
  }

  // 每次回调：读当前 status，为 null 不处理、不清记录；逐行处理完把「已拿到第一份」的标记立起。
  function process(): void {
    const status = liveEvents.getStatus();
    if (status === null) return;
    for (const row of status) consider(row.attempt, row.state);
    haveFirst = true;
  }

  // 启动时先读一次：非 null 就当作第一份，只记不发（此时 haveFirst 还是 false，consider 不比较）。
  const first = liveEvents.getStatus();
  if (first !== null) {
    for (const row of first) consider(row.attempt, row.state);
    haveFirst = true;
  }

  const unsubscribe = liveEvents.subscribe(process);

  return () => {
    unsubscribe();
    seen.clear();
    haveFirst = false;
  };
}
