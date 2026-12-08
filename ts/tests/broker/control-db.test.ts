import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { utcNow } from '@themis/base/clock';
import { ControlDb, sha256Prefixed } from '@themis/broker/control-db';
import { runStartupRecovery } from '@themis/broker/recovery';
import { issueLaunchTicket } from '@themis/broker/ticket';

const EXPECTED_TABLES = [
  'artifacts',
  'attempts',
  'events',
  'evidence',
  'inbox',
  'launch_tickets',
  'outbox',
  'process_observations',
  'receipts',
  'requests',
  'sessions',
  'tasks',
  'tool_calls',
];

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function seedTask(controlDb: ControlDb, taskId: string, status = 'READY', phase = 'PLAN'): void {
  const now = utcNow();
  controlDb.db
    .prepare(
      `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
       VALUES(?, 'proj_1', ?, ?, 1, 1, 0, 0, ?, '{"source":"test"}', ?, ?)`,
    )
    .run(taskId, phase, status, sha256Prefixed('policy'), now, now);
}

describe('control.db Appendix B schema, triggers, import, and startup recovery', () => {
  test('opens Appendix B 13-table schema with WAL, synchronous=FULL, foreign_keys=ON, and busy_timeout >= 5000', () => {
    const dir = makeTempDir('themis-cdb-schema-');
    try {
      const dbPath = join(dir, '.agent', 'control.db');
      const controlDb = ControlDb.open(dbPath);
      try {
        assert.equal(controlDb.db.pragma('user_version', { simple: true }), 200);
        assert.equal(controlDb.db.pragma('journal_mode', { simple: true }), 'wal');
        assert.equal(controlDb.db.pragma('synchronous', { simple: true }), 2);
        assert.equal(controlDb.db.pragma('foreign_keys', { simple: true }), 1);
        const busy = controlDb.db.pragma('busy_timeout', { simple: true });
        assert.ok(typeof busy === 'number' && busy >= 5000, `Expected busy_timeout >= 5000, got ${String(busy)}`);

        const tables = (
          controlDb.db
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
            .all() as Array<{ name: string }>
        ).map((r) => r.name);
        assert.deepEqual(tables, EXPECTED_TABLES);

        const integrity = controlDb.db.pragma('integrity_check', { simple: true });
        assert.equal(integrity, 'ok');
      } finally {
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('enforces Appendix B triggers (task_versions_forward, attempt_initial_allocation, attempt_no_reopen, workspace_cas, receipts_immutable)', () => {
    const dir = makeTempDir('themis-cdb-triggers-');
    try {
      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      try {
        seedTask(controlDb, 't1');
        const now = utcNow();
        const sha = sha256Prefixed('x');

        // task_versions_forward: skipping state_version +2 must abort
        assert.throws(() => {
          controlDb.db
            .prepare('UPDATE tasks SET state_version = 3, updated_at = ? WHERE task_id = ?')
            .run(now, 't1');
        }, /state_version/);

        // attempt_initial_allocation: inserting attempt already RUNNING or slot_released=1 must abort
        assert.throws(() => {
          controlDb.db
            .prepare(
              `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
               VALUES('att_bad', 't1', 's1', 'w1', 'planner', 'PLAN', 1, 1, 'ep1', 1000, ?, 1, ?, 'RUNNING', 0, ?)`,
            )
            .run(sha, sha, now);
        }, /ALLOCATED/);

        // Valid attempt insert + finalize + attempt_no_reopen + workspace_cas + receipts_immutable
        controlDb.db
          .prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES('s1', 't1', 'planner', ?)")
          .run(now);
        controlDb.db
          .prepare(
            `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
             VALUES('att_ok', 't1', 's1', 'w1', 'planner', 'PLAN', 1, 1, 'ep1', 1000, ?, 1, ?, 'ALLOCATED', 0, ?)`,
          )
          .run(sha, sha, now);

        // Jumping workspace_generation by +2 must abort
        assert.throws(() => {
          controlDb.db
            .prepare('UPDATE attempts SET workspace_generation = 3 WHERE attempt_id = ?')
            .run('att_ok');
        }, /workspace updates require forward generation/);

        controlDb.db
          .prepare("UPDATE attempts SET workspace_generation = 2, workspace_sha256 = ? WHERE attempt_id = 'att_ok'")
          .run(sha256Prefixed('ws2'));

        // Insert outbox + receipt before finalizing attempt (finalized_requires_receipt trigger)
        controlDb.db
          .prepare(
            `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
             VALUES('m1', 't1', 'att_ok', 'planner', 'dispatcher', 'worker', 'MAIL', 1, 'DELIVERED', '{}', ?, 'DELIVERED', ?)`,
          )
          .run(sha, now);
        controlDb.db
          .prepare(
            `INSERT INTO receipts(receipt_id, attempt_id, receipt_kind, source, disposition, terminal_msg_id, body_json, body_sha256, created_at)
             VALUES('rcpt_1', 'att_ok', 'LOGICAL', 'kernel_finalize', 'DELIVERED', 'm1', '{}', ?, ?)`,
          )
          .run(sha, now);

        controlDb.db
          .prepare("UPDATE attempts SET status = 'FINALIZED', logical_disposition = 'DELIVERED', cleanup_status = 'COMPLETE', slot_released = 1 WHERE attempt_id = ?")
          .run('att_ok');

        // Reopening finalized attempt must abort
        assert.throws(() => {
          controlDb.db.prepare("UPDATE attempts SET status = 'RUNNING' WHERE attempt_id = ?").run('att_ok');
        }, /terminal attempt cannot be reopened/);

        // Receipts are immutable
        assert.throws(() => {
          controlDb.db.prepare("UPDATE receipts SET disposition = 'BLOCKED' WHERE receipt_id = ?").run('rcpt_1');
        }, /receipt bodies are immutable/);
      } finally {
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('imports legacy .agent/mailbox tasks, events, and inbox messages idempotently', () => {
    const dir = makeTempDir('themis-cdb-import-');
    try {
      const mailbox = join(dir, '.agent', 'mailbox');
      mkdirSync(join(mailbox, 'ledger'), { recursive: true });
      mkdirSync(join(mailbox, 'inbox', 'contractor', 'new'), { recursive: true });
      mkdirSync(join(mailbox, 'inbox', 'planner', 'cur'), { recursive: true });

      writeFileSync(
        join(mailbox, 'ledger', 'state.json'),
        JSON.stringify({
          schema_version: 1,
          tasks: {
            task_active: {
              status: 'active',
              stages: { '1-plan': { status: 'delivered' }, '2-contract': { status: 'pending' } },
            },
            task_blocked: { status: 'blocked' },
            task_done: { status: 'done' },
            task_owner_closed: { status: 'done', closed_by_owner: true },
          },
        }),
        'utf8',
      );
      writeFileSync(
        join(mailbox, 'ledger', 'events.jsonl'),
        [
          JSON.stringify({ task_id: 'task_active', event: 'plan.delivered', at: '2026-10-25T00:00:00.000Z' }),
          JSON.stringify({ task_id: 'task_blocked', event: 'task.blocked', at: '2026-10-25T00:01:00.000Z' }),
        ].join('\n') + '\n',
        'utf8',
      );
      writeFileSync(join(mailbox, 'inbox', 'contractor', 'new', 'msg_001.md'), '# New Message\n', 'utf8');
      writeFileSync(join(mailbox, 'inbox', 'planner', 'cur', 'msg_002.md'), '# Old Message\n', 'utf8');

      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      try {
        const res = controlDb.importLegacyMailbox(mailbox, dir);
        assert.equal(res.importedTasks, 4);
        assert.equal(res.importedEvents, 2);
        assert.equal(res.importedMessages, 2);

        const tActive = controlDb.getTask('task_active')!;
        assert.equal(tActive.status, 'READY');
        assert.equal(tActive.phase, 'CONTRACT');
        assert.equal(controlDb.getTask('task_blocked')!.status, 'BLOCKED');
        assert.equal(controlDb.getTask('task_done')!.status, 'PASSED');
        assert.equal(controlDb.getTask('task_done')!.phase, 'COMPLETE');
        assert.equal(controlDb.getTask('task_owner_closed')!.status, 'CANCELLED');

        const inboxRows = controlDb.db
          .prepare('SELECT msg_id, consumer_id, status FROM inbox ORDER BY msg_id ASC')
          .all() as Array<{ msg_id: string; consumer_id: string; status: string }>;
        assert.deepEqual(inboxRows, [
          { msg_id: 'msg_001', consumer_id: 'contractor', status: 'READY' },
          { msg_id: 'msg_002', consumer_id: 'planner', status: 'DEAD' },
        ]);

        // Second import call must be a no-op once tasks exist
        const second = controlDb.importLegacyMailbox(mailbox, dir);
        assert.deepEqual(second, { importedTasks: 0, importedEvents: 0, importedMessages: 0 });
      } finally {
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('startup recovery creates new kernel epoch, revokes tickets, marks dead/reused orphans LOST, preserves live processes, and rebuilds projections', async () => {
    const dir = makeTempDir('themis-cdb-recovery-');
    try {
      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      try {
        const now = utcNow();
        const sha = sha256Prefixed('manifest');
        seedTask(controlDb, 't_dead', 'ACTIVE', 'EXECUTE');
        seedTask(controlDb, 't_live', 'ACTIVE', 'PLAN');
        seedTask(controlDb, 't_fin', 'ACTIVE', 'CONTRACT');

        controlDb.db
          .prepare(
            `INSERT INTO sessions(session_id, task_id, role, created_at)
             VALUES('s1', 't_dead', 'executor', ?), ('s2', 't_live', 'planner', ?), ('s3', 't_fin', 'contractor', ?)`,
          )
          .run(now, now, now);

        controlDb.db
          .prepare(
            `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
             VALUES
             ('att_dead', 't_dead', 's1', 'w1', 'executor', 'EXECUTE', 1, 1, 'ep_old', 999999, ?, 0, ?, 'ALLOCATED', 0, ?),
             ('att_live', 't_live', 's2', 'w2', 'planner', 'PLAN', 1, 1, 'ep_old', 999999, ?, 0, ?, 'ALLOCATED', 0, ?),
             ('att_fin',  't_fin',  's3', 'w3', 'contractor', 'CONTRACT', 1, 1, 'ep_old', 999999, ?, 0, ?, 'ALLOCATED', 0, ?)`,
          )
          .run(sha, sha, now, sha, sha, now, sha, sha, now);

        controlDb.db.prepare("UPDATE attempts SET status = 'RUNNING' WHERE attempt_id IN ('att_dead', 'att_live')").run();
        controlDb.db
          .prepare(
            `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
             VALUES('m_fin', 't_fin', 'att_fin', 'contractor', 'womovie-c8', 'worker', 'DELIVERY', 1, 'DELIVERED', '{}', ?, 'DELIVERED', ?)`,
          )
          .run(sha, now);
        controlDb.db
          .prepare(
            `INSERT INTO receipts(receipt_id, attempt_id, receipt_kind, source, disposition, terminal_msg_id, body_json, body_sha256, created_at)
             VALUES('rcpt_fin', 'att_fin', 'LOGICAL', 'kernel_finalize', 'DELIVERED', 'm_fin', '{}', ?, ?)`,
          )
          .run(sha, now);
        controlDb.db.prepare("UPDATE attempts SET status = 'FINALIZED', logical_disposition = 'DELIVERED' WHERE attempt_id = 'att_fin'").run();

        controlDb.db
          .prepare(
            `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, observed_at, detail_json)
             VALUES
             ('obs_dead', 'att_dead', 'STARTED', 424242, 'start_dead', ?, '{}'),
             ('obs_live', 'att_live', 'STARTED', 525252, 'start_live', ?, '{}')`,
          )
          .run(now, now);

        issueLaunchTicket(controlDb, { attemptId: 'att_dead', kernelEpoch: 'ep_old', grantManifestSha256: sha });

        let terminatedPid: number | null = null;
        const recovery = await runStartupRecovery(controlDb, dir, {
          lockPath: join(dir, '.agent', 'control.lock'),
          rebuildFiles: true,
          processProbe: {
            isAlive(pid, expectedStartId) {
              return pid === 525252 && expectedStartId === 'start_live';
            },
            terminate(pid) {
              terminatedPid = pid;
              return false; // Simulate unkillable/unknown live orphan -> keeps slot held
            },
          },
        });
        try {
          assert.ok(recovery.kernelEpoch.startsWith('ep_'));
          assert.equal(terminatedPid, 525252);
          assert.equal(recovery.revokedTickets, 1);
          assert.equal(recovery.lostAttempts, 1);
          assert.equal(recovery.unknownAttempts, 1);
          assert.equal(recovery.recoveredAttempts, 3); // total open attempts inspected (lost=1, unknown=1, finalized=1)

          const deadAttempt = controlDb.getAttempt('att_dead')!;
          assert.equal(deadAttempt.status, 'LOST');
          assert.equal(deadAttempt.slot_released, 1);

          const deadTask = controlDb.getTask('t_dead')!;
          assert.equal(deadTask.status, 'READY');
          assert.equal(deadTask.fence, 0);
          assert.equal(deadTask.state_version, 2);

          const liveAttempt = controlDb.getAttempt('att_live')!;
          assert.equal(liveAttempt.status, 'LOST');
          assert.equal(liveAttempt.cleanup_status, 'UNKNOWN');
          assert.equal(liveAttempt.slot_released, 0);
          assert.equal(controlDb.getTask('t_live')!.status, 'BLOCKED');

          const finAttempt = controlDb.getAttempt('att_fin')!;
          assert.equal(finAttempt.status, 'FINALIZED');
          assert.equal(finAttempt.slot_released, 1);

          const oldTicket = controlDb.db.prepare('SELECT status FROM launch_tickets WHERE attempt_id = ?').get('att_dead') as {
            status: string;
          };
          assert.equal(oldTicket.status, 'REVOKED');

          const stateJsonPath = join(dir, '.agent', 'mailbox', 'ledger', 'state.json');
          assert.equal(existsSync(stateJsonPath), true);
          const projected = JSON.parse(readFileSync(stateJsonPath, 'utf8')) as { tasks: Record<string, { v2_status: string }> };
          assert.equal(projected.tasks['t_dead']?.v2_status, 'READY');
          assert.equal(projected.tasks['t_live']?.v2_status, 'BLOCKED');
        } finally {
          recovery.lock.release();
        }
      } finally {
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
