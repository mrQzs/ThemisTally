import {openSqlite, configureSqlite} from './sqlite.ts';
import type {Database} from './sqlite.ts';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { QuizsError } from '@themis/quizs-contracts';
import { ProviderFailure } from '@themis/quizs-contracts/provider';

export const DEFAULT_SUBSCRIPTION_CONCURRENCY = 4;
export const MIN_SUBSCRIPTION_CONCURRENCY = 2;
export const DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS = 60_000;

export function resolveSubscriptionCapacity(requested?: number): number {
  if (requested === undefined || !Number.isSafeInteger(requested)) {
    return DEFAULT_SUBSCRIPTION_CONCURRENCY;
  }
  return Math.max(MIN_SUBSCRIPTION_CONCURRENCY, Math.min(1024, requested));
}

type PermitState='queued'|'held'|'dispatched'|'unknown_remote'|'not_sent'|'complete';
export type PermitOutcome='unknown_remote'|'not_sent'|'complete';
export interface Permit {
  readonly id:string;
  dispatch():void;
  finish(outcome:PermitOutcome):void;
  close():void;
}
export interface AcquirePermit {
  scope:string;capacity:number;attemptId:string;signal:AbortSignal;
  onQueued?:(info:{position:number;occupied:number;capacity:number})=>Promise<void>;
}
interface PermitRow {seq:number;attempt_id:string;scope:string;owner_pid:number;owner_id:string;state:PermitState}
export interface OpenPermit {attempt_id:string;state:'queued'|'held'|'dispatched'|'unknown_remote';scope:string;owner_pid:number;owner_alive:boolean}
export interface PermitReconciliation {schema_version:'quizs.permit-reconciliation.v1';attempt_id:string;scope:string;from:'unknown_remote';to:'complete';released_at:string;operator_confirmed:true}
const cancelled=()=>new ProviderFailure('CANCELLED','Provider queue cancelled',5,'not_sent');
function waitForChange(signal:AbortSignal):Promise<void>{
  return new Promise((done,reject)=>{
    if(signal.aborted){reject(cancelled());return;}
    const abort=()=>{clearTimeout(timer);reject(cancelled());};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);done();},25);
    signal.addEventListener('abort',abort,{once:true});
  });
}
function dead(pid:number):boolean{
  if(!Number.isSafeInteger(pid)||pid<=0)return true;
  try{process.kill(pid,0);return false;}catch(error){return (error as NodeJS.ErrnoException).code==='ESRCH';}
}
const sleepBuffer=new Int32Array(new SharedArrayBuffer(4));
function isSqliteBusy(error:unknown):boolean{
  if(!(error instanceof Error))return false;
  const code=(error as {code?:unknown}).code;
  return code==='SQLITE_BUSY'||/\bdatabase is locked\b|\bdatabase table is locked\b/i.test(error.message);
}
function withBusyRetry<T>(fn:()=>T,budgetMs:number):T{
  const deadline=performance.now()+budgetMs;
  for(let attempt=0;;attempt++){
    try{return fn();}
    catch(error){
      if(!isSqliteBusy(error)||performance.now()>=deadline)throw error;
      Atomics.wait(sleepBuffer,0,0,Math.min(25,4+Math.floor(Math.random()*(6+Math.min(attempt*3,15)))));
    }
  }
}

/** One shared file per provider scheduling authority; all participating workers use this same directory. */
export class ProviderPermitStore {
  readonly directory:string;
  private readonly db:Database.Database;
  private readonly ownerId=randomUUID();
  private closed=false;
  constructor(directory:string){
    this.directory=resolve(directory);mkdirSync(this.directory,{recursive:true});
    const filename=join(this.directory,'provider-permits.sqlite');
    this.db=openSqlite(filename,{timeout:100,configure:false});
    try{
      withBusyRetry(()=>{
        const version=this.db.pragma('user_version',{simple:true});
        if(version!==0&&version!==1)throw new QuizsError('PERMIT_SCHEMA','Unsupported provider permit schema');
        if(this.db.pragma('journal_mode',{simple:true})!=='wal'){
          configureSqlite(this.db,filename);
        }else{
          this.db.pragma('synchronous = FULL');
          this.db.pragma('foreign_keys = ON');
        }
        if(version===0){
          this.db.transaction(()=>{
            const current=this.db.pragma('user_version',{simple:true});
            if(current===0){
              this.db.exec(`
                CREATE TABLE IF NOT EXISTS provider_scopes(scope TEXT PRIMARY KEY,capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 1024));
                CREATE TABLE IF NOT EXISTS provider_permits(
                  seq INTEGER PRIMARY KEY AUTOINCREMENT,attempt_id TEXT NOT NULL UNIQUE,
                  scope TEXT NOT NULL REFERENCES provider_scopes(scope),owner_pid INTEGER NOT NULL,owner_id TEXT NOT NULL,
                  state TEXT NOT NULL CHECK(state IN ('queued','held','dispatched','unknown_remote','not_sent','complete'))
                );
                CREATE INDEX IF NOT EXISTS permits_scope_state ON provider_permits(scope,state,seq);
              `);
              this.db.pragma('user_version = 1');
            }
          }).immediate();
        }
      },3000);
    }catch(error){this.db.close();throw error;}
  }
  private open():void{if(this.closed)throw new QuizsError('PERMIT_CLOSED','Provider permit store is closed');}
  private row(id:string):PermitRow{
    this.open();
    const row=this.db.prepare('SELECT * FROM provider_permits WHERE attempt_id=? AND owner_id=?').get(id,this.ownerId) as PermitRow|undefined;
    if(!row)throw new QuizsError('PERMIT_IDENTITY','Permit is not owned by this worker');return row;
  }
  inspect(scope:string){
    this.open();
    const registered=this.db.prepare('SELECT capacity FROM provider_scopes WHERE scope=?').get(scope) as {capacity:number}|undefined;
    if(!registered)throw new QuizsError('PERMIT_SCOPE','Provider scope is not registered',2);
    const counts={queued:0,held:0,dispatched:0,unknown_remote:0};
    const rows=this.db.prepare("SELECT state,count(*) count FROM provider_permits WHERE scope=? AND state IN ('queued','held','dispatched','unknown_remote') GROUP BY state")
      .all(scope) as {state:keyof typeof counts;count:number}[];
    for(const row of rows)counts[row.state]=row.count;
    return {scope,capacity:registered.capacity,counts,occupied:counts.held+counts.dispatched+counts.unknown_remote};
  }
  /** Read-only: how much of one scope's capacity is taken and how much of that belongs to workers that are gone. Their
   * unknown_remote permits stay until an operator releases them; their held or dispatched ones until the next acquire recovers
   * them. A scope no turn has registered yet reports the given capacity and nothing taken. */
  occupancy(scope:string,capacity:number){
    this.open();
    const registered=this.db.prepare('SELECT capacity FROM provider_scopes WHERE scope=?').get(scope) as {capacity:number}|undefined;
    const counts={queued:0,held:0,dispatched:0,unknown_remote:0};
    const rows=this.db.prepare("SELECT state,owner_pid FROM provider_permits WHERE scope=? AND state IN ('queued','held','dispatched','unknown_remote')")
      .all(scope) as {state:keyof typeof counts;owner_pid:number}[];
    let orphaned=0;
    for(const row of rows){counts[row.state]+=1;if(row.state!=='queued'&&dead(row.owner_pid))orphaned+=1;}
    return {scope,capacity:registered?.capacity??capacity,registered:registered!==undefined,counts,
      occupied:counts.held+counts.dispatched+counts.unknown_remote,orphaned};
  }
  recover(scope?:string):{not_sent:number;unknown_remote:number}{
    this.open();
    const rows=this.db.prepare("SELECT * FROM provider_permits WHERE state IN ('queued','held','dispatched')"+(scope===undefined?'':' AND scope=?'))
      .all(...(scope===undefined?[]:[scope])) as PermitRow[];
    const pids=new Map<number,boolean>();
    const abandoned=rows.filter(row=>{if(!pids.has(row.owner_pid))pids.set(row.owner_pid,dead(row.owner_pid));return pids.get(row.owner_pid);});
    return withBusyRetry(()=>this.db.transaction(()=>{
      const changed={not_sent:0,unknown_remote:0};
      for(const row of abandoned){
        const state=row.state==='dispatched'?'unknown_remote':'not_sent';
        const result=this.db.prepare('UPDATE provider_permits SET state=? WHERE seq=? AND owner_id=? AND state=?').run(state,row.seq,row.owner_id,row.state);
        changed[state]+=result.changes;
      }
      return changed;
    }).immediate(),3000);
  }
  /** Read-only: every permit that still waits for or occupies a slot. */
  listOpen():OpenPermit[]{
    this.open();
    const rows=this.db.prepare("SELECT * FROM provider_permits WHERE state IN ('queued','held','dispatched','unknown_remote') ORDER BY seq").all() as PermitRow[];
    return rows.map(row=>({attempt_id:row.attempt_id,state:row.state as OpenPermit['state'],scope:row.scope,owner_pid:row.owner_pid,owner_alive:!dead(row.owner_pid)}));
  }
  /**
   * Operator reconciliation after the owner confirmed at the provider console that the request ended. This is the only
   * transition that ignores the owning worker. Spend budget and session evidence are untouched, so the cost stays unknown.
   */
  releaseUnknownRemote(attemptId:string,releasedAt=new Date()):PermitReconciliation{
    this.open();
    // The attempt identity names the receipt file, so it excludes ':' (an NTFS stream separator) and '.'.
    if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(attemptId))throw new QuizsError('USAGE','Invalid attempt identity',2);
    const receipts=join(this.directory,'permit-reconciliations');
    return this.db.transaction(()=>{
      const row=this.db.prepare('SELECT * FROM provider_permits WHERE attempt_id=?').get(attemptId) as PermitRow|undefined;
      if(!row)throw new QuizsError('PERMIT_NOT_FOUND','No permit has this attempt identity',2);
      if(row.state!=='unknown_remote')throw new QuizsError('PERMIT_STATE',`Only an unknown_remote permit can be released; this one is ${row.state}`,2);
      const receipt:PermitReconciliation={schema_version:'quizs.permit-reconciliation.v1',attempt_id:row.attempt_id,scope:row.scope,
        from:'unknown_remote',to:'complete',released_at:releasedAt.toISOString(),operator_confirmed:true};
      // Written inside the transaction and never overwritten: a failed write leaves the permit occupied.
      mkdirSync(receipts,{recursive:true});
      writeFileSync(join(receipts,`${row.attempt_id}.json`),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
      this.db.prepare("UPDATE provider_permits SET state='complete' WHERE seq=? AND state='unknown_remote'").run(row.seq);
      return receipt;
    }).immediate();
  }
  /**
   * Reclaim unknown_remote permits left behind by worker processes that have already exited (owner_alive === false).
   * Runs recover(scope) first so abandoned dispatched permits from dead processes are swept in the same pass, while
   * leaving all permits owned by live processes untouched.
   */
  reclaimDeadUnknownRemote(scope?:string,releasedAt=new Date()):PermitReconciliation[]{
    this.open();
    this.recover(scope);
    const rows=this.db.prepare("SELECT * FROM provider_permits WHERE state='unknown_remote'"+(scope===undefined?'':' AND scope=?')+' ORDER BY seq')
      .all(...(scope===undefined?[]:[scope])) as PermitRow[];
    const pids=new Map<number,boolean>();
    const stale=rows.filter(row=>{if(!pids.has(row.owner_pid))pids.set(row.owner_pid,dead(row.owner_pid));return pids.get(row.owner_pid);});
    if(stale.length===0)return [];
    const receiptsDir=join(this.directory,'permit-reconciliations');
    return withBusyRetry(()=>this.db.transaction(()=>{
      const released:PermitReconciliation[]=[];
      for(const row of stale){
        const updated=this.db.prepare("UPDATE provider_permits SET state='complete' WHERE seq=? AND state='unknown_remote'").run(row.seq);
        if(updated.changes===0)continue;
        const receipt:PermitReconciliation={schema_version:'quizs.permit-reconciliation.v1',attempt_id:row.attempt_id,scope:row.scope,
          from:'unknown_remote',to:'complete',released_at:releasedAt.toISOString(),operator_confirmed:true};
        try{
          mkdirSync(receiptsDir,{recursive:true});
          const safeName=row.attempt_id.replace(/[^A-Za-z0-9_-]/g,'_')||`seq-${row.seq}`;
          try{
            writeFileSync(join(receiptsDir,`${safeName}.json`),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
          }catch{
            writeFileSync(join(receiptsDir,`${safeName}-${row.seq}.json`),JSON.stringify(receipt,null,2)+'\n');
          }
        }catch{
          // best-effort receipt write; do not re-deadlock slot reclamation on receipt I/O
        }
        released.push(receipt);
      }
      return released;
    }).immediate(),3000);
  }
  private enqueue(input:AcquirePermit):void{
    this.open();
    if(!/^[A-Za-z0-9][A-Za-z0-9/_.:-]{0,255}$/.test(input.scope)||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(input.attemptId)||
      !Number.isSafeInteger(input.capacity)||input.capacity<1||input.capacity>1024)throw new QuizsError('USAGE','Invalid provider scope, attempt identity or capacity',2);
    if(input.signal.aborted)throw cancelled();
    withBusyRetry(()=>this.db.transaction(()=>{
      this.db.prepare('INSERT OR IGNORE INTO provider_scopes VALUES (?,?)').run(input.scope,input.capacity);
      const status=this.inspect(input.scope);
      if(status.capacity!==input.capacity)throw new QuizsError('PROVIDER_CAPACITY_MISMATCH','Shared provider capacity differs from the frozen profile',2);
      if(this.db.prepare('SELECT 1 FROM provider_permits WHERE attempt_id=?').get(input.attemptId))throw new QuizsError('PERMIT_DUPLICATE','Attempt identity already has a permit');
      if(status.counts.queued>=4096)throw new QuizsError('PROVIDER_QUEUE_FULL','Provider queue limit exceeded',5);
      this.db.prepare("INSERT INTO provider_permits(attempt_id,scope,owner_pid,owner_id,state) VALUES (?,?,?,?,'queued')")
        .run(input.attemptId,input.scope,process.pid,this.ownerId);
    }).immediate(),3000);
  }
  private take(id:string,scope:string):boolean{
    this.open();
    return withBusyRetry(()=>this.db.transaction(()=>{
      const row=this.row(id);if(row.state!=='queued')throw new QuizsError('PERMIT_STATE','Permit is no longer queued');
      const status=this.inspect(scope);
      const first=this.db.prepare("SELECT attempt_id FROM provider_permits WHERE scope=? AND state='queued' ORDER BY seq LIMIT 1").get(scope) as {attempt_id:string};
      if(status.occupied>=status.capacity||first.attempt_id!==id)return false;
      this.db.prepare("UPDATE provider_permits SET state='held' WHERE seq=?").run(row.seq);return true;
    }).immediate(),3000);
  }
  private finish(id:string,outcome:PermitOutcome):void{
    this.open();
    withBusyRetry(()=>this.db.transaction(()=>{
      const row=this.row(id);if(row.state===outcome)return;
      const allowed=outcome==='complete'?['dispatched','unknown_remote']:outcome==='not_sent'?['queued','held','dispatched']:['dispatched'];
      if(!allowed.includes(row.state))throw new QuizsError('PERMIT_STATE','Invalid permit outcome transition');
      this.db.prepare('UPDATE provider_permits SET state=? WHERE seq=?').run(outcome,row.seq);
    }).immediate(),300);
  }
  async acquire(input:AcquirePermit):Promise<Permit>{
    this.enqueue(input);let queued=false;
    try{
      for(;;){
        if(input.signal.aborted)throw cancelled();
        this.recover(input.scope);
        if(this.take(input.attemptId,input.scope))break;
        if(!queued){
          queued=true;const status=this.inspect(input.scope),row=this.row(input.attemptId);
          const position=(this.db.prepare("SELECT count(*) count FROM provider_permits WHERE scope=? AND state='queued' AND seq<=?").get(input.scope,row.seq) as {count:number}).count;
          await input.onQueued?.({position,occupied:status.occupied,capacity:status.capacity});
        }
        await waitForChange(input.signal);
      }
      const store=this,id=input.attemptId;
      return Object.freeze({id,
        dispatch(){
          store.open();
          if(input.signal.aborted){store.finish(id,'not_sent');throw cancelled();}
          withBusyRetry(()=>store.db.transaction(()=>{
            const row=store.row(id);if(row.state!=='held')throw new QuizsError('PERMIT_STATE','Only a held permit can dispatch');
            store.db.prepare("UPDATE provider_permits SET state='dispatched' WHERE seq=?").run(row.seq);
          }).immediate(),3000);
        },
        finish(outcome:PermitOutcome){store.finish(id,outcome);},
        close(){const state=store.row(id).state;if(state==='held')store.finish(id,'not_sent');else if(state==='dispatched')store.finish(id,'unknown_remote');},
      });
    }catch(error){
      if(!this.closed){const row=this.row(input.attemptId);if(row.state==='queued'||row.state==='held')this.finish(input.attemptId,'not_sent');}
      throw error;
    }
  }
  close():void{
    if(this.closed)return;
    try{
      this.db.transaction(()=>{
        this.db.prepare("UPDATE provider_permits SET state='not_sent' WHERE owner_id=? AND state IN ('queued','held')").run(this.ownerId);
        this.db.prepare("UPDATE provider_permits SET state='unknown_remote' WHERE owner_id=? AND state='dispatched'").run(this.ownerId);
      }).immediate();
    }finally{this.closed=true;this.db.close();}
  }
}
