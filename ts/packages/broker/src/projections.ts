import { randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { utcNow } from '@themis/base/clock';
import { encodeJsonl } from '@themis/base/jcs';
import { type AttemptRow, type ControlDb, type TaskRow } from './control-db.ts';

function atomicReplace(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmpPath, content, 'utf8');
    renameSync(tmpPath, targetPath);
  } catch (error) {
    rmSync(tmpPath, { force: true });
    throw error;
  }
}

export function writeCheckpointStateMd(mailboxDir: string, workerName: string, attemptId: string, state: {
  did: string;
  result: string;
  next: string;
  uncertainties: string;
  at: string;
}): string {
  const target = join(mailboxDir, 'turns', workerName, attemptId, 'state.md');
  const md = [
    `# Checkpoint (${state.at})`,
    '',
    `## Did`,
    state.did,
    '',
    `## Result`,
    state.result,
    '',
    `## Next`,
    state.next,
    '',
    `## Uncertainties`,
    state.uncertainties || 'None',
    '',
  ].join('\n');
  atomicReplace(target, md);
  return target;
}

export interface RebuildProjectionsOptions {
  readonly rebuildLegacyMailboxProjections?: boolean;
}

export function rebuildProjections(
  controlDb: ControlDb,
  repoRoot: string,
  options: RebuildProjectionsOptions = {},
): {
  tasksProjected: number;
  eventsProjected: number;
  attemptsProjected: number;
} {
  const brokerProjDir = join(repoRoot, '.agent', 'broker', 'projections');
  mkdirSync(brokerProjDir, { recursive: true });

  const tasks = controlDb.db.prepare('SELECT * FROM tasks ORDER BY created_at ASC').all() as TaskRow[];
  const attempts = controlDb.db.prepare('SELECT * FROM attempts ORDER BY created_at ASC').all() as AttemptRow[];
  const events = controlDb.db.prepare('SELECT * FROM events ORDER BY event_seq ASC').all() as Array<{
    event_seq: number;
    task_id: string;
    attempt_id: string | null;
    kind: string;
    actor_principal: string;
    state_version_before: number | null;
    state_version_after: number | null;
    payload_json: string;
    created_at: string;
  }>;

  const taskMap: Record<string, Record<string, unknown>> = {};
  for (const task of tasks) {
    const taskAttempts = attempts.filter((a) => a.task_id === task.task_id);
    const activeAttempt = taskAttempts.find((a) => a.slot_released === 0) ?? null;
    let legacyStatus = 'active';
    if (task.status === 'PASSED') legacyStatus = 'done';
    else if (task.status === 'BLOCKED' || task.status === 'WAITING_INPUT') legacyStatus = 'blocked';
    else if (task.status === 'CANCELLED' || task.status === 'FAILED') legacyStatus = 'stopped';

    taskMap[task.task_id] = {
      task_id: task.task_id,
      project_id: task.project_id,
      status: legacyStatus,
      v2_status: task.status,
      phase: task.phase,
      stage_revision: task.stage_revision,
      state_version: task.state_version,
      fence: task.fence,
      rework_count: task.rework_count,
      policy_sha256: task.policy_sha256,
      active_attempt_id: activeAttempt?.attempt_id ?? null,
      updated_at: task.updated_at,
    };
  }

  const statePayload = {
    schema_version: 2,
    source: 'control.db',
    updated_at: utcNow(),
    tasks: taskMap,
  };
  const stateJsonText = JSON.stringify(statePayload, null, 2) + '\n';
  atomicReplace(join(brokerProjDir, 'state.json'), stateJsonText);

  const eventLines = events.map((ev) =>
    encodeJsonl({
      event_seq: ev.event_seq,
      event: ev.kind,
      at: ev.created_at,
      task_id: ev.task_id,
      attempt_id: ev.attempt_id,
      actor: ev.actor_principal,
      state_version_before: ev.state_version_before,
      state_version_after: ev.state_version_after,
      payload: JSON.parse(ev.payload_json) as Record<string, unknown>,
    }),
  );
  const eventsJsonlText = eventLines.join('');
  atomicReplace(join(brokerProjDir, 'events.jsonl'), eventsJsonlText);

  if (options.rebuildLegacyMailboxProjections === true) {
    const ledgerDir = join(repoRoot, '.agent', 'mailbox', 'ledger');
    mkdirSync(ledgerDir, { recursive: true });
    atomicReplace(join(ledgerDir, 'state.json'), stateJsonText);
    atomicReplace(join(ledgerDir, 'events.jsonl'), eventsJsonlText);
  }

  let attemptsProjected = 0;
  for (const att of attempts) {
    const receipt = controlDb.db
      .prepare('SELECT * FROM receipts WHERE attempt_id = ?')
      .get(att.attempt_id) as
      | {
          receipt_id: string;
          receipt_kind: string;
          source: string;
          disposition: string | null;
          terminal_msg_id: string | null;
          body_json: string;
          body_sha256: string;
          created_at: string;
        }
      | undefined;
    const obs = controlDb.db
      .prepare('SELECT * FROM process_observations WHERE attempt_id = ? ORDER BY observed_at ASC')
      .all(att.attempt_id) as Array<{
      kind: string;
      pid: number | null;
      process_start_id: string | null;
      raw_exit_code: number | null;
      exit_reason: string | null;
      cleanup_status: string | null;
      observed_at: string;
    }>;

    const attemptDir = join(repoRoot, '.agent', 'runs', att.task_id, att.attempt_id);
    const resultJson = {
      schema_version: '2.0',
      attempt_id: att.attempt_id,
      task_id: att.task_id,
      session_id: att.session_id,
      worker_id: att.worker_id,
      role: att.role,
      phase: att.phase,
      fence: att.fence,
      status: att.status,
      logical_disposition: att.logical_disposition,
      cleanup_status: att.cleanup_status,
      slot_released: att.slot_released === 1,
      workspace_generation: att.workspace_generation,
      workspace_sha256: att.workspace_sha256,
      receipt: receipt
        ? {
            receipt_id: receipt.receipt_id,
            kind: receipt.receipt_kind,
            source: receipt.source,
            disposition: receipt.disposition,
            terminal_msg_id: receipt.terminal_msg_id,
            body_sha256: receipt.body_sha256,
            created_at: receipt.created_at,
          }
        : null,
      process_observations: obs,
    };
    atomicReplace(join(attemptDir, 'result.json'), JSON.stringify(resultJson, null, 2) + '\n');
    attemptsProjected++;
  }

  return {
    tasksProjected: tasks.length,
    eventsProjected: events.length,
    attemptsProjected,
  };
}
