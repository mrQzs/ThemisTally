import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { utcNow } from '@themis/base/clock';
import { canonicalJson } from '@themis/base/jcs';
import { acquireFileLock, type FileLock } from '@themis/base/native';
import { join } from 'node:path';
import {
  sha256Prefixed,
  type AttemptRow,
  type ControlDb,
  type ProcessObservationRow,
  type TaskRow,
} from './control-db.ts';
import { rebuildProjections } from './projections.ts';
import { revokeOutstandingTickets } from './ticket.ts';

export interface ProcessHandleProbe {
  isAlive(pid: number, expectedStartId: string | null): Promise<boolean> | boolean;
  terminate(pid: number, expectedStartId: string | null): Promise<boolean> | boolean;
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const PROCESS_TERMINATE = 0x0001;
const SYNCHRONIZE = 0x00100000;
const STILL_ACTIVE = 259;

export function readLinuxProcessStartId(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rparen = stat.lastIndexOf(')');
    if (rparen === -1) return null;
    const fields = stat.slice(rparen + 2).trim().split(/\s+/);
    // Field 1-2 are pid & comm; field 3 is state (fields[0]); field 22 is starttime (fields[19]).
    const startTicks = fields[19];
    return startTicks && /^[0-9]+$/.test(startTicks) ? `linux-proc:${pid}:${startTicks}` : null;
  } catch {
    return null;
  }
}

export function readDarwinProcessStartId(pid: number): string | null {
  try {
    const res = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      timeout: 3000,
    });
    if (res.status !== 0) return null;
    const trimmed = (res.stdout ?? '').trim().replace(/\s+/g, ' ');
    return trimmed.length > 0 ? `darwin-lstart:${pid}:${trimmed}` : null;
  } catch {
    return null;
  }
}

export function queryPosixProcessStartId(pid: number): string | null {
  if (process.platform === 'linux') return readLinuxProcessStartId(pid);
  if (process.platform === 'darwin') return readDarwinProcessStartId(pid);
  return null;
}

export async function queryProcessStartId(pid: number): Promise<string> {
  if (process.platform === 'win32' && typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
    try {
      const ffi = await import('bun:ffi');
      const T = ffi.FFIType;
      const k32 = ffi.dlopen('kernel32.dll', {
        OpenProcess: { args: [T.u32, T.i32, T.u32], returns: T.i64 },
        GetProcessTimes: { args: [T.i64, T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
        CloseHandle: { args: [T.i64], returns: T.i32 },
      });
      const sym = k32.symbols as unknown as {
        OpenProcess(a: number, inh: number, pid: number): bigint;
        GetProcessTimes(h: bigint, c: Uint32Array, e: Uint32Array, kt: Uint32Array, u: Uint32Array): number;
        CloseHandle(h: bigint): number;
      };
      const h = sym.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
      if (h !== 0n && h !== -1n) {
        try {
          const c = new Uint32Array(2);
          const e = new Uint32Array(2);
          const kt = new Uint32Array(2);
          const u = new Uint32Array(2);
          if (sym.GetProcessTimes(h, c, e, kt, u)) {
            return ((BigInt(c[1]!) << 32n) | BigInt(c[0]!)).toString();
          }
        } finally {
          sym.CloseHandle(h);
        }
      }
    } catch {
      // fallback below
    }
  } else {
    const posixStart = queryPosixProcessStartId(pid);
    if (posixStart !== null) return posixStart;
  }
  return `${pid}:${Date.now()}`;
}

export interface PosixProcessProbeDeps {
  readonly kill?: (pid: number, signal: number | NodeJS.Signals) => void;
  readonly readStartId?: (pid: number) => Promise<string | null> | string | null;
  readonly sleepMs?: (ms: number) => Promise<void>;
}

export function createPosixProcessProbe(deps: PosixProcessProbeDeps = {}): ProcessHandleProbe {
  const killFn = deps.kill ?? ((pid: number, signal: number | NodeJS.Signals) => {
    process.kill(pid, signal);
  });
  const readStartIdFn = deps.readStartId ?? ((pid: number) => queryPosixProcessStartId(pid));
  const sleepFn = deps.sleepMs ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const isAliveImpl = async (pid: number, expectedStartId: string | null): Promise<boolean> => {
    try {
      killFn(pid, 0);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code !== 'EPERM') return false;
    }
    if (expectedStartId !== null) {
      const actual = await readStartIdFn(pid);
      if (actual !== null && actual !== expectedStartId) {
        return false;
      }
    }
    return true;
  };

  return {
    isAlive: isAliveImpl,
    async terminate(pid: number, expectedStartId: string | null): Promise<boolean> {
      if (!(await isAliveImpl(pid, expectedStartId))) return true;
      let signalled = false;
      try {
        killFn(-pid, 'SIGKILL');
        signalled = true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | null)?.code;
        if (code === 'ESRCH' || code === 'EPERM') {
          try {
            killFn(pid, 'SIGKILL');
            signalled = true;
          } catch (err2) {
            const code2 = (err2 as NodeJS.ErrnoException | null)?.code;
            if (code2 === 'ESRCH') return true;
            return false;
          }
        } else {
          return false;
        }
      }
      if (!signalled) return false;
      for (let i = 0; i < 20; i++) {
        if (!(await isAliveImpl(pid, expectedStartId))) return true;
        await sleepFn(50);
      }
      return !(await isAliveImpl(pid, expectedStartId));
    },
  };
}

async function createDefaultProcessProbe(): Promise<ProcessHandleProbe> {
  if (process.platform === 'win32' && typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
    const ffi = await import('bun:ffi');
    const T = ffi.FFIType;
    const kernel32 = ffi.dlopen('kernel32.dll', {
      OpenProcess: { args: [T.u32, T.i32, T.u32], returns: T.i64 },
      GetProcessTimes: { args: [T.i64, T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
      GetExitCodeProcess: { args: [T.i64, T.ptr], returns: T.i32 },
      TerminateProcess: { args: [T.i64, T.u32], returns: T.i32 },
      WaitForSingleObject: { args: [T.i64, T.u32], returns: T.u32 },
      CloseHandle: { args: [T.i64], returns: T.i32 },
    });
    const k = kernel32.symbols as unknown as {
      OpenProcess(access: number, inherit: number, pid: number): bigint;
      GetProcessTimes(h: bigint, c: Uint32Array, e: Uint32Array, kt: Uint32Array, u: Uint32Array): number;
      GetExitCodeProcess(h: bigint, code: Uint32Array): number;
      TerminateProcess(h: bigint, code: number): number;
      WaitForSingleObject(h: bigint, ms: number): number;
      CloseHandle(h: bigint): number;
    };

    const matchProcess = (pid: number, expectedStartId: string | null, access: number): bigint | null => {
      const h = k.OpenProcess(access, 0, pid);
      if (h === 0n || h === -1n) return null;
      const code = new Uint32Array(1);
      if (!k.GetExitCodeProcess(h, code) || code[0] !== STILL_ACTIVE) {
        k.CloseHandle(h);
        return null;
      }
      if (expectedStartId !== null) {
        const c = new Uint32Array(2);
        const e = new Uint32Array(2);
        const kt = new Uint32Array(2);
        const u = new Uint32Array(2);
        if (!k.GetProcessTimes(h, c, e, kt, u)) {
          k.CloseHandle(h);
          return null;
        }
        const start64 = (BigInt(c[1]!) << 32n) | BigInt(c[0]!);
        if (start64.toString() !== expectedStartId) {
          k.CloseHandle(h);
          return null;
        }
      }
      return h;
    };

    return {
      isAlive(pid, expectedStartId) {
        const h = matchProcess(pid, expectedStartId, PROCESS_QUERY_LIMITED_INFORMATION);
        if (!h) return false;
        k.CloseHandle(h);
        return true;
      },
      terminate(pid, expectedStartId) {
        const h = matchProcess(pid, expectedStartId, PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | SYNCHRONIZE);
        if (!h) return true; // already exited or PID reused
        try {
          k.TerminateProcess(h, 16);
          const waited = k.WaitForSingleObject(h, 2000);
          return waited === 0;
        } finally {
          k.CloseHandle(h);
        }
      },
    };
  }

  return createPosixProcessProbe();
}

export interface RecoveryReport {
  readonly kernelEpoch: string;
  readonly lock: FileLock;
  readonly revokedTickets: number;
  readonly recoveredAttempts: number;
  readonly lostAttempts: number;
  readonly unknownAttempts: number;
  readonly reconciledToolCalls: number;
}

export async function runStartupRecovery(
  controlDb: ControlDb,
  repoRoot: string,
  options: {
    readonly lockPath?: string;
    readonly processProbe?: ProcessHandleProbe;
    readonly rebuildFiles?: boolean;
    readonly rebuildLegacyMailboxProjections?: boolean;
  } = {},
): Promise<RecoveryReport> {
  const lockPath = options.lockPath ?? join(repoRoot, '.agent', 'control.lock');
  const lock = await acquireFileLock(lockPath);
  try {
    const kernelEpoch = `ep_${randomUUID()}`;
    const probe = options.processProbe ?? (await createDefaultProcessProbe());

    const revokedTickets = revokeOutstandingTickets(controlDb);

    const openAttempts = controlDb.db
      .prepare(
        `SELECT * FROM attempts
         WHERE slot_released = 0 AND status IN ('ALLOCATED', 'STARTING', 'RUNNING', 'FINALIZED')
         ORDER BY created_at ASC`,
      )
      .all() as AttemptRow[];

    let recoveredAttempts = 0;
    let lostAttempts = 0;
    let unknownAttempts = 0;
    let reconciledToolCalls = 0;

    const reconcileAttemptToolCalls = (attemptId: string, taskId: string, now: string): void => {
      const unknownResultJson = JSON.stringify({
        code: 'RESULT_UNKNOWN',
        reason: 'KERNEL_RECOVERY_INTERRUPTED',
        recovered_at: now,
        kernel_epoch: kernelEpoch,
      });
      const res = controlDb.db
        .prepare(
          `UPDATE tool_calls
           SET status = 'UNKNOWN', result_json = ?
           WHERE attempt_id = ? AND status = 'RUNNING'`,
        )
        .run(unknownResultJson, attemptId);
      const count = Number(res.changes);
      if (count > 0) {
        reconciledToolCalls += count;
        controlDb.appendEvent({
          taskId,
          attemptId,
          kind: 'recovery.tool_calls_unknown',
          actorPrincipal: 'kernel_recovery',
          payload: {
            kernel_epoch: kernelEpoch,
            attempt_id: attemptId,
            count,
            reason: 'KERNEL_RECOVERY_INTERRUPTED',
          },
          createdAt: now,
        });
      }
    };

    for (const attempt of openAttempts) {
      const startedObs = controlDb.db
        .prepare(`SELECT * FROM process_observations WHERE attempt_id = ? AND kind = 'STARTED'`)
        .get(attempt.attempt_id) as ProcessObservationRow | undefined;

      let cleanupComplete = true;
      if (startedObs?.pid != null) {
        const alive = await probe.isAlive(startedObs.pid, startedObs.process_start_id);
        if (alive) {
          cleanupComplete = await probe.terminate(startedObs.pid, startedObs.process_start_id);
        }
      }

      const now = utcNow();
      const cleanupStatus: 'COMPLETE' | 'UNKNOWN' = cleanupComplete ? 'COMPLETE' : 'UNKNOWN';

      const tx = controlDb.db.transaction(() => {
        reconcileAttemptToolCalls(attempt.attempt_id, attempt.task_id, now);
        const existingExit = controlDb.db
          .prepare(`SELECT 1 FROM process_observations WHERE attempt_id = ? AND kind = 'EXITED'`)
          .get(attempt.attempt_id);
        if (!existingExit && startedObs?.pid != null) {
          controlDb.db
            .prepare(
              `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, raw_exit_code, raw_signal, exit_reason, cleanup_status, peak_memory_bytes, observed_at, detail_json)
               VALUES(?, ?, 'EXITED', ?, ?, NULL, NULL, ?, NULL, NULL, ?, ?)`,
            )
            .run(
              `obs_${randomUUID()}`,
              attempt.attempt_id,
              startedObs.pid,
              startedObs.process_start_id,
              cleanupComplete ? 'KILLED' : 'UNKNOWN',
              now,
              JSON.stringify({ source: 'kernel_recovery', kernel_epoch: kernelEpoch }),
            );
        }

        const existingCompleteCleanup = controlDb.db
          .prepare(`SELECT 1 FROM process_observations WHERE attempt_id = ? AND kind = 'CLEANUP' AND cleanup_status = 'COMPLETE'`)
          .get(attempt.attempt_id);
        if (!existingCompleteCleanup) {
          controlDb.db
            .prepare(
              `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, raw_exit_code, raw_signal, exit_reason, cleanup_status, peak_memory_bytes, observed_at, detail_json)
               VALUES(?, ?, 'CLEANUP', ?, ?, NULL, NULL, NULL, ?, NULL, ?, ?)`,
            )
            .run(
              `obs_${randomUUID()}`,
              attempt.attempt_id,
              startedObs?.pid ?? null,
              startedObs?.process_start_id ?? null,
              cleanupStatus,
              now,
              JSON.stringify({ source: 'kernel_recovery', kernel_epoch: kernelEpoch }),
            );
        }

        if (attempt.status === 'FINALIZED') {
          if (cleanupComplete) {
            controlDb.db
              .prepare(`UPDATE attempts SET cleanup_status = 'COMPLETE', slot_released = 1 WHERE attempt_id = ?`)
              .run(attempt.attempt_id);
            controlDb.db
              .prepare(
                `UPDATE inbox
                 SET status = 'READY', claim_attempt_id = NULL, claim_fence = NULL
                 WHERE claim_attempt_id = ? AND status = 'LEASED'`,
              )
              .run(attempt.attempt_id);
            const otherOpen = controlDb.db
              .prepare(
                `SELECT 1 FROM attempts
                 WHERE task_id = ? AND attempt_id != ? AND (status IN ('ALLOCATED', 'STARTING', 'RUNNING') OR slot_released = 0)
                 LIMIT 1`,
              )
              .get(attempt.task_id, attempt.attempt_id);
            const task = controlDb.getTask(attempt.task_id) as TaskRow | undefined;
            if (task && task.status === 'ACTIVE' && !otherOpen) {
              const nextVersion = task.state_version + 1;
              controlDb.db
                .prepare(
                  `UPDATE tasks SET status = 'READY', state_version = ?, updated_at = ?
                   WHERE task_id = ? AND state_version = ?`,
                )
                .run(nextVersion, now, task.task_id, task.state_version);
              controlDb.appendEvent({
                taskId: task.task_id,
                attemptId: attempt.attempt_id,
                kind: 'recovery.finalized_slot_released',
                actorPrincipal: 'kernel_recovery',
                stateVersionBefore: task.state_version,
                stateVersionAfter: nextVersion,
                payload: {
                  kernel_epoch: kernelEpoch,
                  logical_disposition: attempt.logical_disposition,
                },
                createdAt: now,
              });
            }
          } else {
            controlDb.db
              .prepare(`UPDATE attempts SET cleanup_status = 'UNKNOWN', slot_released = 0 WHERE attempt_id = ?`)
              .run(attempt.attempt_id);
          }
          recoveredAttempts++;
          return;
        }

        // Unfinalized attempt -> insert FAILURE receipt if none exists
        const existingReceipt = controlDb.db
          .prepare('SELECT 1 FROM receipts WHERE attempt_id = ?')
          .get(attempt.attempt_id);
        if (!existingReceipt) {
          const failureBody = {
            schema_version: '2.0',
            attempt_id: attempt.attempt_id,
            task_id: attempt.task_id,
            reason: 'KERNEL_RECOVERY_LOST',
            previous_status: attempt.status,
            cleanup_status: cleanupStatus,
            recovered_at: now,
            kernel_epoch: kernelEpoch,
          };
          const bodyJson = canonicalJson(failureBody);
          controlDb.db
            .prepare(
              `INSERT INTO receipts(receipt_id, attempt_id, receipt_kind, source, disposition, terminal_msg_id, body_json, body_sha256, created_at)
               VALUES(?, ?, 'FAILURE', 'kernel_recovery', NULL, NULL, ?, ?, ?)`,
            )
            .run(`rcpt_${randomUUID()}`, attempt.attempt_id, bodyJson, sha256Prefixed(bodyJson), now);
        }

        controlDb.db
          .prepare(
            `UPDATE attempts
             SET status = 'LOST', cleanup_status = ?, slot_released = ?
             WHERE attempt_id = ?`,
          )
          .run(cleanupStatus, cleanupComplete ? 1 : 0, attempt.attempt_id);

        if (cleanupComplete) {
          controlDb.db
            .prepare(
              `UPDATE inbox
               SET status = 'READY', claim_attempt_id = NULL, claim_fence = NULL
               WHERE claim_attempt_id = ? AND status = 'LEASED'`,
            )
            .run(attempt.attempt_id);
        }

        const task = controlDb.getTask(attempt.task_id) as TaskRow;
        if (task.status === 'ACTIVE') {
          const nextTaskStatus = cleanupComplete ? 'READY' : 'BLOCKED';
          const nextVersion = task.state_version + 1;
          controlDb.db
            .prepare(
              `UPDATE tasks SET status = ?, state_version = ?, updated_at = ?
               WHERE task_id = ? AND state_version = ?`,
            )
            .run(nextTaskStatus, nextVersion, now, task.task_id, task.state_version);
          controlDb.appendEvent({
            taskId: task.task_id,
            attemptId: attempt.attempt_id,
            kind: 'recovery.attempt_lost',
            actorPrincipal: 'kernel_recovery',
            stateVersionBefore: task.state_version,
            stateVersionAfter: nextVersion,
            payload: {
              kernel_epoch: kernelEpoch,
              attempt_id: attempt.attempt_id,
              cleanup_status: cleanupStatus,
              next_task_status: nextTaskStatus,
            },
            createdAt: now,
          });
        }
        recoveredAttempts++;
        if (cleanupComplete) lostAttempts++;
        else unknownAttempts++;
      });

      tx.immediate();
    }

    const strayToolAttempts = controlDb.db
      .prepare(
        `SELECT DISTINCT tc.attempt_id, a.task_id
         FROM tool_calls tc
         JOIN attempts a ON a.attempt_id = tc.attempt_id
         WHERE tc.status = 'RUNNING' AND a.status IN ('FINALIZED', 'LOST', 'ABORTED')`,
      )
      .all() as Array<{ attempt_id: string; task_id: string }>;
    if (strayToolAttempts.length > 0) {
      const nowStray = utcNow();
      const strayTx = controlDb.db.transaction(() => {
        for (const row of strayToolAttempts) {
          reconcileAttemptToolCalls(row.attempt_id, row.task_id, nowStray);
        }
      });
      strayTx.immediate();
    }

    if (options.rebuildFiles !== false) {
      rebuildProjections(controlDb, repoRoot, {
        rebuildLegacyMailboxProjections: options.rebuildLegacyMailboxProjections ?? true,
      });
    }

    return {
      kernelEpoch,
      lock,
      revokedTickets,
      recoveredAttempts,
      lostAttempts,
      unknownAttempts,
      reconciledToolCalls,
    };
  } catch (error) {
    await lock.release();
    throw error;
  }
}
