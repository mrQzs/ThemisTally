import { test, spyOn } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '@themis/quizs-base/store';
import { fixtureResult, fixtureSnapshot } from './helpers/fixture-state.ts';
import { byteDigest } from '@themis/quizs-base/encoding';
import * as backupApi from '@themis/quizs-base/backup';
const {verifyBackup,restoreBackup}=backupApi as typeof backupApi & {
  verifyBackup(directory:string):Promise<BackupResult>;
  restoreBackup(source:string,destination:string):Promise<BackupResult>;
};
interface BackupResult {schema_version:string;objects:number;bytes:number;database_sha256:string}
type BackupStore=SessionStore&{backupTo(destination:string,options?:{maxBytes?:number;maxObjects?:number;timeoutMs?:number;signal?:AbortSignal}):Promise<BackupResult>};
function setup(){const root=mkdtempSync(join(tmpdir(),'quizs-backup-')),source=join(root,'source'),destination=join(root,'backup');
  const store=new SessionStore(source) as BackupStore;const snapshot=fixtureSnapshot();store.createSession('s',snapshot);
  return {root,source,destination,store,snapshot,close(){store.close();rmSync(root,{recursive:true,force:true});}};
}
const classified=(name:string)=>(error:{errorClass?:string})=>error.errorClass===name;

test('consistent backup includes WAL state, audit identities and referenced tool objects, but excludes orphans', async()=>{
  const s=setup();let restored:SessionStore|undefined;
  try{
    s.store.claimTurn('s','t',0);const toolRef=s.store.putObject('完整工具输出\r\n😀');
    const event=s.store.appendEvent('s','t','tool_result',{call_id:'w',effect_status:'completed',object_ref:toolRef,preview:'完整',truncated:true,total_bytes:Buffer.byteLength('完整工具输出\r\n😀')});
    s.store.recordAction('t','w','completed',{object_ref:toolRef});const terminal=s.store.finishTurn('s','t',0,{...s.snapshot,messages:[{role:'assistant',content:'ok'}]},fixtureResult());
    const orphan=s.store.putObject('unreferenced');const result=await s.store.backupTo(s.destination);
    assert.equal(result.schema_version,'quizs.backup.v2');assert.ok(result.objects>=5);assert.ok(result.bytes>0);
    assert.equal(result.database_sha256,byteDigest(readFileSync(join(s.destination,'sessions.sqlite'))));
    assert.equal(existsSync(join(s.destination,'BACKUP_INCOMPLETE')),false);assert.equal(existsSync(join(s.destination,'objects',orphan)),false);
    assert.equal(existsSync(join(s.source,'objects',orphan)),true);
    restored=new SessionStore(s.destination);assert.deepEqual(restored.integrity(),{integrity:'ok',foreign_keys:0});
    assert.equal(restored.session('s').revision,1);assert.equal(restored.events('s')[0]!.event_id,event.event_id);assert.equal(restored.events('s').at(-1)!.event_id,terminal.event_id);
    assert.equal(restored.getObject(toolRef),'完整工具输出\r\n😀');assert.deepEqual(restored.session('s').snapshot,s.store.session('s').snapshot);
    assert.equal(restored.recover('s').state,'READY');assert.equal(restored.events('s').length,2);
  }finally{restored?.close();s.close();}
});

test('backup preserves unfinished intent and recovery remains conservative without repeating effects', async()=>{
  const s=setup();let restored:SessionStore|undefined;
  try{
    s.store.claimTurn('s','t',0,2147483647);s.store.recordAction('t','w','intent',null);s.store.recordAttempt('t','a','dispatched',{});
    await s.store.backupTo(s.destination);restored=new SessionStore(s.destination);
    assert.equal(restored.session('s').active_turn,'t');assert.equal(restored.actions('t')[0]!.state,'intent');
    restored.recover('s');assert.equal(restored.session('s').state,'BLOCKED');assert.equal(restored.actions('t')[0]!.state,'UNKNOWN');assert.equal(restored.attempts('t')[0]!.state,'UNKNOWN');
    assert.equal(s.store.session('s').active_turn,'t');assert.equal(s.store.actions('t')[0]!.state,'intent');
  }finally{restored?.close();s.close();}
});

test('a missing transitive tool object prevents backup completion and incomplete output cannot be opened', async()=>{
  const s=setup();try{
    s.store.claimTurn('s','t',0);const ref=s.store.putObject('tool output');
    s.store.appendEvent('s','t','tool_result',{call_id:'w',effect_status:'completed',object_ref:ref,preview:'tool output',truncated:false,total_bytes:11});
    unlinkSync(join(s.source,'objects',ref));
    await assert.rejects(s.store.backupTo(s.destination),classified('OBJECT_MISSING'));
    assert.equal(existsSync(join(s.destination,'BACKUP_INCOMPLETE')),true);assert.equal(existsSync(join(s.destination,'backup.json')),false);
    assert.throws(()=>new SessionStore(s.destination),classified('BACKUP_INCOMPLETE'));
  }finally{s.close();}
});

test('backup never overwrites an existing destination and byte/object budgets fail closed', async()=>{
  for(const mode of ['existing','bytes','objects'] as const){
    const s=setup();try{
      if(mode==='existing')writeFileSync(s.destination,'keep me');
      if(mode==='objects'){s.store.claimTurn('s','t',0);s.store.appendEvent('s','t','message_delta',{text:'second object'});}
      await assert.rejects(s.store.backupTo(s.destination,mode==='bytes'?{maxBytes:4096}:mode==='objects'?{maxObjects:1}:{}));
      if(mode==='existing')assert.equal(readFileSync(s.destination,'utf8'),'keep me');
      else{assert.equal(existsSync(join(s.destination,'BACKUP_INCOMPLETE')),true);assert.equal(existsSync(join(s.destination,'backup.json')),false);}
      assert.equal(s.store.session('s').revision,0);
    }finally{s.close();}
  }
});

test('pre-cancelled backup creates no destination and source can still commit afterwards', async()=>{
  const s=setup();try{
    const controller=new AbortController();controller.abort();
    await assert.rejects(s.store.backupTo(s.destination,{signal:controller.signal}),classified('CANCELLED'));assert.equal(existsSync(s.destination),false);
    s.store.claimTurn('s','t',0);s.store.finishTurn('s','t',0,s.snapshot,fixtureResult());assert.equal(s.store.session('s').revision,1);
  }finally{s.close();}
});

test('a concurrent connection commit during online backup produces one complete SQLite snapshot', async()=>{
  const s=setup();const writer=new SessionStore(s.source);let restored:SessionStore|undefined;let changed=false;
  const original=s.store.db.backup.bind(s.store.db);
  const spy=spyOn(s.store.db,'backup').mockImplementation((destination:string,options?:{progress?:(info:{totalPages:number;remainingPages:number})=>number})=>original(destination,{progress:info=>{
    if(!changed){changed=true;writer.createSession('later',fixtureSnapshot());writer.claimTurn('later','new-turn',0);writer.finishTurn('later','new-turn',0,fixtureSnapshot(),fixtureResult());}
    return options?.progress?options.progress(info):0;
  }}));
  try{
    await s.store.backupTo(s.destination);assert.equal(changed,true);restored=new SessionStore(s.destination);
    assert.equal(restored.session('s').revision,0);assert.equal(restored.session('later').revision,1);assert.equal(restored.events('later').length,1);
    assert.deepEqual(restored.integrity(),{integrity:'ok',foreign_keys:0});
  }finally{spy.mockRestore();restored?.close();writer.close();s.close();}
});

test('cancellation during object copying leaves an explicitly incomplete backup', async()=>{
  const s=setup();const controller=new AbortController();
  const original=s.store.getObject.bind(s.store);let reads=0;
  const spy=spyOn(s.store,'getObject').mockImplementation((ref:string)=>{const value=original(ref);if(++reads===1)controller.abort();return value;});
  try{
    await assert.rejects(s.store.backupTo(s.destination,{signal:controller.signal}),classified('CANCELLED'));
    assert.equal(existsSync(join(s.destination,'BACKUP_INCOMPLETE')),true);assert.equal(existsSync(join(s.destination,'backup.json')),false);
    assert.throws(()=>new SessionStore(s.destination),classified('BACKUP_INCOMPLETE'));
  }finally{spy.mockRestore();s.close();}
});

test('a restored store with a missing historical tool object cannot claim, recover or report integrity success', async()=>{
  const s=setup();let restored:SessionStore|undefined;
  try{
    s.store.claimTurn('s','t',0);const ref=s.store.putObject('historical output');
    s.store.appendEvent('s','t','tool_result',{call_id:'w',effect_status:'completed',object_ref:ref,preview:'historical output',truncated:false,total_bytes:17});
    s.store.finishTurn('s','t',0,s.snapshot,fixtureResult());await s.store.backupTo(s.destination);
    unlinkSync(join(s.destination,'objects',ref));restored=new SessionStore(s.destination);
    assert.throws(()=>restored!.claimTurn('s','next',1),classified('OBJECT_MISSING'));
    assert.throws(()=>restored!.recover('s'),classified('OBJECT_MISSING'));
    assert.throws(()=>restored!.integrity(),classified('OBJECT_MISSING'));
    assert.equal(restored.session('s').revision,1);assert.equal(restored.session('s').active_turn,null);
  }finally{restored?.close();s.close();}
});

test('backup verification checks its original database digest and every referenced object without changing facts', async()=>{
  const s=setup();try{
    const manifest=await s.store.backupTo(s.destination);const path=join(s.destination,'sessions.sqlite'),before=readFileSync(path);
    assert.equal((await verifyBackup(s.destination)).database_sha256,manifest.database_sha256);assert.deepEqual(readFileSync(path),before);
    const changed=Buffer.from(before);changed[60]=changed[60]!^1;writeFileSync(path,changed);
    await assert.rejects(verifyBackup(s.destination),classified('BACKUP_CORRUPT'));
  }finally{s.close();}
});

test('explicit restore uses a new working directory and preserves the immutable source backup', async()=>{
  const s=setup();let working:SessionStore|undefined;
  try{
    const original=await s.store.backupTo(s.destination),work=join(s.root,'restored');
    await restoreBackup(s.destination,work);working=new SessionStore(work);working.claimTurn('s','new',0);working.finishTurn('s','new',0,s.snapshot,fixtureResult());
    assert.equal(working.session('s').revision,1);working.close();working=undefined;
    assert.equal((await verifyBackup(s.destination)).database_sha256,original.database_sha256);
    await assert.rejects(verifyBackup(work),classified('BACKUP_CORRUPT')); // This directory has legitimately become mutable runtime state.
    await assert.rejects(restoreBackup(s.destination,work));
  }finally{working?.close();s.close();}
});

test('verify and restore reject missing objects, invalid manifests and nonempty WAL sidecars', async()=>{
  for(const mode of ['object','manifest','wal']){
    const s=setup();try{
      await s.store.backupTo(s.destination);
      if(mode==='object')unlinkSync(join(s.destination,'objects',s.store.session('s').snapshot_ref));
      if(mode==='manifest')writeFileSync(join(s.destination,'backup.json'),'{"schema_version":"invented"}');
      if(mode==='wal')writeFileSync(join(s.destination,'sessions.sqlite-wal'),'uncommitted sidecar');
      await assert.rejects(verifyBackup(s.destination));const work=join(s.root,'restored');
      await assert.rejects(restoreBackup(s.destination,work));assert.equal(existsSync(work),false);
    }finally{s.close();}
  }
});
