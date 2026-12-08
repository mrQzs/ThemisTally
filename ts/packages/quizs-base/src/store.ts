import {openSqlite, configureSqlite} from './sqlite.ts';
import type {Database} from './sqlite.ts';
import { randomUUID } from 'node:crypto';
import { mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { canonicalJson, parseJson } from './encoding.ts';
import { readStoredObject, publishStoredObject } from './object-reader.ts';
import { QuizsError, SCHEMA_VERSION } from '@themis/quizs-contracts';
import type { JsonObject, QuizsEvent, Snapshot } from '@themis/quizs-contracts';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { assertQuizsEvent, RESERVED_EVENT_FIELDS } from '@themis/quizs-contracts/events-schema';
import { assertSnapshot } from '@themis/quizs-contracts/snapshot-schema';
import { createBackup } from './backup.ts';
import type { BackupManifest, BackupOptions } from './backup.ts';
import {loadGitSnapshot} from '@themis/quizs-tools/git-snapshot';

interface SessionRow { id: string; revision: number; snapshot_ref: string; active_turn: string | null; state: string }
interface TurnRow { id: string; session_id: string; state: string; pid: number; revision: number }
interface PreparedEvent {event:QuizsEvent;serialized:string}
// The one session-id rule (run-035 fix 1): also reused at CLI boundaries BEFORE any filesystem
// operation, because path.join resolves ".." and an unchecked id would let a caller aim recursive
// deletes outside the intended root.
export function assertSessionId(id: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(id)) throw new QuizsError('USAGE', 'Invalid session id', 2);
}

export class SessionStore {
  readonly directory: string;
  readonly db: Database.Database;
  readonly sqliteVersion: string;
  readonly maxObjectBytes: number;
  readonly secrets: SecretGuard;
  constructor(directory: string, maxObjectBytes = 4 * 1024 * 1024, secrets=new SecretGuard()) {
    if(!Number.isSafeInteger(maxObjectBytes)||maxObjectBytes<4096||maxObjectBytes>8*1024*1024) {
      throw new QuizsError('USAGE','Object budget must be between 4096 bytes and 8 MiB',2);
    }
    secrets.assertSafe(directory);this.secrets=secrets;
    this.directory = resolve(directory);
    this.maxObjectBytes = maxObjectBytes;
    if(existsSync(join(this.directory,'BACKUP_INCOMPLETE')))throw new QuizsError('BACKUP_INCOMPLETE','Incomplete backup cannot be opened as a session store');
    mkdirSync(join(this.directory, 'objects'), { recursive: true });
    this.db = openSqlite(join(this.directory, 'sessions.sqlite'), { timeout: 1000, configure: false });
    try {
    this.sqliteVersion = (this.db.prepare('SELECT sqlite_version() v').get() as {v:string}).v;
    const version = this.db.pragma('user_version', { simple: true });
    if (version !== 0 && version !== 2) {
      this.db.close(); throw new QuizsError('SCHEMA_VERSION', 'Unsupported session database schema');
    }
    configureSqlite(this.db, join(this.directory, 'sessions.sqlite'));
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, snapshot_ref TEXT NOT NULL,
        active_turn TEXT, state TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS turns (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
        revision INTEGER NOT NULL, state TEXT NOT NULL, pid INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        event_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
        turn_id TEXT NOT NULL REFERENCES turns(id), seq INTEGER NOT NULL, type TEXT NOT NULL, object_ref TEXT NOT NULL,
        UNIQUE(turn_id, seq)
      );
      CREATE TABLE IF NOT EXISTS outbox (
        event_id TEXT PRIMARY KEY REFERENCES events(event_id), object_ref TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS attempts (
        id TEXT PRIMARY KEY, turn_id TEXT NOT NULL REFERENCES turns(id), state TEXT NOT NULL,
        prepared_ref TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS actions (
        turn_id TEXT NOT NULL REFERENCES turns(id), call_id TEXT NOT NULL, state TEXT NOT NULL, result_ref TEXT,
        PRIMARY KEY(turn_id, call_id)
      );
      CREATE INDEX IF NOT EXISTS events_session ON events(session_id);
      CREATE UNIQUE INDEX IF NOT EXISTS events_terminal ON events(turn_id) WHERE type='result';
      CREATE TABLE IF NOT EXISTS carrier_actions (
        scope TEXT NOT NULL, call_id TEXT NOT NULL, state TEXT NOT NULL, result_ref TEXT,
        PRIMARY KEY (scope, call_id)
      );
    `);
    this.db.pragma('user_version = 2');
    }catch(error){if(this.db.open)this.db.close();throw error;}
  }
  close(): void { this.db.close(); }
  backupTo(destination:string,options?:BackupOptions):Promise<BackupManifest> {return createBackup(this,destination,options);}
  putObject(text: string): string {
    return publishStoredObject(this.directory,text,this.maxObjectBytes,this.secrets);
  }
  getObject(ref: string): string {
    return readStoredObject(this.directory,ref,this.maxObjectBytes,this.secrets);
  }
  createSession(id: string, snapshot: Snapshot): void {
    this.secrets.assertSafe({id,snapshot});
    assertSessionId(id);
    const text=canonicalJson(snapshot);assertSnapshot(parseJson(text,this.maxObjectBytes));
    const ref = this.putObject(text);
    if (this.db.prepare('SELECT 1 FROM sessions WHERE id=?').get(id)) throw new QuizsError('SESSION_EXISTS', 'Session exists; use --resume', 2);
    this.db.prepare('INSERT INTO sessions VALUES (?,0,?,NULL,?)').run(id, ref, 'READY');
  }
  session(id: string): SessionRow & { snapshot: Snapshot } {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id) as SessionRow | undefined;
    if (!row) throw new QuizsError('SESSION_MISSING', 'Session does not exist', 2);
    const snapshot=parseJson(this.getObject(row.snapshot_ref),this.maxObjectBytes);assertSnapshot(snapshot);
    return { ...row, snapshot };
  }
  claimTurn(sessionId: string, turnId: string, revision: number, pid = process.pid): void {
    this.secrets.assertSafe({sessionId,turnId});
    const verified=this.session(sessionId),boundary=this.verifySessionReferences(sessionId);
    this.db.transaction(() => {
      const row=this.db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId) as SessionRow|undefined;
      if(!row||row.snapshot_ref!==verified.snapshot_ref||row.revision!==verified.revision)throw new QuizsError('REVISION_CONFLICT','Session changed after reference verification');
      if(this.eventBoundary(sessionId)!==boundary)throw new QuizsError('REVISION_CONFLICT','Session audit changed after reference verification');
      if (row.state !== 'READY') throw new QuizsError('SESSION_BLOCKED', 'Session blocked; start a new session after reconciliation', 2);
      if (row.active_turn) throw new QuizsError('SESSION_BUSY', 'Session has an active turn; inspect or recover it', 2);
      if (row.revision !== revision) throw new QuizsError('REVISION_CONFLICT', 'Session revision conflict', 2);
      this.db.prepare('INSERT INTO turns VALUES (?,?,?,?,?)').run(turnId, sessionId, revision, 'ACTIVE', pid);
      this.db.prepare('UPDATE sessions SET active_turn=? WHERE id=?').run(turnId, sessionId);
    }).immediate();
  }
  private prepareEvent(sessionId: string, turnId: string, type: string, payload: JsonObject,maxBytes=this.maxObjectBytes):PreparedEvent {
    this.secrets.assertSafe({sessionId,turnId,type,payload});
    const payloadText=canonicalJson(payload);
    if(Buffer.byteLength(payloadText)>Math.min(maxBytes,this.maxObjectBytes))throw new QuizsError('OBJECT_BUDGET','Event payload byte limit exceeded',5);
    payload=parseJson(payloadText,this.maxObjectBytes) as JsonObject;
    if(Object.keys(payload).some(key=>RESERVED_EVENT_FIELDS.has(key)))throw new QuizsError('EVENT_SCHEMA','Payload cannot override event identity');
    const turn = this.db.prepare('SELECT * FROM turns WHERE id=? AND session_id=?').get(turnId, sessionId) as TurnRow | undefined;
    if (!turn || turn.state !== 'ACTIVE') throw new QuizsError('TURN_CLOSED', 'Cannot append to a closed or missing turn');
    const seq = (this.db.prepare('SELECT COALESCE(MAX(seq),0)+1 n FROM events WHERE turn_id=?').get(turnId) as {n:number}).n;
    const event: QuizsEvent = { ...payload, schema_version: SCHEMA_VERSION, event_id: randomUUID(),
      session_id: sessionId, turn_id: turnId, seq, type, at: new Date().toISOString() };
    const serialized=canonicalJson(event);this.secrets.assertSafe(serialized);
    if(Buffer.byteLength(serialized)>Math.min(maxBytes,this.maxObjectBytes))throw new QuizsError('OBJECT_BUDGET','Event byte limit exceeded',5);
    const copy=parseJson(serialized,this.maxObjectBytes);assertQuizsEvent(copy);
    return {event:copy as QuizsEvent,serialized};
  }
  validateEventPayload(sessionId:string,turnId:string,type:string,payload:JsonObject,maxBytes=this.maxObjectBytes):void {
    this.prepareEvent(sessionId,turnId,type,payload,maxBytes);
  }
  private insertEvent(prepared:PreparedEvent,ref:string):QuizsEvent {
    const {event}=prepared;
    const turn=this.db.prepare('SELECT state FROM turns WHERE id=? AND session_id=?').get(event.turn_id,event.session_id) as {state:string}|undefined;
    if(turn?.state!=='ACTIVE')throw new QuizsError('TURN_CLOSED','Cannot append to a closed or missing turn');
    const next=(this.db.prepare('SELECT COALESCE(MAX(seq),0)+1 n FROM events WHERE turn_id=?').get(event.turn_id) as {n:number}).n;
    if(next!==event.seq)throw new QuizsError('REVISION_CONFLICT','Concurrent event publication; inspect and replay committed events');
    this.db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?)').run(event.event_id, event.session_id, event.turn_id, event.seq, event.type, ref);
    this.db.prepare('INSERT INTO outbox VALUES (?,?)').run(event.event_id, ref);
    return event;
  }
  appendEvent(sessionId: string, turnId: string, type: string, payload: JsonObject): QuizsEvent {
    if(type==='result')throw new QuizsError('TURN_COMMIT','Results require atomic turn finalization');
    const prepared=this.prepareEvent(sessionId,turnId,type,payload),ref=this.putObject(prepared.serialized);
    return this.db.transaction(() => this.insertEvent(prepared,ref)).immediate();
  }
  finishTurn(sessionId: string, turnId: string, revision: number, snapshot: Snapshot | null, result: JsonObject, blocked = false): QuizsEvent {
    const prepared=this.prepareEvent(sessionId,turnId,'result',result);
    if((prepared.event.exit_code===0)!==(snapshot!==null)||(blocked&&prepared.event.exit_code===0))throw new QuizsError('TURN_COMMIT','Terminal status and snapshot commit disagree');
    const previous=this.session(sessionId);
    if(snapshot){this.secrets.assertSafe(snapshot);snapshot=parseJson(canonicalJson(snapshot),this.maxObjectBytes) as Snapshot;assertSnapshot(snapshot);}
    if(snapshot&&(canonicalJson(snapshot.stable)!==canonicalJson(previous.snapshot.stable)||snapshot.messages.length<previous.snapshot.messages.length||
      canonicalJson(snapshot.messages.slice(0,previous.snapshot.messages.length))!==canonicalJson(previous.snapshot.messages))){
      throw new QuizsError('TURN_COMMIT','Stable context and prior history are immutable');
    }
    const ref = snapshot ? this.putObject(canonicalJson(snapshot)) : null;
    const eventRef=this.putObject(prepared.serialized);
    return this.commitTurn(previous,turnId,revision,ref,prepared,eventRef,blocked,false);
  }
  private commitTurn(previous:SessionRow,turnId:string,revision:number,ref:string|null,prepared:PreparedEvent,eventRef:string,blocked:boolean,recover:boolean,referenceBoundary?:number):QuizsEvent {
    return this.db.transaction(() => {
      const row=this.db.prepare('SELECT * FROM sessions WHERE id=?').get(previous.id) as SessionRow|undefined;
      if (!row||row.revision !== revision || row.active_turn !== turnId||row.snapshot_ref!==previous.snapshot_ref) throw new QuizsError('REVISION_CONFLICT', 'Session revision conflict');
      if(referenceBoundary!==undefined&&this.eventBoundary(previous.id)!==referenceBoundary)throw new QuizsError('REVISION_CONFLICT','Session audit changed after reference verification');
      const event = this.insertEvent(prepared,eventRef);
      if(blocked){
        this.db.prepare("UPDATE actions SET state='UNKNOWN' WHERE turn_id=? AND state='intent'").run(turnId);
      }
      if(recover){
        this.db.prepare("UPDATE attempts SET state=CASE WHEN state='prepared' THEN 'not_sent' ELSE 'UNKNOWN' END WHERE turn_id=? AND state NOT IN ('complete','not_sent')").run(turnId);
      }
      this.db.prepare('UPDATE turns SET state=? WHERE id=?').run(blocked ? 'UNKNOWN' : 'FINISHED', turnId);
      this.db.prepare('UPDATE sessions SET active_turn=NULL,state=?,revision=?,snapshot_ref=? WHERE id=?')
        .run(blocked ? 'BLOCKED' : 'READY', revision + (ref ? 1 : 0), ref ?? row.snapshot_ref, previous.id);
      return event;
    }).immediate();
  }
  events(sessionId: string): QuizsEvent[] {
    return [...this.iterateEvents(sessionId)];
  }
  *iterateEvents(sessionId:string):Generator<QuizsEvent> {
    this.session(sessionId);
    const boundary=(this.db.prepare('SELECT COALESCE(MAX(rowid),0) n FROM events WHERE session_id=?').get(sessionId) as {n:number}).n;
    const query=this.db.prepare('SELECT rowid,event_id,session_id,turn_id,seq,type,object_ref FROM events WHERE session_id=? AND rowid>? AND rowid<=? ORDER BY rowid LIMIT 1');
    let position=0;
    while(true){
      const row=query.get(sessionId,position,boundary) as {rowid:number;event_id:string;session_id:string;turn_id:string;seq:number;type:string;object_ref:string}|undefined;
      if(!row)return;
      const event=parseJson(this.getObject(row.object_ref),this.maxObjectBytes);assertQuizsEvent(event);
      const parsed=event as QuizsEvent;
      for(const key of ['event_id','session_id','turn_id','seq','type'] as const)if(parsed[key]!==row[key])throw new QuizsError('OBJECT_CORRUPT','Event identity disagrees with its database row');
      position=row.rowid;yield parsed;
    }
  }
  recordAttempt(turnId: string, id: string, state: string, prepared: unknown): void {
    this.secrets.assertSafe({turnId,id,state,prepared});
    const ref = this.putObject(canonicalJson(prepared));
    this.db.prepare('INSERT INTO attempts VALUES (?,?,?,?)').run(id, turnId, state, ref);
  }
  attemptState(id: string, state: string): void { this.secrets.assertSafe({id,state});this.db.prepare('UPDATE attempts SET state=? WHERE id=?').run(state, id); }
  attempts(turnId: string): {id:string;state:string;prepared_ref:string}[] {
    return this.db.prepare('SELECT id,state,prepared_ref FROM attempts WHERE turn_id=? ORDER BY rowid').all(turnId) as {id:string;state:string;prepared_ref:string}[];
  }
  recordAction(turnId: string, callId: string, state: string, result: unknown): void {
    this.secrets.assertSafe({turnId,callId,state,result});
    const ref = result === null ? null : this.putObject(canonicalJson(result));
    const changed=this.db.prepare(`INSERT INTO actions VALUES (?,?,?,?) ON CONFLICT(turn_id,call_id)
      DO UPDATE SET state=excluded.state,result_ref=excluded.result_ref WHERE actions.state='intent' AND excluded.state!='intent'`)
      .run(turnId, callId, state, ref).changes;
    if(changed!==1)throw new QuizsError('PROVIDER_FORMAT','Tool call id already has an action',4,{call_id:callId});
  }
  // Carrier-side action journal (run-035): claude worker turns have no quizs session or turn rows,
  // so the actions foreign key cannot hold. Same R1 semantics as recordAction: an id that already
  // reached a terminal state can never be reused for a new intent.
  recordCarrierAction(scope: string, callId: string, state: string, result: unknown): void {
    this.secrets.assertSafe({scope,callId,state,result});
    const ref = result === null ? null : this.putObject(canonicalJson(result));
    const changed=this.db.prepare(`INSERT INTO carrier_actions VALUES (?,?,?,?) ON CONFLICT(scope,call_id)
      DO UPDATE SET state=excluded.state,result_ref=excluded.result_ref WHERE carrier_actions.state='intent' AND excluded.state!='intent'`)
      .run(scope, callId, state, ref).changes;
    if(changed!==1)throw new QuizsError('PROVIDER_FORMAT','Carrier call id already has an action',4,{call_id:callId});
  }
  actions(turnId: string): {call_id:string;state:string;result_ref:string|null}[] {
    return this.db.prepare('SELECT call_id,state,result_ref FROM actions WHERE turn_id=? ORDER BY rowid').all(turnId) as {call_id:string;state:string;result_ref:string|null}[];
  }
  recover(sessionId: string): {state:string;turn_id:string|null} {
      const session = this.session(sessionId);
      const boundary=this.verifySessionReferences(sessionId);
      if (!session.active_turn) return {state:session.state,turn_id:null};
      const turn = this.db.prepare('SELECT * FROM turns WHERE id=?').get(session.active_turn) as TurnRow;
      try { process.kill(turn.pid, 0); throw new QuizsError('WORKER_ALIVE', 'Worker may still be alive; recovery refused', 2); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
      const prepared=this.prepareEvent(sessionId,turn.id,'result',{
        stop_reason:'INTERNAL_ERROR',error_class:'RECOVERY_UNKNOWN',exit_code:7,final_text:'',
        recovery:'No actions were replayed; inspect audit and start a new session after reconciliation',
      });
      const ref=this.putObject(prepared.serialized);
      this.commitTurn(session,turn.id,turn.revision,null,prepared,ref,true,true,boundary);
      return {state:'UNKNOWN',turn_id:turn.id};
  }
  integrity(): {integrity:string;foreign_keys:number} {
    const boundary=(this.db.prepare("SELECT COALESCE(MAX(id),'') id FROM sessions").get() as {id:string}).id;
    const next=this.db.prepare('SELECT id FROM sessions WHERE id>? AND id<=? ORDER BY id LIMIT 1');let position='';
    while(true){const row=next.get(position,boundary) as {id:string}|undefined;if(!row)break;this.verifySessionReferences(row.id);position=row.id;}
    return {integrity:String(this.db.pragma('integrity_check', {simple:true})),foreign_keys:(this.db.pragma('foreign_key_check') as unknown[]).length};
  }
  /** Explicit admission/recovery check; never called while holding a write transaction. */
  private eventBoundary(sessionId:string):number {return (this.db.prepare('SELECT COALESCE(MAX(rowid),0) n FROM events WHERE session_id=?').get(sessionId) as {n:number}).n;}
  verifySessionReferences(sessionId:string):number {
    return this.db.transaction(()=>{
      const frozenContext=this.session(sessionId).snapshot.stable.tool_context;
      if(frozenContext?.kind==='git_snapshot')loadGitSnapshot(frozenContext.manifest_ref,this);
      const missing=this.db.prepare('SELECT COUNT(*) n FROM events e LEFT JOIN outbox o ON e.event_id=o.event_id WHERE e.session_id=? AND (o.event_id IS NULL OR o.object_ref<>e.object_ref)').get(sessionId) as {n:number};
      if(missing.n)throw new QuizsError('OBJECT_CORRUPT','Event/outbox references disagree');
      const refs=this.db.prepare(`SELECT snapshot_ref ref FROM sessions WHERE id=?
        UNION SELECT object_ref FROM events WHERE session_id=?
        UNION SELECT a.prepared_ref FROM attempts a JOIN turns t ON a.turn_id=t.id WHERE t.session_id=?
        UNION SELECT a.result_ref FROM actions a JOIN turns t ON a.turn_id=t.id WHERE t.session_id=? AND a.result_ref IS NOT NULL`);
      for(const row of refs.iterate(sessionId,sessionId,sessionId,sessionId) as Iterable<{ref:string}>)this.getObject(row.ref);
      for(const event of this.iterateEvents(sessionId))if(event.type==='tool_result'||event.type==='tool_error')this.getObject(event.object_ref as string);
      const actions=this.db.prepare('SELECT a.result_ref FROM actions a JOIN turns t ON a.turn_id=t.id WHERE t.session_id=? AND a.result_ref IS NOT NULL');
      for(const row of actions.iterate(sessionId) as Iterable<{result_ref:string}>){
        const result=parseJson(this.getObject(row.result_ref),this.maxObjectBytes);
        if(result&&typeof result==='object'&&Object.hasOwn(result,'object_ref'))this.getObject((result as {object_ref:string}).object_ref);
      }
      return this.eventBoundary(sessionId);
    }).deferred();
  }
}
