import {mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {canonicalJson,parseJson} from './encoding.ts';
import {openSqlite,configureSqlite} from './sqlite.ts';
import type {Database} from './sqlite.ts';
import {QuizsError} from '@themis/quizs-contracts';

export interface BudgetLimits {
  readonly plan_id:string; readonly binding_digest:string;
  readonly max_requests:number; readonly max_attempts:number;
  readonly max_cost_microusd:string|null; readonly expires_at_ms:number;
  readonly cost_policy?:'user_unbounded';
}
export interface BudgetSnapshot {
  plan_id:string; requests:number; attempts:number; spent_microusd:string|null; held_microusd:string|null; blocked_reason:string|null;
}
interface PlanRow {limits_json:string;requests:number;attempts:number;spent:string;held:string;blocked_reason:string|null}
interface AttemptRow {logical_id:string;state:string;ceiling:string;cost:string|null;evidence_digest:string|null}
export interface BudgetAttempt {
  attempt_id:string;logical_id:string;state:string;ceiling_microusd:string|null;cost_microusd:string|null;evidence_digest:string|null;
}
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id);
const validDigest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function money(value:unknown):bigint {
  if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,29})$/.test(value))throw new QuizsError('BUDGET_PLAN','Expected canonical integer micro-USD',2);
  return BigInt(value);
}
function validatedLimits(input:BudgetLimits):BudgetLimits {
  try{
    const value=parseJson(canonicalJson(input)) as unknown as BudgetLimits;
    if(value===null||typeof value!=='object'||Array.isArray(value)||
      Object.keys(value).sort().join(',')!==(value.cost_policy==='user_unbounded'?
        'binding_digest,cost_policy,expires_at_ms,max_attempts,max_cost_microusd,max_requests,plan_id':
        'binding_digest,expires_at_ms,max_attempts,max_cost_microusd,max_requests,plan_id')||
      !validId(value.plan_id)||!validDigest(value.binding_digest)||
      !Number.isSafeInteger(value.expires_at_ms)||value.expires_at_ms<1||value.expires_at_ms>8640000000000000||
      ![value.max_requests,value.max_attempts].every(x=>Number.isSafeInteger(x)&&x>=1&&x<=1000000)||
      (value.cost_policy==='user_unbounded'?value.max_cost_microusd!==null:money(value.max_cost_microusd)<=0n)){
      throw new QuizsError('BUDGET_PLAN','Invalid finite budget plan',2);
    }
    return Object.freeze(value);
  }catch{
    throw new QuizsError('BUDGET_PLAN','Invalid finite budget plan',2);
  }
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

/** All workers for an approved probe plan must share this directory and immutable plan identity. */
export class SpendBudgetStore {
  readonly directory:string;
  private readonly limits:BudgetLimits;
  private readonly db:Database.Database;
  private readonly clock:()=>number;
  private closed=false;
  constructor(directory:string,limits:BudgetLimits,clock?:()=>number){
    this.limits=validatedLimits(limits);
    const wall=Date.now(),mono=performance.now();
    this.clock=clock??(()=>Math.max(Date.now(),wall+performance.now()-mono));
    this.directory=resolve(directory);mkdirSync(this.directory,{recursive:true});
    const filename=join(this.directory,'spend-budget.sqlite');
    this.db=openSqlite(filename,{timeout:200,configure:false});
    try{
      withBusyRetry(()=>{
        const version=this.db.pragma('user_version',{simple:true});
        if(version!==0&&version!==1)throw new QuizsError('BUDGET_SCHEMA','Unsupported spend-budget schema');
        if(this.db.pragma('journal_mode',{simple:true})!=='wal'){
          configureSqlite(this.db,filename);
        }else{
          this.db.pragma('synchronous = FULL');
          this.db.pragma('foreign_keys = ON');
        }
        this.db.transaction(()=>{
          const current=this.db.pragma('user_version',{simple:true});
          if(current===0){
            this.db.exec(`
              CREATE TABLE IF NOT EXISTS spend_plans(
                plan_id TEXT PRIMARY KEY,limits_json TEXT NOT NULL,requests INTEGER NOT NULL,attempts INTEGER NOT NULL,
                spent TEXT NOT NULL,held TEXT NOT NULL,blocked_reason TEXT
              );
              CREATE TABLE IF NOT EXISTS spend_requests(
                plan_id TEXT NOT NULL REFERENCES spend_plans(plan_id),logical_id TEXT NOT NULL,request_digest TEXT NOT NULL,PRIMARY KEY(plan_id,logical_id)
              );
              CREATE TABLE IF NOT EXISTS spend_attempts(
                plan_id TEXT NOT NULL,attempt_id TEXT NOT NULL,logical_id TEXT NOT NULL,
                state TEXT NOT NULL CHECK(state IN ('reserved','sent','not_sent','unknown','complete','complete_unknown_cost')),
                ceiling TEXT NOT NULL,cost TEXT,evidence_digest TEXT,PRIMARY KEY(plan_id,attempt_id),
                FOREIGN KEY(plan_id,logical_id) REFERENCES spend_requests(plan_id,logical_id)
              );
            `);
            this.db.pragma('user_version = 1');
          }
          const body=canonicalJson(this.limits);
          this.db.prepare('INSERT OR IGNORE INTO spend_plans VALUES (?,?,0,0,?,?,NULL)').run(this.limits.plan_id,body,'0','0');
          if(this.plan().limits_json!==body)throw new QuizsError('BUDGET_BINDING','Plan identity already has different limits or binding',2);
        }).immediate();
      },3000);
    }catch(error){this.db.close();throw error;}
  }
  private open():void {if(this.closed)throw new QuizsError('BUDGET_CLOSED','Spend-budget store is closed');}
  private plan():PlanRow {
    this.open();
    const row=this.db.prepare('SELECT * FROM spend_plans WHERE plan_id=?').get(this.limits.plan_id) as PlanRow|undefined;
    if(!row)throw new QuizsError('BUDGET_STATE','Missing approved budget plan');return row;
  }
  private row(attemptId:string):AttemptRow {
    this.open();
    const row=this.db.prepare('SELECT * FROM spend_attempts WHERE plan_id=? AND attempt_id=?').get(this.limits.plan_id,attemptId) as AttemptRow|undefined;
    if(!row)throw new QuizsError('BUDGET_STATE','Unknown budget attempt');return row;
  }
  private admit(plan:PlanRow):void {
    const now=this.clock();
    if(!Number.isFinite(now)||now>=this.limits.expires_at_ms)throw new QuizsError('BUDGET_EXPIRED','Approved probe deadline expired',5);
    if(plan.blocked_reason!==null)throw new QuizsError('BUDGET_BLOCKED','Probe budget requires reconciliation',5);
  }
  reserve(logicalId:string,attemptId:string,ceiling:string|null,requestDigest:string):void {
    this.open();
    if(this.limits.cost_policy==='user_unbounded'&&ceiling!==null)throw new QuizsError('BUDGET_PLAN','Unbounded policy requires an explicitly unknown reservation',2);
    const amount=ceiling===null&&this.limits.cost_policy==='user_unbounded'?0n:money(ceiling);
    if(!validId(logicalId)||!validId(attemptId)||!validDigest(requestDigest))throw new QuizsError('BUDGET_PLAN','Invalid request identity or digest',2);
    withBusyRetry(()=>this.db.transaction(()=>{
      const plan=this.plan();this.admit(plan);
      if(this.db.prepare('SELECT 1 FROM spend_attempts WHERE plan_id=? AND attempt_id=?').get(this.limits.plan_id,attemptId)){
        throw new QuizsError('BUDGET_CONFLICT','Attempt identity cannot be reserved twice');
      }
      const existing=this.db.prepare('SELECT request_digest FROM spend_requests WHERE plan_id=? AND logical_id=?')
        .get(this.limits.plan_id,logicalId) as {request_digest:string}|undefined;
      if(existing&&existing.request_digest!==requestDigest)throw new QuizsError('BUDGET_BINDING','Logical request identity is bound to different wire bytes',2);
      const requests=plan.requests+(existing?0:1);
      if(requests>this.limits.max_requests||plan.attempts>=this.limits.max_attempts||
        (this.limits.max_cost_microusd!==null&&BigInt(plan.spent)+BigInt(plan.held)+amount>BigInt(this.limits.max_cost_microusd))){
        throw new QuizsError('BUDGET_EXHAUSTED','Approved request, attempt or cost budget exhausted',5);
      }
      this.db.prepare('INSERT OR IGNORE INTO spend_requests VALUES (?,?,?)').run(this.limits.plan_id,logicalId,requestDigest);
      this.db.prepare("INSERT INTO spend_attempts VALUES (?,?,?,'reserved',?,NULL,NULL)").run(this.limits.plan_id,attemptId,logicalId,ceiling??'?');
      this.db.prepare('UPDATE spend_plans SET requests=?,attempts=?,held=? WHERE plan_id=?')
        .run(requests,plan.attempts+1,(BigInt(plan.held)+amount).toString(),this.limits.plan_id);
    }).immediate(),3000);
  }
  dispatch(attemptId:string):void {
    this.open();withBusyRetry(()=>this.db.transaction(()=>{
      this.admit(this.plan());
      if(this.row(attemptId).state!=='reserved')throw new QuizsError('BUDGET_STATE','Attempt cannot be dispatched again');
      this.db.prepare("UPDATE spend_attempts SET state='sent' WHERE plan_id=? AND attempt_id=?").run(this.limits.plan_id,attemptId);
    }).immediate(),3000);
  }
  notSent(attemptId:string):void {
    this.open();withBusyRetry(()=>this.db.transaction(()=>{
      const row=this.row(attemptId),plan=this.plan();
      if(row.state==='not_sent')return;
      if(row.state!=='reserved')throw new QuizsError('BUDGET_STATE','A dispatched attempt cannot be refunded as not sent');
      this.db.prepare("UPDATE spend_attempts SET state='not_sent' WHERE plan_id=? AND attempt_id=?").run(this.limits.plan_id,attemptId);
      this.db.prepare('UPDATE spend_plans SET held=? WHERE plan_id=?').run((BigInt(plan.held)-BigInt(row.ceiling==='?'?'0':row.ceiling)).toString(),this.limits.plan_id);
    }).immediate(),3000);
  }
  unknown(attemptId:string):void {
    this.open();withBusyRetry(()=>this.db.transaction(()=>{
      const row=this.row(attemptId);
      if(row.state==='unknown')return;
      if(row.state!=='sent')throw new QuizsError('BUDGET_STATE','Only a dispatched attempt may have an unknown remote result');
      this.db.prepare("UPDATE spend_attempts SET state='unknown' WHERE plan_id=? AND attempt_id=?").run(this.limits.plan_id,attemptId);
    }).immediate(),3000);
  }
  complete(attemptId:string,cost:string|null):void {this.settle(attemptId,cost,null);}
  reconcile(attemptId:string,cost:string,evidenceDigest:string):void {
    if(!validDigest(evidenceDigest))throw new QuizsError('BUDGET_PLAN','Reconciliation requires an evidence digest',2);
    this.settle(attemptId,cost,evidenceDigest);
  }
  private settle(attemptId:string,cost:string|null,evidenceDigest:string|null):void {
    this.open();const actual=cost===null?null:money(cost);
    const exceeded=withBusyRetry(()=>this.db.transaction(()=>{
      const plan=this.plan(),row=this.row(attemptId);
      if(row.state==='complete'){
        if(row.cost!==cost||row.evidence_digest!==evidenceDigest)throw new QuizsError('BUDGET_CONFLICT','Attempt already has a different settlement');
        return actual!==null&&row.ceiling!=='?'&&actual>BigInt(row.ceiling);
      }
      if(row.state==='complete_unknown_cost'&&cost===null&&evidenceDigest===null)return false;
      const allowed=evidenceDigest===null?row.state==='sent':['unknown','complete_unknown_cost'].includes(row.state);
      if(!allowed)throw new QuizsError('BUDGET_STATE','Attempt requires the matching completion or reconciliation transition');
      if(actual===null){
        this.db.prepare("UPDATE spend_attempts SET state='complete_unknown_cost' WHERE plan_id=? AND attempt_id=?").run(this.limits.plan_id,attemptId);
        if(this.limits.cost_policy!=='user_unbounded')this.db.prepare("UPDATE spend_plans SET blocked_reason=COALESCE(blocked_reason,'UNKNOWN_COST') WHERE plan_id=?").run(this.limits.plan_id);
        return false;
      }
      const exceeded=row.ceiling!=='?'&&actual>BigInt(row.ceiling);
      this.db.prepare("UPDATE spend_attempts SET state='complete',cost=?,evidence_digest=? WHERE plan_id=? AND attempt_id=?")
        .run(cost,evidenceDigest,this.limits.plan_id,attemptId);
      let blocked=exceeded?'PRICE_BOUND_VIOLATION':plan.blocked_reason;
      if(blocked==='UNKNOWN_COST'&&!this.db.prepare("SELECT 1 FROM spend_attempts WHERE plan_id=? AND state='complete_unknown_cost' LIMIT 1").get(this.limits.plan_id))blocked=null;
      this.db.prepare('UPDATE spend_plans SET spent=?,held=?,blocked_reason=? WHERE plan_id=?')
        .run((BigInt(plan.spent)+actual).toString(),(BigInt(plan.held)-BigInt(row.ceiling==='?'?'0':row.ceiling)).toString(),blocked,this.limits.plan_id);
      return exceeded;
    }).immediate(),600);
    // Commit the real charge before reporting a violated upstream price bound.
    if(exceeded)throw new QuizsError('BUDGET_BOUND_VIOLATION','Actual cost exceeds reserved price bound');
  }
  attempt(attemptId:string):BudgetAttempt {
    const row=this.row(attemptId);return {attempt_id:attemptId,logical_id:row.logical_id,state:row.state,
      ceiling_microusd:row.ceiling==='?'?null:row.ceiling,cost_microusd:row.cost,evidence_digest:row.evidence_digest};
  }
  snapshot():BudgetSnapshot {
    const row=this.plan();return {plan_id:this.limits.plan_id,requests:row.requests,attempts:row.attempts,
      spent_microusd:this.limits.cost_policy==='user_unbounded'?null:row.spent,
      held_microusd:this.limits.cost_policy==='user_unbounded'?null:row.held,blocked_reason:row.blocked_reason};
  }
  close():void {if(!this.closed){try{this.db.close();}finally{this.closed=true;}}}
}
