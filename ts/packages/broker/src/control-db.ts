import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { utcNow } from '@themis/base/clock';
import { canonicalJson, decodeUtf8, parseJson } from '@themis/base/jcs';
import { publishObject, readObject } from '@themis/base/objects';
import { Database, openSqlite } from '@themis/base/sqlite';
import type { V2Phase, V2Role } from '@themis/contracts/quizs/v2-launch-manifest';
import type { V2Disposition } from '@themis/contracts/quizs/v2-tools';

export const CORE_SCHEMA_USER_VERSION = 201;

const MIGRATE_200_TO_201_SQL = `
CREATE TABLE tool_calls_v201 (
  attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
  accepted_response_id TEXT NOT NULL CHECK(length(accepted_response_id) BETWEEN 1 AND 128),
  call_index INTEGER NOT NULL CHECK(call_index BETWEEN 0 AND 9007199254740991),
  operation_key TEXT NOT NULL CHECK(length(operation_key) BETWEEN 1 AND 128),
  tool_name TEXT NOT NULL CHECK(tool_name IN ('fs_read','fs_list','fs_search','fs_write','fs_patch',
    'bash_exec','state_record','mail_send')),
  args_sha256 TEXT NOT NULL CHECK(length(args_sha256)=71
    AND substr(args_sha256,1,7)='sha256:' AND substr(args_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  effect_class TEXT NOT NULL CHECK(effect_class IN ('READ_ONLY','CONTENT_CAS','TRANSACTIONAL','EXTERNAL')),
  status TEXT NOT NULL CHECK(status IN ('RUNNING','SUCCEEDED','FAILED','UNKNOWN')),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  created_at TEXT NOT NULL,
  PRIMARY KEY(attempt_id,accepted_response_id,call_index),
  UNIQUE(attempt_id,operation_key),
  CHECK(status='RUNNING' OR result_json IS NOT NULL)
) STRICT;
INSERT INTO tool_calls_v201(attempt_id, accepted_response_id, call_index, operation_key, tool_name, args_sha256, effect_class, status, result_json, created_at)
SELECT attempt_id, accepted_response_id, call_index, operation_key, tool_name, args_sha256, effect_class, status, result_json, created_at
FROM tool_calls;
DROP TABLE tool_calls;
ALTER TABLE tool_calls_v201 RENAME TO tool_calls;
PRAGMA user_version=201;
`;

export const CORE_SCHEMA_DDL = `-- Themis v2 core schema: a reusable constraint baseline, not a full product DB.
-- Contract: one local project DB, one trusted kernel, SQLite with WAL-reset fix.
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA busy_timeout = 5000;

BEGIN IMMEDIATE;

CREATE TABLE artifacts (
  artifact_id TEXT PRIMARY KEY CHECK(length(artifact_id) BETWEEN 1 AND 128),
  kind TEXT NOT NULL CHECK(length(kind) BETWEEN 1 AND 64),
  sha256 TEXT NOT NULL CHECK(length(sha256)=71 AND substr(sha256,1,7)='sha256:'
    AND substr(sha256,8) NOT GLOB '*[^0-9a-f]*'),
  size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 0 AND 9007199254740991),
  integrity_status TEXT NOT NULL CHECK(integrity_status IN ('SEALED','QUARANTINED')),
  created_at TEXT NOT NULL,
  UNIQUE(artifact_id,sha256)
) STRICT;
CREATE INDEX artifacts_by_digest ON artifacts(sha256);

CREATE TABLE tasks (
  task_id TEXT PRIMARY KEY CHECK(length(task_id) BETWEEN 1 AND 128),
  project_id TEXT NOT NULL CHECK(length(project_id) BETWEEN 1 AND 128),
  phase TEXT NOT NULL CHECK(phase IN ('PLAN','CONTRACT','GATE_PRE','JEV_CONTRACT',
    'AUDIT_PRE','EXECUTE','GATE_POST','VERIFY','JEV_EXEC','AUDIT_POST','COMPLETE')),
  status TEXT NOT NULL CHECK(status IN ('READY','ACTIVE','WAITING_INPUT','BLOCKED',
    'PASSED','FAILED','CANCELLED')),
  stage_revision INTEGER NOT NULL CHECK(stage_revision BETWEEN 1 AND 9007199254740991),
  state_version INTEGER NOT NULL CHECK(state_version BETWEEN 1 AND 9007199254740991),
  fence INTEGER NOT NULL DEFAULT 0 CHECK(fence BETWEEN 0 AND 9007199254740991),
  rework_count INTEGER NOT NULL DEFAULT 0 CHECK(rework_count BETWEEN 0 AND 9007199254740991),
  policy_sha256 TEXT NOT NULL CHECK(length(policy_sha256)=71
    AND substr(policy_sha256,1,7)='sha256:' AND substr(policy_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  current_binding_json TEXT NOT NULL CHECK(json_valid(current_binding_json)
    AND json_type(current_binding_json)='object'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK((phase='COMPLETE')=(status='PASSED'))
) STRICT;

CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY CHECK(length(session_id) BETWEEN 1 AND 128),
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  role TEXT NOT NULL CHECK(role IN ('dispatcher','planner','contractor','gate-pre',
    'auditor','executor','gate-post','jev')),
  last_event_seq INTEGER NOT NULL DEFAULT 0 CHECK(last_event_seq BETWEEN 0 AND 9007199254740991),
  context_sha256 TEXT CHECK(context_sha256 IS NULL OR (length(context_sha256)=71
    AND substr(context_sha256,1,7)='sha256:' AND substr(context_sha256,8) NOT GLOB '*[^0-9a-f]*')),
  created_at TEXT NOT NULL,
  UNIQUE(session_id,task_id,role)
) STRICT;

CREATE TABLE attempts (
  attempt_id TEXT PRIMARY KEY CHECK(length(attempt_id) BETWEEN 1 AND 128),
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  session_id TEXT NOT NULL,
  worker_id TEXT NOT NULL CHECK(length(worker_id) BETWEEN 1 AND 128),
  role TEXT NOT NULL CHECK(role IN ('dispatcher','planner','contractor','gate-pre',
    'auditor','executor','gate-post','jev')),
  phase TEXT NOT NULL CHECK(phase IN ('PLAN','CONTRACT','GATE_PRE','JEV_CONTRACT',
    'AUDIT_PRE','EXECUTE','GATE_POST','JEV_EXEC','AUDIT_POST')),
  stage_revision INTEGER NOT NULL CHECK(stage_revision BETWEEN 1 AND 9007199254740991),
  fence INTEGER NOT NULL CHECK(fence BETWEEN 1 AND 9007199254740991),
  kernel_epoch TEXT NOT NULL CHECK(length(kernel_epoch) BETWEEN 1 AND 128),
  lease_deadline_mono_ms INTEGER NOT NULL CHECK(lease_deadline_mono_ms BETWEEN 0 AND 9007199254740991),
  grant_manifest_sha256 TEXT NOT NULL CHECK(length(grant_manifest_sha256)=71
    AND substr(grant_manifest_sha256,1,7)='sha256:' AND substr(grant_manifest_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  workspace_generation INTEGER NOT NULL DEFAULT 0 CHECK(workspace_generation BETWEEN 0 AND 9007199254740991),
  workspace_sha256 TEXT NOT NULL CHECK(length(workspace_sha256)=71
    AND substr(workspace_sha256,1,7)='sha256:' AND substr(workspace_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  status TEXT NOT NULL CHECK(status IN ('ALLOCATED','STARTING','RUNNING','FINALIZED','LOST','ABORTED')),
  logical_disposition TEXT CHECK(logical_disposition IN ('DELIVERED','BLOCKED','QUESTION','HANDOFF')),
  cleanup_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(cleanup_status IN ('PENDING','COMPLETE','FAILED','UNKNOWN')),
  slot_released INTEGER NOT NULL DEFAULT 0 CHECK(slot_released IN (0,1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY(session_id,task_id,role) REFERENCES sessions(session_id,task_id,role),
  UNIQUE(task_id,fence),
  UNIQUE(attempt_id,task_id),
  UNIQUE(attempt_id,task_id,fence),
  CHECK((status='FINALIZED')=(logical_disposition IS NOT NULL)),
  CHECK(slot_released=0 OR (status IN ('FINALIZED','LOST','ABORTED') AND cleanup_status='COMPLETE'))
) STRICT;
CREATE UNIQUE INDEX attempts_one_task_slot ON attempts(task_id) WHERE slot_released=0;
CREATE UNIQUE INDEX attempts_one_session_slot ON attempts(session_id) WHERE slot_released=0;

CREATE TABLE outbox (
  msg_id TEXT PRIMARY KEY CHECK(length(msg_id) BETWEEN 1 AND 128),
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  attempt_id TEXT,
  sender_id TEXT NOT NULL CHECK(length(sender_id) BETWEEN 1 AND 128),
  consumer_id TEXT NOT NULL CHECK(length(consumer_id) BETWEEN 1 AND 128),
  source_kind TEXT NOT NULL CHECK(source_kind IN ('worker','kernel')),
  message_type TEXT NOT NULL CHECK(length(message_type) BETWEEN 1 AND 64),
  is_terminal INTEGER NOT NULL CHECK(is_terminal IN (0,1)),
  disposition TEXT CHECK(disposition IN ('DELIVERED','BLOCKED','QUESTION','HANDOFF')),
  body_json TEXT NOT NULL CHECK(json_valid(body_json) AND json_type(body_json)='object'),
  body_sha256 TEXT NOT NULL CHECK(length(body_sha256)=71
    AND substr(body_sha256,1,7)='sha256:' AND substr(body_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  delivery_status TEXT NOT NULL CHECK(delivery_status IN ('PENDING','DELIVERED','DEAD')),
  created_at TEXT NOT NULL,
  FOREIGN KEY(attempt_id,task_id) REFERENCES attempts(attempt_id,task_id),
  UNIQUE(msg_id,consumer_id,task_id),
  UNIQUE(msg_id,attempt_id),
  CHECK((is_terminal=1)=(disposition IS NOT NULL)),
  CHECK(is_terminal=0 OR attempt_id IS NOT NULL),
  CHECK(source_kind='kernel' OR attempt_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX outbox_one_terminal_per_attempt ON outbox(attempt_id) WHERE is_terminal=1;
CREATE INDEX outbox_pending ON outbox(delivery_status,created_at);

CREATE TABLE inbox (
  consumer_id TEXT NOT NULL,
  msg_id TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  status TEXT NOT NULL CHECK(status IN ('READY','LEASED','ACKED','DEAD')),
  claim_attempt_id TEXT,
  claim_fence INTEGER CHECK(claim_fence BETWEEN 1 AND 9007199254740991),
  acked_at TEXT,
  PRIMARY KEY(consumer_id,msg_id),
  FOREIGN KEY(msg_id,consumer_id,task_id) REFERENCES outbox(msg_id,consumer_id,task_id),
  FOREIGN KEY(claim_attempt_id,task_id,claim_fence) REFERENCES attempts(attempt_id,task_id,fence),
  CHECK((claim_attempt_id IS NULL)=(claim_fence IS NULL)),
  CHECK(status!='READY' OR claim_attempt_id IS NULL),
  CHECK(status NOT IN ('LEASED','ACKED') OR claim_attempt_id IS NOT NULL),
  CHECK((status='ACKED')=(acked_at IS NOT NULL))
) STRICT;
CREATE INDEX inbox_ready ON inbox(consumer_id,status);

CREATE TABLE requests (
  principal_scope TEXT NOT NULL CHECK(length(principal_scope) BETWEEN 1 AND 256),
  idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
  method TEXT NOT NULL CHECK(length(method) BETWEEN 1 AND 128),
  attempt_id TEXT REFERENCES attempts(attempt_id),
  request_sha256 TEXT NOT NULL CHECK(length(request_sha256)=71
    AND substr(request_sha256,1,7)='sha256:' AND substr(request_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  state TEXT NOT NULL CHECK(state IN ('RUNNING','COMMITTED','FAILED','UNKNOWN','TOMBSTONE')),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  created_at TEXT NOT NULL,
  retain_until TEXT NOT NULL,
  PRIMARY KEY(principal_scope,idempotency_key),
  CHECK(state NOT IN ('COMMITTED','FAILED','UNKNOWN') OR result_json IS NOT NULL),
  CHECK(state!='TOMBSTONE' OR result_json IS NULL)
) STRICT;

CREATE TABLE tool_calls (
  attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
  accepted_response_id TEXT NOT NULL CHECK(length(accepted_response_id) BETWEEN 1 AND 128),
  call_index INTEGER NOT NULL CHECK(call_index BETWEEN 0 AND 9007199254740991),
  operation_key TEXT NOT NULL CHECK(length(operation_key) BETWEEN 1 AND 128),
  tool_name TEXT NOT NULL CHECK(tool_name IN ('fs_read','fs_list','fs_search','fs_write','fs_patch',
    'bash_exec','state_record','mail_send')),
  args_sha256 TEXT NOT NULL CHECK(length(args_sha256)=71
    AND substr(args_sha256,1,7)='sha256:' AND substr(args_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  effect_class TEXT NOT NULL CHECK(effect_class IN ('READ_ONLY','CONTENT_CAS','TRANSACTIONAL','EXTERNAL')),
  status TEXT NOT NULL CHECK(status IN ('RUNNING','SUCCEEDED','FAILED','UNKNOWN')),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  created_at TEXT NOT NULL,
  PRIMARY KEY(attempt_id,accepted_response_id,call_index),
  UNIQUE(attempt_id,operation_key),
  CHECK(status='RUNNING' OR result_json IS NOT NULL)
) STRICT;

CREATE TABLE receipts (
  receipt_id TEXT PRIMARY KEY CHECK(length(receipt_id) BETWEEN 1 AND 128),
  attempt_id TEXT NOT NULL UNIQUE REFERENCES attempts(attempt_id),
  receipt_kind TEXT NOT NULL CHECK(receipt_kind IN ('LOGICAL','FAILURE')),
  source TEXT NOT NULL CHECK(source IN ('kernel_finalize','kernel_recovery')),
  disposition TEXT CHECK(disposition IN ('DELIVERED','BLOCKED','QUESTION','HANDOFF')),
  terminal_msg_id TEXT UNIQUE,
  body_json TEXT NOT NULL CHECK(json_valid(body_json) AND json_type(body_json)='object'),
  body_sha256 TEXT NOT NULL CHECK(length(body_sha256)=71
    AND substr(body_sha256,1,7)='sha256:' AND substr(body_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  created_at TEXT NOT NULL,
  FOREIGN KEY(terminal_msg_id,attempt_id) REFERENCES outbox(msg_id,attempt_id),
  CHECK((receipt_kind='LOGICAL' AND source='kernel_finalize'
         AND disposition IS NOT NULL AND terminal_msg_id IS NOT NULL)
     OR (receipt_kind='FAILURE' AND source='kernel_recovery'
         AND disposition IS NULL AND terminal_msg_id IS NULL))
) STRICT;

CREATE TABLE process_observations (
  observation_id TEXT PRIMARY KEY CHECK(length(observation_id) BETWEEN 1 AND 128),
  attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
  kind TEXT NOT NULL CHECK(kind IN ('STARTED','EXITED','CLEANUP','RESOURCE_SAMPLE')),
  pid INTEGER CHECK(pid IS NULL OR pid>0),
  process_start_id TEXT,
  raw_exit_code INTEGER,
  raw_signal TEXT,
  exit_reason TEXT CHECK(exit_reason IN ('NORMAL','SIGNAL','TIMEOUT','OOM','KILLED','UNKNOWN')),
  cleanup_status TEXT CHECK(cleanup_status IN ('COMPLETE','FAILED','UNKNOWN')),
  peak_memory_bytes INTEGER CHECK(peak_memory_bytes BETWEEN 0 AND 9007199254740991),
  observed_at TEXT NOT NULL,
  detail_json TEXT NOT NULL CHECK(json_valid(detail_json) AND json_type(detail_json)='object'),
  CHECK(kind='EXITED' OR (raw_exit_code IS NULL AND raw_signal IS NULL AND exit_reason IS NULL)),
  CHECK(kind!='EXITED' OR exit_reason IS NOT NULL),
  CHECK(kind!='STARTED' OR (pid IS NOT NULL AND process_start_id IS NOT NULL)),
  CHECK((kind='CLEANUP')=(cleanup_status IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX observations_once ON process_observations(attempt_id,kind)
WHERE kind IN ('STARTED','EXITED');
CREATE UNIQUE INDEX observations_one_complete_cleanup ON process_observations(attempt_id)
WHERE kind='CLEANUP' AND cleanup_status='COMPLETE';

CREATE TABLE events (
  event_seq INTEGER PRIMARY KEY AUTOINCREMENT CHECK(event_seq BETWEEN 1 AND 9007199254740991),
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  attempt_id TEXT,
  kind TEXT NOT NULL CHECK(length(kind) BETWEEN 1 AND 128),
  actor_principal TEXT NOT NULL CHECK(length(actor_principal) BETWEEN 1 AND 256),
  state_version_before INTEGER,
  state_version_after INTEGER,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json)='object'),
  created_at TEXT NOT NULL,
  FOREIGN KEY(attempt_id,task_id) REFERENCES attempts(attempt_id,task_id),
  CHECK((state_version_before IS NULL)=(state_version_after IS NULL)),
  CHECK(state_version_before IS NULL OR (state_version_before>=1
    AND state_version_after=state_version_before+1 AND state_version_after<=9007199254740991))
) STRICT;
CREATE UNIQUE INDEX events_one_transition_version ON events(task_id,state_version_after)
WHERE state_version_after IS NOT NULL;

CREATE TABLE evidence (
  evidence_id TEXT PRIMARY KEY CHECK(length(evidence_id) BETWEEN 1 AND 128),
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  artifact_id TEXT NOT NULL REFERENCES artifacts(artifact_id),
  kind TEXT NOT NULL CHECK(kind IN ('PLAN_CONTRACT','BASELINE','AUDIT_PRE','JEV_CONTRACT',
    'CANDIDATE','TEST_RUN','MUTATION_RUN','AUDIT_POST','JEV_EXEC')),
  producer_phase TEXT NOT NULL CHECK(producer_phase IN ('CONTRACT','GATE_PRE','JEV_CONTRACT',
    'AUDIT_PRE','EXECUTE','GATE_POST','VERIFY','JEV_EXEC','AUDIT_POST')),
  producer_attempt_id TEXT,
  issuer_kind TEXT NOT NULL CHECK(issuer_kind IN ('ROLE_ATTESTATION','KERNEL_OBSERVATION','KERNEL_VALIDATION')),
  stage_revision INTEGER NOT NULL CHECK(stage_revision BETWEEN 1 AND 9007199254740991),
  binding_json TEXT NOT NULL CHECK(json_valid(binding_json) AND json_type(binding_json)='object'),
  binding_sha256 TEXT NOT NULL CHECK(length(binding_sha256)=71
    AND substr(binding_sha256,1,7)='sha256:' AND substr(binding_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  completeness TEXT NOT NULL CHECK(completeness IN ('COMPLETE','INCOMPLETE','UNKNOWN')),
  validity TEXT NOT NULL CHECK(validity IN ('VALID','INVALID','WITHDRAWN')),
  created_at TEXT NOT NULL,
  FOREIGN KEY(producer_attempt_id,task_id) REFERENCES attempts(attempt_id,task_id),
  CHECK(issuer_kind!='ROLE_ATTESTATION' OR producer_attempt_id IS NOT NULL),
  CHECK((kind='PLAN_CONTRACT' AND producer_phase='CONTRACT')
     OR (kind='BASELINE' AND producer_phase='GATE_PRE')
     OR (kind='AUDIT_PRE' AND producer_phase='AUDIT_PRE')
     OR (kind='JEV_CONTRACT' AND producer_phase='JEV_CONTRACT')
     OR (kind='CANDIDATE' AND producer_phase IN ('EXECUTE','GATE_POST'))
     OR (kind IN ('TEST_RUN','MUTATION_RUN') AND producer_phase='VERIFY')
     OR (kind='AUDIT_POST' AND producer_phase='AUDIT_POST')
     OR (kind='JEV_EXEC' AND producer_phase='JEV_EXEC'))
) STRICT;
CREATE INDEX evidence_by_task_kind ON evidence(task_id,stage_revision,kind,validity);

CREATE TABLE launch_tickets (
  ticket_id TEXT PRIMARY KEY CHECK(length(ticket_id) BETWEEN 1 AND 128),
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=71
    AND substr(token_hash,1,7)='sha256:' AND substr(token_hash,8) NOT GLOB '*[^0-9a-f]*'),
  attempt_id TEXT NOT NULL REFERENCES attempts(attempt_id),
  kernel_epoch TEXT NOT NULL CHECK(length(kernel_epoch) BETWEEN 1 AND 128),
  grant_manifest_sha256 TEXT NOT NULL CHECK(length(grant_manifest_sha256)=71
    AND substr(grant_manifest_sha256,1,7)='sha256:' AND substr(grant_manifest_sha256,8) NOT GLOB '*[^0-9a-f]*'),
  status TEXT NOT NULL CHECK(status IN ('ISSUED','CONSUMED','REVOKED','EXPIRED')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  expires_mono_ms INTEGER NOT NULL CHECK(expires_mono_ms BETWEEN 0 AND 9007199254740991),
  consumed_at TEXT,
  bound_peer_id TEXT,
  CHECK((consumed_at IS NULL)=(bound_peer_id IS NULL)),
  CHECK(status!='CONSUMED' OR consumed_at IS NOT NULL),
  CHECK(status!='ISSUED' OR consumed_at IS NULL)
) STRICT;
CREATE UNIQUE INDEX tickets_one_live ON launch_tickets(attempt_id) WHERE status='ISSUED';

CREATE TRIGGER attempt_finalize_requires_receipt
BEFORE UPDATE OF status,logical_disposition ON attempts
WHEN NEW.status='FINALIZED'
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM receipts r JOIN outbox m ON m.msg_id=r.terminal_msg_id
    WHERE r.attempt_id=NEW.attempt_id AND r.receipt_kind='LOGICAL'
      AND r.disposition=NEW.logical_disposition
      AND m.attempt_id=NEW.attempt_id AND m.is_terminal=1
      AND m.disposition=NEW.logical_disposition
  ) THEN RAISE(ABORT,'finalized attempt requires matching logical receipt and terminal message') END;
END;

CREATE TRIGGER attempt_initial_state
BEFORE INSERT ON attempts
WHEN NEW.status!='ALLOCATED' OR NEW.logical_disposition IS NOT NULL OR NEW.slot_released!=0
BEGIN
  SELECT RAISE(ABORT,'new attempt must start ALLOCATED with an owned slot');
END;

CREATE TRIGGER task_versions_forward
BEFORE UPDATE ON tasks
WHEN NEW.state_version!=OLD.state_version+1
  OR NEW.stage_revision NOT IN (OLD.stage_revision,OLD.stage_revision+1)
  OR NEW.fence NOT IN (OLD.fence,OLD.fence+1)
BEGIN
  SELECT RAISE(ABORT,'task updates require one state_version increment and forward revision/fence');
END;

CREATE TRIGGER attempt_no_reopen
BEFORE UPDATE OF status,logical_disposition ON attempts
WHEN OLD.status IN ('FINALIZED','LOST','ABORTED')
  AND (NEW.status!=OLD.status OR NEW.logical_disposition IS NOT OLD.logical_disposition)
BEGIN
  SELECT RAISE(ABORT,'terminal attempt cannot be reopened');
END;

CREATE TRIGGER attempt_workspace_cas_shape
BEFORE UPDATE OF workspace_generation,workspace_sha256 ON attempts
WHEN NEW.workspace_generation NOT IN (OLD.workspace_generation,OLD.workspace_generation+1)
  OR (NEW.workspace_sha256!=OLD.workspace_sha256 AND NEW.workspace_generation!=OLD.workspace_generation+1)
  OR (OLD.status IN ('FINALIZED','LOST','ABORTED')
      AND (NEW.workspace_generation!=OLD.workspace_generation OR NEW.workspace_sha256!=OLD.workspace_sha256))
BEGIN
  SELECT RAISE(ABORT,'workspace updates require forward generation and an open attempt');
END;

CREATE TRIGGER receipts_immutable
BEFORE UPDATE ON receipts
BEGIN
  SELECT RAISE(ABORT,'receipt bodies are immutable; append process observations instead');
END;

PRAGMA user_version=201;
COMMIT;
`;

export function sha256Prefixed(data: string | Uint8Array): string {
  const hex = createHash('sha256').update(data).digest('hex');
  return `sha256:${hex}`;
}

export function jcsSha256Prefixed(value: unknown): string {
  return sha256Prefixed(canonicalJson(value));
}

export interface TaskRow {
  task_id: string;
  project_id: string;
  phase: V2Phase | 'COMPLETE';
  status: 'READY' | 'ACTIVE' | 'WAITING_INPUT' | 'BLOCKED' | 'PASSED' | 'FAILED' | 'CANCELLED';
  stage_revision: number;
  state_version: number;
  fence: number;
  rework_count: number;
  policy_sha256: string;
  current_binding_json: string;
  created_at: string;
  updated_at: string;
}

export interface AttemptRow {
  attempt_id: string;
  task_id: string;
  session_id: string;
  worker_id: string;
  role: V2Role;
  phase: V2Phase;
  stage_revision: number;
  fence: number;
  kernel_epoch: string;
  lease_deadline_mono_ms: number;
  grant_manifest_sha256: string;
  workspace_generation: number;
  workspace_sha256: string;
  status: 'ALLOCATED' | 'STARTING' | 'RUNNING' | 'FINALIZED' | 'LOST' | 'ABORTED';
  logical_disposition: V2Disposition | null;
  cleanup_status: 'PENDING' | 'COMPLETE' | 'FAILED' | 'UNKNOWN';
  slot_released: number;
  created_at: string;
}

export interface ArtifactRow {
  artifact_id: string;
  kind: string;
  sha256: string;
  size_bytes: number;
  integrity_status: 'SEALED' | 'QUARANTINED';
  created_at: string;
}

export interface ProcessObservationRow {
  observation_id: string;
  attempt_id: string;
  kind: 'STARTED' | 'EXITED' | 'CLEANUP' | 'RESOURCE_SAMPLE';
  pid: number | null;
  process_start_id: string | null;
  raw_exit_code: number | null;
  raw_signal: string | null;
  exit_reason: 'NORMAL' | 'SIGNAL' | 'TIMEOUT' | 'OOM' | 'KILLED' | 'UNKNOWN' | null;
  cleanup_status: 'COMPLETE' | 'FAILED' | 'UNKNOWN' | null;
  peak_memory_bytes: number | null;
  observed_at: string;
  detail_json: string;
}

export interface ControlDbOptions {
  readonly objectsDir?: string;
  readonly maxObjectBytes?: number;
}

export const LEGACY_UNATTRIBUTED_TASK_ID = '__legacy_unattributed__';

export interface LegacyImportCorruptLine {
  readonly lineNumber: number;
  readonly rawLine: string;
  readonly error: string;
}

export interface LegacyMailboxImportOptions {
  readonly failOnCorrupt?: boolean;
}

export interface LegacyMailboxImportReport {
  readonly importedTasks: number;
  readonly importedEvents: number;
  readonly importedMessages: number;
  readonly corruptLines: number;
  readonly warnings: readonly LegacyImportCorruptLine[];
  readonly errors: readonly string[];
}

export interface ExpireAttemptLeaseResult {
  readonly expired: boolean;
  readonly taskId?: string;
  readonly previousFence?: number;
  readonly newFence?: number;
  readonly stateVersionBefore?: number;
  readonly stateVersionAfter?: number;
}

export interface AttemptToolCallRow {
  attempt_id: string;
  accepted_response_id: string;
  call_index: number;
  operation_key: string;
  tool_name: string;
  args_sha256: string;
  effect_class: 'READ_ONLY' | 'CONTENT_CAS' | 'TRANSACTIONAL' | 'EXTERNAL';
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';
  result_json: string | null;
  created_at: string;
}

export interface OutboxMessageRow {
  msg_id: string;
  task_id: string;
  attempt_id: string | null;
  sender_id: string;
  consumer_id: string;
  source_kind: 'worker' | 'kernel';
  message_type: string;
  is_terminal: number;
  disposition: V2Disposition | null;
  body_json: string;
  body_sha256: string;
  delivery_status: 'PENDING' | 'DELIVERED' | 'DEAD';
  created_at: string;
}

export interface AttemptAdjudicationSummary {
  readonly rejectedCalls: Record<string, number>;
  readonly schemaRejections: Record<string, number>;
  readonly warnings: string[];
}

export class ControlDb {
  readonly db: Database;
  readonly dbPath: string;
  readonly objectsDir: string;
  readonly maxObjectBytes: number;

  private constructor(db: Database, dbPath: string, objectsDir: string, maxObjectBytes: number) {
    this.db = db;
    this.dbPath = dbPath;
    this.objectsDir = objectsDir;
    this.maxObjectBytes = maxObjectBytes;
  }

  static open(dbPath: string, options: ControlDbOptions = {}): ControlDb {
    mkdirSync(dirname(dbPath), { recursive: true });
    const objectsDir = options.objectsDir ?? join(dirname(dbPath), 'objects', 'sha256');
    mkdirSync(objectsDir, { recursive: true });
    const maxObjectBytes = options.maxObjectBytes ?? 8 * 1024 * 1024;
    const beginToken = 'BEGIN IMMEDIATE;';
    const commitToken = 'COMMIT;';
    const beginIdx = CORE_SCHEMA_DDL.indexOf(beginToken);
    const commitIdx = CORE_SCHEMA_DDL.lastIndexOf(commitToken);
    const ddlBody = CORE_SCHEMA_DDL.slice(beginIdx + beginToken.length, commitIdx);

    for (let attempt = 0; ; attempt++) {
      let db: Database | null = null;
      try {
        db = openSqlite(dbPath);
        const currentDb = db;
        const initTx = currentDb.transaction(() => {
          const version = currentDb.pragma('user_version', { simple: true });
          if (version === 0) {
            currentDb.exec(ddlBody);
          } else if (version === 200) {
            currentDb.exec(MIGRATE_200_TO_201_SQL);
          } else if (version !== CORE_SCHEMA_USER_VERSION) {
            throw new Error(`Unsupported control.db user_version ${String(version)}; expected ${CORE_SCHEMA_USER_VERSION}`);
          }
        });
        initTx.immediate();
        // Verify PRAGMAs after open/init per §16.1
        const journalMode = currentDb.pragma('journal_mode', { simple: true });
        const sync = currentDb.pragma('synchronous', { simple: true });
        const fk = currentDb.pragma('foreign_keys', { simple: true });
        const busy = currentDb.pragma('busy_timeout', { simple: true });
        if (
          (journalMode !== 'wal' && !(dbPath === ':memory:' && journalMode === 'memory')) ||
          sync !== 2 ||
          fk !== 1 ||
          typeof busy !== 'number' ||
          busy < 5000
        ) {
          throw new Error('control.db failed durability/policy PRAGMA verification');
        }
        return new ControlDb(currentDb, dbPath, objectsDir, maxObjectBytes);
      } catch (error) {
        if (db?.open) db.close();
        const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
        if (typeof code === 'string' && code.startsWith('SQLITE_BUSY') && attempt < 60) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + (attempt % 7) * 5);
          continue;
        }
        throw error;
      }
    }
  }

  close(): void {
    this.db.close();
  }

  storeArtifact(kind: string, text: string, artifactId?: string): ArtifactRow {
    const id = artifactId ?? `art_${randomUUID()}`;
    const bytes = Buffer.from(text, 'utf8');
    const hexDigest = publishObject(this.objectsDir, text, this.maxObjectBytes);
    const sha256 = `sha256:${hexDigest}`;
    const now = utcNow();
    this.db
      .prepare(
        `INSERT INTO artifacts(artifact_id, kind, sha256, size_bytes, integrity_status, created_at)
         VALUES(?, ?, ?, ?, 'SEALED', ?)`,
      )
      .run(id, kind, sha256, bytes.byteLength, now);
    return {
      artifact_id: id,
      kind,
      sha256,
      size_bytes: bytes.byteLength,
      integrity_status: 'SEALED',
      created_at: now,
    };
  }

  readArtifactText(artifactId: string): { row: ArtifactRow; text: string } {
    const row = this.db
      .prepare('SELECT artifact_id, kind, sha256, size_bytes, integrity_status, created_at FROM artifacts WHERE artifact_id = ?')
      .get(artifactId) as ArtifactRow | undefined;
    if (!row) {
      throw new Error(`Artifact not found: ${artifactId}`);
    }
    const hex = row.sha256.slice(7);
    const text = readObject(this.objectsDir, hex, this.maxObjectBytes);
    return { row, text };
  }

  getTask(taskId: string): TaskRow | undefined {
    return this.db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(taskId) as TaskRow | undefined;
  }

  getAttempt(attemptId: string): AttemptRow | undefined {
    return this.db.prepare('SELECT * FROM attempts WHERE attempt_id = ?').get(attemptId) as AttemptRow | undefined;
  }

  latestTaskStateVersion(taskId: string): number {
    const row = this.db.prepare('SELECT state_version FROM tasks WHERE task_id = ?').get(taskId) as { state_version: number } | undefined;
    return row?.state_version ?? 0;
  }

  latestEventSeq(taskId?: string): number {
    const row = taskId
      ? (this.db.prepare('SELECT COALESCE(MAX(event_seq), 0) AS seq FROM events WHERE task_id = ?').get(taskId) as { seq: number })
      : (this.db.prepare('SELECT COALESCE(MAX(event_seq), 0) AS seq FROM events').get() as { seq: number });
    return row.seq;
  }

  appendEvent(params: {
    taskId: string;
    attemptId?: string | null;
    kind: string;
    actorPrincipal: string;
    stateVersionBefore?: number | null;
    stateVersionAfter?: number | null;
    payload: Record<string, unknown>;
    createdAt?: string;
  }): number {
    const now = params.createdAt ?? utcNow();
    const res = this.db
      .prepare(
        `INSERT INTO events(task_id, attempt_id, kind, actor_principal, state_version_before, state_version_after, payload_json, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.taskId,
        params.attemptId ?? null,
        params.kind,
        params.actorPrincipal,
        params.stateVersionBefore ?? null,
        params.stateVersionAfter ?? null,
        JSON.stringify(params.payload),
        now,
      );
    return Number(res.lastInsertRowid);
  }

  transitionTaskStatus(params: {
    taskId: string;
    fromStatuses: readonly TaskRow['status'][];
    toStatus: TaskRow['status'];
    actorPrincipal: string;
    eventKind: string;
    payload?: Record<string, unknown>;
  }): { task: TaskRow; transitioned: boolean } {
    const tx = this.db.transaction((): { task: TaskRow; transitioned: boolean } => {
      const task = this.getTask(params.taskId);
      if (!task) {
        throw new Error(`Task not found: ${params.taskId}`);
      }
      if (!params.fromStatuses.includes(task.status)) {
        return { task, transitioned: false };
      }
      const now = utcNow();
      const nextVersion = task.state_version + 1;
      const res = this.db
        .prepare(
          `UPDATE tasks
           SET status = ?, state_version = ?, updated_at = ?
           WHERE task_id = ? AND state_version = ?`,
        )
        .run(params.toStatus, nextVersion, now, task.task_id, task.state_version);
      if (res.changes !== 1) {
        throw new Error(`Task state_version conflict during status transition for ${task.task_id}`);
      }
      this.appendEvent({
        taskId: task.task_id,
        kind: params.eventKind,
        actorPrincipal: params.actorPrincipal,
        stateVersionBefore: task.state_version,
        stateVersionAfter: nextVersion,
        payload: {
          from_status: task.status,
          to_status: params.toStatus,
          ...(params.payload ?? {}),
        },
        createdAt: now,
      });
      return { task: this.getTask(task.task_id) as TaskRow, transitioned: true };
    });
    return tx.immediate();
  }

  listAttemptToolCalls(attemptId: string): AttemptToolCallRow[] {
    return this.db
      .prepare(
        `SELECT attempt_id, accepted_response_id, call_index, operation_key, tool_name, args_sha256, effect_class, status, result_json, created_at
         FROM tool_calls
         WHERE attempt_id = ?
         ORDER BY created_at ASC, call_index ASC`,
      )
      .all(attemptId) as AttemptToolCallRow[];
  }

  countAttemptToolCalls(attemptId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM tool_calls WHERE attempt_id = ?')
      .get(attemptId) as { cnt: number };
    return row.cnt;
  }

  getTerminalOutboxMessage(attemptId: string): OutboxMessageRow | undefined {
    return this.db
      .prepare(
        `SELECT msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at
         FROM outbox
         WHERE attempt_id = ? AND is_terminal = 1
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .get(attemptId) as OutboxMessageRow | undefined;
  }

  summarizeAttemptAdjudication(attemptId: string): AttemptAdjudicationSummary {
    const rows = this.db
      .prepare(
        `SELECT kind, payload_json
         FROM events
         WHERE attempt_id = ?
         ORDER BY event_seq ASC`,
      )
      .all(attemptId) as Array<{ kind: string; payload_json: string }>;

    const rejectedCalls: Record<string, number> = {};
    const schemaRejections: Record<string, number> = {};
    const warnings: string[] = [];

    const bump = (map: Record<string, number>, key: string): void => {
      map[key] = (map[key] ?? 0) + 1;
    };

    for (const row of rows) {
      let payload: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(row.payload_json) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          payload = parsed as Record<string, unknown>;
        }
      } catch {
        // ignore malformed payload
      }

      if (row.kind === 'tool.policy_denied') {
        const tool = typeof payload['tool'] === 'string' && payload['tool'].length > 0 ? payload['tool'] : 'unknown';
        bump(rejectedCalls, tool);
      } else if (row.kind.startsWith('tool.') && row.kind.endsWith('.denied')) {
        const tool = row.kind.slice('tool.'.length, -'.denied'.length) || 'unknown';
        bump(rejectedCalls, tool);
      } else if (row.kind === 'tool.validation_rejected') {
        const tool = typeof payload['tool'] === 'string' && payload['tool'].length > 0 ? payload['tool'] : 'unknown';
        bump(schemaRejections, tool);
      } else if (row.kind === 'tool.mail_send.rejected') {
        bump(schemaRejections, 'mail_send');
      } else if (
        row.kind === 'tool.budget_exceeded' ||
        row.kind === 'tool.bash_exec.budget' ||
        row.kind === 'tool.idempotency_conflict' ||
        row.kind === 'tool.result_unknown' ||
        row.kind === 'tool.bash_exec.isolation_unrestored' ||
        row.kind === 'tool.bash_exec.unsandboxed'
      ) {
        const detail =
          typeof payload['warning'] === 'string' && payload['warning'].length > 0
            ? payload['warning']
            : typeof payload['reason'] === 'string' && payload['reason'].length > 0
              ? `${row.kind}: ${payload['reason']}`
              : row.kind;
        warnings.push(detail);
      }
    }

    return { rejectedCalls, schemaRejections, warnings };
  }

  /**
   * Atomically fence and abort an active attempt whose lease has expired without renewal (§8.5).
   * Releases LEASED inbox rows BEFORE incrementing attempts.fence to satisfy FK(claim_attempt_id, task_id, claim_fence).
   */
  expireAttemptLease(params: {
    attemptId: string;
    nowMonoMs?: number;
    actorPrincipal?: string;
  }): ExpireAttemptLeaseResult {
    const tx = this.db.transaction((): ExpireAttemptLeaseResult => {
      const att = this.db
        .prepare(`SELECT attempt_id, task_id, fence, status, lease_deadline_mono_ms FROM attempts WHERE attempt_id = ?`)
        .get(params.attemptId) as
        | Pick<AttemptRow, 'attempt_id' | 'task_id' | 'fence' | 'status' | 'lease_deadline_mono_ms'>
        | undefined;
      if (!att || (att.status !== 'ALLOCATED' && att.status !== 'STARTING' && att.status !== 'RUNNING')) {
        return { expired: false };
      }

      const nowMono = params.nowMonoMs ?? Math.floor(performance.now());
      if (nowMono < att.lease_deadline_mono_ms) {
        return { expired: false };
      }

      this.db
        .prepare(
          `UPDATE inbox
           SET status = 'READY', claim_attempt_id = NULL, claim_fence = NULL
           WHERE claim_attempt_id = ? AND status = 'LEASED'`,
        )
        .run(att.attempt_id);

      const attRes = this.db
        .prepare(
          `UPDATE attempts
           SET fence = fence + 1, status = 'ABORTED'
           WHERE attempt_id = ? AND status IN ('ALLOCATED', 'STARTING', 'RUNNING')`,
        )
        .run(att.attempt_id);
      if (attRes.changes !== 1) {
        return { expired: false };
      }

      const task = this.getTask(att.task_id);
      if (!task) {
        throw new Error(`Task not found for attempt ${att.attempt_id}: ${att.task_id}`);
      }
      const nowIso = utcNow();
      const nextStateVersion = task.state_version + 1;
      const taskRes = this.db
        .prepare(
          `UPDATE tasks
           SET fence = fence + 1, state_version = state_version + 1, updated_at = ?
           WHERE task_id = ? AND state_version = ?`,
        )
        .run(nowIso, task.task_id, task.state_version);
      if (taskRes.changes !== 1) {
        throw new Error(`Task state_version conflict during lease expiry for ${task.task_id}`);
      }

      this.db
        .prepare(
          `UPDATE launch_tickets
           SET status = 'REVOKED'
           WHERE attempt_id = ? AND status = 'ISSUED'`,
        )
        .run(att.attempt_id);

      this.appendEvent({
        taskId: task.task_id,
        attemptId: att.attempt_id,
        kind: 'attempt.lease_expired',
        actorPrincipal: params.actorPrincipal ?? 'broker_kernel',
        stateVersionBefore: task.state_version,
        stateVersionAfter: nextStateVersion,
        payload: {
          attempt_id: att.attempt_id,
          previous_fence: att.fence,
          new_fence: att.fence + 1,
          lease_deadline_mono_ms: att.lease_deadline_mono_ms,
          observed_mono_ms: nowMono,
        },
        createdAt: nowIso,
      });

      return {
        expired: true,
        taskId: task.task_id,
        previousFence: att.fence,
        newFence: att.fence + 1,
        stateVersionBefore: task.state_version,
        stateVersionAfter: nextStateVersion,
      };
    });
    return tx.immediate();
  }

  /**
   * Read-only import from legacy `.agent/mailbox` (`ledger/state.json`, `ledger/events.jsonl`, `inbox/<worker>/{new,cur}`)
   * per §17.3 when initializing a fresh control.db.
   */
  importLegacyMailbox(
    mailboxDir: string,
    projectId: string,
    options: LegacyMailboxImportOptions = {},
  ): LegacyMailboxImportReport {
    const existing = this.db.prepare('SELECT COUNT(*) AS cnt FROM tasks').get() as { cnt: number };
    if (existing.cnt > 0) {
      return { importedTasks: 0, importedEvents: 0, importedMessages: 0, corruptLines: 0, warnings: [], errors: [] };
    }
    const statePath = join(mailboxDir, 'ledger', 'state.json');
    if (!existsSync(statePath)) {
      return { importedTasks: 0, importedEvents: 0, importedMessages: 0, corruptLines: 0, warnings: [], errors: [] };
    }
    const stateRaw = readFileSync(statePath, 'utf8');
    const parsedState = parseJson(stateRaw) as Record<string, unknown>;
    const tasksNode = (parsedState['tasks'] && typeof parsedState['tasks'] === 'object' ? parsedState['tasks'] : parsedState) as Record<
      string,
      Record<string, unknown>
    >;

    const zeroSha = sha256Prefixed('');
    let importedTasks = 0;
    let importedEvents = 0;
    let importedMessages = 0;
    let corruptLines = 0;
    const warnings: LegacyImportCorruptLine[] = [];
    const errors: string[] = [];

    const tx = this.db.transaction(() => {
      const now = utcNow();
      const stageToPhase: Record<string, V2Phase> = {
        '1-plan': 'PLAN',
        '2-contract': 'CONTRACT',
        '3-gate-pre': 'GATE_PRE',
        '3j-jev': 'JEV_CONTRACT',
        '4-audit-pre': 'AUDIT_PRE',
        '5-exec': 'EXECUTE',
        '6-gate-post': 'GATE_POST',
        '6j-jev': 'JEV_EXEC',
        '7-audit-post': 'AUDIT_POST',
      };

      const knownTaskIds = new Set<string>();
      for (const [taskId, entry] of Object.entries(tasksNode)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        if (taskId === 'schema_version' || taskId === 'updated_at' || taskId === LEGACY_UNATTRIBUTED_TASK_ID) continue;
        const legacyStatus = typeof entry['status'] === 'string' ? entry['status'] : 'active';
        const closedByOwner = entry['closed_by_owner'] === true;
        let status: TaskRow['status'] = 'READY';
        let phase: TaskRow['phase'] = 'PLAN';

        if (legacyStatus === 'done') {
          if (closedByOwner) {
            status = 'CANCELLED';
            phase = 'PLAN';
          } else {
            status = 'PASSED';
            phase = 'COMPLETE';
          }
        } else if (legacyStatus === 'blocked') {
          status = 'BLOCKED';
        } else if (legacyStatus === 'stopped') {
          status = 'CANCELLED';
        } else {
          status = 'READY';
        }

        if (phase !== 'COMPLETE') {
          const stages = entry['stages'];
          if (stages && typeof stages === 'object' && !Array.isArray(stages)) {
            for (const [stageKey, v2Phase] of Object.entries(stageToPhase)) {
              const st = (stages as Record<string, { status?: string }>)[stageKey];
              if (!st || st.status !== 'delivered') {
                phase = v2Phase;
                break;
              }
            }
          }
        }

        const binding = {
          source: 'legacy_import',
          legacy_status: legacyStatus,
          ...(closedByOwner ? { reason_code: 'OWNER_CLOSED' } : {}),
        };
        this.db
          .prepare(
            `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
             VALUES(?, ?, ?, ?, 1, 1, 0, 0, ?, ?, ?, ?)`,
          )
          .run(taskId, projectId, phase, status, zeroSha, JSON.stringify(binding), now, now);
        knownTaskIds.add(taskId);
        importedTasks++;
      }

      let unattributedEnsured = false;
      const ensureUnattributedTask = (): string => {
        if (!unattributedEnsured) {
          const sentinelBinding = JSON.stringify({ source: 'legacy_import', sentinel: true });
          this.db
            .prepare(
              `INSERT OR IGNORE INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
               VALUES(?, ?, 'PLAN', 'CANCELLED', 1, 1, 0, 0, ?, ?, ?, ?)`,
            )
            .run(LEGACY_UNATTRIBUTED_TASK_ID, projectId, zeroSha, sentinelBinding, now, now);
          unattributedEnsured = true;
        }
        return LEGACY_UNATTRIBUTED_TASK_ID;
      };

      const eventsPath = join(mailboxDir, 'ledger', 'events.jsonl');
      if (existsSync(eventsPath)) {
        const rawLines = decodeUtf8(readFileSync(eventsPath)).split(/\r?\n/);
        for (let idx = 0; idx < rawLines.length; idx++) {
          const line = rawLines[idx]!;
          if (line.trim().length === 0) continue;
          const lineNumber = idx + 1;
          let ev: Record<string, unknown>;
          try {
            const parsed = parseJson(line);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              throw new Error('Expected JSON object');
            }
            ev = parsed as Record<string, unknown>;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            corruptLines++;
            warnings.push({ lineNumber, rawLine: line.slice(0, 500), error: message });
            errors.push(`events.jsonl:${lineNumber}: ${message}`);
            continue;
          }
          const rawTask =
            typeof ev['task_id'] === 'string' && knownTaskIds.has(ev['task_id'])
              ? ev['task_id']
              : ensureUnattributedTask();
          const kind = typeof ev['event'] === 'string' ? ev['event'] : 'legacy.event';
          const createdAt = typeof ev['at'] === 'string' ? ev['at'] : now;
          this.appendEvent({
            taskId: rawTask,
            kind,
            actorPrincipal: 'legacy_import',
            payload: { source: 'legacy_import', legacy: ev },
            createdAt,
          });
          importedEvents++;
        }
        if (options.failOnCorrupt && corruptLines > 0) {
          throw new Error(`Legacy events.jsonl contains ${corruptLines} corrupt line(s): ${errors.join('; ')}`);
        }
      }

      const inboxRoot = join(mailboxDir, 'inbox');
      if (existsSync(inboxRoot)) {
        for (const consumerEntry of readdirSync(inboxRoot, { withFileTypes: true })) {
          if (!consumerEntry.isDirectory()) continue;
          const consumerId = consumerEntry.name;
          for (const bucket of ['new', 'cur'] as const) {
            const bucketDir = join(inboxRoot, consumerId, bucket);
            if (!existsSync(bucketDir)) continue;
            for (const fileEntry of readdirSync(bucketDir, { withFileTypes: true })) {
              if (!fileEntry.isFile() || !fileEntry.name.endsWith('.md')) continue;
              const msgId = fileEntry.name.slice(0, -3);
              const content = readFileSync(join(bucketDir, fileEntry.name), 'utf8');
              const body = { source: 'legacy_import', bucket, raw_markdown: content };
              const bodyJson = JSON.stringify(body);
              const bodySha = sha256Prefixed(bodyJson);
              const targetTaskId = ensureUnattributedTask();
              const existsMsg = this.db.prepare('SELECT 1 FROM outbox WHERE msg_id = ?').get(msgId);
              if (!existsMsg) {
                this.db
                  .prepare(
                    `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
                     VALUES(?, ?, NULL, 'legacy_import', ?, 'kernel', 'LEGACY_IMPORT', 0, NULL, ?, ?, 'DELIVERED', ?)`,
                  )
                  .run(msgId, targetTaskId, consumerId, bodyJson, bodySha, now);
              }
              const inboxStatus = bucket === 'new' ? 'READY' : 'DEAD';
              this.db
                .prepare(
                  `INSERT OR IGNORE INTO inbox(consumer_id, msg_id, task_id, status, claim_attempt_id, claim_fence, acked_at)
                   VALUES(?, ?, ?, ?, NULL, NULL, NULL)`,
                )
                .run(consumerId, msgId, targetTaskId, inboxStatus);
              importedMessages++;
            }
          }
        }
      }
    });

    tx.immediate();
    return { importedTasks, importedEvents, importedMessages, corruptLines, warnings, errors };
  }
}
