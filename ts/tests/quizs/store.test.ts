import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureSnapshot } from './helpers/fixture-state.ts';
const moduleUrl = new URL(import.meta.resolve('@themis/quizs-base/store'));
test('session store is available', () => assert.ok(existsSync(moduleUrl), 'store implementation missing'));
if (existsSync(moduleUrl)) {
  const { SessionStore } = await import(moduleUrl.href);
  const snapshot = fixtureSnapshot();
  test('SQLite sessions persist exact objects and event identities across reopen', () => {
    const dir = mkdtempSync(join(tmpdir(),'quizs-store-'));
    let db:InstanceType<typeof SessionStore>|undefined;
    try {
      db = new SessionStore(dir);
      db.createSession('s1', snapshot);
      db.claimTurn('s1','t1',0);
      const event = db.appendEvent('s1','t1','message_delta',{text:'a\r\n😀  '});
      const final = db.finishTurn('s1','t1',0,{...snapshot,messages:[{role:'user',content:'hello'}]}, {
        final_text:'ok',exit_code:0,stop_reason:'COMPLETED',error_class:null,actual_model:'fake-v1',
        thinking:{requested:'off',mapped:'off',effective:null,verification_status:'unknown',mapping_rule_ref:'test-v1',degradation:null},
        usage:{total_input:null,cache_read:null,cache_write:null,output:null,reasoning:null,cost_microusd:null,cost_source:'unknown',currency:'USD',unknown_attempts:0},
        physical_attempts:0,tool_calls:0,test_only:true,external_requests:0,external_cost_microusd:'0',local_http_attempts:0,cache:{observed:null,source:'unknown'},elapsed_ms:0,
      });
      assert.equal(final.seq,2);
      db.close();
      db = new SessionStore(dir);
      assert.equal(db.session('s1').revision,1);
      assert.equal(db.events('s1')[0].event_id,event.event_id);
      assert.equal(db.events('s1')[0].text,'a\r\n😀  ');
      assert.deepEqual(db.integrity(), {integrity:'ok',foreign_keys:0});
      assert.throws(()=>db!.claimTurn('s1','stale',0),/revision/i);
      db.close();
    } finally { if(db?.db.open)db.close();rmSync(dir,{recursive:true,force:true}); }
  });
  test('active turns exclude other workers and recovery preserves unknown actions', () => {
    const dir = mkdtempSync(join(tmpdir(),'quizs-store-'));
    try {
      const db = new SessionStore(dir);
      db.createSession('s1',snapshot);
      db.claimTurn('s1','crashed',0,2147483647);
      db.recordAction('crashed','call-1','intent',null);
      assert.throws(()=>db.claimTurn('s1','other',0),/active/i);
      const recovery = db.recover('s1');
      assert.equal(recovery.state,'UNKNOWN');
      assert.equal(db.actions('crashed')[0].state,'UNKNOWN');
      assert.throws(()=>db.claimTurn('s1','retry',0),/blocked/i);
      assert.equal(db.events('s1').filter((e:any)=>e.type==='result').length,1);
      db.close();
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  test('tampered object content is rejected instead of resumed', () => {
    const dir = mkdtempSync(join(tmpdir(),'quizs-store-'));
    try {
      const db = new SessionStore(dir);
      const ref = db.putObject('hello');
      writeFileSync(join(dir,'objects',ref),'changed');
      assert.throws(()=>db.getObject(ref),/digest/i);
      assert.throws(()=>db.getObject('../sessions.sqlite'),/reference/i);
      db.close();
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
  test('object limits cannot exceed the JSON reader capacity', ()=>{
    const dir=mkdtempSync(join(tmpdir(),'quizs-limit-'));
    let opened:InstanceType<typeof SessionStore>|undefined;
    try{assert.throws(()=>{opened=new SessionStore(dir,8*1024*1024+1);},/budget|limit/i);}
    finally{opened?.close();rmSync(dir,{recursive:true,force:true});}
  });
}
