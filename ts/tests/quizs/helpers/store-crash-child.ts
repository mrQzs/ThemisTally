import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { SessionStore } from '@themis/quizs-base/store';
import { fixtureResult, fixtureSnapshot } from './fixture-state.ts';
import { encodeEvent } from '@themis/quizs-base/encoding';

const directory=process.argv[2]!,stage=process.argv[3]!;
const store=new SessionStore(directory);
const snapshot=fixtureSnapshot();store.createSession('s',snapshot);store.claimTurn('s','t',0);
function barrier(extra:Record<string,unknown>={}):never {
  fs.writeSync(1,JSON.stringify({barrier:stage,...extra})+'\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);
  throw new Error('Barrier unexpectedly resumed');
}
if(stage==='object_temp_written'||stage==='object_synced'||stage==='object_published'){
  if(stage==='object_temp_written'){const original=fs.writeFileSync;fs.writeFileSync=(...args:Parameters<typeof fs.writeFileSync>)=>{original(...args);barrier();};}
  if(stage==='object_synced'){const original=fs.fsyncSync;fs.fsyncSync=(fd:number)=>{original(fd);barrier();};}
  if(stage==='object_published'){const original=fs.linkSync;fs.linkSync=(...args:Parameters<typeof fs.linkSync>)=>{original(...args);barrier();};}
  syncBuiltinESMExports();store.putObject('crash publication object');
}else if(stage==='intent_committed'||stage==='effect_before_receipt'||stage==='action_receipt_committed'){
  store.recordAction('t','w','intent',null);
  if(stage==='intent_committed')barrier();
  fs.writeFileSync(join(directory,'effect-count'),'1'); // Test-only observable effect, never a product filesystem tool.
  if(stage==='effect_before_receipt')barrier();
  const ref=store.putObject('completed effect');store.recordAction('t','w','completed',{call_id:'w',effect_status:'completed',object_ref:ref});barrier();
}else{
  if(stage==='event_object_published'){
    const original=store.putObject.bind(store);
    store.putObject=text=>{const ref=original(text);if(text.includes('"type":"result"'))barrier({object_ref:ref});return ref;};
  }
  const patterns:Record<string,RegExp>={
    event_row_inserted:/^\s*INSERT\s+INTO\s+events\b/i,
    outbox_row_inserted:/^\s*INSERT\s+INTO\s+outbox\b/i,
    session_row_updated:/^\s*UPDATE\s+sessions\b/i,
  };
  const pattern=patterns[stage];
  if(pattern){
    const originalPrepare=store.db.prepare.bind(store.db);
    store.db.prepare=(sql:string)=>{
      const stmt=originalPrepare(sql);
      if(!pattern.test(sql))return stmt;
      const originalRun=stmt.run.bind(stmt);
      return {
        get:stmt.get.bind(stmt),
        all:stmt.all.bind(stmt),
        iterate:stmt.iterate.bind(stmt),
        finalize:stmt.finalize.bind(stmt),
        run(...params:unknown[]){const result=originalRun(...params);barrier();return result;},
      };
    };
  }
  const event=store.finishTurn('s','t',0,{...snapshot,messages:[{role:'assistant',content:'ok'}]},fixtureResult());
  if(stage==='stdout_delivered')fs.writeSync(1,encodeEvent(event));
  barrier({event_id:event.event_id});
}
