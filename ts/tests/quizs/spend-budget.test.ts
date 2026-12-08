import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openSqlite} from '@themis/quizs-base/sqlite';
import fc from 'fast-check';
import {SpendBudgetStore} from '@themis/quizs-base/spend-budget';
import type {BudgetLimits} from '@themis/quizs-base/spend-budget';

const requestDigest='b'.repeat(64),receiptDigest='c'.repeat(64);

test('explicit unbounded money policy preserves unknown cost while enforcing finite counts across restart', ()=>{
  const {directory,limits,store,dispose}=setup({max_cost_microusd:null,cost_policy:'user_unbounded',max_requests:2,max_attempts:2});
  let reopened:SpendBudgetStore|undefined;
  try{
    store.reserve('r1','a1',null,requestDigest);store.dispatch('a1');store.complete('a1',null);
    assert.equal(store.attempt('a1').ceiling_microusd,null);assert.equal(store.attempt('a1').cost_microusd,null);
    assert.equal(store.snapshot().spent_microusd,null);assert.equal(store.snapshot().held_microusd,null);
    assert.equal(store.snapshot().blocked_reason,null);store.close();
    reopened=new SpendBudgetStore(directory,limits);
    reopened.reserve('r2','a2',null,requestDigest);reopened.dispatch('a2');reopened.unknown('a2');
    assert.throws(()=>reopened!.dispatch('a2'),{errorClass:'BUDGET_STATE'});
    assert.throws(()=>reopened!.reserve('r3','a3',null,requestDigest),{errorClass:'BUDGET_EXHAUSTED'});
    assert.equal(reopened.snapshot().attempts,2);assert.equal(reopened.attempt('a2').cost_microusd,null);
  }finally{reopened?.close();dispose();}
});

test('unbounded money requires explicit policy and cannot smuggle a fabricated zero reservation', ()=>{
  const {directory,limits,store,dispose}=setup();
  try{
    assert.throws(()=>new SpendBudgetStore(directory,{...limits,plan_id:'bad',max_cost_microusd:null}),{errorClass:'BUDGET_PLAN'});
    assert.throws(()=>new SpendBudgetStore(directory,{...limits,plan_id:'bad',cost_policy:'user_unbounded'}),{errorClass:'BUDGET_PLAN'});
    assert.throws(()=>store.reserve('r','a',null,requestDigest),{errorClass:'BUDGET_PLAN'});
    const other=new SpendBudgetStore(directory,{...limits,plan_id:'unbounded',max_cost_microusd:null,cost_policy:'user_unbounded'});
    try{assert.throws(()=>other.reserve('r','a','0',requestDigest),{errorClass:'BUDGET_PLAN'});}finally{other.close();}
  }finally{dispose();}
});
const childPath=fileURLToPath(new URL('./helpers/spend-budget-child.ts',import.meta.url));
function setup(overrides:Partial<BudgetLimits>={},clock?:()=>number){
  const directory=mkdtempSync(join(tmpdir(),'quizs-spend-'));
  const limits:BudgetLimits={plan_id:'probe-a',binding_digest:'a'.repeat(64),max_requests:3,max_attempts:4,
    max_cost_microusd:'10',expires_at_ms:Date.now()+60000,...overrides};
  const store=new SpendBudgetStore(directory,limits,clock);
  const dispose=()=>{store.close();assert.ok(directory.startsWith(join(tmpdir(),'quizs-spend-')));rmSync(directory,{recursive:true,force:true});};
  return {directory,limits,store,dispose};
}

// A lost reservation or a refunded attempt would admit the final, unaffordable request.
test('persistent spend budget includes both settled cost and outstanding reservations', ()=>{
  const {store,dispose}=setup();
  try{
    store.reserve('logical-a','attempt-a','4',requestDigest);
    store.reserve('logical-a','attempt-b','4',requestDigest);
    assert.deepEqual(store.snapshot(),{plan_id:'probe-a',requests:1,attempts:2,spent_microusd:'0',held_microusd:'8',blocked_reason:null});
    store.dispatch('attempt-a');
    store.complete('attempt-a','3');
    assert.throws(()=>store.reserve('logical-b','attempt-c','4',requestDigest),{errorClass:'BUDGET_EXHAUSTED',exitCode:5});
    assert.deepEqual(store.snapshot(),{plan_id:'probe-a',requests:1,attempts:2,spent_microusd:'3',held_microusd:'4',blocked_reason:null});
  }finally{dispose();}
});

test('one logical request cannot hide different wire bytes behind a reused identity', ()=>{
  const {store,dispose}=setup({max_requests:1});
  try{
    store.reserve('logical-a','attempt-a','2',requestDigest);
    assert.throws(()=>store.reserve('logical-a','attempt-b','2','d'.repeat(64)),{errorClass:'BUDGET_BINDING'});
    assert.equal(store.snapshot().attempts,1);
    assert.throws(()=>store.reserve('logical-b','attempt-c','2',requestDigest),{errorClass:'BUDGET_EXHAUSTED'});
    store.reserve('logical-a','attempt-b','2',requestDigest);
    assert.equal(store.snapshot().requests,1);assert.equal(store.snapshot().attempts,2);
  }finally{dispose();}
});

test('cancelling before dispatch releases money but never refunds request or attempt counters', ()=>{
  const {store,dispose}=setup({max_requests:1,max_attempts:2});
  try{
    store.reserve('r','a','10',requestDigest);store.notSent('a');store.notSent('a');
    assert.equal(store.snapshot().held_microusd,'0');
    assert.throws(()=>store.dispatch('a'),{errorClass:'BUDGET_STATE'});
    store.reserve('r','b','10',requestDigest);store.notSent('b');
    assert.throws(()=>store.reserve('r','c','0',requestDigest),{errorClass:'BUDGET_EXHAUSTED'});
    assert.deepEqual(store.snapshot(),{plan_id:'probe-a',requests:1,attempts:2,spent_microusd:'0',held_microusd:'0',blocked_reason:null});
  }finally{dispose();}
});

test('sent and unknown attempts retain their whole reservation across restart', ()=>{
  const {store,directory,limits,dispose}=setup();let next:SpendBudgetStore|undefined;
  try{
    store.reserve('r','a','10',requestDigest);store.dispatch('a');store.unknown('a');store.close();
    next=new SpendBudgetStore(directory,limits);
    assert.equal(next.snapshot().held_microusd,'10');assert.equal(next.attempt('a').state,'unknown');
    assert.throws(()=>next!.notSent('a'),{errorClass:'BUDGET_STATE'});
    assert.throws(()=>next!.complete('a','0'),{errorClass:'BUDGET_STATE'});
    assert.throws(()=>next!.reserve('r','b','1',requestDigest),{errorClass:'BUDGET_EXHAUSTED'});
    next.reconcile('a','3',receiptDigest);
    assert.equal(next.snapshot().spent_microusd,'3');assert.equal(next.snapshot().held_microusd,'0');
    assert.equal(next.attempt('a').evidence_digest,receiptDigest);
  }finally{next?.close();dispose();}
});

test('unknown final cost blocks dispatch until every unknown-cost attempt is reconciled', ()=>{
  const {store,dispose}=setup();
  try{
    store.reserve('r','a','4',requestDigest);store.reserve('r','b','4',requestDigest);
    store.dispatch('a');store.dispatch('b');store.complete('a',null);store.complete('b',null);
    assert.equal(store.snapshot().held_microusd,'8');assert.equal(store.snapshot().blocked_reason,'UNKNOWN_COST');
    assert.throws(()=>store.reserve('r','c','1',requestDigest),{errorClass:'BUDGET_BLOCKED'});
    store.reconcile('a','2',receiptDigest);assert.equal(store.snapshot().blocked_reason,'UNKNOWN_COST');
    store.reconcile('b','1',receiptDigest);assert.equal(store.snapshot().blocked_reason,null);
    store.reserve('r','c','7',requestDigest);assert.equal(store.snapshot().held_microusd,'7');
  }finally{dispose();}
});

test('a price-bound breach records the actual charge and permanently blocks further admissions', ()=>{
  const {store,dispose}=setup();
  try{
    store.reserve('r','a','7',requestDigest);store.reserve('r','b','3',requestDigest);store.dispatch('a');
    assert.throws(()=>store.complete('a','11'),{errorClass:'BUDGET_BOUND_VIOLATION'});
    assert.deepEqual(store.snapshot(),{plan_id:'probe-a',requests:1,attempts:2,spent_microusd:'11',held_microusd:'3',blocked_reason:'PRICE_BOUND_VIOLATION'});
    assert.equal(store.attempt('a').cost_microusd,'11');
    assert.throws(()=>store.dispatch('b'),{errorClass:'BUDGET_BLOCKED'});
    store.notSent('b');assert.equal(store.snapshot().held_microusd,'0');
    assert.equal(store.snapshot().blocked_reason,'PRICE_BOUND_VIOLATION');
  }finally{dispose();}
});

test('duplicate reservations and dispatches cannot cause another physical attempt', ()=>{
  const {store,dispose}=setup();
  try{
    store.reserve('r','a','4',requestDigest);
    assert.throws(()=>store.reserve('r','a','4',requestDigest),{errorClass:'BUDGET_CONFLICT'});
    store.dispatch('a');assert.throws(()=>store.dispatch('a'),{errorClass:'BUDGET_STATE'});
    assert.throws(()=>store.notSent('a'),{errorClass:'BUDGET_STATE'});
    store.complete('a','3');store.complete('a','3');
    assert.equal(store.snapshot().spent_microusd,'3');
    assert.throws(()=>store.complete('a','2'),{errorClass:'BUDGET_CONFLICT'});
    assert.equal(store.snapshot().held_microusd,'0');assert.equal(store.snapshot().attempts,1);
  }finally{dispose();}
});

test('reconciliation requires a receipt and rejects contradictory receipts or charges', ()=>{
  const {store,dispose}=setup();
  try{
    store.reserve('r','a','8',requestDigest);store.dispatch('a');store.unknown('a');
    assert.throws(()=>store.reconcile('a','3',''),{errorClass:'BUDGET_PLAN'});
    store.reconcile('a','3',receiptDigest);store.reconcile('a','3',receiptDigest);
    assert.throws(()=>store.reconcile('a','3','d'.repeat(64)),{errorClass:'BUDGET_CONFLICT'});
    assert.throws(()=>store.reconcile('a','4',receiptDigest),{errorClass:'BUDGET_CONFLICT'});
    assert.equal(store.snapshot().spent_microusd,'3');assert.equal(store.snapshot().held_microusd,'0');
  }finally{dispose();}
});

test('reopening a plan cannot change its identity, cost ceiling, counts or validity', ()=>{
  const {store,directory,limits,dispose}=setup();
  try{
    store.reserve('r','a','8',requestDigest);
    for(const patch of [{binding_digest:'d'.repeat(64)},{max_cost_microusd:'11'},{max_attempts:5},{max_requests:4},{expires_at_ms:limits.expires_at_ms+1}]){
      assert.throws(()=>new SpendBudgetStore(directory,{...limits,...patch}),{errorClass:'BUDGET_BINDING'});
    }
    const same=new SpendBudgetStore(directory,limits);
    try{assert.equal(same.snapshot().held_microusd,'8');assert.equal(same.snapshot().attempts,1);}finally{same.close();}
  }finally{dispose();}
});

test('deadline blocks new reservation and dispatch while allowing final accounting', ()=>{
  let clock=500;const {store,dispose}=setup({expires_at_ms:1000},()=>clock);
  try{
    store.reserve('r','a','4',requestDigest);store.reserve('r','b','4',requestDigest);store.dispatch('a');clock=1000;
    assert.throws(()=>store.dispatch('b'),{errorClass:'BUDGET_EXPIRED',exitCode:5});
    assert.throws(()=>store.reserve('r','c','1',requestDigest),{errorClass:'BUDGET_EXPIRED',exitCode:5});
    store.complete('a','2');store.notSent('b');
    assert.equal(store.snapshot().spent_microusd,'2');assert.equal(store.snapshot().held_microusd,'0');
  }finally{dispose();}
});

test('money beyond JavaScript safe integers remains exact at the admission boundary', ()=>{
  const {store,dispose}=setup({max_cost_microusd:'9007199254740993'});
  try{
    store.reserve('r','a','9007199254740992',requestDigest);store.reserve('r','b','1',requestDigest);
    assert.equal(store.snapshot().held_microusd,'9007199254740993');
    assert.throws(()=>store.reserve('r','c','1',requestDigest),{errorClass:'BUDGET_EXHAUSTED'});
  }finally{dispose();}
});

test('malformed and noncanonical monetary values cannot alter persisted counters', ()=>{
  const {store,dispose}=setup();
  try{
    for(const cost of ['-1','01','1.0','1e2','', '1'.repeat(31),1,null,Infinity]){
      assert.throws(()=>store.reserve('r','a',cost as string,requestDigest),{errorClass:'BUDGET_PLAN'});
    }
    assert.equal(store.snapshot().attempts,0);assert.equal(store.snapshot().requests,0);
    assert.throws(()=>store.reserve('r','a','1','not-a-digest'),{errorClass:'BUDGET_PLAN'});
  }finally{dispose();}
});

test('invalid plan shapes fail as input errors before creating a usable budget', ()=>{
  const {directory,limits,dispose}=setup();
  try{
    const inputs:unknown[]=[null,[],{},'plan',{...limits,extra:true},{...limits,max_attempts:0},
      {...limits,max_requests:NaN},{...limits,max_attempts:1000001},{...limits,max_cost_microusd:'0'},
      {...limits,plan_id:'../escape'},{...limits,binding_digest:4},{...limits,expires_at_ms:Infinity}];
    for(const input of inputs)assert.throws(()=>new SpendBudgetStore(directory,input as BudgetLimits),{errorClass:'BUDGET_PLAN',exitCode:2});
  }finally{dispose();}
});

test('existing reservations cannot dispatch after another attempt makes cost unknown', ()=>{
  const {store,dispose}=setup();
  try{
    store.reserve('r','a','5',requestDigest);store.reserve('r','b','5',requestDigest);store.dispatch('a');store.complete('a',null);
    assert.throws(()=>store.dispatch('b'),{errorClass:'BUDGET_BLOCKED'});
    assert.equal(store.attempt('b').state,'reserved');assert.equal(store.snapshot().held_microusd,'10');
    store.notSent('b');store.reconcile('a','2',receiptDigest);assert.equal(store.snapshot().blocked_reason,null);
  }finally{dispose();}
});

test('failed settlement transaction leaves both cost totals and attempt state unchanged', ()=>{
  const {store,directory,dispose}=setup(),blocker=openSqlite(join(directory,'spend-budget.sqlite'));
  try{
    store.reserve('r','a','10',requestDigest);store.dispatch('a');blocker.exec('BEGIN IMMEDIATE');
    assert.throws(()=>store.complete('a','3'),/locked/i);
    assert.equal(store.attempt('a').state,'sent');assert.equal(store.snapshot().spent_microusd,'0');assert.equal(store.snapshot().held_microusd,'10');
    blocker.exec('COMMIT');store.complete('a','3');assert.equal(store.snapshot().spent_microusd,'3');
  }finally{try{blocker.exec('ROLLBACK');}catch{}blocker.close();dispose();}
});

test('independent processes cannot jointly reserve more than the approved amount', async()=>{
  const {store,directory,limits,dispose}=setup({max_requests:8,max_attempts:8});
  const children:ReturnType<typeof spawn>[]=[];
  try{
    const reports=await Promise.all(Array.from({length:4},(_,index)=>new Promise<{admitted:boolean;errorClass?:string}>((resolve,reject)=>{
      const child=spawn(process.execPath,[childPath,'reserve',directory,JSON.stringify(limits),'child-'+index],{windowsHide:true,timeout:5000,stdio:['ignore','pipe','pipe']});
      children.push(child);let output='',errors='';
      child.stdout!.on('data',chunk=>output+=chunk);child.stderr!.on('data',chunk=>errors+=chunk);
      child.on('error',reject);child.on('close',code=>{try{assert.equal(code,0,errors);resolve(JSON.parse(output));}catch(error){reject(error);}});
    })));
    assert.equal(reports.filter(row=>row.admitted).length,1);
    assert.ok(reports.filter(row=>!row.admitted).every(row=>row.errorClass==='BUDGET_EXHAUSTED'));
    assert.deepEqual(store.snapshot(),{plan_id:'probe-a',requests:1,attempts:1,spent_microusd:'0',held_microusd:'7',blocked_reason:null});
  }finally{
    await Promise.all(children.map(child=>new Promise<void>(resolve=>{
      if(child.exitCode!==null||child.signalCode!==null){resolve();return;}
      child.once('close',()=>resolve());child.kill();
    })));
    dispose();
  }
});

for(const operation of ['reserve','dispatch'] as const)test(`deadline is rechecked after a real SQLite write-lock wait: ${operation}`, async()=>{
  let shifted=false,origin=performance.now();
  const {store,directory,dispose}=setup({expires_at_ms:10000},()=>shifted?9995+performance.now()-origin:0);
  store.reserve('r','a','5',requestDigest);
  const child=spawn(process.execPath,[childPath,'lock',directory],{windowsHide:true,timeout:5000,stdio:['ignore','pipe','pipe']});
  let errors='',output='';child.stderr!.on('data',chunk=>errors+=chunk);
  const closed=new Promise<number|null>((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
  try{
    await new Promise<void>((resolve,reject)=>{
      child.stdout!.on('data',chunk=>{output+=chunk;if(output.includes('LOCKED'))resolve();});
      child.on('error',reject);child.on('close',()=>{if(!output.includes('LOCKED'))reject(new Error(errors||'No write lock'));});
    });
    shifted=true;origin=performance.now();
    assert.throws(()=>operation==='reserve'?store.reserve('r','b','1',requestDigest):store.dispatch('a'),{errorClass:'BUDGET_EXPIRED'});
    assert.equal(store.attempt('a').state,'reserved');assert.equal(store.snapshot().attempts,1);assert.equal(store.snapshot().held_microusd,'5');
    assert.equal(await closed,0,errors);
  }finally{if(child.exitCode===null)child.kill();await closed;dispose();}
});

test('generated histories reconcile aggregate spend against independent per-attempt evidence', ()=>{
  const action=fc.record({kind:fc.constantFrom('reserve','dispatch','notSent','unknown','complete','reconcile'),
    slot:fc.integer({min:0,max:7}),amount:fc.integer({min:0,max:12}),missing:fc.boolean()});
  fc.assert(fc.property(fc.array(action,{minLength:1,maxLength:40}),actions=>{
    const {store,dispose}=setup({max_attempts:6,max_cost_microusd:'20'});
    try{
      for(const action of actions){
        const id='a'+action.slot,logical='r'+(action.slot%4),hash=String(action.slot%4).repeat(64);
        try{
          if(action.kind==='reserve')store.reserve(logical,id,String(action.amount),hash);
          else if(action.kind==='dispatch')store.dispatch(id);
          else if(action.kind==='notSent')store.notSent(id);
          else if(action.kind==='unknown')store.unknown(id);
          else if(action.kind==='complete')store.complete(id,action.missing?null:String(action.amount));
          else store.reconcile(id,String(action.amount),receiptDigest);
        }catch(error){assert.ok(['BUDGET_STATE','BUDGET_CONFLICT','BUDGET_EXHAUSTED','BUDGET_BLOCKED','BUDGET_BOUND_VIOLATION'].includes((error as {errorClass:string}).errorClass));}
        const records=[];
        for(let slot=0;slot<8;slot++){try{records.push(store.attempt('a'+slot));}catch(error){assert.equal((error as {errorClass:string}).errorClass,'BUDGET_STATE');}}
        const report=store.snapshot();
        const charged=records.filter(row=>row.state==='complete').reduce((sum,row)=>sum+BigInt(row.cost_microusd!),0n);
        const held=records.filter(row=>!['complete','not_sent'].includes(row.state)).reduce((sum,row)=>{
          assert.notEqual(row.ceiling_microusd,null);return sum+BigInt(row.ceiling_microusd!);
        },0n);
        assert.equal(report.spent_microusd,charged.toString());assert.equal(report.held_microusd,held.toString());
        assert.equal(report.attempts,records.length);assert.equal(report.requests,new Set(records.map(row=>row.logical_id)).size);
        assert.ok(report.attempts<=6&&report.requests<=3);
        if(report.blocked_reason!=='PRICE_BOUND_VIOLATION')assert.ok(charged+held<=20n);
        if(records.some(row=>row.state==='complete_unknown_cost'))assert.notEqual(report.blocked_reason,null);
      }
    }finally{dispose();}
  }),{seed:20261025,numRuns:120});
});
