// 集成预演按 <task>/<attempt> 分槽；每秒轮询，最后一个订阅者卸载即停。
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { cancelJob, getJob, startIntegratePreviewJob, type Envelope, type JobState, type JobView } from '../api';

interface Slot {
  job: JobView | null;
  t0: number | null;
  createError: Envelope<unknown> | null;
  creating: boolean;
  tick: number;
}
interface Runtime { slot: Slot; subscribers: number; timer: ReturnType<typeof setTimeout> | null; inflight: Promise<JobView | null> | null }
const slots = new Map<string, Runtime>();
const listeners = new Set<() => void>();
function empty(): Slot { return { job: null, t0: null, createError: null, creating: false, tick: 0 }; }
function runtime(run: string): Runtime {
  const found = slots.get(run);
  if (found != null) return found;
  const made: Runtime = { slot: empty(), subscribers: 0, timer: null, inflight: null };
  slots.set(run, made);
  return made;
}
function subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
function terminal(state: JobState): boolean { return state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'timed_out'; }
function commit(run: string, patch: Partial<Slot>): void {
  const rt = runtime(run);
  rt.slot = { ...rt.slot, ...patch, tick: rt.slot.tick + 1 };
  listeners.forEach((listener) => listener());
}
function disconnect(): Envelope<unknown> {
  return { ok: false, exit_code: null, data: null, output: [], messages: ['ERROR: 连不上本机服务（请求没有到达服务）'], command: [], elapsed_ms: 0 };
}
function schedule(run: string): void {
  const rt = runtime(run);
  if (rt.subscribers <= 0 || rt.timer != null || rt.slot.job == null || terminal(rt.slot.job.state)) return;
  rt.timer = setTimeout(() => { rt.timer = null; void query(run); }, 1000);
}
function query(run: string): Promise<void> {
  const rt = runtime(run);
  const id = rt.slot.job?.id;
  if (id == null) return Promise.resolve();
  return getJob(id).then((reply) => {
    const current = runtime(run);
    if (current.slot.job?.id !== id) return;
    if (reply.status === 404) commit(run, { job: { ...current.slot.job!, state: 'failed', envelope: reply.body as Envelope<unknown> } });
    else if (reply.status === 200 && reply.body.data != null) commit(run, { job: reply.body.data });
    else commit(run, {});
  }, () => commit(run, {})).then(() => schedule(run));
}
function start(run: string, task: string, attempt: string, request?: () => ReturnType<typeof startIntegratePreviewJob>): Promise<JobView | null> {
  const rt = runtime(run);
  if (rt.inflight != null) return rt.inflight;
  if (rt.slot.job != null && !terminal(rt.slot.job.state)) return Promise.resolve(rt.slot.job);
  commit(run, { creating: true, createError: null, job: null, t0: null });
  const send = request ?? (() => startIntegratePreviewJob(task, attempt));
  const pending = send().then((reply) => {
    const view = reply.status === 201 ? reply.body.data : null;
    const current = runtime(run);
    if (view != null) {
      commit(run, { job: view, t0: Date.now(), creating: false });
      if (current.subscribers > 0) schedule(run);
    } else commit(run, { job: null, createError: reply.body as Envelope<unknown>, creating: false });
    current.inflight = null;
    return view;
  }, () => {
    const current = runtime(run);
    commit(run, { job: null, createError: disconnect(), creating: false });
    current.inflight = null;
    return null;
  });
  rt.inflight = pending;
  return pending;
}
export function startPreviewJob(task: string, attempt: string, request?: () => ReturnType<typeof startIntegratePreviewJob>): Promise<JobView | null> {
  return start(`${task}/${attempt}`, task, attempt, request);
}
export function useIntegratePreviewJob(task: string, attempt: string): {
  job: JobView | null; elapsedSeconds: number; createError: Envelope<unknown> | null; creating: boolean; cancel: () => void;
} {
  const run = `${task}/${attempt}`;
  const snap = useSyncExternalStore(subscribe, () => runtime(run).slot);
  useEffect(() => {
    const rt = runtime(run);
    rt.subscribers += 1;
    if (rt.slot.job != null && !terminal(rt.slot.job.state)) schedule(run);
    return () => {
      rt.subscribers = Math.max(0, rt.subscribers - 1);
      if (rt.subscribers === 0 && rt.timer != null) { clearTimeout(rt.timer); rt.timer = null; }
    };
  }, [run]);
  const cancel = useCallback(() => {
    const id = runtime(run).slot.job?.id;
    if (id != null) void cancelJob(id).then(() => undefined, () => undefined);
  }, [run]);
  return { job: snap.job, elapsedSeconds: snap.t0 == null ? 0 : Math.floor((Date.now() - snap.t0) / 1000), createError: snap.createError, creating: snap.creating, cancel };
}
export function resetIntegrateStoreForTests(): void {
  for (const rt of slots.values()) if (rt.timer != null) clearTimeout(rt.timer);
  slots.clear();
  listeners.clear();
}
