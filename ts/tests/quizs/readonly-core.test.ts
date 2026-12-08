import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,unlinkSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SessionStore} from '@themis/quizs-base/store';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {FakeProvider} from '@themis/quizs-providers/fake';
import {runTurn} from '@themis/quizs-core/turn';
import {restoreBackup,verifyBackup} from '@themis/quizs-base/backup';
import {canonicalJson} from '@themis/quizs-base/encoding';
import {fixtureSnapshot} from './helpers/fixture-state.ts';
import {LocalPermissions} from '@themis/quizs-core/permissions';
import {assertSnapshot} from '@themis/quizs-contracts/snapshot-schema';
import {assertQuizsEvent} from '@themis/quizs-contracts/events-schema';
import type {FakeFixture,QuizsEvent,Snapshot} from '@themis/quizs-contracts';

function setup(){
  const root=mkdtempSync(join(tmpdir(),'quizs-readonly-core-')),store=new SessionStore(join(root,'session'));
  const permits=new ProviderPermitStore(join(root,'permits'));
  const entries=Object.entries({'docs/guide.txt':'alpha\nbeta\ngamma\n','src/unread.txt':'UNREAD ORIGINAL\r\n'}).map(([path,text])=>({path,mode:'100644',
    git_blob_oid:createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex'),byte_length:Buffer.byteLength(text),object_ref:store.putObject(text)}));
  const manifest={schema_version:'quizs.git-read-snapshot.v1',source:{object_format:'sha1',commit_oid:null,tree_oid:'b'.repeat(40)},entries,total_bytes:entries.reduce((n,e)=>n+e.byte_length,0)};
  const ref=store.putObject(canonicalJson(manifest));
  return {root,store,permits,ref,entries,close(){permits.close();store.close();rmSync(root,{recursive:true,force:true});}};
}
const call=(id:string,name:string,args:unknown)=>({id,name,arguments:JSON.stringify(args)});
const classified=(name:string)=>(error:any)=>error.errorClass===name;
async function run(s:ReturnType<typeof setup>,responses:FakeFixture['responses'],extra:Record<string,unknown>={}){
  const events:QuizsEvent[]=[];
  const code=await runTurn({store:s.store,permits:s.permits,sessionId:'s',prompt:'inspect frozen sources',system:'readonly auditor',cwd:s.root,readonlyRoot:s.root,
    provider:new FakeProvider({schema_version:'quizs.fake.v1',responses}),tools:['read','grep','find','ls'],model:'fake-v1',thinking:'high',deadline:Date.now()+10000,
    testMode:true,readSnapshot:s.ref,...extra,onEvent:async(e:QuizsEvent)=>{events.push(e);}} as Parameters<typeof runTurn>[0]);
  return {code,events};
}

test('a real readonly context accepts all four tools and binds native provenance to immutable CAS', async()=>{
  const s=setup();try{
    const result=await run(s,[{model:'fake-v1',tool_calls:[call('r','read',{path:'docs/guide.txt',offset:2,limit:1}),call('g','grep',{pattern:'alpha',path:'docs'}),
      call('f','find',{pattern:'**/*.txt'}),call('l','ls',{})]},{model:'fake-v1',text:'verified'}]);
    assert.equal(result.code,0);assert.equal(result.events.at(-1)!.final_text,'verified');
    assert.deepEqual(result.events[0]!.tool_context,{kind:'git_snapshot',manifest_ref:s.ref});
    assert.equal((result.events[0]!.authorization as any).policy_revision,'quizs.git-readonly.v1');
    assert.deepEqual(s.store.session('s').snapshot.files,{});
    const outputs=result.events.filter(e=>e.type==='tool_result').map(e=>s.store.getObject(e.object_ref as string));
    assert.equal(outputs.length,4);assert.match(outputs[0]!,/beta/);assert.doesNotMatch(outputs[0]!,/alpha/);assert.match(outputs[1]!,/alpha/);
  }finally{s.close();}
});

for(const name of ['write','bash','edit'])test(`readonly mixed ${name} batch has zero admitted actions`, async()=>{
  const s=setup();try{
    const result=await run(s,[{model:'fake-v1',tool_calls:[call('r','read',{path:'docs/guide.txt'}),call('bad',name,{path:'outside',content:'bad',command:'bad'})]}]);
    assert.equal(result.code,6);assert.equal(s.store.actions(result.events[0]!.turn_id).length,0);
    const terminal=result.events.at(-1)!;assert.equal(terminal.error_class,'POLICY');assert.equal(terminal.exit_code,6);
    assert.deepEqual(terminal.error_details,{call_id:'bad',tool_name:name});assert.equal(terminal.final_text,'');
    assert.deepEqual(s.store.events('s').at(-1)!.error_details,terminal.error_details);assert.doesNotThrow(()=>assertQuizsEvent(terminal));
    assert.equal(result.events.filter(e=>e.type==='tool_call').length,0);assert.equal(existsSync(join(s.root,'outside')),false);
    assert.equal(s.store.getObject(s.entries[0]!.object_ref),'alpha\nbeta\ngamma\n');
  }finally{s.close();}
});

test('readonly denied tool names remain behind the managed-secret response fence', async()=>{
  const s=setup(),secret='quizs-private-denied-name-A72bf';s.store.secrets.register(secret);
  try{
    const result=await run(s,[{model:'fake-v1',tool_calls:[call('r','read',{path:'docs/guide.txt'}),call('bad',secret,{})]}]);
    const terminal=result.events.at(-1)!;assert.equal(result.code,6);assert.equal(terminal.error_class,'SECRET_BOUNDARY');
    assert.equal(terminal.final_text,'');assert.equal(terminal.tool_calls,0);assert.equal(s.store.actions(result.events[0]!.turn_id).length,0);
    assert.equal(result.events.some(event=>event.type==='tool_call'),false);assert.equal(JSON.stringify(result.events).includes(secret),false);
    assert.equal(JSON.stringify(s.store.events('s')).includes(secret),false);assert.doesNotThrow(()=>assertQuizsEvent(terminal));
  }finally{s.close();}
});

test('readonly resume retains the exact frozen manifest and rejects a changed binding', async()=>{
  const s=setup();try{
    assert.equal((await run(s,[{model:'fake-v1',text:'one'}])).code,0);
    assert.equal((await run(s,[{model:'fake-v1',text:'two'}],{resume:true})).code,0);
    const changed=JSON.parse(s.store.getObject(s.ref));changed.source.tree_oid='c'.repeat(40);
    await assert.rejects(run(s,[{model:'fake-v1',text:'three'}],{resume:true,readSnapshot:s.store.putObject(canonicalJson(changed))}),classified('SESSION_INCOMPATIBLE'));
    assert.equal(s.store.session('s').revision,2);
  }finally{s.close();}
});

test('readonly mode rejects memory injection and writable grants before admitting a session', async()=>{
  for(const extra of [{initialFiles:{'injected':'x'}},{tools:['read','write']}]){
    const s=setup();try{
      await assert.rejects(run(s,[{model:'fake-v1',text:'unsafe'}],extra));
      assert.equal((s.store.db.prepare('SELECT count(*) n FROM turns').get() as {n:number}).n,0);
    }finally{s.close();}
  }
});

test('backup and restore include an unread snapshot blob and preserve source bytes', async()=>{
  const s=setup();let restored:SessionStore|undefined;try{
    await run(s,[{model:'fake-v1',text:'no tools needed'}]);
    const backup=join(s.root,'backup'),destination=join(s.root,'restored');
    await s.store.backupTo(backup);await verifyBackup(backup);await restoreBackup(backup,destination);
    assert.equal(readFileSync(join(backup,'objects',s.entries[1]!.object_ref),'utf8'),'UNREAD ORIGINAL\r\n');
    restored=new SessionStore(destination);assert.equal(restored.getObject(s.entries[1]!.object_ref),'UNREAD ORIGINAL\r\n');
    assert.deepEqual(restored.session('s').snapshot.stable,s.store.session('s').snapshot.stable);assert.equal(restored.integrity().integrity,'ok');
  }finally{restored?.close();s.close();}
});

test('missing unread snapshot blob fails admission, integrity and backup without altering session', async()=>{
  const s=setup();try{
    await run(s,[{model:'fake-v1',text:'created'}]);
    unlinkSync(join(s.store.directory,'objects',s.entries[1]!.object_ref));
    await assert.rejects(run(s,[{model:'fake-v1',text:'unexpected'}],{resume:true}),classified('OBJECT_MISSING'));
    assert.throws(()=>s.store.integrity(),classified('OBJECT_MISSING'));
    await assert.rejects(s.store.backupTo(join(s.root,'broken-backup')),classified('OBJECT_MISSING'));
    assert.equal(s.store.session('s').revision,1);
  }finally{s.close();}
});

test('versioned snapshot contract accepts a read-only context independently of a turn', ()=>{
  const s=setup();try{
    const snapshot=fixtureSnapshot() as Snapshot;snapshot.files={};snapshot.stable={...snapshot.stable,tools:[],
      authorization:{...snapshot.stable.authorization,policy_revision:'quizs.git-readonly.v1',granted_tools:[]},tool_context:{kind:'git_snapshot',manifest_ref:s.ref}};
    assert.doesNotThrow(()=>s.store.createSession('contract',snapshot));
  }finally{s.close();}
});

test('read-only authorization cannot be attached to a simulated snapshot or turn', async()=>{
  const s=setup();try{
    const snapshot=fixtureSnapshot();snapshot.stable.authorization={...snapshot.stable.authorization,policy_revision:'quizs.git-readonly.v1',granted_tools:['read']};
    assert.throws(()=>assertSnapshot(snapshot));
    const permissions=new LocalPermissions({taskId:'s',roleId:'r',tools:['read'],policyRevision:'quizs.git-readonly.v1'});
    await assert.rejects(run(s,[{model:'fake-v1',text:'wrong policy'}],{readSnapshot:undefined,tools:['read'],permissions}),classified('POLICY_AUTHORITY'));
  }finally{s.close();}
});

test('native readonly init rejects contradictory context, policy and writable tools', async()=>{
  const s=setup();try{
    const result=await run(s,[{model:'fake-v1',text:'valid'}]);const init=result.events[0]!;
    assert.doesNotThrow(()=>assertQuizsEvent(init));
    const noContext=structuredClone(init);delete noContext.tool_context;assert.throws(()=>assertQuizsEvent(noContext));
    const wrongPolicy=structuredClone(init);(wrongPolicy.authorization as any).policy_revision='quizs.simulated-tools.v2';assert.throws(()=>assertQuizsEvent(wrongPolicy));
    const writable=structuredClone(init);(writable.tools as any[]).push({name:'write',schema_digest:'a'.repeat(64)});assert.throws(()=>assertQuizsEvent(writable));
  }finally{s.close();}
});
