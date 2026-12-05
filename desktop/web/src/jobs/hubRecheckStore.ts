import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { cancelHubRecheckJob, getHubRecheckJob, startHubRecheckJob, type Envelope, type HttpReply, type JobState, type JobView } from '../api';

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
function runtime(task: string): Runtime {
  const found = slots.get(task);
  if (found !== undefined) return found;
  const made: Runtime = { slot: empty(), subscribers: 0, timer: null, inflight: null };
  slots.set(task, made);
  return made;
}
function subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
function terminal(state: JobState): boolean { return state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'timed_out'; }
function commit(task: string, rt: Runtime, patch: Partial<Slot>): void {
  rt.slot = { ...rt.slot, ...patch, tick: rt.slot.tick + 1 };
  listeners.forEach((listener) => listener());
}
function disconnect(): Envelope<unknown> {
  return { ok: false, exit_code: null, data: null, output: [], messages: [], command: [], elapsed_ms: 0 };
}
function schedule(task: string, rt: Runtime): void {
  if (rt.subscribers <= 0 || rt.timer !== null || rt.slot.job === null || terminal(rt.slot.job.state)) return;
  rt.timer = setTimeout(() => { rt.timer = null; void query(task, rt); }, 1000);
}
function query(task: string, rt: Runtime): Promise<void> {
  const id = rt.slot.job?.id;
  if (id === null || id === undefined) return Promise.resolve();
  return getHubRecheckJob(id).then((reply) => {
    if (slots.get(task) !== rt || rt.slot.job?.id !== id) return;
    if (reply.status === 404) commit(task, rt, { job: { ...rt.slot.job!, state: 'failed', envelope: reply.body as Envelope<unknown> } });
    else if (reply.status === 200 && reply.body.data !== null) commit(task, rt, { job: reply.body.data });
  }, () => undefined).then(() => { if (slots.get(task) === rt) schedule(task, rt); });
}

export function startRecheckJob(task: string, confirmation: string, request?: () => Promise<HttpReply<JobView>>): Promise<JobView | null> {
  const rt = runtime(task);
  if (rt.inflight !== null) return rt.inflight;
  if (rt.slot.job !== null && !terminal(rt.slot.job.state)) return Promise.resolve(rt.slot.job);
  commit(task, rt, { creating: true, createError: null, job: null, t0: null });
  const send = request ?? (() => startHubRecheckJob(task, confirmation));
  const pending = send().then((reply) => {
    if (slots.get(task) !== rt) return null;
    const view = reply.status === 201 ? reply.body.data : null;
    if (view !== null) {
      commit(task, rt, { job: view, t0: Date.now(), creating: false });
      schedule(task, rt);
    } else commit(task, rt, { job: null, createError: reply.body as Envelope<unknown>, creating: false });
    rt.inflight = null;
    return view;
  }, () => {
    if (slots.get(task) !== rt) return null;
    commit(task, rt, { job: null, createError: disconnect(), creating: false });
    rt.inflight = null;
    return null;
  });
  rt.inflight = pending;
  return pending;
}

export function useRecheckJob(task: string): { job: JobView | null; elapsedSeconds: number; createError: Envelope<unknown> | null; creating: boolean; cancel: () => void } {
  const snap = useSyncExternalStore(subscribe, () => runtime(task).slot);
  useEffect(() => {
    const rt = runtime(task);
    rt.subscribers += 1;
    schedule(task, rt);
    return () => {
      rt.subscribers = Math.max(0, rt.subscribers - 1);
      if (rt.subscribers === 0 && rt.timer !== null) { clearTimeout(rt.timer); rt.timer = null; }
    };
  }, [task]);
  const cancel = useCallback(() => {
    const id = runtime(task).slot.job?.id;
    if (id !== undefined) void cancelHubRecheckJob(id).then(() => undefined, () => undefined);
  }, [task]);
  return { job: snap.job, elapsedSeconds: snap.t0 === null ? 0 : Math.floor((Date.now() - snap.t0) / 1000), createError: snap.createError, creating: snap.creating, cancel };
}

export function clearRecheckJob(task: string): void {
  const rt = slots.get(task);
  if (rt === undefined) return;
  if (rt.timer !== null) clearTimeout(rt.timer);
  rt.timer = null;
  rt.slot = empty();
  rt.inflight = null;
  listeners.forEach((listener) => listener());
}

export function resetRecheckStoreForTests(): void {
  for (const rt of slots.values()) if (rt.timer !== null) clearTimeout(rt.timer);
  slots.clear();
  listeners.clear();
}
