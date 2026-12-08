import { test, spyOn } from 'bun:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from '@themis/base/sqlite';
import { SessionStore } from '@themis/quizs-base/store';
import { byteDigest } from '@themis/quizs-base/encoding';
import { fixtureResult, fixtureSnapshot } from './helpers/fixture-state.ts';
function inTransaction(db: Database.Database): boolean {
  try { db.exec('BEGIN'); db.exec('ROLLBACK'); return false; } catch { return true; }
}
const classified=(name:string)=>(error:{errorClass?:string})=>error.errorClass===name;
function setup(){const directory=mkdtempSync(join(tmpdir(),'quizs-store-fault-')),store=new SessionStore(directory,4096);
  return {directory,store,close(){if(store.db.open)store.close();rmSync(directory,{recursive:true,force:true});}};}

test('object reads enforce the configured byte limit even for a correctly hashed external file', ()=>{
  const s=setup();try{const bytes=Buffer.alloc(4097,65),ref=byteDigest(bytes);writeFileSync(join(s.directory,'objects',ref),bytes);
    assert.throws(()=>s.store.getObject(ref),classified('OBJECT_BUDGET'));}finally{s.close();}
});

test('missing referenced objects have an explicit corruption classification', ()=>{
  const s=setup();try{assert.throws(()=>s.store.getObject('a'.repeat(64)),classified('OBJECT_MISSING'));}finally{s.close();}
});

test('object fsync failure cleans its temporary file and publishes no target', ()=>{
  const s=setup();
  const spy=spyOn(fs,'fsyncSync').mockImplementation(()=>{throw Object.assign(new Error('injected disk full'),{code:'ENOSPC'});});
  try{
    syncBuiltinESMExports();
    assert.throws(()=>s.store.putObject('must not publish'),(error:NodeJS.ErrnoException)=>error.code==='ENOSPC');
    assert.deepEqual(readdirSync(join(s.directory,'objects')),[]);
  }finally{spy.mockRestore();syncBuiltinESMExports();s.close();}
});

test('initialization failures close an already opened SQLite handle', ()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-store-open-fault-'));let captured:Database.Database|undefined;
  const spy=spyOn(Database.prototype,'pragma').mockImplementation(function(this:Database.Database){captured=this;throw Object.assign(new Error('injected I/O error'),{code:'SQLITE_IOERR'});});
  try{
    assert.throws(()=>new SessionStore(directory),(error:NodeJS.ErrnoException)=>error.code==='SQLITE_IOERR');
    assert.ok(captured);assert.equal(captured.open,false);
  }finally{spy.mockRestore();if(captured?.open)captured.close();rmSync(directory,{recursive:true,force:true});}
});

test('terminal status and snapshot commit are inseparable and history is append-only', ()=>{
  for(const variant of ['success-without-snapshot','failure-with-snapshot','changed-stable','changed-prefix']){
    const s=setup();try{
      const before=fixtureSnapshot();before.messages=[{role:'user',content:'original'}];s.store.createSession('s',before);s.store.claimTurn('s','t',0);
      const after=structuredClone(before);after.messages.push({role:'assistant',content:'new'});
      if(variant==='changed-stable')after.stable.system='changed';if(variant==='changed-prefix')after.messages[0]!.content='changed';
      const result=fixtureResult(variant==='failure-with-snapshot'?{exit_code:4,stop_reason:'UPSTREAM_ERROR',error_class:'UPSTREAM',final_text:''}:{});
      assert.throws(()=>s.store.finishTurn('s','t',0,variant==='success-without-snapshot'?null:after,result),classified('TURN_COMMIT'));
      assert.equal(s.store.session('s').revision,0);assert.equal(s.store.session('s').active_turn,'t');assert.equal(s.store.events('s').length,0);
    }finally{s.close();}
  }
});

test('object publication happens outside the SQLite write transaction', ()=>{
  const s=setup();
  let spy:ReturnType<typeof spyOn>|undefined;
  try{
    const snapshot=fixtureSnapshot();s.store.createSession('s',snapshot);s.store.claimTurn('s','t',0);
    const original=s.store.putObject.bind(s.store);let publications=0;
    spy=spyOn(s.store,'putObject').mockImplementation((text:string)=>{publications++;assert.equal(inTransaction(s.store.db),false,'publication held a database transaction');return original(text);});
    s.store.appendEvent('s','t','message_delta',{text:'body'});s.store.finishTurn('s','t',0,snapshot,fixtureResult());
    assert.equal(publications,3);assert.equal(s.store.session('s').revision,1);assert.equal(s.store.events('s').filter(e=>e.type==='result').length,1);
  }finally{spy?.mockRestore();s.close();}
});

test('recovery preserves known not-sent outcomes and only dispatched work becomes unknown', ()=>{
  const s=setup();try{
    s.store.createSession('s',fixtureSnapshot());s.store.claimTurn('s','t',0,2147483647);
    for(const state of ['prepared','not_sent','dispatched','complete'])s.store.recordAttempt('t',state,state,{});
    s.store.recover('s');
    assert.deepEqual(Object.fromEntries(s.store.attempts('t').map(row=>[row.id,row.state])),{prepared:'not_sent',not_sent:'not_sent',dispatched:'UNKNOWN',complete:'complete'});
    const result=s.store.events('s').at(-1)!;s.store.recover('s');assert.equal(s.store.events('s').filter(e=>e.type==='result').length,1);
    assert.equal(s.store.events('s').at(-1)!.event_id,result.event_id);
  }finally{s.close();}
});

test('SQLite busy cannot commit a terminal event or revision, and a later explicit retry commits once', ()=>{
  const s=setup();const blocker=new Database(join(s.directory,'sessions.sqlite'));
  try{
    const snapshot=fixtureSnapshot();s.store.createSession('s',snapshot);s.store.claimTurn('s','t',0);blocker.exec('BEGIN IMMEDIATE');
    assert.throws(()=>s.store.finishTurn('s','t',0,snapshot,fixtureResult()),(error:NodeJS.ErrnoException)=>error.code==='SQLITE_BUSY');
    assert.equal(s.store.session('s').revision,0);assert.equal(s.store.events('s').length,0);assert.equal(s.store.session('s').active_turn,'t');
    blocker.exec('ROLLBACK');s.store.finishTurn('s','t',0,snapshot,fixtureResult());
    assert.equal(s.store.session('s').revision,1);assert.equal(s.store.events('s').length,1);
  }finally{try{blocker.exec('ROLLBACK');}catch{}blocker.close();s.close();}
});

test('injected SQLite failure inside finalization rolls back all terminal rows', ()=>{
  for(const action of ['ABORT','ROLLBACK']){
    const s=setup();try{
      const snapshot=fixtureSnapshot();s.store.createSession('s',snapshot);s.store.claimTurn('s','t',0);
      s.store.db.exec(`CREATE TEMP TRIGGER inject_failure AFTER INSERT ON outbox BEGIN SELECT RAISE(${action}, 'injected storage error'); END`);
      assert.throws(()=>s.store.finishTurn('s','t',0,snapshot,fixtureResult()));
      assert.equal(s.store.events('s').length,0);assert.equal((s.store.db.prepare('SELECT COUNT(*) n FROM outbox').get() as {n:number}).n,0);
      assert.equal(s.store.session('s').revision,0);assert.equal(s.store.session('s').active_turn,'t');assert.deepEqual(s.store.integrity(),{integrity:'ok',foreign_keys:0});
    }finally{s.close();}
  }
});

test('actual corrupt database bytes are rejected without rebuilding the database', ()=>{
  const s=setup();try{
    s.store.createSession('s',fixtureSnapshot());s.store.close();const path=join(s.directory,'sessions.sqlite');
    const bytes=Buffer.alloc(512,0xa5);writeFileSync(path,bytes);
    assert.throws(()=>new SessionStore(s.directory),(error:NodeJS.ErrnoException)=>['SQLITE_NOTADB','SQLITE_CORRUPT'].includes(error.code??''));
    assert.deepEqual(readFileSync(path),bytes);
  }finally{s.close();}
});

test('event replay is lazy, finite at its starting boundary and never holds a write transaction across delivery', ()=>{
  const s=setup();
  let spy:ReturnType<typeof spyOn>|undefined;
  try{
    s.store.createSession('s',fixtureSnapshot());s.store.claimTurn('s','t',0);
    const originalEvents=Array.from({length:3},(_,i)=>s.store.appendEvent('s','t','message_delta',{text:`event ${i}`}));
    const original=s.store.getObject.bind(s.store);let reads=0;
    spy=spyOn(s.store,'getObject').mockImplementation((ref:string)=>{reads++;return original(ref);});
    const stream=s.store.iterateEvents('s');assert.equal(reads,0);const first=stream.next();assert.equal(reads,2);assert.equal(first.value!.event_id,originalEvents[0]!.event_id);
    assert.equal(inTransaction(s.store.db),false);s.store.appendEvent('s','t','message_delta',{text:'late event'});
    const rest=[...stream];assert.deepEqual(rest.map(e=>e.event_id),originalEvents.slice(1).map(e=>e.event_id));
    assert.equal(s.store.events('s').length,4);
  }finally{spy?.mockRestore();s.close();}
});

test('hidden JSON hooks and result getters cannot replace validated history or terminal semantics', ()=>{
  for(const mode of ['snapshot-toJSON','result-getter']){
    const s=setup();let calls=0;
    try{
      const before=fixtureSnapshot();before.messages=[{role:'user',content:'original'}];s.store.createSession('s',before);s.store.claimTurn('s','t',0);
      const candidate=structuredClone(before),result=fixtureResult();
      if(mode==='snapshot-toJSON')Object.defineProperty(candidate,'toJSON',{value:()=>{calls++;return {...candidate,stable:{...candidate.stable,system:'forged'},messages:[]};}});
      else Object.defineProperty(result,'exit_code',{enumerable:true,get(){return ++calls===1?0:4;}});
      assert.throws(()=>s.store.finishTurn('s','t',0,mode==='snapshot-toJSON'?candidate:null,result));
      assert.equal(calls,0);assert.equal(s.store.session('s').revision,0);assert.equal(s.store.events('s').length,0);
    }finally{s.close();}
  }
});

test('an intervening audit commit with unchanged revision invalidates admission and recovery verification', ()=>{
  for(const mode of ['claim','recover']){
    const s=setup(),writer=new SessionStore(s.directory,4096);
    let spy:ReturnType<typeof spyOn>|undefined;
    try{
      s.store.createSession('s',fixtureSnapshot());if(mode==='recover')s.store.claimTurn('s','dead',0,2147483647);
      const original=s.store.verifySessionReferences.bind(s.store);let changed=false;
      spy=spyOn(s.store,'verifySessionReferences').mockImplementation((id:string)=>{
        const boundary=original(id);
        if(!changed){changed=true;
          if(mode==='claim'){writer.claimTurn('s','intervening',0);writer.finishTurn('s','intervening',0,null,fixtureResult({exit_code:4,stop_reason:'UPSTREAM_ERROR',error_class:'UPSTREAM',final_text:''}));}
          else writer.appendEvent('s','dead','message_delta',{text:'intervening audit'});
        }
        return boundary;
      });
      assert.throws(()=>mode==='claim'?s.store.claimTurn('s','new',0):s.store.recover('s'),classified('REVISION_CONFLICT'));
      assert.equal(s.store.session('s').revision,0);assert.equal(s.store.session('s').active_turn,mode==='claim'?null:'dead');
      assert.equal(s.store.events('s').length,1);assert.equal(s.store.events('s')[0]!.type,mode==='claim'?'result':'message_delta');
    }finally{spy?.mockRestore();writer.close();s.close();}
  }
});
