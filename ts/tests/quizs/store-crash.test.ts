import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SessionStore } from '@themis/quizs-base/store';
import { byteDigest } from '@themis/quizs-base/encoding';

const stages=['object_temp_written','object_synced','object_published','event_object_published','event_row_inserted','outbox_row_inserted',
  'session_row_updated','result_committed','stdout_delivered','intent_committed','effect_before_receipt','action_receipt_committed'];
for(const stage of stages)test(`deterministic process kill at ${stage} preserves committed facts`, async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-store-crash-'));let store:SessionStore|undefined;
  const child=spawn(process.execPath,[fileURLToPath(new URL('./helpers/store-crash-child.ts',import.meta.url)),directory,stage],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  const closed=new Promise<void>(resolve=>child.once('close',()=>resolve()));let output='',stderr='';
  child.stderr.on('data',chunk=>{stderr+=chunk;});
  let timer:NodeJS.Timeout|undefined;
  try{
    const marker=await new Promise<Record<string,unknown>>((resolve,reject)=>{
      timer=setTimeout(()=>reject(new Error(`Barrier timeout: ${stage}; ${stderr}`)),5000);
      child.stdout.on('data',chunk=>{
        output+=chunk;
        for(const line of output.split('\n').filter(Boolean)){
          try{const value=JSON.parse(line) as Record<string,unknown>;if(value.barrier===stage){clearTimeout(timer);resolve(value);}}catch{/* incomplete last line */}
        }
      });
      child.once('error',reject);child.once('exit',code=>reject(new Error(`Child exited before kill: ${code}; ${stderr}`)));
    });
    child.kill('SIGKILL');await closed;
    store=new SessionStore(directory);assert.deepEqual(store.integrity(),{integrity:'ok',foreign_keys:0});
    const committed=['result_committed','stdout_delivered'].includes(stage),before=store.session('s');
    assert.equal(before.revision,committed?1:0);assert.equal(before.active_turn,committed?null:'t');
    assert.equal(store.events('s').filter(event=>event.type==='result').length,committed?1:0);
    if(committed){assert.equal(store.events('s').at(-1)!.event_id,marker.event_id);assert.equal(before.snapshot.messages.at(-1)!.content,'ok');}
    if(stage==='stdout_delivered')assert.deepEqual(JSON.parse(output.split('\n')[0]!),store.events('s').at(-1));
    store.recover('s');store.recover('s');
    assert.equal(store.events('s').filter(event=>event.type==='result').length,1);assert.equal(store.session('s').active_turn,null);
    assert.equal(store.session('s').state,committed?'READY':'BLOCKED');assert.equal(store.session('s').revision,committed?1:0);
    if(['intent_committed','effect_before_receipt','action_receipt_committed'].includes(stage)){
      assert.equal(store.actions('t')[0]!.state,stage==='action_receipt_committed'?'completed':'UNKNOWN');
      if(stage!=='intent_committed')assert.equal(readFileSync(join(directory,'effect-count'),'utf8'),'1');
    }
    const refs=store.db.prepare('SELECT snapshot_ref ref FROM sessions UNION SELECT object_ref FROM events UNION SELECT object_ref FROM outbox UNION SELECT prepared_ref FROM attempts UNION SELECT result_ref FROM actions WHERE result_ref IS NOT NULL').all() as {ref:string}[];
    for(const {ref} of refs)assert.equal(byteDigest(Buffer.from(store.getObject(ref))),ref);
    assert.equal((store.db.prepare('SELECT COUNT(*) n FROM events e LEFT JOIN outbox o ON e.event_id=o.event_id WHERE o.event_id IS NULL OR o.object_ref<>e.object_ref').get() as {n:number}).n,0);
    assert.equal((store.db.prepare('SELECT COUNT(*) n FROM outbox').get() as {n:number}).n,store.events('s').length);
    if(stage==='object_temp_written'||stage==='object_synced'||stage==='object_published')assert.equal(readdirSync(join(directory,'objects')).filter(name=>name.startsWith('.tmp-')).length,1);
  }finally{
    clearTimeout(timer);if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await closed;}
    store?.close();rmSync(directory,{recursive:true,force:true});
  }
}, 10000);
